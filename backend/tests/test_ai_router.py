import json
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest
import redis.asyncio as aioredis
from pydantic import ValidationError

from app.core.config import get_settings
from app.schemas.ai import EvolutionAssessmentResult, InitialAssessmentResult
from app.services.ai_rate_limiter import AiRateLimiter
from app.services.ai_router import (
    AiRouter,
    AllProvidersFailedError,
    GeminiProvider,
    MockVisionProvider,
    OpenRouterProvider,
)

VALID = {"infrastructure_type": "puente", "urgency_score": 4.1, "summary": "Socavación en estribo.",
         "recommended_action": "Cerrar el paso.", "confidence": 0.8}
SECRET = "AQ.clave-super-secreta-123"


def gemini_reply(payload: dict) -> dict:
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]}


def openrouter_reply(payload: dict) -> dict:
    return {"choices": [{"message": {"content": json.dumps(payload)}}]}


def client_for(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.fixture
async def redis():
    r = aioredis.from_url(get_settings().redis_url)
    today = f"{datetime.now(UTC):%Y-%m-%d}"
    keys = [f"ai:paid_calls:{today}", f"ai:stats:{today}", "ai:bucket:test"]
    await r.delete(*keys)
    yield r
    await r.delete(*keys)
    await r.aclose()


# --- esquemas ---------------------------------------------------------------------------------

@pytest.mark.parametrize(("raw", "expected"), [(4.1, "4.2"), ("3,6", "3.6"), (7, "5.0"), (0, "1.0"), ("2.5", "2.6")])
def test_el_puntaje_del_modelo_se_normaliza_a_la_escala(raw, expected):
    r = InitialAssessmentResult.model_validate({**VALID, "urgency_score": raw})
    assert r.urgency_score == Decimal(expected)


@pytest.mark.parametrize("bad", ["alto", None, float("nan"), [], {}])
def test_puntaje_invalido_se_rechaza(bad):
    with pytest.raises(ValidationError):
        InitialAssessmentResult.model_validate({**VALID, "urgency_score": bad})


def test_alias_de_tipo_semaforo_por_defecto_y_confianza_acotada():
    r = InitialAssessmentResult.model_validate(
        {**VALID, "infrastructure_type": "Carretera", "urgency_score": 4.4, "confidence": 7})
    assert (r.infrastructure_type, r.semaphore, r.confidence) == ("via", "CIERRE_TOTAL", 1.0)
    assert InitialAssessmentResult.model_validate({**VALID, "infrastructure_type": "nave espacial"}
                                                  ).infrastructure_type == "otro"
    assert InitialAssessmentResult.model_validate({**VALID, "urgency_score": 2.0}).semaphore == "TRANSITABLE"


def test_resultado_incompleto_se_rechaza():
    with pytest.raises(ValidationError):
        InitialAssessmentResult.model_validate({"urgency_score": 3.0})
    with pytest.raises(ValidationError):
        EvolutionAssessmentResult.model_validate({"urgency_score": 3.0, "recommended_action": "x"})


# --- enrutamiento de Gemini ---------------------------------------------------------------------

def test_clave_aq_va_a_vertex_y_aiza_a_ai_studio():
    assert "aiplatform.googleapis.com" in GeminiProvider("AQ.x", "gemini-2.5-flash").url
    assert "generativelanguage.googleapis.com" in GeminiProvider("AIzaX", "gemini-2.5-flash").url
    assert "generativelanguage" in GeminiProvider("AQ.x", "m", endpoint="aistudio").url
    assert "aiplatform" in GeminiProvider("AIzaX", "m", endpoint="vertex").url
    with pytest.raises(ValueError):
        GeminiProvider("k", "m", endpoint="otro")


async def test_gemini_envia_role_user_imagenes_base64_y_clave_en_query():
    seen: dict = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen["url"], seen["body"] = req.url, json.loads(req.content)
        return httpx.Response(200, json=gemini_reply(VALID))

    router = AiRouter([GeminiProvider(SECRET, "gemini-2.5-flash", client=client_for(handler))])
    result, model = await router.assess_initial(b"imagen")
    assert model == "gemini-2.5-flash" and result.urgency_score == Decimal("4.2")
    assert seen["url"].host == "aiplatform.googleapis.com" and seen["url"].params["key"] == SECRET
    content = seen["body"]["contents"][0]
    assert content["role"] == "user"
    assert content["parts"][1]["inline_data"]["mime_type"] == "image/webp"
    assert seen["body"]["generationConfig"]["responseMimeType"] == "application/json"


async def test_evolucion_envia_ambas_imagenes_y_contexto():
    seen: dict = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen["body"] = json.loads(req.content)
        return httpx.Response(200, json=gemini_reply({**VALID, "trend": "EMPEORANDO",
                                                      "evolution_notes": "Más grietas."}))

    router = AiRouter([GeminiProvider("AIzaX", "m", client=client_for(handler))])
    result, _ = await router.assess_evolution(b"uno", b"dos", Decimal("2.4"), 3.5)
    parts = seen["body"]["contents"][0]["parts"]
    assert len(parts) == 3 and "2.4" in parts[0]["text"] and "3.5 horas" in parts[0]["text"]
    assert result.evolution_notes == "Más grietas."


# --- fallback y presupuesto ---------------------------------------------------------------------

@pytest.mark.parametrize("gemini_response", [
    httpx.Response(429), httpx.Response(503), httpx.Response(403),
    httpx.Response(200, json={"candidates": []}),
    httpx.Response(200, json=gemini_reply({"urgency_score": 3})),          # JSON válido pero incompleto
    httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "no es json"}]}}]}),
])
async def test_si_gemini_falla_responde_openrouter(redis, gemini_response):
    def or_handler(req: httpx.Request) -> httpx.Response:
        assert "Bearer sk-or-x" in req.headers["authorization"]
        body = json.loads(req.content)
        assert body["messages"][0]["content"][1]["image_url"]["url"].startswith("data:image/webp;base64,")
        return httpx.Response(200, json=openrouter_reply(VALID))

    router = AiRouter([
        GeminiProvider("AIzaX", "m", client=client_for(lambda r: gemini_response)),
        OpenRouterProvider("sk-or-x", "google/gemini-2.5-flash-lite", redis, 5, client_for(or_handler)),
    ], redis)
    _, model = await router.assess_initial(b"img")
    assert model == "openrouter/google/gemini-2.5-flash-lite"
    stats = await redis.hgetall(f"ai:stats:{datetime.now(UTC):%Y-%m-%d}")
    assert stats[b"fail:m"] == b"1" and stats[b"openrouter/google/gemini-2.5-flash-lite"] == b"1"


async def test_timeout_de_gemini_activa_el_respaldo(redis):
    def boom(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("lento", request=req)

    router = AiRouter([
        GeminiProvider("AIzaX", "m", client=client_for(boom)),
        OpenRouterProvider("k", "o", redis, 5, client_for(lambda r: httpx.Response(200, json=openrouter_reply(VALID)))),
    ], redis)
    assert (await router.assess_initial(b"i"))[1] == "openrouter/o"


async def test_tope_diario_de_llamadas_de_pago(redis):
    paid = OpenRouterProvider("k", "o", redis, 2, client_for(lambda r: httpx.Response(200, json=openrouter_reply(VALID))))
    router = AiRouter([paid], redis)
    await router.assess_initial(b"1")
    await router.assess_initial(b"2")
    with pytest.raises(AllProvidersFailedError):
        await router.assess_initial(b"3")                   # supera AI_MAX_PAID_CALLS_PER_DAY
    assert int(await redis.get(f"ai:paid_calls:{datetime.now(UTC):%Y-%m-%d}")) == 2


async def test_si_todos_fallan_se_lanza_error_para_reintentar():
    router = AiRouter([GeminiProvider("k", "m", client=client_for(lambda r: httpx.Response(500)))])
    with pytest.raises(AllProvidersFailedError):
        await router.assess_initial(b"i")


async def test_los_errores_no_filtran_la_clave():
    async def run() -> None:
        await GeminiProvider(SECRET, "m", client=client_for(lambda r: httpx.Response(429))).generate("p", [b"i"])

    with pytest.raises(Exception) as exc:
        await run()
    assert SECRET not in str(exc.value) and "429" in str(exc.value)


def test_sin_claves_en_modo_live_falla_con_mensaje_claro():
    s = get_settings().model_copy(update={"ai_provider_mode": "live", "gemini_api_key": "", "openrouter_api_key": ""})
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        AiRouter.from_settings(None, s)  # type: ignore[arg-type]


# --- mock ---------------------------------------------------------------------------------------

async def test_mock_es_deterministico_y_respeta_la_escala():
    router = AiRouter([MockVisionProvider()])
    a1, model = await router.assess_initial(b"misma imagen")
    a2, _ = await router.assess_initial(b"misma imagen")
    assert model == "mock-v1" and a1 == a2
    scores = {(await router.assess_initial(bytes([i])))[0].urgency_score for i in range(60)}
    assert len(scores) > 3 and all(Decimal("1.0") <= s <= Decimal("5.0") and s * 5 == int(s * 5) for s in scores)
    ev, _ = await router.assess_evolution(b"a", b"b", Decimal("3.0"), 2.0)
    assert ev.evolution_notes


# --- token bucket -------------------------------------------------------------------------------

async def test_token_bucket_limita_las_solicitudes_por_minuto(redis):
    limiter = AiRateLimiter(redis, rpm=2, key="ai:bucket:test")
    await limiter.acquire()
    await limiter.acquire()                                  # ráfaga inicial = rpm
    with pytest.raises(TimeoutError):
        await limiter.acquire(max_wait_s=0.2)                # el tercero tendría que esperar ~30 s


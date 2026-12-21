"""Router de IA multimodal: Gemini (gratuito) -> OpenRouter (pago, con tope diario) -> Mock."""
import base64
import hashlib
import json
import logging
import re
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Protocol, TypeVar

import httpx
import redis.asyncio as aioredis
from pydantic import BaseModel, ValidationError

from app.core.config import Settings, get_settings
from app.schemas.ai import (
    EvolutionAssessmentResult,
    InitialAssessmentResult,
    semaphore_for,
)
from app.services.ai_prompts import evolution_prompt, initial_prompt
from app.services.ai_rate_limiter import AiRateLimiter
from app.services.priority import normalize_urgency

log = logging.getLogger(__name__)
# httpx registra la URL completa (con `?key=` en Vertex Express): se silencia para no filtrar secretos.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

T = TypeVar("T", bound=BaseModel)
GEMINI_AISTUDIO = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
GEMINI_VERTEX = "https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent"
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
HTTP_TIMEOUT = httpx.Timeout(60.0, connect=10.0)


class ProviderError(Exception):
    """Fallo recuperable de un proveedor (429, 5xx, timeout, respuesta inválida)."""


class BudgetExceededError(ProviderError):
    """Se alcanzó el tope diario de llamadas de pago."""


class AllProvidersFailedError(Exception):
    """Ningún proveedor pudo evaluar; el job debe reintentarse."""


class VisionProvider(Protocol):
    name: str

    async def generate(self, prompt: str, images: list[bytes]) -> str: ...


def _extract_json(text: str) -> dict[str, Any]:
    cleaned = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end == -1:
        raise ProviderError("La respuesta de IA no contiene JSON.")
    try:
        data = json.loads(cleaned[start:end + 1])
    except json.JSONDecodeError as exc:
        raise ProviderError("JSON de IA mal formado.") from exc
    if not isinstance(data, dict):
        raise ProviderError("La respuesta de IA no es un objeto JSON.")
    return data


def _b64(image: bytes) -> str:
    return base64.b64encode(image).decode()


def _check_status(resp: httpx.Response, provider: str) -> None:
    if resp.status_code == 429 or resp.status_code >= 500 or resp.status_code in (401, 403, 404):
        # Mensaje sin URL (puede contener la clave).
        raise ProviderError(f"{provider} respondió HTTP {resp.status_code}.")
    if resp.status_code >= 400:
        raise ProviderError(f"{provider} rechazó la solicitud (HTTP {resp.status_code}).")


class GeminiProvider:
    """Google AI Studio (`AIza...`) o Vertex AI Express (`AQ.`), según el prefijo de la clave."""

    def __init__(self, api_key: str, model: str, endpoint: str = "auto",
                 client: httpx.AsyncClient | None = None) -> None:
        self._key, self._model = api_key, model
        self._client = client
        if endpoint not in ("auto", "aistudio", "vertex"):
            raise ValueError("GEMINI_ENDPOINT debe ser auto, aistudio o vertex.")
        self.vertex = endpoint == "vertex" or (endpoint == "auto" and api_key.startswith("AQ."))
        self.name = model

    @property
    def url(self) -> str:
        return (GEMINI_VERTEX if self.vertex else GEMINI_AISTUDIO).format(model=self._model)

    def _payload(self, prompt: str, images: list[bytes]) -> dict[str, Any]:
        parts: list[dict[str, Any]] = [{"text": prompt}]
        parts += [{"inline_data": {"mime_type": "image/webp", "data": _b64(i)}} for i in images]
        return {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json",
                                 "maxOutputTokens": 2048},
        }

    async def generate(self, prompt: str, images: list[bytes]) -> str:
        try:
            if self._client is not None:
                resp = await self._client.post(self.url, params={"key": self._key},
                                               json=self._payload(prompt, images))
            else:
                async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
                    resp = await client.post(self.url, params={"key": self._key},
                                             json=self._payload(prompt, images))
        except httpx.HTTPError as exc:
            raise ProviderError(f"Gemini no disponible ({type(exc).__name__}).") from exc
        _check_status(resp, "Gemini")
        try:
            parts = resp.json()["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts)
        except (KeyError, IndexError, ValueError, TypeError) as exc:
            raise ProviderError("Gemini devolvió una respuesta sin contenido.") from exc


class OpenRouterProvider:
    def __init__(self, api_key: str, model: str, redis: aioredis.Redis, max_daily_calls: int,
                 client: httpx.AsyncClient | None = None) -> None:
        self._key, self._model, self._redis = api_key, model, redis
        self._max, self._client = max_daily_calls, client
        self.name = f"openrouter/{model}"

    async def _reserve_call(self) -> None:
        key = f"ai:paid_calls:{datetime.now(UTC):%Y-%m-%d}"
        count = await self._redis.incr(key)
        if count == 1:
            await self._redis.expire(key, 3 * 86400)
        if count > self._max:
            await self._redis.decr(key)
            raise BudgetExceededError("Tope diario de llamadas de pago alcanzado.")

    async def generate(self, prompt: str, images: list[bytes]) -> str:
        await self._reserve_call()
        content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
        content += [{"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{_b64(i)}"}}
                    for i in images]
        body = {"model": self._model, "messages": [{"role": "user", "content": content}],
                "response_format": {"type": "json_object"}, "temperature": 0.2, "max_tokens": 1500}
        headers = {"Authorization": f"Bearer {self._key}", "X-Title": "Pulso Critico"}
        try:
            if self._client is not None:
                resp = await self._client.post(OPENROUTER_URL, json=body, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
                    resp = await client.post(OPENROUTER_URL, json=body, headers=headers)
        except httpx.HTTPError as exc:
            raise ProviderError(f"OpenRouter no disponible ({type(exc).__name__}).") from exc
        _check_status(resp, "OpenRouter")
        try:
            return str(resp.json()["choices"][0]["message"]["content"])
        except (KeyError, IndexError, ValueError, TypeError) as exc:
            raise ProviderError("OpenRouter devolvió una respuesta sin contenido.") from exc


class MockVisionProvider:
    """Determinístico: la misma imagen produce siempre la misma evaluación. Sin red."""

    name = "mock-v1"

    @staticmethod
    def _seed(images: list[bytes]) -> int:
        digest = hashlib.sha256(b"".join(images)).digest()
        return int.from_bytes(digest[:8], "big")

    async def generate(self, prompt: str, images: list[bytes]) -> str:
        seed = self._seed(images)
        infra = ["puente", "via", "poste_electrico", "colegio", "drenaje", "edificacion"][seed % 6]
        score = normalize_urgency(1.0 + (seed >> 8) % 21 * 0.2)
        common = {
            "urgency_score": float(score), "semaphore": semaphore_for(score),
            "recommended_action": "Inspección técnica y señalización preventiva (evaluación simulada).",
            "confidence": 0.5 + (seed >> 16) % 5 / 10, "resources": ["sacos terreros"],
            "secondary_risks": ["filtración"],
        }
        if "ANTERIOR" in prompt:
            return json.dumps({**common, "evolution_notes": "Evolución simulada (modo mock)."})
        return json.dumps({**common, "infrastructure_type": infra,
                           "summary": f"Daño simulado en {infra.replace('_', ' ')} (modo mock)."})


class AiRouter:
    """Orquesta proveedores. `providers` se evalúa en orden; el primero que responda y valide gana."""

    def __init__(self, providers: list[VisionProvider], redis: aioredis.Redis | None = None,
                 limiter: AiRateLimiter | None = None, free_provider_names: set[str] | None = None) -> None:
        self._providers = providers
        self._redis = redis
        self._limiter = limiter
        self._free = free_provider_names or set()

    @classmethod
    def from_settings(cls, redis: aioredis.Redis, settings: Settings | None = None) -> "AiRouter":
        s = settings or get_settings()
        if s.ai_provider_mode == "mock":
            return cls([MockVisionProvider()], redis)
        providers: list[VisionProvider] = []
        free: set[str] = set()
        if s.gemini_api_key:
            gemini = GeminiProvider(s.gemini_api_key, s.gemini_model, s.gemini_endpoint)
            providers.append(gemini)
            free.add(gemini.name)
        if s.openrouter_api_key:
            providers.append(OpenRouterProvider(
                s.openrouter_api_key, s.openrouter_model, redis, s.ai_max_paid_calls_per_day))
        if not providers:
            raise RuntimeError("AI_PROVIDER_MODE=live pero no hay GEMINI_API_KEY ni OPENROUTER_API_KEY.")
        return cls(providers, redis, AiRateLimiter(redis, s.ai_free_rpm), free)

    async def _stat(self, field: str) -> None:
        if self._redis is None:
            return
        key = f"ai:stats:{datetime.now(UTC):%Y-%m-%d}"
        await self._redis.hincrby(key, field, 1)  # type: ignore[misc]
        await self._redis.expire(key, 8 * 86400)

    async def _run(self, prompt: str, images: list[bytes], model: type[T]) -> tuple[T, str]:
        errors: list[str] = []
        for provider in self._providers:
            try:
                if self._limiter is not None and provider.name in self._free:
                    await self._limiter.acquire()
                raw = await provider.generate(prompt, images)
                result = model.model_validate(_extract_json(raw))
            except (ProviderError, TimeoutError, ValidationError) as exc:
                log.warning("Proveedor %s falló: %s", provider.name, type(exc).__name__)
                errors.append(f"{provider.name}: {type(exc).__name__}")
                await self._stat(f"fail:{provider.name}")
                continue
            await self._stat(provider.name)
            return result, provider.name
        raise AllProvidersFailedError("; ".join(errors) or "sin proveedores")

    async def assess_initial(self, image: bytes, category_hint: str | None = None
                             ) -> tuple[InitialAssessmentResult, str]:
        return await self._run(initial_prompt(category_hint), [image], InitialAssessmentResult)

    async def assess_evolution(self, previous: bytes, current: bytes, previous_score: Decimal,
                               hours: float) -> tuple[EvolutionAssessmentResult, str]:
        prompt = evolution_prompt(float(previous_score), hours)
        return await self._run(prompt, [previous, current], EvolutionAssessmentResult)


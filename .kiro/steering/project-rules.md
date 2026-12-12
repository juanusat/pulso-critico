# Reglas Globales del Proyecto — Pulso Crítico (Kirothon)

## 1. Cumplimiento de Reglas de la Kirothon
- Todo el código fuente debe generarse desde cero durante las 48 horas oficiales usando Kiro como único asistente de programación IA.
- No incluir código copiado de proyectos previos ni credenciales reales en el repositorio público.
- Todo servicio o dataset externo utilizado (OpenStreetMap, límites UBIGEO Perú, Google AI Studio, OpenRouter, Cloudflare WAF/Cache) debe quedar documentado en `README.md`.
- El producto es un prototipo demostrativo (incluir aviso discreto en footer/README).

## 2. Stack Tecnológico Obligatorio
- **Backend:** Python 3.12, FastAPI (async), Pydantic v2, SQLAlchemy 2.0 (asyncpg), GeoAlchemy2, Alembic, ARQ (worker sobre Redis), Pillow, ImageHash, httpx, boto3/minio.
- **Base de Datos y Caché:** PostgreSQL 16 + PostGIS 3.4, Redis 7 Alpine.
- **Storage:** MinIO en contenedor independiente dentro del mismo `docker-compose.yml` (nunca expuesto directamente al público).
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Leaflet + `leaflet.markercluster` + `vite-plugin-pwa` + `idb` (IndexedDB).
- **Reverse Proxy Producción:** Nginx servirá los estáticos de React+Vite, `/api/*` hacia FastAPI y `/media/*` (solo `GET/HEAD`) hacia MinIO.

## 3. Convenciones de Puertos y Red (NO NEGOCIABLE)
- **Único puerto expuesto públicamente (`0.0.0.0`):** `4130` (Nginx en producción con profile `prod`; Vite `npm run dev` en desarrollo, nunca simultáneos).
- **Servicios exclusivamente en `127.0.0.1`:**
  - `4131`: FastAPI
  - `4132`: PostgreSQL + PostGIS
  - `4133`: Redis
  - `4134`: MinIO S3 API
  - `4135`: MinIO Console
  - Worker ARQ: sin puertos publicados al host.
- Presupuesto total de RAM de contenedores en reposo/carga media: mantenerse bajo ~3 GB para convivir holgadamente en un VPS de 8 GB con 5 GB libres.

## 4. Invariantes de Dominio y Seguridad
- **Sin CAPTCHA / Turnstile:** La protección anti-abuso en `POST /api/public/reports` se basa exclusivamente en rate limiting por IP (`CF-Connecting-IP` / `X-Forwarded-For`) en Redis + Nginx/Cloudflare WAF, validación estricta de magic bytes/tamaño y deduplicación espacial/`pHash`.
- **Escala de urgencia:** SIEMPRE en `[1.0, 5.0]` con salto decimal exacto de `0.2`. Normalizar en backend con `round(clamp(val, 1.0, 5.0) * 5) / 5`.
- **Regla de evolución temporal:** Solo encolar `EVOLUTION_ASSESSMENT` si la foto es visualmente distinta (`hamming > 6`) y han pasado `>= 2 horas` desde `last_ai_eval_at` del incidente. Fotos duplicadas (`hamming <= 6`) nunca consumen tokens IA.
- **RBAC Jurisdiccional:** Toda query de incidentes para roles `REGIONAL` o `LOCAL` DEBE pasar por la dependencia centralizada `apply_jurisdiction_filter`. Jamás confiar en filtros enviados desde el frontend.
- **Mapa Público Dinámico:** Siempre validar `system_settings.public_map_enabled` y acotar la búsqueda espacial a `min(requested_radius_km, public_map_max_radius_km)`. Nunca filtrar notas internas ni datos de operadores en endpoints `/api/public/*`.
- **Seguridad de Imágenes:** Validar magic bytes con Pillow y re-codificar siempre a WebP sin EXIF antes de guardar en MinIO.
- **Seed obligatorio:** Mantener `app/scripts/seed.py` funcionando en los 3 modos exactos: `--mode=deploy`, `--mode=test` y `--mode=stress` (con flag opcional `--trigger-queue=N`).

## 5. Calidad de Código (Evaluada con 15 pts en el jurado)
- Separación estricta de capas: `routes` (HTTP/DTOs) -> `services` (lógica de negocio) -> `db/models` (persistencia).
- Tipado estricto en Python (type hints + Pydantic v2) y TypeScript (`strict: true`, evitar `any`).
- Manejo centralizado de excepciones HTTP con mensajes claros en español.
- Mantener pruebas automatizadas clave (`pytest`) para: normalización de escala 0.2, deduplicación/regla de 2 horas, RBAC jurisdiccional y toggle/radio del mapa público.

## 6. Reglas Técnicas Validadas en PoC (Evitar Errores Conocidos)
- **MinIO Docker & Healthcheck:** Usar `pgsty/minio:latest` (no `minio/minio:latest` ni `quay.io/minio/minio`, que devuelven `pull access denied` / `401 Unauthorized`). Usar healthcheck `curl -sf http://127.0.0.1:9000/minio/health/live || exit 1` (no `mc ready local`).
- **Docker Compose v5 (`worker`) y `.dockerignore`:** `worker` DEBE declarar el mismo bloque `build: { context: ./backend, dockerfile: Dockerfile }` que `fastapi` (de lo contrario Compose v5 intenta un `pull` remoto del tag local en paralelo). Incluir `.dockerignore` en la raíz excluyendo `frontend/node_modules`, `frontend/dist`, `.git`, `.env` y `data/raw`.
- **Alembic + SQLAlchemy 2.0:** `backend/alembic/env.py` DEBE convertir `postgresql+asyncpg://` a `postgresql+psycopg2://` (nunca a `postgresql://` sin driver, que intenta cargar `psycopg` v3 y falla con `psycopg2-binary`).
- **Modelos IA verificados y enrutamiento de Gemini (validado en producción):** Usar `GEMINI_MODEL=gemini-3.5-flash-lite` con `GEMINI_ENDPOINT=aistudio` y `OPENROUTER_MODEL=google/gemini-2.5-flash-lite`. `gemini-2.5-flash` y `gemini-2.5-flash-lite` ya no están disponibles en Google AI Studio para cuentas nuevas (HTTP 404); tampoco usar `gemini-2.0-flash`, `google/gemini-2.0-flash-lite-001` ni `qwen/qwen3.7-flash`. `ai_router.py` enruta según `GEMINI_ENDPOINT`: `aistudio` → `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`; `vertex` → `https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent` (con `role: "user"`); `auto` (valor por defecto del código) envía las claves `AQ.` a Vertex y el resto a AI Studio. **Las claves `AQ.` NO deben usarse con `auto` salvo que la API de Vertex AI esté habilitada en su proyecto de Google (si no, responde 403): con la clave actual se debe fijar `GEMINI_ENDPOINT=aistudio`.** La clave se envía como parámetro `?key=` y `httpx` se mantiene en nivel `WARNING` para no registrarla en logs. Si ambos proveedores fallan, el job ARQ reintenta con backoff (máx. 3 intentos).
- **GeoJSON UBIGEO Perú de alta precisión (`prepare_peru_geo.py`):** **NO usar** `juaneladio/peru-geojson` `*_simple.geojson` (reduce distritos urbanos como Chiclayo `140101`, José Leonardo Ortiz `140105` y La Victoria `140106` a solo 5–6 vértices, generando graves solapamientos en Leaflet y `ST_Contains`). Usar la fuente oficial **HDX / UN OCHA COD-AB Perú** (INEI/IGN): `https://data.humdata.org/api/3/action/package_show?id=cod-ab-per` (`per_admin_boundaries.geojson.zip` o `per_admin_boundaries.shp.zip`) con 25 DEP (`per_admin1.geojson`, `adm1_srcid`), 196 PROV (`per_admin2.geojson`, `adm2_srcid`) y 1,873 DIST (`per_admin3.geojson`, `adm3_srcid` — quitar prefijo `PE` para UBIGEO de 2/4/6 dígitos). Simplificación adaptativa obligatoria: `tolerance=0.0002` (~22m) para DIST (preserva bordes urbanos exactos), `0.0005` para PROV y `0.001` para DEP, con `shapely.ops.unary_union` por UBIGEO y normalización a `MultiPolygon`. En `seed.py --mode=deploy`, soportar `--refresh-geo` (`ON CONFLICT (code) DO UPDATE`) para actualizar geometrías *in-place* sin perder incidentes.
- **Nginx MIME & Gzip (`nginx:1.27-alpine`):** Incluir `include /etc/nginx/mime.types;` + `types { application/manifest+json webmanifest; }` para `manifest.webmanifest`, y habilitar `gzip on;` para `application/json`, `application/geo+json`, `text/css`, `application/javascript` e `image/svg+xml`.
- **ARQ + Redis 5.x:** Cerrar pools siempre con `await pool.aclose()` en lugar del obsoleto `await pool.close()`.

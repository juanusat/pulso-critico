# Diseño Técnico y Arquitectura — Pulso Crítico

## 1. Visión Arquitectónica de Alta Demanda

Pulso Crítico adopta una arquitectura orientada a **ingesta asíncrona**, **deduplicación previa a la IA**, **aislamiento de red** y **caché agresivo en borde (Cloudflare + Nginx)** para soportar ráfagas reales de reportes en un VPS de 8 GB RAM (~5 GB libres) con costo de IA cercano a `$0–$1 USD`.

```text
                                 INTERNET / CLIENTES PWA (Móvil / Desktop)
                                                     │
                                      [Cloudflare Edge: DNS + TLS + WAF]
                                      - Rate Limit por IP + Cache en /media y /api/public/config
                                                     │
                                           HTTPS -> VPS :4130
                                                     ▼
┌─────────────────────────────────────── VPS HOST (Docker pulso_net) ────────────────────────────────────────┐
│                                                                                                            │
│  ┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐  │
│  │  FRONTEND ENTRYPOINT (ÚNICO PUERTO PÚBLICO 0.0.0.0:4130)                                             │  │
│  │  • Prod: Contenedor Nginx (profile: prod) -> SPA React+Vite + PWA                                    │  │
│  │          - /api/*   -> proxy_pass http://fastapi:8000                                                │  │
│  │          - /media/* -> proxy_pass http://minio:9000/pulsocritico-media/ (SOLO GET/HEAD + Cache 24h)   │  │
│  │  • Dev:  Vite dev server local en :4130 con proxy equivalente a 127.0.0.1:4131 y 127.0.0.1:4134      │  │
│  └───────────────────────────┬────────────────────────────────────────────┬─────────────────────────────┘  │
│                              │ /api/*                                     │ /media/* (GET/HEAD)            │
│                              ▼                                            ▼                                │
│  ┌─────────────────────────────────────────────┐            ┌───────────────────────────────┐              │
│  │  FASTAPI BACKEND (127.0.0.1:4131 -> :8000)  │───────────▶│  MINIO (127.0.0.1:4134/4135)  │              │
│  │  • Auth JWT + RBAC Jurisdiccional           │  PutObject │  Bucket: pulsocritico-media    │              │
│  │  • Pillow WebP + pHash + Rate Limit Redis   │            │  (privado en red interna)     │              │
│  │  • Deduplicación PostGIS (35m) + >=2h rule  │            └───────────────▲───────────────┘              │
│  └──────────┬────────────────────────┬─────────┘                            │ GetObject                    │
│             │ SQL / PostGIS          │ Enqueue / Cache                      │                              │
│             ▼                        ▼                                      │                              │
│  ┌───────────────────────┐   ┌─────────────────────────┐    ┌───────────────┴───────────────────────────┐  │
│  │ POSTGIS 16 + 3.4      │   │ REDIS 7 ALPINE          │───▶│ ARQ WORKER (Sin puerto público/host)      │  │
│  │ (127.0.0.1:4132)      │   │ (127.0.0.1:4133)        │    │ • Token-bucket Rate Limiter               │  │
│  │ • Polígonos UBIGEO PE │   │ • Cola jobs IA          │    │ • Router IA:                              │  │
│  │ • Índices GIST        │   │ • Rate Limit Sliding    │    │   1) Google AI Studio (Gemini Free)       │  │
│  │ • Histórico + Settings│   │ • Cache Settings/GeoJSON│    │   2) OpenRouter Fallback (<= $1 budget)   │  │
│  └───────────────────────┘   └─────────────────────────┘    │   3) Mock determinístico (modo stress)    │  │
│                                                             └───────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Mapa de Puertos, Contenedores y Presupuesto de RAM

Todos los servicios se definen en `docker-compose.yml`. El servicio `nginx` utiliza `profiles: ["prod"]` para que en desarrollo no ocupe el puerto `4130`.

| Servicio Compose | Imagen Base | Puerto Host | Puerto Interno | Exposición | `mem_limit` | Rol |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `nginx` *(profile `prod`)* | `nginx:1.27-alpine` | `0.0.0.0:4130` | `80` | **Pública** | `128m` | Estáticos React+Vite, reverse proxy `/api` y `/media` |
| `fastapi` | `python:3.12-slim` | `127.0.0.1:4131` | `8000` | Solo local | `768m` | API REST (Uvicorn 2 workers), ingesta, RBAC, seed |
| `postgis` | `postgis/postgis:16-3.4-alpine` | `127.0.0.1:4132` | `5432` | Solo local | `1024m` | Base de datos relacional + geoespacial |
| `redis` | `redis:7-alpine` | `127.0.0.1:4133` | `6379` | Solo local | `256m` | Cola ARQ, caché, sliding window rate limit |
| `minio` | `pgsty/minio:latest` | `127.0.0.1:4134` / `127.0.0.1:4135` | `9000` / `9001` | Solo local | `512m` | Almacenamiento S3 de evidencias WebP y consola |
| `worker` | Mismo `build` que `fastapi` | *(ninguno)* | *(ninguno)* | Solo `pulso_net` | `512m` | Consumidor ARQ de jobs de visión artificial |

**Total máximo reservado bajo picos:** ~3.2 GB (en operación normal ~1.2–1.5 GB), dejando margen amplio dentro de los ~5 GB libres del VPS.

> **Notas críticas de Docker Compose (validadas en PoC):**
> - **Imagen y healthcheck de MinIO:** Usar `pgsty/minio:latest` (las imágenes oficiales `minio/minio:latest` y `quay.io/minio/minio` devuelven `pull access denied` / `401 Unauthorized`). Para el `healthcheck`, usar `curl -sf http://127.0.0.1:9000/minio/health/live || exit 1` en lugar de `mc ready local`.
> - **Build de `worker` en Docker Compose v5:** El servicio `worker` DEBE declarar el mismo bloque `build: { context: ./backend, dockerfile: Dockerfile }` que `fastapi` (evitar depender solo de `image:` local, ya que Compose v5 intenta hacer un `pull` remoto en paralelo).
> - **`.dockerignore` en la raíz:** Obligatorio excluir `frontend/node_modules`, `frontend/dist`, `.git`, `.env` y `data/raw` para evitar transferencias de contexto de build de >130 MB.

### Flujo de Ejecución Prod vs. Dev (Puerto `4130`)
- **Desarrollo:**
  1. `docker compose up -d postgis redis minio fastapi worker`
  2. `cd frontend && npm run dev` (Vite configurado con `server.port = 4130`, `strictPort = true`, proxy `/api` → `http://127.0.0.1:4131` y `/media` → `http://127.0.0.1:4134/pulsocritico-media`).
- **Producción:**
  1. Construir estáticos (`npm run build` dentro de multi-stage Dockerfile de `nginx` o volumen de build).
  2. `docker compose --profile prod up -d --build` (Nginx toma `0.0.0.0:4130`).

---

## 3. Estructura del Monorepo

```text
pulso-critico/
├── .kiro/
│   ├── specs/pulso-critico/
│   │   ├── requirements.md
│   │   ├── design.md
│   │   └── tasks.md
│   └── steering/
│       └── project-rules.md
├── backend/
│   ├── Dockerfile
│   ├── pyproject.toml
│   ├── alembic.ini
│   ├── alembic/versions/
│   └── app/
│       ├── main.py
│       ├── core/
│       │   ├── config.py          # Pydantic Settings (.env)
│       │   ├── security.py        # JWT, Argon2/Bcrypt
│       │   ├── rate_limit.py      # Redis sliding window por IP
│       │   └── storage.py         # Cliente boto3/minio S3
│       ├── db/
│       │   ├── session.py         # Async SQLAlchemy 2.0
│       │   └── models.py          # Modelos ORM + GeoAlchemy2
│       ├── schemas/               # Pydantic v2 DTOs + validación escala 0.2
│       ├── services/
│       │   ├── image_service.py   # Validación MIME, WebP, pHash, Hamming
│       │   ├── geo_service.py     # ST_Contains UBIGEO, POIs, place_label
│       │   ├── incident_service.py# Deduplicación 35m, regla >=2h, priority_index
│       │   ├── ai_router.py       # Gemini Free -> OpenRouter -> Mock
│       │   └── settings_service.py# Cache Redis + PostgreSQL system_settings
│       ├── api/
│       │   ├── deps.py            # RBAC + scope jurisdiccional
│       │   └── routes/
│       │       ├── auth.py
│       │       ├── public.py
│       │       ├── incidents.py
│       │       ├── jurisdiction.py
│       │       ├── admin.py
│       │       └── health.py
│       ├── workers/
│       │   └── arq_worker.py      # Jobs INITIAL_ASSESSMENT y EVOLUTION_ASSESSMENT
│       └── scripts/
│           ├── seed.py            # CLI --mode=deploy|test|stress
│           └── prepare_peru_geo.py# Normalizador/simplificador de GeoJSON Perú
├── data/
│   ├── peru_ubigeos_simplified.geojson   # Límites políticos Perú (DEP/PROV/DIST)
│   └── peru_critical_pois.json           # Puentes, hospitales, colegios, agua (OSM)
├── frontend/
│   ├── package.json
│   ├── vite.config.ts             # Puerto 4130 + proxy + VitePWA
│   ├── public/icons/              # Iconos PWA 192x192, 512x512, maskable
│   └── src/
│       ├── main.tsx
│       ├── api/client.ts          # Axios/Fetch + refresh token
│       ├── offline/
│       │   ├── db.ts              # IndexedDB queue (idb)
│       │   └── syncManager.ts     # Sincronización automática online
│       ├── components/
│       │   ├── Map/               # Leaflet, MarkerCluster, GeoJSON, PublicRadiusCircle
│       │   ├── Report/            # Captura foto, compresión WebP cliente, ajuste GPS
│       │   ├── Incident/          # Timeline histórico, comparador antes/después, cambio estado
│       │   └── Admin/             # Settings mapa público/radio, CRUD usuarios, métricas cola
│       └── pages/
│           ├── PublicReportPage.tsx
│           ├── PublicMapPage.tsx
│           ├── TrackingPage.tsx
│           ├── LoginPage.tsx
│           ├── DashboardPage.tsx
│           └── AdminPage.tsx
├── nginx/
│   ├── Dockerfile                 # Multi-stage: build frontend + nginx:1.27-alpine
│   └── nginx.conf                 # SPA fallback, /api proxy, /media read-only + headers
├── docker-compose.yml
├── .dockerignore                  # Excluye frontend/node_modules, frontend/dist, .git, .env, data/raw
├── .env.example
└── README.md
```

---

## 4. Esquema de Base de Datos (PostgreSQL 16 + PostGIS)

Todas las geometrías utilizan SRID `4326` (WGS84). Las consultas de distancia en metros utilizan cast a `GEOGRAPHY` (`ST_DWithin(geom::geography, point::geography, meters)`).

> **Nota Alembic + SQLAlchemy 2.0:** En `backend/alembic/env.py`, la URL síncrona para migraciones DEBE convertir `postgresql+asyncpg://` a `postgresql+psycopg2://` (no a `postgresql://` sin driver, ya que SQLAlchemy 2.0 intenta usar `psycopg` v3 por defecto y falla cuando solo está instalado `psycopg2-binary`).

### 4.1. `ubigeos` (Divisiones políticas del Perú)
| Columna | Tipo | Restricciones / Índices | Descripción |
| :--- | :--- | :--- | :--- |
| `code` | `VARCHAR(6)` | `PRIMARY KEY` | `2` dígitos DEP, `4` dígitos PROV, `6` dígitos DIST |
| `level` | `ENUM('DEP','PROV','DIST')` | `NOT NULL`, `INDEX` | Nivel político-administrativo |
| `name` | `VARCHAR(120)` | `NOT NULL` | Nombre oficial |
| `parent_code` | `VARCHAR(6)` | `NULLABLE`, `FK -> ubigeos.code` | Jerarquía territorial |
| `dep_name` | `VARCHAR(80)` | `NOT NULL` | Nombre desnormalizado del departamento |
| `prov_name` | `VARCHAR(80)` | `NULLABLE` | Nombre desnormalizado de la provincia |
| `geom` | `GEOMETRY(MultiPolygon, 4326)` | `NOT NULL`, `GIST INDEX` | Polígono simplificado de forma adaptativa (DIST `0.0002°` ~22m, PROV `0.0005°`, DEP `0.001°`) |

### 4.2. `critical_pois` (Infraestructura y servicios esenciales)
| Columna | Tipo | Restricciones / Índices | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Identificador |
| `name` | `VARCHAR(180)` | `NOT NULL` | Ej. `"Puente Reque"`, `"Hospital Regional Lambayeque"` |
| `category` | `ENUM('HOSPITAL','PUENTE','COLEGIO','AGUA_SANEAMIENTO','ENERGIA','VIA_PRINCIPAL','REFUGIO')` | `NOT NULL`, `INDEX` | Tipo de servicio esencial |
| `impact_weight` | `SMALLINT` | `NOT NULL` (1–25) | Peso para el cálculo de `priority_index` |
| `ubigeo_code` | `VARCHAR(6)` | `FK -> ubigeos.code`, `INDEX` | Distrito al que pertenece |
| `geom` | `GEOMETRY(Point, 4326)` | `NOT NULL`, `GIST INDEX` | Ubicación exacta |

### 4.3. `system_settings` (Configuración dinámica controlada por Admin)
| Columna | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `SMALLINT` | `PRIMARY KEY DEFAULT 1 CHECK (id = 1)` | Registro singleton |
| `public_map_enabled` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Habilita/deshabilita mapa para público sin autenticar |
| `public_map_max_radius_km` | `NUMERIC(4,1)` | `NOT NULL DEFAULT 5.0 CHECK (public_map_max_radius_km BETWEEN 0.5 AND 50.0)` | Radio máximo de consulta pública desde la ubicación del usuario |
| `dedup_radius_m` | `INTEGER` | `NOT NULL DEFAULT 35` | Radio espacial de agrupación de incidentes |
| `evolution_min_hours` | `NUMERIC(4,1)` | `NOT NULL DEFAULT 2.0` | Ventana mínima para reevaluación de evolución IA |
| `updated_by` | `UUID` | `NULLABLE`, `FK -> users.id` | Último administrador que editó |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Marca de actualización |

### 4.4. `users`
| Columna | Tipo | Restricciones / Índices | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Identificador |
| `email` | `VARCHAR(160)` | `UNIQUE NOT NULL` | Correo de acceso |
| `password_hash` | `VARCHAR(255)` | `NOT NULL` | Hash Argon2id |
| `full_name` | `VARCHAR(140)` | `NOT NULL` | Nombre del operador |
| `entity_name` | `VARCHAR(160)` | `NOT NULL` | Ej. `"COER Lambayeque"`, `"Municipalidad Provincial de Chiclayo"` |
| `role` | `ENUM('ADMIN','NACIONAL','REGIONAL','LOCAL')` | `NOT NULL`, `INDEX` | Rol RBAC |
| `ubigeo_scope` | `VARCHAR(6)` | `NULLABLE`, `FK -> ubigeos.code` | `NULL` para ADMIN/NACIONAL; 2 dígitos REGIONAL; 4 o 6 dígitos LOCAL |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Control de vigencia |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de creación |

### 4.5. `incidents`
| Columna | Tipo | Restricciones / Índices | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Identificador |
| `tracking_code` | `VARCHAR(16)` | `UNIQUE NOT NULL`, `INDEX` | Código corto público (ej. `PC-2612-8A4F`) |
| `place_label` | `VARCHAR(255)` | `NOT NULL` | Lugar identificado automáticamente |
| `ubigeo_code` | `VARCHAR(6)` | `NOT NULL`, `FK -> ubigeos.code`, `INDEX` | Distrito exacto (permite filtro rápido `LIKE '14%'` o `LIKE '1401%'`) |
| `geom` | `GEOMETRY(Point, 4326)` | `NOT NULL`, `GIST INDEX` | Coordenada representativa del incidente |
| `infrastructure_type` | `VARCHAR(40)` | `NOT NULL DEFAULT 'pendiente'` | `puente`, `via`, `poste_electrico`, `colegio`, `drenaje`, `edificacion`, `otro` |
| `status` | `ENUM('REPORTADO','VERIFICADO','EN_REPARACION','RESUELTO','DESCARTADO')` | `NOT NULL DEFAULT 'REPORTADO'`, `INDEX` | Estado operativo |
| `current_urgency` | `NUMERIC(2,1)` | `NULLABLE`, `CHECK (current_urgency BETWEEN 1.0 AND 5.0)` | Escala `1.0` a `5.0`, salto `0.2` |
| `trend` | `ENUM('INICIAL','EMPEORANDO','ESTABLE','MEJORANDO')` | `NOT NULL DEFAULT 'INICIAL'` | Tendencia tras evolución temporal |
| `priority_index` | `NUMERIC(6,2)` | `NOT NULL DEFAULT 0`, `INDEX DESC` | Índice determinístico para despacho |
| `confirmations_count` | `INTEGER` | `NOT NULL DEFAULT 1` | Reportes totales agrupados |
| `nearest_poi_name` | `VARCHAR(180)` | `NULLABLE` | Servicio esencial más próximo |
| `nearest_poi_distance_m` | `INTEGER` | `NULLABLE` | Distancia al servicio esencial |
| `last_ai_eval_at` | `TIMESTAMPTZ` | `NULLABLE` | Última evaluación IA (base para regla ≥ 2 horas) |
| `last_ai_evidence_id` | `UUID` | `NULLABLE` | Evidencia usada como línea base para próxima comparación |
| `ai_summary` | `TEXT` | `NULLABLE` | Diagnóstico técnico vigente |
| `recommended_action` | `TEXT` | `NULLABLE` | Acción de mitigación/reparación sugerida |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()`, `INDEX` | Fecha de creación |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Última actualización |

### 4.6. `evidences` (Histórico fotográfico ciudadano y oficial)
| Columna | Tipo | Restricciones / Índices | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Identificador |
| `incident_id` | `UUID` | `NOT NULL`, `FK -> incidents.id ON DELETE CASCADE`, `INDEX` | Incidente padre |
| `source_type` | `ENUM('CITIZEN','OFFICIAL')` | `NOT NULL DEFAULT 'CITIZEN'` | Origen de la foto |
| `official_stage` | `ENUM('VERIFICACION','AVANCE','REPARACION_COMPLETA')` | `NULLABLE` | Solo si `source_type = 'OFFICIAL'` |
| `uploaded_by` | `UUID` | `NULLABLE`, `FK -> users.id` | Operador (si oficial) |
| `minio_key` | `VARCHAR(255)` | `NOT NULL` | Clave en bucket `pulsocritico-media` (ej. `2026/12/{uuid}.webp`) |
| `phash` | `VARCHAR(16)` | `NOT NULL` | Hash perceptual hexadecimal de 64 bits |
| `captured_at` | `TIMESTAMPTZ` | `NOT NULL`, `INDEX` | Timestamp real de captura (preservado en offline sync) |
| `reporter_note` | `VARCHAR(300)` | `NULLABLE` | Comentario opcional del usuario |
| `is_duplicate` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True si Hamming ≤ 6 |
| `ai_triggered` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True si disparó `INITIAL` o `EVOLUTION` |
| `ai_job_type` | `ENUM('INITIAL','EVOLUTION')` | `NULLABLE` | Tipo de evaluación ejecutada |
| `ai_status` | `ENUM('SKIPPED','PENDING','COMPLETED','FAILED')` | `NOT NULL DEFAULT 'SKIPPED'` | Estado de procesamiento |
| `score_assigned` | `NUMERIC(2,1)` | `NULLABLE` | Puntaje asignado (`1.0` a `5.0`, salto `0.2`) |
| `previous_score` | `NUMERIC(2,1)` | `NULLABLE` | Puntaje previo comparado (en evolución) |
| `delta` | `NUMERIC(2,1)` | `NULLABLE` | Diferencia (`score_assigned - previous_score`) |
| `ai_notes` | `TEXT` | `NULLABLE` | Observaciones específicas de esta captura/evolución |
| `model_used` | `VARCHAR(100)` | `NULLABLE` | Ej. `gemini-flash-free`, `openrouter/...`, `mock-v1` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha de ingesta |

### 4.7. `incident_events` (Auditoría del ciclo de vida)
| Columna | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | Identificador |
| `incident_id` | `UUID` | `NOT NULL`, `FK -> incidents.id ON DELETE CASCADE`, `INDEX` | Incidente |
| `actor_user_id` | `UUID` | `NULLABLE`, `FK -> users.id` | Usuario (`NULL` si evento del sistema/IA) |
| `event_type` | `ENUM('CREATED','AI_INITIAL','AI_EVOLUTION','STATUS_CHANGED','OFFICIAL_PHOTO')` | `NOT NULL` | Tipo de hito |
| `from_status` | `VARCHAR(20)` | `NULLABLE` | Estado anterior |
| `to_status` | `VARCHAR(20)` | `NULLABLE` | Estado nuevo |
| `notes` | `TEXT` | `NULLABLE` | Detalle de la acción |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Timestamp |

### 4.8. `geocode_cache`
| Columna | Tipo | Restricciones | Descripción |
| :--- | :--- | :--- | :--- |
| `coord_key` | `VARCHAR(32)` | `PRIMARY KEY` | `f"{round(lat, 4)}_{round(lng, 4)}"` (~11m) |
| `place_label` | `VARCHAR(255)` | `NOT NULL` | Etiqueta resuelta |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Fecha cache |

---

## 5. Lógica Core de Negocio y Algoritmos

### 5.1. Pipeline de Ingesta (`POST /api/public/reports`)
1. **Rate Limit & Protección de Borde:** Validar sliding window en Redis (`5 req/min` por IP real `CF-Connecting-IP` / `X-Forwarded-For`), respaldado por `limit_req_zone` en Nginx y WAF/Rate Limiting en Cloudflare.
2. **Validación & Sanitización de Imagen:**
   - Aceptar únicamente JPEG/PNG/WebP ≤ 2.5 MB; verificar *magic bytes* con Pillow.
   - Re-codificar a WebP (`quality=80`, `max_side=1280px`) eliminando metadatos EXIF.
   - Calcular `phash = str(imagehash.phash(img))` (64 bits).
3. **Resolución Geográfica (PostGIS):**
   - Consultar `ubigeos` con `level = 'DIST'` y `ST_Contains(geom, point)`. Si no hay match → `422`.
   - Consultar `critical_pois` más cercano dentro de `500m` para el impacto y dentro de `80m` para nombrar el lugar (`place_label`).
4. **Agrupación y Reglas de Ahorro IA:**
   - Buscar incidente activo (`status NOT IN ('RESUELTO','DESCARTADO')`) más cercano con `ST_DWithin(geom::geography, point::geography, 35)`.
   - **Rama A (Nuevo incidente):** Guardar objeto en MinIO, insertar `Incident` + `Evidence(ai_status='PENDING', ai_triggered=True, ai_job_type='INITIAL')`, encolar `assess_initial(evidence_id)` en Redis.
   - **Rama B (Duplicado visual, `min_hamming(phash, last_5_evidences) <= 6`):** Guardar referencia o reutilizar clave, insertar `Evidence(is_duplicate=True, ai_triggered=False, ai_status='SKIPPED')`, `confirmations_count += 1`, recalcular `priority_index`. **0 tokens IA.**
   - **Rama C (Foto distinta, `< 2 horas` desde `last_ai_eval_at` o evaluación inicial pendiente):** Subir foto a MinIO, insertar `Evidence(is_duplicate=False, ai_triggered=False, ai_status='SKIPPED')`, `confirmations_count += 1`, recalcular `priority_index`. **0 tokens IA.**
   - **Rama D (Foto distinta, `>= 2 horas` desde `last_ai_eval_at`):** Subir foto a MinIO, insertar `Evidence(is_duplicate=False, ai_triggered=True, ai_job_type='EVOLUTION', ai_status='PENDING')`, `confirmations_count += 1`, encolar `assess_evolution(evidence_id, incident.last_ai_evidence_id)`.
5. **Respuesta Inmediata:** Retornar `202 Accepted` con `{ tracking_code, incident_id, place_label, is_duplicate, ai_scheduled }`.

### 5.2. Normalización de Escala `1.0–5.0` (salto `0.2`) y `priority_index`
```python
from decimal import Decimal

def normalize_urgency(raw_value: float) -> Decimal:
    clamped = max(1.0, min(5.0, float(raw_value)))
    stepped = round(clamped * 5) / 5.0
    return Decimal(f"{stepped:.1f}")  # Garantiza 1.0, 1.2, ..., 5.0
```

**Fórmula determinística del Índice de Prioridad (`0.00` a `150.00+`):**
$$\text{priority\_index} = (\text{urgency\_score} \times 18) + \text{poi\_bonus} + \min(25, \text{confirmations\_count} \times 2.5) + \text{trend\_bonus}$$
- `poi_bonus`: Si existe `critical_poi` a `≤ 150m` → `impact_weight` (hasta 25 pts); entre `150m` y `500m` → `impact_weight * 0.5`; mayor → `0`.
- `trend_bonus`: `EMPEORANDO` → `+15.0`; `ESTABLE` / `INICIAL` → `0.0`; `MEJORANDO` → `-5.0`.

### 5.3. Router de IA (`ai_router.py`)
- **Prompt estricto (`INITIAL` y `EVOLUTION`):** Instruye rol de ingeniero estructural/defensa civil evaluando daños por fenómeno de El Niño, define la rúbrica exacta de la escala `1.0–5.0` (1.0–1.8 daño cosmético/menor, 2.0–2.8 afectación parcial transitable, 3.0–3.8 daño estructural relevante o interrupción parcial de servicio, 4.0–5.0 riesgo inminente de colapso o corte total de servicio crítico) y fuerza salida JSON pura.
- **Orden de proveedores:**
  1. Si `AI_PROVIDER_MODE == "mock"` → `MockVisionProvider` (respuesta instantánea determinística para pruebas de estrés).
  2. **Primario:** Gemini (`GEMINI_API_KEY`, modelo verificado `GEMINI_MODEL=gemini-3.5-flash-lite` (`gemini-2.5-flash` ya no está disponible en AI Studio para cuentas nuevas), controlado por semáforo/token-bucket en Redis de máx. `AI_FREE_RPM` peticiones/minuto) con el destino elegido por `GEMINI_ENDPOINT` (`aistudio` | `vertex` | `auto`, que enruta por prefijo de clave) en `ai_router.py`:
     - Claves estándar `AIza...` generadas en Google AI Studio (`https://aistudio.google.com/apikey`, **recomendadas para el tier gratuito**) → enrutar a `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key=...`.
     - Vertex AI Express (`GEMINI_ENDPOINT=vertex`, o `auto` con una clave `AQ.`; requiere habilitar la API de Vertex AI en el proyecto de Google, si no responde 403) → enrutar a `https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent?key=...` incluyendo explícitamente `"role": "user"` en el payload `contents`.
  3. **Fallback:** OpenRouter (`OPENROUTER_API_KEY`, modelo económico verificado `OPENROUTER_MODEL=google/gemini-2.5-flash-lite` — no usar modelos retirados como `gemini-2.0-flash`, `google/gemini-2.0-flash-lite-001` ni `qwen/qwen3.7-flash`), verificando contador diario en Redis `ai:paid_calls:{YYYY-MM-DD} < AI_MAX_PAID_CALLS_PER_DAY`.
  4. Si ambos fallan temporalmente → el job ARQ reintenta con *backoff* exponencial (máx. 3 intentos) sin perder el reporte ni la evidencia ya persistida.
- **Ciclo de vida Redis / ARQ (`redis>=5.x`):** Al cerrar conexiones de pools ARQ/Redis (en FastAPI `lifespan`, worker o scripts), usar siempre `await pool.aclose()` en lugar del método obsoleto `await pool.close()`.

---

## 6. Contratos de API REST (`/api`)

### 6.1. Públicos (Sin autenticación)
- `GET /api/health` → Estado de FastAPI, PostGIS, Redis y MinIO.
- `GET /api/public/config` → `{ public_map_enabled, public_map_max_radius_km }` (cacheado 15s en Redis y Cloudflare).
- `POST /api/public/reports` (`multipart/form-data`: `photo`, `lat`, `lng`, `captured_at?`, `category_hint?`, `reporter_note?`) → `202 Accepted`.
- `GET /api/public/reports/{tracking_code}` → Estado público del incidente, lugar identificado, severidad, tendencia y estado operativo (`REPORTADO`..`RESUELTO`).
- `GET /api/public/map?lat={lat}&lng={lng}&radius_km={r}` →
  - `403` si `public_map_enabled=false`.
  - `200` FeatureCollection GeoJSON con incidentes dentro de `min(r, public_map_max_radius_km)`, más `effective_radius_km`. Solo campos públicos anonimizados.

### 6.2. Autenticación
- `POST /api/auth/login` → Valida credenciales, emite `access_token` (JWT 30 min) y `refresh_token` (7 días).
- `POST /api/auth/refresh` → Renueva `access_token`.
- `GET /api/auth/me` → Perfil, rol, `entity_name`, `ubigeo_scope` y nombre de jurisdicción.

### 6.3. Operativos (Roles: `LOCAL`, `REGIONAL`, `NACIONAL`, `ADMIN` — con filtro jurisdiccional automático)
- `GET /api/jurisdiction/boundary` → GeoJSON del polígono asignado al usuario (`MultiPolygon` de su Departamento/Provincia/Distrito, o contorno/bbox nacional si `NACIONAL`/`ADMIN`).
- `GET /api/incidents` → Listado paginado y priorizado (`sort=priority_index|urgency|updated_at`, filtros `status`, `infrastructure_type`, `trend`, `min_urgency`, `max_urgency`, `search`, `bbox`).
- `GET /api/incidents/geojson` → FeatureCollection ligera para renderizado rápido en Leaflet + MarkerCluster (acepta `bbox` y filtros).
- `GET /api/incidents/export.csv` → Exportación CSV de incidentes priorizados dentro de la jurisdicción.
- `GET /api/incidents/{id}` → Detalle completo + lista cronológica de `evidences` (con URLs `/media/...`) + `events` de auditoría.
- `PATCH /api/incidents/{id}/status` (`{ status, notes }`) → Actualiza estado operativo y crea evento en auditoría.
- `POST /api/incidents/{id}/official-evidence` (`multipart/form-data`: `photo`, `official_stage`, `notes`, `new_status?`) → Adjunta evidencia oficial (ej. foto de obra reparada) y opcionalmente transiciona estado a `VERIFICADO`, `EN_REPARACION` o `RESUELTO`.

### 6.4. Administración (Exclusivo `ADMIN`)
- `GET /api/admin/settings` / `PATCH /api/admin/settings` → Control de `public_map_enabled`, `public_map_max_radius_km`, `dedup_radius_m`, `evolution_min_hours`.
- `GET /api/admin/users` / `POST /api/admin/users` / `PATCH /api/admin/users/{id}` → Gestión de cuentas y asignación de jurisdicciones UBIGEO.
- `GET /api/admin/ubigeos?level={DEP|PROV|DIST}&q={search}` → Selector rápido de jurisdicciones al crear cuentas.
- `GET /api/admin/metrics` → Métricas en vivo: total incidentes, % duplicados evitados (tokens ahorrados), jobs pendientes en Redis, llamadas IA gratuitas vs fallback hoy.

---

## 7. Configuración de Proxy Nginx (Producción) y Vite (Desarrollo)

### 7.1. Reglas obligatorias en `nginx/nginx.conf` (Puerto interno `80` mapeado a `0.0.0.0:4130`)
- `client_max_body_size 3M;`
- **MIME types PWA:** Incluir `include /etc/nginx/mime.types;` y mapear explícitamente `types { application/manifest+json webmanifest; }` para que `nginx:1.27-alpine` no sirva `manifest.webmanifest` como `application/octet-stream`.
- **Compresión Gzip:** Habilitar `gzip on;`, `gzip_vary on;`, `gzip_min_length 1024;` y `gzip_types application/json application/geo+json text/css application/javascript image/svg+xml;` (reduce respuestas GeoJSON de 6,000 puntos de ~2.3 MB a ~250 KB).
- `real_ip_header CF-Connecting-IP;` (con rangos confiables de Cloudflare o proxy local) y `limit_req_zone` de respaldo.
- Cabeceras de seguridad: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **`location /api/`**: `proxy_pass http://fastapi:8000/api/;`, timeouts controlados (`30s`), preservación de `Host` y `X-Forwarded-For`.
- **`location /media/`**:
  - `limit_except GET HEAD { deny all; }` (bloquea escritura o borrado público a MinIO).
  - `proxy_pass http://minio:9000/pulsocritico-media/;`
  - `proxy_hide_header x-amz-request-id;` y headers internos S3.
  - `add_header Cache-Control "public, max-age=86400, immutable";`
- **`location /`**: `try_files $uri $uri/ /index.html;` (SPA fallback) y `Cache-Control: no-cache` para `sw.js` y `index.html`, caché largo para `/assets/`.

### 7.2. Reglas equivalentes en `frontend/vite.config.ts` (Desarrollo)
- `server: { host: '0.0.0.0', port: 4130, strictPort: true }`
- `proxy`:
  - `'/api'`: `{ target: 'http://127.0.0.1:4131', changeOrigin: true }`
  - `'/media'`: `{ target: 'http://127.0.0.1:4134', changeOrigin: true, rewrite: (p) => p.replace(/^\/media/, '/pulsocritico-media') }`
- Plugin `vite-plugin-pwa` con `registerType: 'autoUpdate'`, precache de shell de la app, y `runtimeCaching` (CacheFirst limitado a 300 tiles) para tiles de OpenStreetMap.

---

## 8. Diseño de Semilla (`seed.py`) en 3 Modos

1. **Datos geográficos base (`data/`):**
   - `peru_ubigeos_simplified.geojson`: División política oficial de Perú de alta precisión proveniente del dataset **HDX / UN OCHA COD-AB Perú** (derivado de INEI/IGN): `https://data.humdata.org/api/3/action/package_show?id=cod-ab-per` (recurso `per_admin_boundaries.geojson.zip` o `per_admin_boundaries.shp.zip`).
     - **Advertencia crítica:** **NO usar** `juaneladio/peru-geojson` `*_simple.geojson`, ya que reduce distritos urbanos densos como Chiclayo (`140101`), José Leonardo Ortiz (`140105`) y La Victoria (`140106`) a solo 5–6 vértices, provocando graves solapamientos de límites en Leaflet y errores de asignación en `ST_Contains`.
     - **Capas y extracción de UBIGEO:** 25 departamentos (`per_admin1.geojson`, campo `adm1_srcid`), 196 provincias (`per_admin2.geojson`, campo `adm2_srcid`) y 1,873 distritos (`per_admin3.geojson`, campo `adm3_srcid` — eliminar el prefijo inicial `PE` para obtener el código UBIGEO oficial de 2/4/6 dígitos).
     - **Procesamiento en `prepare_peru_geo.py`:** Aplicar simplificación adaptativa con Douglas-Peucker — `tolerance=0.0002` (~22m) para `DIST` (preservando bordes urbanos exactos de calles/canales), `0.0005` para `PROV` y `0.001` para `DEP` —, disolviendo geometrías por código UBIGEO con `shapely.ops.unary_union` y normalizando siempre a `MultiPolygon`.
   - `peru_critical_pois.json`: Infraestructura crítica real extraída de OpenStreetMap (Overpass) priorizando costa norte/Lambayeque/Piura/La Libertad/Lima y principales ciudades del país (puentes, hospitales, colegios, plantas de agua).
2. **`--mode=deploy`:**
   - Crea bucket `pulsocritico-media` en MinIO (política lectura solo para la red interna / acceso vía Nginx).
   - Inserta/actualiza `ubigeos`, `critical_pois`, `system_settings` por defecto (`public_map_enabled=True`, `public_map_max_radius_km=5.0`) y usuario `ADMIN` usando `ADMIN_EMAIL` y `ADMIN_PASSWORD` desde `.env`.
   - Soporta el flag `--refresh-geo` (`ON CONFLICT (code) DO UPDATE`) para actualizar las geometrías de `ubigeos` *in-place* sin perder incidentes ni evidencias existentes.
3. **`--mode=test`:**
   - Ejecuta `deploy`.
   - Crea 5 cuentas demo con credenciales documentadas en salida de consola:
     - `nacional@pulsocritico.pe` (`NACIONAL`)
     - `coer.lambayeque@pulsocritico.pe` (`REGIONAL`, `ubigeo_scope='14'`)
     - `coer.piura@pulsocritico.pe` (`REGIONAL`, `ubigeo_scope='20'`)
     - `muni.chiclayo@pulsocritico.pe` (`LOCAL`, `ubigeo_scope='140101'`)
     - `muni.jlo@pulsocritico.pe` (`LOCAL`, `ubigeo_scope='140105'`)
   - Genera ~25 incidentes realistas con 3–5 evidencias WebP (generadas o de muestra subidas a MinIO) espaciadas cada 2.5 a 6 horas, demostrando casos de evolución (`EMPEORANDO`: `2.2 -> 3.0 -> 4.2`, `ESTABLE`: `3.0 -> 3.0`, `MEJORANDO` + cierre oficial `RESUELTO`).
4. **`--mode=stress`:**
   - Ejecuta `test`.
   - Utiliza inserción masiva (`PostgreSQL COPY` o `insert().values()` en lotes de 1,000) para crear `6,000` incidentes + `4,000` evidencias duplicadas (~10,000 reportes totales) distribuidos válidamente dentro de polígonos reales de distritos peruanos en `< 10 segundos`.
   - Acepta `--trigger-queue=N` para encolar `N` jobs reales en Redis y verificar el throughput del Worker ARQ en tiempo real.

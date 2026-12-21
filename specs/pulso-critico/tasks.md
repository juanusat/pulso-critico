# Plan de Implementación — Pulso Crítico (Kirothon 48h)

> **Instrucciones para Kiro:** Ejecutar las tareas en orden secuencial. No omitir criterios de aceptación ni reutilizar código de repositorios previos. Marcar cada checkbox al completar y validar su entregable. Todas las pruebas locales y despliegues deben respetar estrictamente los puertos `4130–4135` y la exposición pública exclusiva del puerto `4130`.

---

## Fase 0: Estructura del Proyecto, Docker y Red Segura (Horas 0–2)

- [x] **0.1 Inicializar monorepo y configuración de entorno**
  - Crear estructura de carpetas `backend/`, `frontend/`, `nginx/`, `data/`, `.env.example`, `.gitignore`, `.dockerignore` y `README.md`.
  - Crear `.dockerignore` en la raíz excluyendo `frontend/node_modules`, `frontend/dist`, `.git`, `.env` y `data/raw` (evita contextos de build de >130 MB).
  - Documentar todas las variables en `.env.example` (PostgreSQL, Redis, MinIO, JWT, Admin seed, `GEMINI_API_KEY` — clave estándar de Google AI Studio `AIza...`, `GEMINI_MODEL=gemini-2.5-flash`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL=google/gemini-2.5-flash-lite`, `AI_PROVIDER_MODE`, `AI_MAX_PAID_CALLS_PER_DAY`, rate limiting).
  - _Requisitos: REQ-10_

- [x] **0.2 Configurar `docker-compose.yml` con red aislada y puertos `4130–4135`**
  - Configurar red interna `pulso_net` y límites de memoria (`mem_limit`) compatibles con VPS de 5 GB libres.
  - Configurar bindings estrictos e imágenes validadas:
    - `nginx` (`profiles: ["prod"]`): `0.0.0.0:4130:80`
    - `fastapi`: `127.0.0.1:4131:8000`
    - `postgis`: `127.0.0.1:4132:5432`
    - `redis`: `127.0.0.1:4133:6379`
    - `minio` (imagen `pgsty/minio:latest`, **NO** `minio/minio` ni `quay.io/minio/minio`): `127.0.0.1:4134:9000` y `127.0.0.1:4135:9001`
    - `worker`: sin puertos publicados; DEBE declarar el mismo bloque `build: { context: ./backend, dockerfile: Dockerfile }` que `fastapi` (en Docker Compose v5 omitirlo provoca intentos de `pull` remoto en paralelo).
  - Agregar `healthcheck` a `postgis`, `redis`, `minio` (usando `curl -sf http://127.0.0.1:9000/minio/health/live || exit 1` en lugar de `mc ready local`) y `fastapi`.
  - _Requisitos: REQ-10_

- [x] **0.3 Crear `nginx/Dockerfile`, `nginx/nginx.conf` y esqueleto FastAPI + Healthcheck**
  - Configurar Nginx multi-stage (build React+Vite + `nginx:1.27-alpine`) con rutas `/`, `/api/`, `/media/` (solo `GET/HEAD` + `Cache-Control`), `client_max_body_size 3M`, `CF-Connecting-IP`, `limit_req_zone` y cabeceras de seguridad.
  - Configurar en `nginx/nginx.conf`: `include /etc/nginx/mime.types;` + `types { application/manifest+json webmanifest; }` (evita servir `manifest.webmanifest` como `application/octet-stream`), y `gzip on;` para `application/json`, `application/geo+json`, `text/css`, `application/javascript`, `image/svg+xml` (reduce GeoJSON de 6,000 puntos de ~2.3 MB a ~250 KB).
  - Crear `backend/Dockerfile`, `pyproject.toml`, `app/main.py` y `GET /api/health` verificando conexión a PostGIS, Redis y MinIO.
  - _Requisitos: REQ-10_

---

## Fase 1: Base de Datos PostGIS, Migraciones y RBAC Jurisdiccional (Horas 2–6)

- [x] **1.1 Implementar modelos SQLAlchemy 2.0 + GeoAlchemy2 y Alembic**
  - Definir tablas `ubigeos`, `critical_pois`, `system_settings`, `users`, `incidents`, `evidences`, `incident_events`, `geocode_cache` con índices `GIST` y `BTREE`, enums y constraints exactos según `design.md`.
  - Configurar `backend/alembic/env.py` convirtiendo `postgresql+asyncpg://` a `postgresql+psycopg2://` (nunca a `postgresql://` sin driver, ya que SQLAlchemy 2.0 busca `psycopg` v3 y falla con `psycopg2-binary`).
  - Generar y aplicar migración inicial de Alembic (`alembic upgrade head`).
  - _Requisitos: REQ-02, REQ-03, REQ-05, REQ-06, REQ-07_

- [x] **1.2 Implementar Autenticación JWT, Hashing Argon2 y Middleware RBAC Jurisdiccional**
  - Crear `app/core/security.py` (hash Argon2id, access token 30m, refresh token 7d).
  - Crear endpoints `/api/auth/login`, `/api/auth/refresh`, `/api/auth/me`.
  - Implementar dependencias FastAPI (`get_current_user`, `require_roles`, `apply_jurisdiction_filter(query, user)`) que apliquen filtrado obligatorio por prefijo de `ubigeo_code` para `REGIONAL` (2 dígitos) y `LOCAL` (4 o 6 dígitos), retornando `403` ante accesos cruzados.
  - Escribir tests unitarios verificando aislamiento estricto entre jurisdicciones (ej. Lambayeque no puede leer Piura ni Chiclayo puede leer JLO).
  - _Requisitos: REQ-05_

- [x] **1.3 Implementar endpoint de límites geográficos de jurisdicción**
  - Implementar `GET /api/jurisdiction/boundary` retornando el GeoJSON del polígono de `ubigeos` correspondiente al `ubigeo_scope` del usuario autenticado (con caché Redis de 1 hora).
  - _Requisitos: REQ-05, REQ-08_

---

## Fase 2: Storage Privado MinIO, Configuración Dinámica Admin y Seed (`deploy`/`test`) (Horas 6–10)

- [x] **2.1 Implementar cliente MinIO y servicio de imágenes (`image_service.py`)**
  - Crear `app/core/storage.py` con inicialización automática del bucket `pulsocritico-media`, subida y descarga interna.
  - Implementar `image_service.py`: validación MIME + magic bytes, re-codificación a WebP (`max_side=1280px`, `quality=80`, strip EXIF), cálculo de `pHash` 64-bit y distancia de Hamming.
  - Verificar que las imágenes subidas por el backend son accesibles vía `/media/{key}` en solo lectura y rechazadas ante `PUT/DELETE`.
  - _Requisitos: REQ-03, REQ-10_

- [x] **2.2 Implementar `system_settings` dinámico y endpoints de Administración**
  - Crear `settings_service.py` con caché en Redis (TTL 60s + invalidación inmediata al actualizar).
  - Implementar `GET /api/public/config`, `GET /api/admin/settings` y `PATCH /api/admin/settings` (control de `public_map_enabled`, `public_map_max_radius_km`, `dedup_radius_m`, `evolution_min_hours`).
  - Implementar CRUD de cuentas de usuario (`GET/POST/PATCH /api/admin/users`) y buscador de UBIGEOs (`GET /api/admin/ubigeos`).
  - _Requisitos: REQ-05, REQ-06_

- [x] **2.3 Preparar dataset geográfico de Perú y crear `seed.py` (modos `deploy` y `test`)**
  - Implementar `app/scripts/prepare_peru_geo.py` descargando/procesando el dataset oficial **HDX / UN OCHA COD-AB Perú** (derivado de INEI/IGN): `https://data.humdata.org/api/3/action/package_show?id=cod-ab-per` (recurso `per_admin_boundaries.geojson.zip` o `per_admin_boundaries.shp.zip`) con 25 DEP (`per_admin1.geojson`, `adm1_srcid`), 196 PROV (`per_admin2.geojson`, `adm2_srcid`) y 1,873 DIST (`per_admin3.geojson`, `adm3_srcid` — remover el prefijo `PE` para obtener el UBIGEO de 2/4/6 dígitos). **NO usar** `juaneladio/peru-geojson` `*_simple.geojson` (reduce distritos urbanos como Chiclayo `140101`, José Leonardo Ortiz `140105` y La Victoria `140106` a 5–6 vértices, causando graves solapamientos en Leaflet y `ST_Contains`).
  - Aplicar en `prepare_peru_geo.py` simplificación adaptativa para generar `data/peru_ubigeos_simplified.geojson`: `tolerance=0.0002` (~22m) para DIST (preservando bordes urbanos exactos de calles/canales), `0.0005` para PROV y `0.001` para DEP, aplicando `shapely.ops.unary_union` por código UBIGEO y normalizando siempre a `MultiPolygon`. Preparar también `data/peru_critical_pois.json` (servicios esenciales reales de OSM).
  - Implementar `app/scripts/seed.py` con `argparse` soportando `--mode=deploy|test|stress`, `--reset` y `--refresh-geo`.
  - Implementar `--mode=deploy` (idempotente: UBIGEOs, POIs, settings por defecto, cuenta `ADMIN` desde `.env`; con `--refresh-geo` ejecutar `ON CONFLICT (code) DO UPDATE` sobre `ubigeos` para actualizar geometrías *in-place* sin perder incidentes).
  - Implementar `--mode=test` (cuentas demo `NACIONAL`, 2 `REGIONAL`, 2 `LOCAL`, + ~25 incidentes con 3–5 evidencias espaciadas ≥ 2h y evolución real en escala `1.0–5.0` salto `0.2`, subiendo imágenes WebP a MinIO).
  - _Requisitos: REQ-02, REQ-09_

---

## Fase 3: Pipeline de Reportes, Identificación de Lugar y Deduplicación (Horas 10–17)

- [x] **3.1 Implementar servicio geográfico (`geo_service.py`)**
  - Implementar `resolve_ubigeo(lat, lng)` usando `ST_Contains` sobre distritos; rechazar con `422` coordenadas fuera de Perú.
  - Implementar `resolve_place_label(lat, lng, ubigeo)` combinando `critical_pois` en `80m`, `geocode_cache` (4 decimales) y fallback estructurado con Distrito/Provincia/Departamento.
  - Implementar cálculo de servicio crítico más cercano dentro de `500m` para el `priority_index`.
  - _Requisitos: REQ-02_

- [x] **3.2 Implementar servicio de incidentes (`incident_service.py`) y endpoints públicos**
  - Implementar lógica completa de 4 ramas en `POST /api/public/reports`:
    - Búsqueda `ST_DWithin(..., dedup_radius_m)` sobre incidentes activos.
    - Rama A: nuevo incidente + job `INITIAL_ASSESSMENT`.
    - Rama B: `hamming <= 6` → duplicado (`0` tokens IA).
    - Rama C: foto distinta pero `< 2h` desde `last_ai_eval_at` → guardar en histórico sin IA.
    - Rama D: foto distinta y `>= 2h` desde `last_ai_eval_at` → guardar en histórico + job `EVOLUTION_ASSESSMENT`.
  - Implementar normalización matemática de escala `1.0–5.0` paso `0.2` y cálculo determinístico de `priority_index`.
  - Implementar `GET /api/public/reports/{tracking_code}` y `GET /api/public/map` aplicando `public_map_enabled` y `min(radius_km, public_map_max_radius_km)`.
  - Integrar rate limiting sliding window en Redis por IP (`CF-Connecting-IP` / `X-Forwarded-For`) en `POST /api/public/reports`.
  - Escribir tests de integración cubriendo las 4 ramas (A, B, C, D) y la regla de radio máximo público.
  - _Requisitos: REQ-02, REQ-03, REQ-04, REQ-06_

---

## Fase 4: Worker ARQ, Router de IA Multimodal y Evolución Temporal (Horas 17–23)

- [x] **4.1 Implementar Router de IA (`ai_router.py`) con Gemini Free + OpenRouter Fallback + Mock**
  - Definir esquemas Pydantic v2 estrictos (`InitialAssessmentResult`, `EvolutionAssessmentResult`) con validador de escala `1.0–5.0` salto `0.2`.
  - Implementar proveedor primario Gemini (`GEMINI_MODEL=gemini-2.5-flash`) leyendo imágenes WebP en base64, con auto-enrutamiento por prefijo de `GEMINI_API_KEY`: claves estándar `AIza...` (Google AI Studio, recomendadas para tier gratuito) → `generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key=...`; claves `AQ.` (`GEMINI_API_KEY.startswith("AQ.")`) → Vertex AI Express (`aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent?key=...` con `role: "user"`).
  - Implementar fallback automático hacia OpenRouter (`OPENROUTER_MODEL=google/gemini-2.5-flash-lite`, formato OpenAI Vision compatible; no usar modelos retirados) con contador diario en Redis (`AI_MAX_PAID_CALLS_PER_DAY`) para proteger el presupuesto de `$1 USD`.
  - Implementar `MockVisionProvider` determinístico para pruebas de estrés.
  - _Requisitos: REQ-04_

- [x] **4.2 Implementar Worker ARQ (`arq_worker.py`) y rate limiter hacia IA**
  - Implementar token-bucket en Redis para respetar `AI_FREE_RPM` sin saturar la API gratuita.
  - Cerrar siempre pools ARQ/Redis (`redis>=5.x`) con `await pool.aclose()` en lugar del método obsoleto `await pool.close()`.
  - Implementar tareas `assess_initial(evidence_id)` y `assess_evolution(new_evidence_id, prev_evidence_id)`: descargar imágenes desde MinIO, invocar `ai_router`, normalizar puntaje, actualizar `incidents` (`current_urgency`, `trend`, `last_ai_eval_at`, `last_ai_evidence_id`, `priority_index`), actualizar `evidences` y registrar evento en `incident_events`.
  - _Requisitos: REQ-03, REQ-04_

- [x] **4.3 Implementar endpoints operativos de incidentes, ciclo de vida y evidencias oficiales**
  - Implementar `GET /api/incidents`, `GET /api/incidents/geojson` (con filtro `bbox`), `GET /api/incidents/export.csv` y `GET /api/incidents/{id}`.
  - Implementar `PATCH /api/incidents/{id}/status` (`REPORTADO` → `VERIFICADO` → `EN_REPARACION` → `RESUELTO` / `DESCARTADO`) con registro en `incident_events`.
  - Implementar `POST /api/incidents/{id}/official-evidence` permitiendo adjuntar fotos oficiales (`VERIFICACION`, `AVANCE`, `REPARACION_COMPLETA`) y cierre de incidente.
  - Implementar `GET /api/admin/metrics` con métricas de cola Redis, deduplicación y consumo de IA.
  - _Requisitos: REQ-05, REQ-07, REQ-08_

---

## Fase 5: Frontend React+Vite, PWA Offline-First y Portal Ciudadano (Horas 23–31)

- [x] **5.1 Inicializar Frontend React + TypeScript + Tailwind + Vite (`:4130`) + PWA**
  - Configurar `vite.config.ts` en puerto `4130` con proxies `/api` y `/media`.
  - Configurar `vite-plugin-pwa` con manifest completo, iconos instalables, Service Worker y caché acotado para tiles de OpenStreetMap.
  - Crear capa API (`src/api/client.ts`) con manejo de JWT y estado de conexión (`useOnlineStatus`).
  - _Requisitos: REQ-01, REQ-10_

- [x] **5.2 Implementar Cola Offline en IndexedDB y Formulario de Reporte Ciudadano**
  - Implementar `src/offline/db.ts` y `syncManager.ts` para guardar reportes cuando no hay internet y sincronizarlos automáticamente al reconectar.
  - Implementar compresión de imagen a WebP en cliente (`canvas.toBlob('image/webp', 0.8)`).
  - Construir `PublicReportPage.tsx`: cámara/galería, GPS automático + ajuste fino en mini-mapa Leaflet, indicador de cola pendiente y vista de `tracking_code`.
  - Construir `TrackingPage.tsx` para consultar el estado y diagnóstico de un reporte mediante `tracking_code`.
  - _Requisitos: REQ-01, REQ-02_

- [x] **5.3 Construir Mapa Público Condicional (`PublicMapPage.tsx`)**
  - Consultar `GET /api/public/config` al cargar la app.
  - Si `public_map_enabled === false`, ocultar enlace y mostrar aviso limpio redirigiendo al formulario de reporte.
  - Si `public_map_enabled === true`, solicitar ubicación del usuario, renderizar círculo visual del radio máximo (`public_map_max_radius_km`), cargar incidentes dentro del radio con Leaflet + MarkerCluster y mostrar tarjetas públicas anonimizadas.
  - _Requisitos: REQ-06, REQ-08_

---

## Fase 6: Dashboard Operativo de Entidades (Leaflet + GeoJSON + Histórico) (Horas 31–38)

- [x] **6.1 Construir Login y Dashboard Principal con Mapa Leaflet + MarkerCluster + GeoJSON**
  - Implementar `LoginPage.tsx` y rutas protegidas según rol (`ADMIN`, `NACIONAL`, `REGIONAL`, `LOCAL`).
  - Renderizar mapa principal con OpenStreetMap, capa GeoJSON del polígono de jurisdicción del usuario (`GET /api/jurisdiction/boundary`) y `leaflet.markercluster` coloreado por `urgency_score` (1.0–5.0) con indicador de tendencia.
  - Construir lista lateral priorizada por `priority_index`, barra de filtros combinables y botón de descarga CSV.
  - _Requisitos: REQ-05, REQ-08_

- [x] **6.2 Construir Drawer/Vista de Detalle con Histórico Visual y Ciclo de Vida**
  - Mostrar lugar identificado, UBIGEO, servicio crítico cercano, puntaje `1.0–5.0`, tendencia y recomendación técnica.
  - Construir línea de tiempo cronológica de evidencias ciudadanas y oficiales (distinguiendo duplicados, capturas sin IA <2h, evaluaciones iniciales y evaluaciones de evolución con `delta`).
  - Agregar comparador visual lado a lado ("Antes vs. Después") entre dos capturas del histórico.
  - Integrar formulario de cambio de estado operativo y carga de fotografía oficial (incluyendo cierre con foto de obra reparada).
  - _Requisitos: REQ-03, REQ-04, REQ-07, REQ-08_

---

## Fase 7: Panel Admin, Modo `stress` y Hardening de Alta Demanda (Horas 38–42)

- [x] **7.1 Construir Panel de Administración (`AdminPage.tsx`)**
  - Sección **Configuración de Mapa Público:** switch de `public_map_enabled`, slider/input numérico de `public_map_max_radius_km` (0.5 a 50 km), parámetros de deduplicación/evolución y guardado inmediato.
  - Sección **Gestión de Cuentas y Jurisdicciones:** tabla de usuarios, modal de creación/edición con selector de rol y buscador de UBIGEO (Departamento/Provincia/Distrito).
  - Sección **Observabilidad en Vivo:** tarjetas con total de incidentes, % de duplicados bloqueados (ahorro de tokens IA), tamaño de cola Redis y consumo diario de Gemini vs OpenRouter.
  - _Requisitos: REQ-05, REQ-06_

- [x] **7.2 Completar modo `--mode=stress` en `seed.py` y probar resiliencia**
  - Implementar inserción masiva de `6,000` incidentes + `4,000` evidencias duplicadas distribuidas en distritos reales de Perú en `< 10s`.
  - Implementar flag `--trigger-queue=N` para disparar jobs reales al Worker ARQ.
  - Verificar en navegador fluidez de Leaflet MarkerCluster con 6,000 puntos y tiempo de respuesta `< 300ms` en queries PostGIS con índices `GIST`.
  - _Requisitos: REQ-09, REQ-10_

---

## Fase 7B: Pulido Estético, Identidad Visual por Rol y UX Moderna

- [x] **7.3 Instalar librerías de diseño, tipografía y paleta moderna (`lucide-react`, `sonner`, `recharts`)**
  - Instalar en `frontend/`: `lucide-react` (iconografía vectorial en toda la UI), `sonner` (notificaciones toast modernas con `<Toaster richColors position="top-right" />`) y `recharts` (gráficos de evolución y observabilidad).
  - Cargar `Plus Jakarta Sans` (títulos/display) e `Inter` (cuerpo) en `frontend/index.html`, cambiar `theme-color` a `#0d9488`, y aplicar fondo claro suave (`#f8fafc`) en `index.css`.
  - Migrar `Layout.tsx` y `PanelLayout.tsx` de header oscuro corporativo (`bg-slate-900`) a un **header claro translúcido** (`bg-white/90 backdrop-blur-md border-b border-slate-200/80`) con acentos **teal (`#0d9488`) y sky (`#0284c7`)**, pill de estado **En línea / Sin conexión** con icono y botón visible **"Instalar app"** cuando el navegador dispare `beforeinstallprompt`.
  - Revisar toda la interfaz para aplicar **ortografía en español** (mayúsculas solo en inicio de oración, nombres propios y siglas como `IA`, `UBIGEO`, `GPS`, `PWA`, `CSV`, `COER`, `INDECI`, `ADMIN`).
  - _Requisitos: REQ-01, REQ-08_

- [x] **7.4 Renovar estética del Portal Ciudadano (`PublicReportPage.tsx`, `TrackingPage.tsx`, `PublicMapPage.tsx`)**
  - Agregar un **Hero banner con degradado** (`from-teal-600 via-sky-600 to-indigo-600`, `rounded-3xl`, sombra suave) con badge descriptivo y navegación clara por píldoras (con iconos de `lucide-react`).
  - Reorganizar `PublicReportPage.tsx` en **2 columnas en desktop** (`grid-cols-1 lg:grid-cols-12`: 7 columnas para fotografía, chips y comentario; 5 columnas para mapa Leaflet + GPS) dentro de tarjetas `rounded-3xl`.
  - Reemplazar el selector plano de categoría por **chips visuales con icono** (Puente, Vía o carretera, Poste eléctrico, Colegio, Agua o drenaje, Edificación) con estado activo `bg-teal-600 text-white`.
  - Estilizar la zona de carga fotográfica con borde punteado suave (`border-teal-200 bg-teal-50/40`), botones **"Tomar foto"** (cámara) y **"Elegir archivo"** (galería) con iconos, y **eliminar cualquier texto que avise al usuario que la imagen se va a comprimir u optimizar** (la compresión WebP ocurre de forma transparente).
  - Reemplazar alertas inline estáticas por toasts de `sonner` (con `id` fijo para GPS evitando acumulación de notificaciones).
  - _Requisitos: REQ-01, REQ-02, REQ-06_

- [x] **7.5 Renovar estética de Login (`LoginPage.tsx`) y Panel Operativo diferenciado por rol (`DashboardPage.tsx`, `IncidentDrawer.tsx`, `IncidentList.tsx`)**
  - En `LoginPage.tsx`: diseñar tarjeta `rounded-3xl` con cabecera degradada (`from-teal-600 to-sky-600`) e icono `KeyRound`, y botones con acento teal en lugar de negro plano.
  - En `DashboardPage.tsx` / `PanelLayout.tsx`: agregar un **banner cromático distintivo según el rol** autenticado (`LOCAL`: `from-emerald-600 to-teal-600` con icono `Building2`; `REGIONAL`: `from-indigo-600 to-violet-600` con `MapPinned`; `NACIONAL`: `from-sky-600 to-blue-700` con `Globe2`; `ADMIN`: `from-amber-500 to-orange-600` con `Shield`) mostrando entidad, jurisdicción y código UBIGEO.
  - Agregar **4 tarjetas KPI** encima del mapa/lista: Incidentes en jurisdicción, Críticos (`≥ 4.0`, borde `rose-200`), Empeorando (`≥ 2 h`, borde `amber-200`) y Resueltos (borde `emerald-200`), más leyenda de colores de urgencia debajo del mapa.
  - Estilizar `IncidentDrawer.tsx` con cabecera degradada suave, 4 métricas en tarjetas con tintes (`rose-50`, `amber-50`, `sky-50`, `teal-50`), bloque destacado de **Diagnóstico técnico IA** con icono `Sparkles`, **curva de evolución de urgencia (`1.0–5.0`) con `recharts` (`LineChart`)** cuando haya `> 1` evaluación, y tarjetas visuales de evidencias diferenciando `OFICIAL`, `IA INITIAL/EVOLUTION`, `DUPLICADO (0 tokens)` e histórico `< 2h`.
  - _Requisitos: REQ-04, REQ-05, REQ-07, REQ-08_

- [x] **7.6 Renovar estética del Panel Admin (`AdminPage.tsx`, `SettingsSection.tsx`, `MetricsSection.tsx`, `UsersSection.tsx`)**
  - En `AdminPage.tsx`: agregar banner degradado cálido (`from-amber-500 via-orange-500 to-rose-500`, `rounded-3xl`) integrando las pestañas en píldoras con iconos (`Map`, `Activity`, `Users`) y botón de refrescar.
  - En `SettingsSection.tsx`: asegurar que el toggle de `public_map_enabled` use `shrink-0 relative inline-flex items-center w-12 h-7 rounded-full p-0.5` con círculo `w-6 h-6` y `translate-x-5` (sin desbordarse en móvil), y redactar descripciones limpias en español sin rutas técnicas entre backticks.
  - En `MetricsSection.tsx`: incorporar tarjetas KPI con tintes suaves (`emerald-50`, `sky-50`, `amber-50`) y un **gráfico de barras con `recharts` (`BarChart`)** comparando Incidentes, Evidencias y Duplicados evitados (0 IA).
  - En `UsersSection.tsx`: envolver formulario y tabla en tarjeta `rounded-3xl` con badges de estado (`Activa` / `Inactiva`) en píldoras verde/rosa.
  - _Requisitos: REQ-05, REQ-06_

- [x] **7.7 Verificar pruebas existentes y compilación tras pulido visual**
  - Ejecutar `cd frontend && npm run typecheck && npm test && npm run build` asegurando 0 errores de TypeScript y 100% de tests pasando tras las mejoras visuales.
  - _Requisitos: REQ-01 a REQ-10_

---

## Fase 8: Despliegue en Producción VPS + Cloudflare y Validación E2E (Horas 42–46)

- [x] **8.1 Validar compilación y despliegue en producción sobre puerto `4130`**
  - Detener Vite dev y levantar `docker compose --profile prod up -d --build`.
  - Verificar `ss -tulpn` en el VPS: únicamente `0.0.0.0:4130` expuesto públicamente; `4131–4135` ligados solo a `127.0.0.1`.
  - Ejecutar `docker compose exec fastapi python -m app.scripts.seed --mode=test` para dejar entorno listo para verificación.
  - _Requisitos: REQ-09, REQ-10_

- [ ] **8.2 Configurar Cloudflare y pruebas End-to-End**
  - Apuntar subdominio en Cloudflare hacia el VPS (puerto `4130` vía Cloudflare Tunnel o Origin Rule/Proxy), activar SSL estricto, regla WAF/Rate Limit en `/api/public/reports` y reglas de caché en `/media/*`.
  - Validar flujo completo en celular real: instalar PWA, reportar sin internet (modo avión), reconectar y ver sincronización automática, verificar evaluación IA, probar duplicado (0 tokens), probar cambio de `public_map_enabled` y radio máximo desde Admin, y cerrar un incidente con foto oficial de reparación.
  - _Requisitos: REQ-01 a REQ-10_
  - **Estado (despliegue en `https://pulsocritico.quartzary.com`, VPS `square`):**
    - Hecho: túnel de Cloudflare hacia `127.0.0.1:4130`; HTTPS con TLS 1.3 y HTTP/2; `/media/*` en solo lectura (PUT, POST y DELETE devuelven 403) con caché de Cloudflare en HIT; límite de reportes por IP comprobado de punta a punta (429 tras ~15 solicitudes seguidas).
    - Hecho (navegador automatizado sobre el sitio público): PWA sin errores de instalabilidad (salvo `in-incognito`), reporte sin conexión con sincronización automática al reconectar conservando la fecha de captura, evaluación de IA con Gemini, duplicado (0 tokens), cambio de `public_map_enabled` y del radio máximo desde Admin, y cierre de un incidente con foto oficial.
    - Pendiente (manual, requiere el panel de Cloudflare o un teléfono): regla de caché que excluya `/sw.js` (hoy Cloudflare lo sirve con `max-age=14400`); regla de WAF o rate limit propia de Cloudflare en `/api/public/reports`; instalar la PWA y repetir el flujo en un celular real con modo avión.

---

## Fase 9: Cierre, Documentación y Preparación de Demo de 10 Minutos (Horas 46–48)

- [ ] **9.1 Documentar repositorio Git público y transparencia de fuentes**
  - Completar `README.md` con arquitectura, instrucciones de levantamiento dev/prod, uso de `seed.py` (`deploy`/`test`/`stress`), diagrama de puertos `4130–4135`, declaración explícita de fuentes externas (OpenStreetMap, límites UBIGEO Perú, Google AI Studio, OpenRouter, Cloudflare) y descargo de prototipo demostrativo según bases de la Kirothon.
  - Auditar que no exista ningún secreto ni `.env` real en el historial Git.
  - _Requisitos: Bases Kirothon 7.4, 7.5, 11_

- [ ] **9.2 Ensayar guion de demostración en vivo (10 min exposición + 10 min Q&A)**
  - Preparar 3 fotos reales de prueba para subir en vivo desde celular (1 inicial, 1 duplicada para mostrar ahorro de tokens, 1 evolución simulando +2h o mostrando incidente histórico en `--mode=test`).
  - Preparar cambio en vivo del switch de mapa público/radio desde `ADMIN`, cambio de vista entre cuenta `LOCAL` y `REGIONAL` (evidenciando aislamiento territorial) y demostración de rendimiento en `--mode=stress`.
  - _Requisitos: Bases Kirothon 7.7, 8.1, 8.2_

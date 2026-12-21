# Guía de Ejecución por Prompts — Pulso Crítico (Kirothon 48h)

> **Instrucciones de uso:** Coloca previamente tus archivos de especificación (`requirements.md`, `design.md`, `tasks.md`) en `.kiro/specs/pulso-critico/` y tus reglas globales en `.kiro/steering/project-rules.md`. Ejecuta cada prompt en orden secuencial y valida los entregables antes de pasar al siguiente.

---

## Prompt 1: Arquitectura Base, Docker y Red Segura (Fase 0)

```text
Lee `.kiro/steering/project-rules.md` y el spec en `.kiro/specs/pulso-critico/`. Inicia la implementación ejecutando desde cero la **Fase 0**: crea la estructura del monorepo, `.dockerignore`, `.env.example`, `docker-compose.yml` y la configuración de Nginx (`nginx/Dockerfile` y `nginx/nginx.conf`).

Asegúrate estrictamente de:
1. Exponer al público únicamente `0.0.0.0:4130` (Nginx con profile `prod`), ligando `fastapi` (`4131`), `postgis` (`4132`), `redis` (`4133`) y `minio` (`4134/4135`) exclusivamente a `127.0.0.1`.
2. Usar `pgsty/minio:latest` con healthcheck HTTP `curl -sf http://127.0.0.1:9000/minio/health/live || exit 1`, declarar el bloque `build` explícito tanto en `fastapi` como en `worker`, y configurar Gzip + MIME `application/manifest+json` en Nginx.
3. Crear el esqueleto FastAPI con `GET /api/health` verificando conectividad real a PostGIS, Redis y MinIO.

Al terminar, valida los archivos generados y marca las tareas completadas en `tasks.md`.
```

---

## Prompt 2: Base de Datos PostGIS, Migraciones y RBAC Jurisdiccional (Fase 1)

```text
Continúa con la **Fase 1** del spec en `.kiro/specs/pulso-critico/`. Implementa:
1. Los modelos SQLAlchemy 2.0 + GeoAlchemy2 (`ubigeos`, `critical_pois`, `system_settings`, `users`, `incidents`, `evidences`, `incident_events`, `geocode_cache`) con índices `GIST` y `BTREE`, asegurando que `backend/alembic/env.py` convierta `postgresql+asyncpg://` a `postgresql+psycopg2://`. Genera y aplica la migración inicial.
2. La autenticación JWT (hash Argon2id, access token 30m, refresh token 7d) y el middleware centralizado de restricción jurisdiccional por prefijo de `ubigeo_code` (`REGIONAL` 2 dígitos, `LOCAL` 4/6 dígitos).
3. El endpoint `GET /api/jurisdiction/boundary` con caché en Redis.
4. Pruebas automatizadas con `pytest` que validen el aislamiento estricto entre jurisdicciones (por ejemplo, que una cuenta de Lambayeque `14` no pueda consultar ni modificar incidentes de Piura `20`).

Marca los checkboxes correspondientes en `tasks.md` al finalizar.
```

---

## Prompt 3: Storage MinIO, Configuración Dinámica y Dataset Perú (Fase 2)

```text
Ejecuta la **Fase 2** del spec:
1. Implementa `app/core/storage.py` (inicialización del bucket privado `pulsocritico-media`) y `app/services/image_service.py` (validación MIME y *magic bytes* con Pillow, re-codificación a WebP `max_side=1280px` sin metadatos EXIF y cálculo de `pHash` de 64 bits).
2. Implementa `app/services/settings_service.py` con caché en Redis e invalidación inmediata, junto con los endpoints `GET /api/public/config`, `GET/PATCH /api/admin/settings` (`public_map_enabled`, `public_map_max_radius_km`), CRUD de usuarios (`GET/POST/PATCH /api/admin/users`) y buscador de UBIGEOs (`GET /api/admin/ubigeos`).
3. Crea `app/scripts/prepare_peru_geo.py` procesando la división política oficial de Perú (HDX / UN OCHA COD-AB Perú `per_admin1/2/3`, removiendo prefijo `PE` y aplicando simplificación adaptativa Douglas-Peucker `0.0002` en distritos) y `app/scripts/seed.py` soportando `--mode=deploy` (con `--refresh-geo`) y `--mode=test` (creando cuentas demo y ~25 incidentes con historiales evolutivos multi-hora e imágenes WebP reales en MinIO).

Actualiza `tasks.md` al completar y verificar la ejecución de ambos modos de semilla.
```

---

## Prompt 4: Pipeline de Ingesta, Deduplicación 35m, Router IA y SSE (Fases 3 y 4)

```text
Implementa las **Fases 3 y 4** del spec:
1. En `geo_service.py` e `incident_service.py`, construye `POST /api/public/reports` con rate limiting por IP (`CF-Connecting-IP` / `X-Forwarded-For`) en Redis y las 4 ramas exactas:
   - Rama A: Nuevo incidente + job `INITIAL_ASSESSMENT`.
   - Rama B: Duplicado visual (`hamming <= 6`) -> incrementa confirmaciones con 0 tokens IA.
   - Rama C: Foto distinta `< 2h` desde `last_ai_eval_at` -> guarda en histórico sin IA.
   - Rama D: Foto distinta `>= 2h` desde `last_ai_eval_at` -> guarda en histórico + encola `EVOLUTION_ASSESSMENT`.
2. Implementa la normalización determinística de urgencia en escala `1.0–5.0` paso `0.2`, el cálculo de `priority_index` considerando proximidad a `critical_pois` (corredores vitales), y los endpoints `GET /api/public/reports/{tracking_code}` y `GET /api/public/map` (aplicando `public_map_enabled` y `public_map_max_radius_km`).
3. En `ai_router.py` y `arq_worker.py`, implementa el prompt de triaje estructural rápido (incluyendo semáforo operativo ATC-20: `TRANSITABLE`, `RESTRINGIDO`, `CIERRE_TOTAL` y recursos estimados), auto-enrutamiento de `GEMINI_API_KEY` (`AIza...` a Google AI Studio vs `AQ.` a Vertex AI Express) con `gemini-2.5-flash`, fallback a OpenRouter (`google/gemini-2.5-flash-lite`) con tope diario en Redis, y `MockVisionProvider`. Cierra siempre pools Redis/ARQ con `await pool.aclose()`.
4. Implementa los endpoints operativos (`/api/incidents`, `/geojson`, `/export.csv`, `PATCH /status`, `POST /official-evidence`), el stream en tiempo real `GET /api/incidents/stream` (SSE vía Redis Pub/Sub) y tests de integración para las 4 ramas.

Marca las tareas completadas en `tasks.md`.
```

---

## Prompt 5: Frontend PWA Offline-First y Portal Ciudadano (Fase 5)

```text
Implementa la **Fase 5** en `frontend/` (React + TypeScript + Tailwind CSS + Vite en puerto `4130` con proxies `/api` y `/media`):
1. Configura `vite-plugin-pwa` con `manifest.webmanifest` instalable, iconos PWA, Service Worker con caché acotado para tiles OpenStreetMap y cola offline FIFO en IndexedDB (`idb`) con compresión WebP en cliente (`< 150 KB`).
2. Construye `PublicReportPage.tsx`: captura desde cámara/galería, geolocalización GPS con ajuste manual en mini-mapa Leaflet, bandeja local de reportes pendientes offline y un botón rápido de "Validación Comunitaria" cuando se detecte un incidente activo a menos de 50 metros.
3. Construye `TrackingPage.tsx` para consultar el estado y dictamen técnico mediante `tracking_code`.
4. Construye `PublicMapPage.tsx` consultando `GET /api/public/config`: si `public_map_enabled` es falso, oculta el mapa y redirige al reporte; si es verdadero, solicita ubicación, dibuja el círculo visual del radio máximo (`public_map_max_radius_km`) y muestra incidentes anonimizados con `leaflet.markercluster`.

Actualiza `tasks.md` al finalizar.
```

---

## Prompt 6: Dashboard Operativo Interactivo, Comparador Deslizante y Admin (Fases 6 y 7)

```text
Implementa las **Fases 6 y 7** del spec:
1. En `DashboardPage.tsx`, integra Leaflet con `leaflet.markercluster`, capa de mapa de calor (`leaflet.heat`) toggleable, capa GeoJSON del polígono jurisdiccional del usuario (`GET /api/jurisdiction/boundary`), actualización automática en vivo mediante `EventSource` (`/api/incidents/stream`), cola lateral priorizada por `priority_index`, filtros combinables y exportación CSV.
2. En el panel de detalle del incidente, muestra la ficha técnica de habitabilidad (`TRANSITABLE / RESTRINGIDO / CIERRE_TOTAL`), corredores críticos afectados, línea de tiempo cronológica de evidencias, un **comparador visual deslizante (Before/After slider)** entre capturas de evolución, formulario de cambio de estado con carga de foto oficial de reparación y vista imprimible de acta de inspección.
3. Construye `AdminPage.tsx` con: switch en vivo de `public_map_enabled`, control de `public_map_max_radius_km` (`0.5–50 km`), gestión de usuarios con buscador de UBIGEOs y métricas en vivo de ahorro de tokens IA.
4. Completa `--mode=stress` en `app/scripts/seed.py` para insertar `6,000` incidentes + `4,000` duplicados en polígonos reales de Perú en `< 10s` junto con el flag `--trigger-queue=N`.

Marca las tareas en `tasks.md` al completar.
```

---

## Prompt 7: Cierre, Hardening de Producción y Documentación (Fases 8 y 9)

```text
Ejecuta las **Fases 8 y 9** finales:
1. Verifica el build multi-stage de producción en `docker-compose.yml` (`docker compose --profile prod build`) asegurando que no haya errores de TypeScript, Vite o Python, que ningún secreto esté hardcodeado y que `seed.py` funcione en sus 3 modos (`deploy`, `test`, `stress`).
2. Completa `README.md` documentando: arquitectura del sistema, tabla de puertos `4130–4135`, guía de despliegue en desarrollo y producción, uso de `seed.py`, declaración transparente de fuentes de datos y APIs externas (OpenStreetMap, HDX/OCHA COD-AB Perú, Google AI Studio, OpenRouter, Cloudflare) y el aviso de prototipo demostrativo exigido por las bases de la Kirothon.
3. Revisa que `tasks.md` tenga todos los puntos verificados y lista los comandos exactos para levantar el entorno y ensayar la demo de 10 minutos.
```
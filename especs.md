# Especificación Técnica Integral — VíaResiliente (Kirothon: Enfoque 4 - Infraestructura)

## 1. Visión del Producto
**VíaResiliente** es una PWA *offline-first* y centro de comando geoespacial para la evaluación rápida de daños en infraestructura crítica, análisis de evolución temporal mediante IA multimodal y priorización táctica de reparaciones frente al fenómeno de El Niño en Perú.

> **Aviso:** Prototipo demostrativo desarrollado desde cero durante las 48 horas de la Kirothon. No constituye una herramienta certificada para decisiones operativas reales.

---

## 2. Arquitectura y Stack Tecnológico (VPS 8 GB RAM / ~5 GB Libres)
* **Frontend & Edge:** React 18 + TypeScript + Vite + Tailwind CSS + Leaflet (`markercluster`, `leaflet.heat`) + `vite-plugin-pwa` + IndexedDB (`idb`).
* **Reverse Proxy:** Nginx `1.27-alpine` (único punto de entrada público en `0.0.0.0:4130`).
* **Backend:** Python 3.12 + FastAPI (async) + SQLAlchemy 2.0 + GeoAlchemy2 + Alembic + Server-Sent Events (SSE).
* **Base de Datos & Caché:** PostgreSQL 16 + PostGIS 3.4 (`127.0.0.1:4132`), Redis 7 Alpine (`127.0.0.1:4133`).
* **Cola Asíncrona & IA:** Worker ARQ consumiendo Redis (`mem_limit: 512m`) con router multimodal:
  1. Google AI Studio (`gemini-2.5-flash` vía `generativelanguage.googleapis.com` o auto-enrutamiento `AQ.` a Vertex AI Express).
  2. Fallback económico en OpenRouter (`google/gemini-2.5-flash-lite` con tope diario de gasto).
  3. Proveedor `mock` determinístico para pruebas de estrés.
* **Object Storage:** MinIO (`pgsty/minio:latest` en `127.0.0.1:4134/4135`), expuesto únicamente en modo lectura (`GET/HEAD`) bajo `/media/*` vía Nginx.

---

## 3. Requisitos Funcionales Clave (EARS)

### RF-01: Ingesta Ciudadana Offline-First y Validación Comunitaria
* **PWA Instalable:** `manifest.webmanifest` con MIME `application/manifest+json`, Service Worker con caché de tiles OSM y cola FIFO en IndexedDB cuando `navigator.onLine === false`.
* **Optimización en Cliente:** Compresión automática de imagen a WebP (`max_side=1280px`, `quality=0.8`) antes de transmitir.
* **Anti-abuso sin fricción:** Rate limit por IP (`CF-Connecting-IP` / `X-Forwarded-For`) en Redis + Nginx, validación de *magic bytes* con Pillow y limpieza de EXIF.

### RF-02: Geocodificación Territorial Perú y Corredores Críticos (PostGIS)
* **Resolución UBIGEO:** `ST_Contains` sobre polígonos HDX / UN OCHA COD-AB Perú (25 DEP, 196 PROV, 1,873 DIST con simplificación adaptativa Douglas-Peucker `0.0002°` en distritos). Rechazo `422` fuera de territorio nacional.
* **Análisis de Impacto Cercano:** Cálculo espacial de `critical_pois` (hospitales, puentes, colegios, plantas de agua/energía) en `80m` (etiquetado automático) y hasta `2,000m` (alerta de corredor vital afectado).

### RF-03: Agrupación Espacial, Deduplicación pHash y Evolución Temporal (≥ 2h)
* **Radio de Agrupación:** `35 metros` (`ST_DWithin`) sobre incidentes activos.
* **4 Ramas de Ingesta:**
  1. *Nuevo incidente:* Crea registro y encola `INITIAL_ASSESSMENT`.
  2. *Duplicado visual (`Hamming(pHash) <= 6`):* Incrementa `confirmations_count` sin consumir tokens IA.
  3. *Foto distinta `< 2h` desde última evaluación IA:* Guarda en histórico y actualiza prioridad sin IA.
  4. *Foto distinta `>= 2h` desde última evaluación IA:* Encola `EVOLUTION_ASSESSMENT` enviando par de imágenes (`anterior` vs `actual`).

### RF-04: Triaje Estructural IA (Escala 1.0–5.0, salto 0.2) y Ficha ATC-20
* **Normalización Estricta:** `clamp(round(raw * 5) / 5, 1.0, 5.0)` validada por Pydantic.
* **Salida Estructurada:** Clasificación de infraestructura (`puente`, `via`, `red_electrica`, `drenaje`, `colegio`, `salud`, `edificacion`), semáforo operativo (`TRANSITABLE`, `RESTRINGIDO`, `CIERRE_TOTAL`), `delta` evolutivo (`EMPEORANDO`, `ESTABLE`, `MEJORANDO`), estimación de recursos de intervención y acción recomendada.

### RF-05: Centro de Comando Interactivo en Tiempo Real (SSE + Leaflet)
* **Actualización en Vivo:** Endpoint `GET /api/incidents/stream` (SSE respaldado por Redis Pub/Sub) que notifica al dashboard cuando ingresa un reporte o finaliza una evaluación IA.
* **Visualización Avanzada:** `leaflet.markercluster`, capa de mapa de calor (`leaflet.heat`), capa coroplética por distrito UBIGEO y visor comparador deslizante (*Before/After slider*) en la línea de tiempo de evidencias.

### RF-06: RBAC Jurisdiccional, Configuración Pública Dinámica y Ciclo de Cierre
* **Roles:** `ADMIN`, `NACIONAL`, `REGIONAL` (UBIGEO 2 dígitos), `LOCAL` (UBIGEO 4/6 dígitos) y `CIUDADANO`.
* **Control Dinámico Admin:** Toggle `public_map_enabled` y `public_map_max_radius_km` (`0.5–50 km`) aplicados en PostGIS y cacheados en Redis.
* **Cierre Auditado:** Transiciones `REPORTADO -> VERIFICADO -> EN_REPARACION -> RESUELTO | DESCARTADO` con carga de evidencia fotográfica oficial y exportación de ficha técnica imprimible.

### RF-07: CLI de Semilla (`seed.py`)
* `--mode=deploy`: UBIGEOs, POIs críticos, settings iniciales y usuario `ADMIN` (soporta `--refresh-geo`).
* `--mode=test`: Cuentas demo por nivel territorial + 25 incidentes con historiales evolutivos multi-hora y fotos WebP reales en MinIO.
* `--mode=stress`: Inserción masiva (`COPY` / lotes) de `6,000` incidentes + `4,000` duplicados en `< 10s`, con flag `--trigger-queue=N`.
# Especificación de Requisitos — Pulso Crítico (Enfoque 4: Seguridad en Infraestructura)

## 1. Introducción y Contexto

**Pulso Crítico** es una aplicación web progresiva (PWA) y plataforma operativa diseñada para el **Enfoque 4 (Seguridad en infraestructura)** de la Kirothon frente al fenómeno de El Niño en el Perú. Su objetivo es permitir a ciudadanos y brigadistas reportar daños en infraestructura crítica (puentes, vías, postes eléctricos, colegios, redes de agua/drenaje y edificaciones esenciales), identificar automáticamente el lugar y la jurisdicción política, evaluar la severidad y **evolución temporal de urgencia** mediante visión artificial económica, y priorizar reparaciones para entidades locales, regionales y nacionales bajo una arquitectura segura y resistente a alta demanda.

> **Nota de carácter demostrativo:** Conforme a las bases de la Kirothon, el producto es un prototipo demostrativo y no sustituye sistemas certificados de toma de decisiones oficiales durante emergencias reales.

---

## 2. Glosario del Sistema

- **Incidente (`Incident`):** Registro georreferenciado único que agrupa todos los reportes y evidencias fotográficas correspondientes a un mismo daño en infraestructura dentro de un radio espacial definido.
- **Evidencia (`Evidence`):** Fotografía georreferenciada (ciudadana u oficial) asociada a un incidente, con huella perceptual (`pHash`), marca de tiempo y, cuando corresponda, resultado de evaluación de IA.
- **Escala de Urgencia (`urgency_score`):** Valor numérico en el rango `[1.0, 5.0]` con incremento discreto exacto de `0.2` (21 niveles posibles: `1.0, 1.2, 1.4, ..., 5.0`).
- **Índice de Prioridad de Reparación (`priority_index`):** Puntaje determinístico calculado a partir de la urgencia actual, proximidad a servicios esenciales (`critical_pois`), tendencia evolutiva y confirmaciones ciudadanas.
- **UBIGEO:** Código oficial peruano de división político-administrativa (2 dígitos Departamento, 4 dígitos Provincia, 6 dígitos Distrito).
- **Jurisdicción:** Polígono geográfico (Departamento, Provincia o Distrito) al que queda restringida una cuenta de tipo `REGIONAL` o `LOCAL`.

---

## 3. Requisitos Funcionales (Formato EARS para Kiro)

### REQ-01: Aplicación Web Progresiva (PWA) y Reporte Ciudadano Offline-First
**Historia de Usuario:** Como ciudadano o brigadista en una zona afectada por El Niño con conectividad intermitente, quiero instalar la aplicación en mi celular y reportar daños de infraestructura con foto y ubicación incluso sin señal, para que el reporte se envíe automáticamente al recuperar conexión.

**Criterios de Aceptación:**
1. THE SYSTEM SHALL proveer un `manifest.webmanifest` válido (servido con tipo MIME `application/manifest+json`), iconos instalables y un Service Worker que permita instalar la aplicación en dispositivos móviles Android/iOS y escritorio como PWA.
2. WHEN un usuario accede al formulario público de reporte, THE SYSTEM SHALL permitir capturar o seleccionar una fotografía, obtener coordenadas GPS mediante la Geolocation API (con opción de ajustar manualmente un pin en el mapa Leaflet) e ingresar opcionalmente categoría y comentario breve.
3. BEFORE enviar la fotografía al backend, THE CLIENT SHALL comprimir y redimensionar la imagen en el navegador a formato WebP (lado mayor máximo `1280px`, objetivo `< 150 KB`) para ahorrar ancho de banda en redes congestionadas.
4. IF el dispositivo se encuentra sin conexión (`navigator.onLine === false`) o la solicitud falla por error de red, THEN THE PWA SHALL persistir el reporte (imagen comprimida + coordenadas + timestamp + metadatos) en IndexedDB y mostrarlo en una bandeja local como `"Pendiente de sincronización"`.
5. WHEN el dispositivo recupere conectividad (`online` event o reintento manual), THE PWA SHALL sincronizar automáticamente los reportes pendientes en orden FIFO, preservando el `captured_at` original y retornando un código de seguimiento (`tracking_code`) al completarse.
6. WHEN un reporte ciudadano sea enviado en línea, THE SYSTEM SHALL proteger la ingesta mediante *rate limiting* por IP real (`CF-Connecting-IP` / `X-Forwarded-For`) en Redis + Nginx/Cloudflare WAF y validación estricta de peso/formato de imagen, sin requerir CAPTCHA ni fricción adicional al usuario.

---

### REQ-02: Identificación Automática del Lugar y División Política del Perú
**Historia de Usuario:** Como operador de una entidad pública, quiero que cada fotografía subida identifique automáticamente el distrito, provincia, departamento y el punto de infraestructura o lugar de referencia cercano, para ubicar y agrupar los reportes con precisión sin depender de texto escrito por el usuario.

**Criterios de Aceptación:**
1. WHEN se recibe un reporte con coordenadas `(lat, lng)` válidas dentro del territorio peruano, THE BACKEND SHALL determinar automáticamente su `ubigeo_code` (Departamento, Provincia y Distrito) mediante consulta espacial PostGIS (`ST_Contains`) contra los polígonos políticos simplificados del Perú.
2. IF las coordenadas están fuera de todos los polígonos del Perú, THEN THE BACKEND SHALL rechazar el reporte con código HTTP `422 Unprocessable Entity` indicando coordenadas fuera de cobertura.
3. WHEN el `ubigeo_code` es resuelto, THE BACKEND SHALL consultar `critical_pois` mediante `ST_DWithin` en un radio de `80 metros` para identificar si existe una infraestructura conocida cercana (ej. puente, hospital, colegio, reservorio, avenida principal) y construir automáticamente un `place_label` legible (ej. `"Puente Reque — Reque, Chiclayo, Lambayeque"`).
4. IF no existe un POI registrado dentro de `80 metros`, THEN THE BACKEND SHALL consultar una tabla local `geocode_cache` (clave por coordenadas redondeadas a 4 decimales, ~11 m) y, en caso de miss controlado, generar el nombre combinando vía/referencia o fallback `"Sector próximo en {Distrito}, {Provincia}, {Departamento}"` sin bloquear la ingesta.

---

### REQ-03: Agrupación en Histórico, Deduplicación Espacial/Visual y Regla de Evolución (≥ 2 horas)
**Historia de Usuario:** Como responsable de infraestructura y administrador de costos, quiero que múltiples fotos del mismo lugar se agrupen en un histórico único, evitando gastar llamadas de IA en duplicados o reportes repetidos dentro de ventanas cortas, pero reevaluando la evolución del daño cuando llegue una nueva foto distinta tras al menos 2 horas.

**Criterios de Aceptación:**
1. WHEN el backend procesa una imagen recibida, THE BACKEND SHALL sanitizar y re-codificar la imagen a WebP eliminando metadatos EXIF peligrosos, calcular su hash perceptual (`pHash` de 64 bits) y subir el objeto a MinIO dentro de la red privada.
2. WHEN se registra una evidencia, THE BACKEND SHALL buscar un `Incident` activo (`status NOT IN ('RESUELTO', 'DESCARTADO')`) dentro de un radio espacial de `35 metros` (`ST_DWithin`).
3. IF no existe ningún incidente activo en `35 metros`, THEN THE BACKEND SHALL crear un nuevo `Incident`, vincular la evidencia, responder `202 Accepted` con el `tracking_code` y encolar un job `INITIAL_ASSESSMENT` en Redis.
4. IF existe un incidente activo en `35 metros` AND la distancia de Hamming del `pHash` respecto a cualquiera de las últimas 5 evidencias del incidente es `<= 6`, THEN THE BACKEND SHALL marcar la evidencia como duplicada (`is_duplicate = true`, `ai_triggered = false`), incrementar `confirmations_count` en `1` y **NO encolar** ningún job de IA (0 tokens consumidos).
5. IF existe un incidente activo en `35 metros` AND la foto es visualmente distinta (`hamming > 6`) AND han transcurrido **menos de 2 horas** (`< 120 minutos`) desde `last_ai_eval_at` del incidente, THEN THE BACKEND SHALL almacenar la fotografía en el histórico del incidente (`is_duplicate = false`, `ai_triggered = false`), incrementar `confirmations_count` en `1`, recalcular `priority_index` y **NO encolar** nueva evaluación IA.
6. IF existe un incidente activo en `35 metros` AND la foto es visualmente distinta (`hamming > 6`) AND han transcurrido **al menos 2 horas** (`>= 120 minutos`) desde `last_ai_eval_at`, THEN THE BACKEND SHALL almacenar la fotografía en el histórico y encolar un job `EVOLUTION_ASSESSMENT` referenciando tanto la última evidencia evaluada como la nueva evidencia.

---

### REQ-04: Evaluación Multimodal con IA, Escala Decimal (1.0–5.0, salto 0.2) y Fallback Económico
**Historia de Usuario:** Como tomador de decisiones ante emergencias, quiero que la IA analice la severidad inicial y compare fotos separadas por al menos 2 horas para detectar si el daño está empeorando, estable o mejorando, usando una escala fina del 1.0 al 5.0 con pasos de 0.2 y un costo operativo mínimo.

**Criterios de Aceptación:**
1. WHEN un Worker consume un job `INITIAL_ASSESSMENT`, THE WORKER SHALL enviar la evidencia comprimida al router de IA solicitando respuesta JSON estricta con `infrastructure_type`, `urgency_score`, `summary`, `recommended_action` y `confidence`.
2. WHEN un Worker consume un job `EVOLUTION_ASSESSMENT`, THE WORKER SHALL enviar **ambas imágenes** (última evidencia evaluada por IA + nueva evidencia), el `urgency_score` previo y las horas transcurridas, solicitando JSON estricto con el nuevo `urgency_score`, `delta`, `trend` (`EMPEORANDO`, `ESTABLE`, `MEJORANDO`), `evolution_notes` y `recommended_action`.
3. WHEN el router recibe cualquier `urgency_score` numérico del modelo, THE BACKEND SHALL normalizarlo determinísticamente mediante la fórmula `clamp(round(raw * 5) / 5, 1.0, 5.0)` y validar con Pydantic que pertenezca exclusivamente al conjunto `{1.0, 1.2, 1.4, ..., 4.8, 5.0}`.
4. WHILE procesa la cola en Redis, THE WORKER SHALL aplicar un *rate limiter* configurable por minuto para respetar la cuota gratuita de **Google AI Studio (Gemini multimodal)** como proveedor primario.
5. IF Google AI Studio retorna error `429`, timeout o fallo `5xx`, THEN THE WORKER SHALL conmutar automáticamente al proveedor de respaldo configurado en **OpenRouter** (modelo multimodal económico), respetando un límite máximo diario configurable (`AI_MAX_PAID_CALLS_PER_DAY`) para proteger el presupuesto de $1 USD.
6. IF `AI_PROVIDER_MODE=mock` está activo (para pruebas de carga/estrés), THEN THE WORKER SHALL generar evaluaciones sintéticas determinísticas en escala `1.0–5.0` (salto `0.2`) sin consumir APIs externas.
7. WHEN finaliza una evaluación IA, THE WORKER SHALL actualizar `current_urgency`, `trend`, `last_ai_eval_at` y recalcular `priority_index` usando la fórmula determinística que pondera `urgency_score`, distancia a `critical_pois`, `confirmations_count` y penalización adicional si `trend == 'EMPEORANDO'`.

---

### REQ-05: Control de Acceso (RBAC) y Restricción por Jurisdicción Territorial
**Historia de Usuario:** Como administrador del sistema, quiero gestionar cuentas con diferentes niveles de acceso (Administrador, Acceso Completo/Nacional, Entidad Regional y Entidad Local) para que cada institución solo visualice y gestione los incidentes dentro de su jurisdicción política.

**Criterios de Aceptación:**
1. THE SYSTEM SHALL soportar cinco perfiles de acceso: `ADMIN`, `NACIONAL` (acceso completo a todo el país), `REGIONAL` (restringido a un Departamento por código UBIGEO de 2 dígitos), `LOCAL` (restringido a una Provincia de 4 dígitos o Distrito de 6 dígitos) y `CIUDADANO` (público no autenticado).
2. WHEN un usuario autenticado con rol `REGIONAL` o `LOCAL` consulta listados, mapa GeoJSON, detalles o históricos de incidentes, THE BACKEND SHALL aplicar un filtro obligatorio a nivel de consulta SQL/PostGIS restringiendo los resultados únicamente a incidentes cuyo `ubigeo_code` pertenezca a su `ubigeo_scope`.
3. IF un usuario `REGIONAL` o `LOCAL` intenta acceder directamente por ID a un incidente o actualizar el estado de un incidente fuera de su jurisdicción, THEN THE BACKEND SHALL denegar la operación con HTTP `403 Forbidden`.
4. WHEN un usuario `ADMIN` accede al módulo de usuarios, THE SYSTEM SHALL permitir crear, editar, activar/desactivar cuentas y asignarles rol, nombre de entidad y `ubigeo_scope` (seleccionado desde los UBIGEOs del Perú).
5. WHEN un usuario `REGIONAL` o `LOCAL` inicia sesión en el dashboard, THE FRONTEND SHALL obtener el GeoJSON de su límite jurisdiccional (`GET /api/jurisdiction/boundary`) y renderizar el polígono delimitador sobre el mapa Leaflet, centrando automáticamente la vista en su territorio.

---

### REQ-06: Configuración Dinámica del Mapa Público y Radio Máximo (Controlada por Admin)
**Historia de Usuario:** Como administrador, quiero activar o desactivar desde la configuración del sistema si el público sin autenticar puede ver el mapa de incidencias y definir el radio máximo permitido alrededor de su ubicación actual, para controlar la exposición de información sensible y proteger el rendimiento en picos de demanda.

**Criterios de Aceptación:**
1. THE SYSTEM SHALL almacenar una configuración persistente en `system_settings` con al menos los campos:
   - `public_map_enabled` (`boolean`)
   - `public_map_max_radius_km` (`float`, rango permitido `0.5` a `50.0` km)
2. WHEN un usuario con rol `ADMIN` modifica `public_map_enabled` o `public_map_max_radius_km` mediante `PATCH /api/admin/settings`, THE BACKEND SHALL validar los valores, persistirlos inmediatamente en PostgreSQL, invalidar la caché de configuración en Redis y registrar el cambio con `updated_by` y `updated_at`.
3. WHEN un cliente sin autenticar carga la PWA, THE FRONTEND SHALL consultar `GET /api/public/config` para conocer si el mapa público está habilitado y cuál es el radio máximo permitido.
4. IF `public_map_enabled === false`, THEN:
   - THE BACKEND SHALL responder HTTP `403 Forbidden` con código `PUBLIC_MAP_DISABLED` ante cualquier llamada a `GET /api/public/map`.
   - THE FRONTEND SHALL ocultar la vista de mapa público para usuarios no autenticados, manteniendo disponibles únicamente el formulario de reporte y la consulta por `tracking_code`.
5. IF `public_map_enabled === true`, THEN:
   - WHEN un usuario no autenticado consulta `GET /api/public/map?lat={lat}&lng={lng}&radius_km={r}`, THE BACKEND SHALL exigir coordenadas válidas `(lat, lng)`, aplicar `effective_radius_m = min(r || max, public_map_max_radius_km) * 1000` en PostGIS (`ST_DWithin`), dibujar el círculo del radio máximo en Leaflet y devolver únicamente campos públicos anonimizados (coordenadas, `place_label`, `infrastructure_type`, `current_urgency`, `trend`, `status`, `confirmations_count`, `updated_at`), excluyendo notas internas, correos y datos operativos privados.

---

### REQ-07: Gestión del Ciclo de Vida del Incidente y Evidencias Oficiales de Reparación
**Historia de Usuario:** Como operador de una municipalidad o gobierno regional, quiero actualizar el estado operativo de los daños en mi jurisdicción y adjuntar fotografías oficiales de verificación, avance y obra reparada para cerrar el histórico con transparencia.

**Criterios de Aceptación:**
1. THE SYSTEM SHALL gestionar el ciclo de vida de cada incidente mediante los estados: `REPORTADO`, `VERIFICADO`, `EN_REPARACION`, `RESUELTO` y `DESCARTADO`.
2. WHEN un usuario autenticado autorizado (`LOCAL`, `REGIONAL`, `NACIONAL`, `ADMIN`) dentro de su jurisdicción actualiza el estado de un incidente, THE BACKEND SHALL validar la transición, registrar un evento inmutable en `incident_events` (usuario, entidad, estado anterior, estado nuevo, comentario, timestamp) y actualizar `incidents.status`.
3. WHEN un usuario autenticado autorizado adjunta una fotografía oficial (inspección técnica, avance o cierre de obra reparada), THE BACKEND SHALL procesarla a WebP, almacenarla en MinIO y registrarla en `evidences` con `source_type = 'OFFICIAL'`, etiqueta de etapa (`VERIFICACION | AVANCE | REPARACION_COMPLETA`) y referencia al operador/entidad.
4. WHEN se marca un incidente como `RESUELTO` con fotografía oficial de reparación, THE SYSTEM SHALL mostrar la evidencia de cierre al final de la línea de tiempo histórica del incidente y dejar de agrupar nuevos reportes futuros bajo ese incidente cerrado.

---

### REQ-08: Mapa Interactivo Leaflet + OpenStreetMap + GeoJSON y Dashboard Operativo
**Historia de Usuario:** Como usuario de una entidad de respuesta, quiero visualizar los incidentes priorizados en un mapa fluido incluso con miles de registros, ver el histórico cronológico de fotos con la evolución de urgencia y filtrar/exportar la lista de reparaciones prioritarias.

**Criterios de Aceptación:**
1. THE FRONTEND SHALL renderizar mapas usando **Leaflet** con capa base de **OpenStreetMap** y soporte de capas **GeoJSON** (límites jurisdiccionales e infraestructura crítica).
2. WHEN existen múltiples incidentes en el mapa (incluyendo miles en modo estrés), THE FRONTEND SHALL agrupar marcadores dinámicamente usando `leaflet.markercluster` y cargar puntos mediante viewport/bbox (`min_lat, min_lng, max_lat, max_lng`) para mantener fluidez sin bloquear el navegador.
3. WHEN un operador selecciona un incidente, THE FRONTEND SHALL mostrar un panel de detalle con:
   - Lugar identificado (`place_label` + UBIGEO), puntaje actual (`1.0–5.0`), tendencia (`EMPEORANDO | ESTABLE | MEJORANDO`), `priority_index` y servicios críticos afectados en radio cercano.
   - Línea de tiempo cronológica de todas las evidencias (ciudadanas y oficiales) indicando cuáles dispararon evaluación IA, qué puntaje y delta se asignaron, y un comparador visual entre dos capturas del histórico.
   - Controles de cambio de estado y carga de foto oficial.
4. THE DASHBOARD SHALL proveer una cola de trabajo ordenada por `priority_index` descendente, filtros combinables (`status`, `infrastructure_type`, `trend`, rango de `urgency_score`, búsqueda por lugar) y exportación a CSV del listado filtrado.

---

### REQ-09: Script de Semilla (`seed.py`) en 3 Modos (`deploy`, `test`, `stress`)
**Historia de Usuario:** Como desarrollador y presentador en la Kirothon, quiero contar con un comando de semilla configurable en 3 modos (`deploy`, `test`, `stress`) para inicializar un despliegue limpio, preparar datos realistas para validación/demo o simular escenarios de alta carga y estrés.

**Criterios de Aceptación:**
1. THE BACKEND SHALL proveer un script CLI ejecutable (`python -m app.scripts.seed --mode={deploy|test|stress}`) idempotente.
2. WHEN se ejecuta `--mode=deploy`, THE SCRIPT SHALL poblar únicamente los datos necesarios para producción: polígonos UBIGEO del Perú, `critical_pois` base, `system_settings` iniciales y cuenta `ADMIN` (credenciales leídas desde variables de entorno), sin crear incidentes ficticios.
3. WHEN se ejecuta `--mode=test`, THE SCRIPT SHALL asegurar los datos de `deploy` y agregar cuentas de prueba (`NACIONAL`, 2 `REGIONAL` ej. Lambayeque y Piura, 2 `LOCAL` ej. Chiclayo y José Leonardo Ortiz) más ~25 incidentes realistas con históricos multi-hora (3 a 5 evidencias espaciadas ≥ 2 horas mostrando evolución en escala `1.0–5.0` paso `0.2`) con imágenes reales/sintéticas almacenadas en MinIO.
4. WHEN se ejecuta `--mode=stress`, THE SCRIPT SHALL asegurar los datos de `test` e insertar masivamente entre `5,000` y `10,000` reportes distribuidos en múltiples distritos (incluyendo ~40% de duplicados espaciales en ráfagas) usando inserción masiva eficiente (`< 10 segundos`).
5. WHEN se ejecuta `--mode=stress --trigger-queue=N`, THE SCRIPT SHALL adicionalmente despachar `N` trabajos hacia la cola de Redis para probar en vivo el procesamiento del Worker y los límites de tasa sin agotar cuota paga (usando `AI_PROVIDER_MODE=mock` salvo override explícito).

---

### REQ-10: Despliegue Contenerizado, Seguridad, Red Local y Puertos desde `4130`
**Historia de Usuario:** Como administrador del VPS (8 GB RAM, ~5 GB libres) con dominio en Cloudflare, quiero que toda la infraestructura corra contenerizada con aislamiento de red, exponiendo únicamente el frontend al público y usando puertos desde el `4130` en adelante, compartiendo el puerto `4130` entre desarrollo y producción sin colisiones.

**Criterios de Aceptación:**
1. THE INFRASTRUCTURE SHALL definirse en Docker Compose bajo una red interna aislada (`pulso_net`), exponiendo **únicamente el frontend** en `0.0.0.0:4130` (Nginx en producción con estáticos React+Vite; Vite `npm run dev` en desarrollo sobre el mismo puerto `4130` sin ejecutarse simultáneamente).
2. THE INFRASTRUCTURE SHALL vincular todos los servicios internos exclusivamente a `127.0.0.1` usando puertos secuenciales desde `4131` en adelante:
   - `4130`: Frontend público (Nginx prod / Vite dev)
   - `4131`: FastAPI backend (`127.0.0.1:4131`)
   - `4132`: PostgreSQL + PostGIS (`127.0.0.1:4132`)
   - `4133`: Redis (`127.0.0.1:4133`)
   - `4134`: MinIO S3 API (`127.0.0.1:4134`)
   - `4135`: MinIO Console (`127.0.0.1:4135`)
   - Worker ARQ: sin puerto publicado en host (solo red interna).
3. WHEN corre en producción, NGINX SHALL servir los archivos estáticos de React+Vite (con compresión Gzip habilitada para respuestas JSON/GeoJSON y assets, y MIME `application/manifest+json` para `.webmanifest`), reenviar `/api/*` hacia el contenedor FastAPI y servir imágenes en modo solo lectura (`GET/HEAD`) bajo `/media/*` hacia el contenedor MinIO con cabeceras `Cache-Control` optimizadas para Cloudflare.
4. WHEN corre en desarrollo (`npm run dev`), VITE SHALL correr en el puerto `4130` con reglas de proxy equivalentes para `/api` → `http://127.0.0.1:4131` y `/media` → `http://127.0.0.1:4134`.
5. THE SYSTEM SHALL implementar defensas contra abuso y alta demanda: `client_max_body_size` acotado, rate limiting por IP (usando `CF-Connecting-IP` / `X-Forwarded-For` confiable), validación MIME + magic bytes de imágenes, re-codificación WebP obligatoria, headers de seguridad HTTP y límites de memoria en Docker Compose para no superar `3.0 GB` totales en carga normal dentro del VPS.

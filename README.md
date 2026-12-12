# Pulso Crítico

PWA offline-first y centro de comando geoespacial para evaluar daños en infraestructura crítica por El Niño en Perú, con triaje multimodal por IA.

> **Aviso:** prototipo demostrativo. No es una herramienta certificada para decisiones operativas reales.

## Desarrollo local

```bash
cp .env.example .env            # completar contraseñas y claves de IA
docker compose up -d --build postgis redis fastapi worker
curl http://127.0.0.1:4131/api/health
cd frontend && npm install && npm run dev   # puerto 4130
```

Al iniciar FastAPI o el worker, Compose aplica las migraciones y carga los UBIGEO, POI y ajustes iniciales antes de arrancarlos. Configura `ADMIN_PASSWORD` en `.env`; el servicio de carga necesita esa clave y credenciales AWS válidas para el bucket S3 (`AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`).

Producción: `docker compose --profile prod up -d --build` (Nginx en `0.0.0.0:4130`).

## Puertos

| Puerto | Servicio | Binding |
| :-- | :-- | :-- |
| 4130 | Nginx (prod) o Vite (dev) | `0.0.0.0` |
| 4131 | FastAPI | `127.0.0.1` |
| 4132 | PostgreSQL + PostGIS | `127.0.0.1` |
| 4133 | Redis | `127.0.0.1` |

## Servicios y datos externos

- Google AI Studio (Gemini 3.5 Flash Lite, `gemini-3.5-flash-lite`): evaluación de imágenes. También admite Vertex AI Express mediante `GEMINI_ENDPOINT=vertex`.
- OpenRouter (`google/gemini-2.5-flash-lite`): respaldo de IA con tope diario.
- OpenStreetMap: tiles del mapa y puntos de infraestructura crítica.
- HDX / UN OCHA COD-AB Perú (INEI/IGN): límites UBIGEO.
- Amazon S3 (`pulso-critico-media-prod`, `us-east-2`): almacenamiento de imágenes. El bucket necesita lectura pública de objetos (`s3:GetObject`), porque Nginx y el proxy de Vite sirven `/media/*` (solo GET/HEAD) desde él.
- Cloudflare (WAF y caché en borde, opcional en producción).

Especificación en `specs/pulso-critico/`.


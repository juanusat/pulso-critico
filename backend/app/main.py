from fastapi import FastAPI

from app.api.routes import auth, health, jurisdiction
from app.core.errors import register_exception_handlers

app = FastAPI(
    title="Pulso Crítico API",
    description="Prototipo demostrativo. No es una herramienta certificada para decisiones operativas reales.",
    version="0.1.0",
)
register_exception_handlers(app)

app.include_router(health.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(jurisdiction.router, prefix="/api")


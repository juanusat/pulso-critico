from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.routes import admin, auth, health, incidents, jurisdiction, layers, public
from app.core.errors import register_exception_handlers
from app.core.queue import ArqQueue


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    queue = ArqQueue()
    app.state.queue = queue
    yield
    await queue.aclose()


app = FastAPI(
    title="Pulso Crítico API",
    description="Prototipo demostrativo. No es una herramienta certificada para decisiones operativas reales.",
    version="0.1.0",
    lifespan=lifespan,
)
register_exception_handlers(app)

app.include_router(health.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(jurisdiction.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(public.router, prefix="/api")
app.include_router(layers.router, prefix="/api")  # antes de incidents: /incidents/zones no es un {id}
app.include_router(incidents.router, prefix="/api")

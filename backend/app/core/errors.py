from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

_DEFAULT_MESSAGES = {
    400: "Solicitud incorrecta.",
    401: "Credenciales inválidas o sesión expirada.",
    403: "No tiene permisos para realizar esta acción.",
    404: "Recurso no encontrado.",
    405: "Método no permitido.",
    422: "Datos de entrada inválidos.",
    429: "Demasiadas solicitudes. Intente nuevamente en unos minutos.",
    500: "Error interno del servidor.",
}


class AppHTTPException(StarletteHTTPException):
    """HTTPException con un `code` estable para que el frontend distinga casos (p. ej. PUBLIC_MAP_DISABLED)."""

    def __init__(self, status_code: int, detail: str, code: str,
                 headers: dict[str, str] | None = None) -> None:
        super().__init__(status_code, detail, headers=headers)
        self.code = code


def _body(status: int, detail: object) -> dict[str, object]:
    message = detail if isinstance(detail, str) else _DEFAULT_MESSAGES.get(status, "Error.")
    return {"detail": message, "status": status}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        detail = exc.detail if exc.detail != "Not Found" else _DEFAULT_MESSAGES[404]
        body = _body(exc.status_code, detail)
        if isinstance(exc, AppHTTPException):
            body["code"] = exc.code
        return JSONResponse(body, status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        body = _body(422, _DEFAULT_MESSAGES[422])
        body["errors"] = [
            {"campo": ".".join(str(p) for p in e["loc"][1:]), "mensaje": e["msg"]}
            for e in exc.errors()
        ]
        return JSONResponse(body, status_code=422)


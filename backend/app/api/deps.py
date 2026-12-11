from collections.abc import AsyncIterator, Callable
from typing import Annotated, Any

import jwt
import redis.asyncio as aioredis
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import decode_token
from app.db.models import Incident, Role, User
from app.db.session import get_session

_bearer = HTTPBearer(auto_error=False)

SessionDep = Annotated[AsyncSession, Depends(get_session)]


async def get_redis() -> AsyncIterator[aioredis.Redis]:
    client = aioredis.from_url(get_settings().redis_url, decode_responses=True)  # type: ignore[no-untyped-call]
    try:
        yield client
    finally:
        await client.aclose()


RedisDep = Annotated[aioredis.Redis, Depends(get_redis)]


def _unauthorized() -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Credenciales inválidas o sesión expirada.",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_user(
    session: SessionDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    if credentials is None:
        raise _unauthorized()
    try:
        user_id = decode_token(credentials.credentials, "access")
    except (jwt.PyJWTError, ValueError) as exc:
        raise _unauthorized() from exc
    user = await session.get(User, user_id)
    if user is None or not user.is_active:
        raise _unauthorized()
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_roles(*roles: Role) -> Callable[[User], User]:
    allowed = set(roles)

    async def checker(user: CurrentUser) -> User:
        if user.role not in allowed:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "No tiene permisos para realizar esta acción."
            )
        return user

    return checker  # type: ignore[return-value]


def apply_jurisdiction_filter[T: Any](query: Select[T], user: User) -> Select[T]:
    """Restringe una consulta de `Incident` a la jurisdicción del usuario.

    Punto único de control territorial: toda query de incidentes para roles
    REGIONAL o LOCAL debe pasar por aquí. Falla cerrado si el alcance es inválido.
    """
    if user.role in (Role.ADMIN, Role.NACIONAL):
        return query
    scope = user.ubigeo_scope
    expected = {Role.REGIONAL: (2,), Role.LOCAL: (4, 6)}.get(user.role)
    if not scope or expected is None or len(scope) not in expected or not scope.isdigit():
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Su cuenta no tiene una jurisdicción válida asignada."
        )
    return query.where(Incident.ubigeo_code.startswith(scope, autoescape=True))


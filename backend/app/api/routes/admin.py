import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from app.api.deps import RedisDep, SessionDep, require_roles
from app.core.security import hash_password
from app.db.models import Role, Ubigeo, UbigeoLevel, User
from app.schemas.admin import (
    Metrics,
    SettingsOut,
    SettingsPatch,
    UbigeoOut,
    UserCreate,
    UserOut,
    UserPatch,
    check_scope,
)
from app.services.metrics_service import collect_metrics
from app.services.settings_service import get_settings_cached, update_settings

AdminUser = Annotated[User, Depends(require_roles(Role.ADMIN))]
router = APIRouter(prefix="/admin", tags=["administración"])


@router.get("/settings", response_model=SettingsOut)
async def read_settings(_: AdminUser, session: SessionDep, redis: RedisDep) -> SettingsOut:
    return await get_settings_cached(session, redis)


@router.patch("/settings", response_model=SettingsOut)
async def patch_settings(
    body: SettingsPatch, admin: AdminUser, session: SessionDep, redis: RedisDep
) -> SettingsOut:
    out = await update_settings(session, redis, body, admin.id)
    await session.commit()
    return out


async def _ensure_ubigeo(session: SessionDep, code: str | None) -> None:
    if code and await session.get(Ubigeo, code) is None:
        raise HTTPException(422, f"El UBIGEO {code} no existe.")


async def _present(session: SessionDep, users: list[User]) -> list[UserOut]:
    """Añade el nombre legible de la jurisdicción (departamento, provincia o distrito)."""
    codes = {u.ubigeo_scope for u in users if u.ubigeo_scope}
    names = dict((await session.execute(select(Ubigeo.code, Ubigeo.name).where(Ubigeo.code.in_(codes)))).all()) if codes else {}
    return [UserOut.model_validate(u).model_copy(update={"ubigeo_scope_name": names.get(u.ubigeo_scope or "")}) for u in users]


@router.get("/users", response_model=list[UserOut])
async def list_users(_: AdminUser, session: SessionDep) -> list[UserOut]:
    return await _present(session, list((await session.scalars(select(User).order_by(User.created_at))).all()))


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def create_user(body: UserCreate, _: AdminUser, session: SessionDep) -> UserOut:
    await _ensure_ubigeo(session, body.ubigeo_scope)
    user = User(
        email=body.email, password_hash=hash_password(body.password), full_name=body.full_name,
        entity_name=body.entity_name, role=body.role, ubigeo_scope=body.ubigeo_scope,
    )
    session.add(user)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Ya existe una cuenta con ese correo.") from exc
    return (await _present(session, [user]))[0]


@router.patch("/users/{user_id}", response_model=UserOut)
async def patch_user(user_id: uuid.UUID, body: UserPatch, admin: AdminUser, session: SessionDep) -> UserOut:
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Usuario no encontrado.")
    data = body.model_dump(exclude_unset=True)

    if user.id == admin.id and (data.get("is_active") is False or
                                ("role" in data and data["role"] != Role.ADMIN)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            "No puede desactivar su propia cuenta ni quitarse el rol ADMIN.")

    if "role" in data or "ubigeo_scope" in data:
        role = data.get("role") or user.role
        scope = data["ubigeo_scope"] if "ubigeo_scope" in data else (
            None if role in (Role.ADMIN, Role.NACIONAL) else user.ubigeo_scope)
        try:
            check_scope(role, scope)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        await _ensure_ubigeo(session, scope)
        user.role, user.ubigeo_scope = role, scope

    if (password := data.pop("password", None)) is not None:
        user.password_hash = hash_password(password)
    for field in ("full_name", "entity_name", "is_active"):
        if data.get(field) is not None:
            setattr(user, field, data[field])
    await session.commit()
    return (await _present(session, [user]))[0]


@router.get("/ubigeos", response_model=list[UbigeoOut])
async def search_ubigeos(
    _: AdminUser,
    session: SessionDep,
    level: UbigeoLevel | None = None,
    q: Annotated[str | None, Query(max_length=60)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> list[Ubigeo]:
    query = select(Ubigeo).order_by(Ubigeo.code).limit(limit)
    if level:
        query = query.where(Ubigeo.level == level)
    if q:
        term = q.strip()
        cond = [Ubigeo.name.icontains(term, autoescape=True)]
        if term.isdigit():
            cond.append(Ubigeo.code.startswith(term))
        query = query.where(or_(*cond))
    return list((await session.scalars(query)).all())



@router.get("/metrics", response_model=Metrics)
async def metrics(_: AdminUser, session: SessionDep, redis: RedisDep) -> Metrics:
    return await collect_metrics(session, redis)

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import apply_jurisdiction_filter
from app.db.models import Incident, Role, User
from tests.conftest import make_user


async def visible(session: AsyncSession, user: User) -> set[str]:
    query = apply_jurisdiction_filter(select(Incident.ubigeo_code), user)
    return set((await session.scalars(query)).all())


async def test_regional_solo_ve_su_departamento(session: AsyncSession, territory: dict[str, str]):
    lambayeque = await make_user(session, Role.REGIONAL, "14")
    piura = await make_user(session, Role.REGIONAL, "20")
    assert await visible(session, lambayeque) == {"140101", "140105"}
    assert await visible(session, piura) == {"200101"}


async def test_local_distrito_no_ve_otro_distrito(session: AsyncSession, territory: dict[str, str]):
    chiclayo = await make_user(session, Role.LOCAL, "140101")
    jlo = await make_user(session, Role.LOCAL, "140105")
    assert await visible(session, chiclayo) == {"140101"}
    assert await visible(session, jlo) == {"140105"}


async def test_local_provincia_ve_sus_distritos(session: AsyncSession, territory: dict[str, str]):
    prov = await make_user(session, Role.LOCAL, "1401")
    assert await visible(session, prov) == {"140101", "140105"}


@pytest.mark.parametrize("role", [Role.NACIONAL, Role.ADMIN])
async def test_nacional_y_admin_ven_todo(session: AsyncSession, territory: dict[str, str], role: Role):
    user = await make_user(session, role, None)
    assert await visible(session, user) == {"140101", "140105", "200101"}


@pytest.mark.parametrize(
    ("role", "scope"),
    [(Role.REGIONAL, None), (Role.REGIONAL, ""), (Role.REGIONAL, "1401"), (Role.LOCAL, "14"),
     (Role.LOCAL, "14%"), (Role.LOCAL, "abcd")],
)
async def test_alcance_invalido_falla_cerrado(role: Role, scope: str | None):
    user = User(email="x@y.pe", password_hash="x", full_name="x", entity_name="x",
                role=role, ubigeo_scope=scope)
    with pytest.raises(HTTPException) as exc:
        apply_jurisdiction_filter(select(Incident), user)
    assert exc.value.status_code == 403


async def test_bd_rechaza_alcance_incoherente_con_rol(session: AsyncSession, territory: dict[str, str]):
    with pytest.raises(IntegrityError):
        await make_user(session, Role.REGIONAL, "140101")


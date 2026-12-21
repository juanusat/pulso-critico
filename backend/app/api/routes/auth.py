import jwt
from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app.api.deps import CurrentUser, SessionDep
from app.core.security import create_token, decode_token
from app.db.models import Ubigeo, User
from app.schemas.auth import (
    AccessToken,
    LoginRequest,
    RefreshRequest,
    TokenPair,
    UserProfile,
)
from app.services.auth_service import authenticate

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenPair)
async def login(body: LoginRequest, session: SessionDep) -> TokenPair:
    user = await authenticate(session, body.email, body.password)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Correo o contraseña incorrectos.")
    return TokenPair(
        access_token=create_token(user.id, "access"),
        refresh_token=create_token(user.id, "refresh"),
    )


@router.post("/refresh", response_model=AccessToken)
async def refresh(body: RefreshRequest, session: SessionDep) -> AccessToken:
    try:
        user_id = decode_token(body.refresh_token, "refresh")
    except (jwt.PyJWTError, ValueError) as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token de renovación inválido.") from exc
    user = await session.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token de renovación inválido.")
    return AccessToken(access_token=create_token(user.id, "access"))


@router.get("/me", response_model=UserProfile)
async def me(user: CurrentUser, session: SessionDep) -> UserProfile:
    profile = UserProfile.model_validate(user)
    if user.ubigeo_scope:
        profile.jurisdiction_name = await session.scalar(
            select(Ubigeo.name).where(Ubigeo.code == user.ubigeo_scope)
        )
    else:
        profile.jurisdiction_name = "Perú (nacional)"
    return profile


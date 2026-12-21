"""Admin auth with persistent revocation and rotating refresh cookies."""

import secrets
import unicodedata
from datetime import datetime, timezone
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from opensearchpy.exceptions import ConflictError
from pydantic import BaseModel, Field, SecretStr, StrictStr
from ingestion.src.storage import StorageError
from . import config
from .login_limits import LoginLimited, LoginLimiter
from .passwords import hash_password, verify_password
from .sessions import SessionRepository, active_admin, user_version
from .tokens import JWTConfigurationError, decode_access_token, decode_refresh_token, jwt_settings
from .users import UserRepository

COOKIE_NAME = "lae_refresh"
COOKIE_PATH = "/api/auth"
NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


class SanitizedAuthRoute(APIRoute):
    def get_route_handler(self):
        original = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await original(request)
            except RequestValidationError:
                raise HTTPException(422, "Invalid login request", headers=NO_STORE) from None
            except HTTPException as exc:
                exc.headers = {**NO_STORE, **(exc.headers or {})}
                raise
            response.headers.update(NO_STORE)
            return response
        return handle


def protect_auth_post(request: Request) -> None:
    origin = request.headers.get("origin")
    if (request.headers.get("x-csrf-protection") != "1"
            or (origin is not None and (origin == "null" or origin not in config.AUTH_ALLOWED_ORIGINS))):
        raise HTTPException(403, "Invalid authentication origin")


router = APIRouter(prefix="/auth", tags=["auth"], route_class=SanitizedAuthRoute,
                   dependencies=[Depends(protect_auth_post)])
_DUMMY_HASH = hash_password(secrets.token_urlsafe(32))
_bearer = HTTPBearer(auto_error=False)


def get_user_repository(request: Request) -> UserRepository:
    repository = getattr(request.app.state, "user_repository", None)
    if repository is None:
        raise HTTPException(503, "User storage unavailable")
    return repository


def get_session_repository(request: Request) -> SessionRepository:
    repository = getattr(request.app.state, "session_repository", None)
    if repository is None:
        raise HTTPException(503, "Authentication unavailable")
    return repository


def get_login_limiter(request: Request) -> LoginLimiter:
    limiter = getattr(request.app.state, "login_limiter", None)
    if limiter is None:
        raise HTTPException(503, "Authentication unavailable")
    return limiter


def unauthorized(*, expired=False) -> HTTPException:
    headers = {"WWW-Authenticate": "Bearer"}
    if expired:
        headers["X-Auth-Reason"] = "access_expired"
    return HTTPException(401, "Invalid or missing authentication token", headers=headers)


def require_admin(request: Request,
                  credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> dict:
    if credentials is None:
        raise unauthorized()
    try:
        claims = decode_access_token(credentials.credentials)
        get_session_repository(request).validate(claims, get_user_repository(request))
        return claims
    except jwt.ExpiredSignatureError:
        raise unauthorized(expired=True) from None
    except jwt.InvalidTokenError:
        raise unauthorized() from None
    except (JWTConfigurationError, StorageError):
        raise HTTPException(503, "Authentication unavailable") from None


class ProfileUpdate(BaseModel, extra="forbid"):
    display_name: StrictStr = Field(max_length=64)


@router.get("/profile")
def current_profile(admin: dict = Depends(require_admin),
                    repository: UserRepository = Depends(get_user_repository)) -> dict:
    username = admin["sub"]
    try:
        user = repository.get(username)
    except StorageError:
        raise HTTPException(503, "User storage unavailable") from None
    if not active_admin(user, username):
        raise unauthorized()
    return {"username": username, "display_name": user.get("display_name") or username}


@router.patch("/profile")
def update_profile(payload: ProfileUpdate, admin: dict = Depends(require_admin),
                   repository: UserRepository = Depends(get_user_repository)) -> dict:
    name = payload.display_name.strip()
    if any(unicodedata.category(char) in {"Cc", "Cf", "Cs", "Zl", "Zp"} for char in name):
        raise HTTPException(422, "Invalid display name")
    username = admin["sub"]
    try:
        repository.set_display_name(username, name or None)
    except StorageError:
        raise HTTPException(503, "User storage unavailable") from None
    return {"username": username, "display_name": name or username}


class LoginRequest(BaseModel):
    username: StrictStr
    password: SecretStr


class SessionTarget(BaseModel):
    expected_session_id: StrictStr | None = Field(default=None, min_length=1, max_length=128)


def set_refresh_cookie(response: Response, token: str, expires: datetime) -> None:
    response.set_cookie(COOKIE_NAME, token, httponly=True, secure=config.AUTH_COOKIE_SECURE,
                        samesite="lax", path=COOKIE_PATH, expires=expires,
                        max_age=max(0, int(expires.timestamp()) - int(datetime.now(timezone.utc).timestamp())))


@router.post("/login")
def login(credentials: LoginRequest, response: Response,
          repository: UserRepository = Depends(get_user_repository),
          sessions: SessionRepository = Depends(get_session_repository),
          limiter: LoginLimiter = Depends(get_login_limiter)) -> dict:
    try:
        jwt_settings()
    except JWTConfigurationError:
        raise HTTPException(503, "Authentication unavailable") from None
    try:
        reservation = limiter.reserve(credentials.username)
    except LoginLimited as exc:
        raise HTTPException(429, "Too many login attempts",
                            headers={"Retry-After": str(exc.retry_after)}) from None
    except StorageError:
        raise HTTPException(503, "Authentication storage unavailable") from None
    try:
        user = repository.get(credentials.username) if credentials.username.strip() else None
    except StorageError:
        raise HTTPException(503, "User storage unavailable") from None
    stored_hash = user.get("password_hash") if user else None
    valid_password = verify_password(credentials.password.get_secret_value(),
                                    stored_hash if isinstance(stored_hash, str) else _DUMMY_HASH)
    if not valid_password or not active_admin(user, credentials.username):
        raise HTTPException(401, "Invalid username or password")
    try:
        limiter.reset(reservation)
        access, refresh, expires = sessions.start(user)
    except (JWTConfigurationError, StorageError, jwt.InvalidTokenError):
        raise HTTPException(503, "Authentication unavailable") from None
    set_refresh_cookie(response, refresh, expires)
    return access


class PasswordChange(BaseModel, extra="forbid"):
    current_password: SecretStr
    new_password: SecretStr = Field(min_length=15, max_length=128)


@router.post("/password")
def change_password(payload: PasswordChange, request: Request, response: Response,
                    admin: dict = Depends(require_admin),
                    repository: UserRepository = Depends(get_user_repository),
                    sessions: SessionRepository = Depends(get_session_repository),
                    limiter: LoginLimiter = Depends(get_login_limiter)) -> dict:
    current = payload.current_password.get_secret_value()
    new = payload.new_password.get_secret_value()
    if not new.strip() or new == current:
        raise HTTPException(422, "Choose a different password")
    try:
        token = request.cookies.get(COOKIE_NAME, "")
        claims = decode_refresh_token(token)
        if any(claims[key] != admin[key] for key in ("sid", "sub", "ver")):
            raise unauthorized()
        session = sessions.verified_refresh_record(token, claims, repository)
        record = repository.get_record(admin["sub"])
        user = record["_source"] if record else None
        if not active_admin(user, admin["sub"]) or user_version(user) != admin["ver"]:
            raise unauthorized()
        reservation = limiter.reserve(admin["sub"])
        if not verify_password(current, user.get("password_hash") or _DUMMY_HASH):
            raise HTTPException(400, "Incorrect current password")
        limiter.reset(reservation)
        version = repository.replace_password(record, new)
    except LoginLimited as exc:
        raise HTTPException(429, "Too many attempts", headers={"Retry-After": str(exc.retry_after)}) from None
    except jwt.InvalidTokenError:
        raise unauthorized() from None
    except ConflictError:
        raise HTTPException(409, "Account changed. Reload and retry.") from None
    except (StorageError, JWTConfigurationError):
        raise HTTPException(503, "Authentication unavailable") from None

    # The password is committed. A concurrent logout must win over reissuing tokens.
    try:
        access, replacement, expires = sessions.rotate(admin["sid"], session, version)
    except (StorageError, JWTConfigurationError, ConflictError, jwt.InvalidTokenError):
        raise HTTPException(409, "Password changed. Sign in again.",
                            headers={"X-Auth-Reason": "password_changed"}) from None
    set_refresh_cookie(response, replacement, expires)
    return access


@router.post("/refresh")
def refresh(request: Request, response: Response,
            repository: UserRepository = Depends(get_user_repository),
            sessions: SessionRepository = Depends(get_session_repository),
            target: SessionTarget | None = None) -> dict:
    try:
        token = request.cookies.get(COOKIE_NAME, "")
        claims = decode_refresh_token(token)
        if target is not None and target.expected_session_id not in (None, claims["sid"]):
            raise unauthorized()
        access, replacement, expires = sessions.refresh(token, claims, repository)
    except jwt.InvalidTokenError:
        # A delayed error must not delete a newer login cookie.
        raise unauthorized() from None
    except (JWTConfigurationError, StorageError):
        raise HTTPException(503, "Authentication unavailable") from None
    set_refresh_cookie(response, replacement, expires)
    return access


@router.post("/logout", status_code=204)
def logout(request: Request, sessions: SessionRepository = Depends(get_session_repository),
           credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
           target: SessionTarget | None = None) -> Response:
    cookie_sid = access_sid = None
    try:
        token = request.cookies.get(COOKIE_NAME)
        if token:
            try:
                cookie_sid = decode_refresh_token(token)["sid"]
            except jwt.InvalidTokenError:
                pass
        if credentials is not None:
            try:
                access_sid = decode_access_token(credentials.credentials)["sid"]
            except jwt.InvalidTokenError:
                pass
        expected_sid = target.expected_session_id if target else None
        session_id = expected_sid or access_sid or cookie_sid
        if session_id is None or session_id not in (cookie_sid, access_sid):
            raise unauthorized()
        sessions.revoke(session_id)
    except (JWTConfigurationError, StorageError):
        raise HTTPException(503, "Authentication unavailable") from None
    response = Response(status_code=204, headers=NO_STORE)
    if cookie_sid in (None, session_id):
        response.delete_cookie(COOKIE_NAME, path=COOKIE_PATH, httponly=True,
                               secure=config.AUTH_COOKIE_SECURE, samesite="lax")
    return response

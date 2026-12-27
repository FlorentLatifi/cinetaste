from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.routes import api_router
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.middleware import (
    BodySizeLimitMiddleware,
    OriginSecretMiddleware,
    RateLimitMiddleware,
    RequestContextMiddleware,
    SecurityHeadersMiddleware,
)
from app.core.observability import capture_exception, init_observability
from app.domain.exceptions import AppError
from app.infrastructure.cache import close_store


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await close_store()


def create_app() -> FastAPI:
    settings = get_settings()
    # Init early so FastAPI/Starlette integrations wrap the app.
    configure_logging(debug=settings.app_debug)
    init_observability(settings)
    app = FastAPI(
        title=settings.app_name,
        version="0.2.0",
        lifespan=lifespan,
        docs_url="/docs" if not settings.is_production else None,
        redoc_url="/redoc" if not settings.is_production else None,
        openapi_url="/openapi.json" if not settings.is_production else None,
    )

    # Order: last added = outermost for BaseHTTPMiddleware-style stacks.
    # The body limit sits innermost so its 413 still gets security headers,
    # a request id and CORS headers from the layers around it.
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.max_request_body_bytes)
    app.add_middleware(SecurityHeadersMiddleware, settings=settings)
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(RateLimitMiddleware, settings=settings)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    )

    # Outside the rate limiter and CORS, so a request that skipped Vercel is
    # judged before it can use up anything meant for visitors.
    if settings.origin_secret_list:
        app.add_middleware(OriginSecretMiddleware, settings=settings)

    if settings.is_production and settings.trusted_hosts.strip():
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.trusted_host_list)

    @app.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None)
        content = {"code": exc.code, "message": exc.message}
        if request_id:
            content["request_id"] = request_id
        return JSONResponse(
            status_code=exc.status_code, content=content, headers=exc.headers or None
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        """Same {code, message} shape as every other error, plus field details."""
        errors = [
            {
                "field": ".".join(str(part) for part in err.get("loc", ()) if part != "body"),
                "message": err.get("msg", "Invalid value"),
            }
            # A body of thousands of bad rows would otherwise come back many
            # times its own size, and only the first is ever shown.
            for err in exc.errors()[:20]
        ]
        first = errors[0] if errors else {"field": "", "message": "Invalid request"}
        message = f"{first['field']}: {first['message']}" if first["field"] else first["message"]
        return JSONResponse(
            status_code=422,
            content={
                "code": "validation_error",
                "message": message,
                "errors": errors,
                "request_id": getattr(request.state, "request_id", None),
            },
        )

    if not settings.app_debug:

        @app.exception_handler(Exception)
        async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
            request_id = getattr(request.state, "request_id", None)
            capture_exception(
                exc,
                request_id=request_id,
                path=str(request.url.path),
                method=request.method,
            )
            return JSONResponse(
                status_code=500,
                content={
                    "code": "internal_error",
                    "message": "An unexpected error occurred.",
                    "request_id": request_id,
                },
            )

    app.include_router(api_router, prefix=settings.api_prefix)
    return app


app = create_app()

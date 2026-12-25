from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.chat import router as chat_router
from app.api.routes.jobs import router as jobs_router
from app.api.routes.recipes import router as recipes_router
from app.api.routes.remixes import router as remixes_router
from app.api.routes.system import router as system_router
from app.api.routes.tracks import router as tracks_router
from app.audio.preview_cache import prune_preview_cache_safe
from app.core.config import get_settings
from app.core.logging import configure_logging

logger = logging.getLogger("wavecraft.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    settings.storage_path.mkdir(parents=True, exist_ok=True)
    prune_preview_cache_safe(settings)
    logger.info("Starting %s v%s", settings.app_name, settings.app_version)
    yield
    logger.info("Shutting down %s", settings.app_name)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.status_code, "detail": exc.detail}},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"error": {"code": 500, "detail": "Internal server error"}},
        )

    app.include_router(system_router)
    app.include_router(tracks_router)
    app.include_router(jobs_router)
    app.include_router(remixes_router)
    app.include_router(recipes_router)
    app.include_router(chat_router)
    return app


app = create_app()

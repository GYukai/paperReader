from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .database import Base, engine, ensure_schema
from .jobs import start_job_worker, stop_job_worker
from .routers.collections import router as collections_router
from .routers.exports import router as exports_router
from .routers.jobs import router as jobs_router
from .routers.papers import router as papers_router
from .routers.relations import router as relations_router
from .routers.semantic import router as semantic_router
from .routers.tags import router as tags_router

Base.metadata.create_all(bind=engine)
ensure_schema()

app = FastAPI(title="Paper Reader")

for router in (
    papers_router,
    exports_router,
    relations_router,
    semantic_router,
    jobs_router,
    tags_router,
    collections_router,
):
    app.include_router(router)


@app.on_event("startup")
async def startup():
    await start_job_worker()


@app.on_event("shutdown")
async def shutdown():
    await stop_job_worker()


static_dir = os.path.join(os.path.dirname(__file__), "..", "static")
assets_dir = os.path.join(static_dir, "assets")
static_root = os.path.abspath(static_dir)

if os.path.isdir(assets_dir):
    app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


@app.get("/")
def index():
    return FileResponse(os.path.join(static_dir, "index.html"))


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    """Catch-all: serve index.html for any non-API path (SPA routing)."""
    requested_path = os.path.abspath(os.path.join(static_root, full_path))
    if requested_path.startswith(f"{static_root}{os.sep}") and os.path.isfile(requested_path):
        return FileResponse(requested_path)
    return FileResponse(os.path.join(static_dir, "index.html"))

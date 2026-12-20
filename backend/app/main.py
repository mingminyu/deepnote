"""FastAPI entry point. Also serves the Next.js static export when built."""

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .api import router
from .db import init_db

PROJECT_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = PROJECT_ROOT / "web" / "out"


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    from .feature_scheduler import start_scheduler, stop_scheduler

    start_scheduler()
    try:
        yield
    finally:
        stop_scheduler()


app = FastAPI(title="Deepnote API", version="1.0.0", lifespan=lifespan)

allowed = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(router)


if os.getenv("SERVE_STATIC", "true").lower() == "true":

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_static(full_path: str):
        if not OUT_DIR.is_dir():
            return JSONResponse(
                {"detail": "前端尚未构建，请先执行 npm run build"}, status_code=404
            )
        clean = full_path.strip("/")
        if clean.startswith("api/"):
            return JSONResponse({"detail": "Not Found"}, status_code=404)

        base = (OUT_DIR / clean).resolve() if clean else OUT_DIR.resolve()
        if base != OUT_DIR.resolve() and OUT_DIR.resolve() not in base.parents:
            return JSONResponse({"detail": "Forbidden"}, status_code=403)

        # Real assets (_next/static/*, favicon, etc.) must be served verbatim.
        if base.is_file():
            return FileResponse(base)
        for candidate in (base / "index.html", Path(str(base) + ".html")):
            if candidate.is_file():
                return FileResponse(candidate)

        index = OUT_DIR / "index.html"
        if index.is_file():
            return FileResponse(index)
        return JSONResponse({"detail": "Not Found"}, status_code=404)

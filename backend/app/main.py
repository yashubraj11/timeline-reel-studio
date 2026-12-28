from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as api_router

app = FastAPI(
    title="Timeline Reel Studio API",
    description="Converts Google Maps Timeline JSON exports into cinematic 9:16 vertical MP4 travel reels.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)


@app.get("/")
def root():
    return {
        "app": "Timeline Reel Studio",
        "status": "running",
        "docs": "/docs",
    }

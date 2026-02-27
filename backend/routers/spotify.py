"""
Spotify integration placeholder.

Spotify podcast access requires Partner Program approval.
This router provides a status endpoint and placeholder OAuth stubs.
Full implementation pending Spotify for Creators approval.
"""

from fastapi import APIRouter

router = APIRouter(prefix="/spotify", tags=["spotify"])


@router.get("/status")
async def spotify_status() -> dict:
    return {
        "available": False,
        "message": "Spotify integration requires Partner Program approval. Coming soon.",
        "info_url": "https://podcasters.spotify.com",
    }

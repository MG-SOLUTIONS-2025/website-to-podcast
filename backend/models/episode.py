from datetime import datetime

from pydantic import BaseModel, field_validator


class EpisodeMetadata(BaseModel):
    title: str
    byline: str
    url: str
    category: str = "general"
    duration_seconds: int = 0


class Episode(BaseModel):
    guid: str
    title: str
    description: str
    audio_url: str
    article_url: str
    author: str
    category: str
    duration_seconds: int
    pub_date: datetime
    file_size_bytes: int

    @field_validator("title")
    @classmethod
    def title_nonempty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("title must not be empty")
        return v

    @field_validator("duration_seconds")
    @classmethod
    def duration_nonnegative(cls, v: int) -> int:
        if v < 0:
            raise ValueError("duration_seconds must be >= 0")
        return v

    @field_validator("file_size_bytes")
    @classmethod
    def file_size_positive(cls, v: int) -> int:
        if v <= 0:
            raise ValueError("file_size_bytes must be > 0")
        return v

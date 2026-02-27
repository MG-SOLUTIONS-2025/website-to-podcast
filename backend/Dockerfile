FROM python:3.13-slim

# Set working directory
WORKDIR /app

# Install uv for fast dependency resolution
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

# Copy dependency files first for layer caching
COPY pyproject.toml ./
COPY backend/ ./backend/

# Install dependencies (no dev deps in production)
RUN uv sync --no-dev

# Expose port
EXPOSE 8080

# Run uvicorn via uv
CMD ["uv", "run", "uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8080"]

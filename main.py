"""
Root entry point — placeholder for the website-to-audio monorepo.

The actual components are:
  - extension/  : Browser extension (TypeScript + Vite)
  - backend/    : Python FastAPI backend (GCP Cloud Run)
  - scripts/    : One-time utility scripts

To run the backend locally:
    cd backend && uv run uvicorn backend.main:app --reload

To build the extension:
    cd extension && npm install && npm run build

To export GLiNER2 ONNX weights:
    uv run scripts/export_gliner2_onnx.py
"""


def main() -> None:
    print("website-to-audio monorepo")
    print("  extension/  — Browser extension (TypeScript + Vite + MV3)")
    print("  backend/    — FastAPI backend (GCP Cloud Run)")
    print("  scripts/    — Utility scripts")


if __name__ == "__main__":
    main()

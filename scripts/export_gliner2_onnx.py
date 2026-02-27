"""
One-time export of GLiNER2 weights to ONNX format.

Usage:
    uv run scripts/export_gliner2_onnx.py

Writes the ONNX model to extension/models/gliner_medium-v2.1/

Requirements (install before running):
    uv add optimum[exporters] transformers torch

The resulting model (~400MB) is loaded by extension/src/utils/ner.ts
via @huggingface/transformers at runtime (cached in IndexedDB after first load).
"""

import sys
from pathlib import Path

OUTPUT_DIR = Path(__file__).parent.parent / "extension" / "models" / "gliner_medium-v2.1"
MODEL_ID = "urchade/gliner_medium-v2.1"


def check_dependencies() -> None:
    missing = []
    for pkg in ["optimum", "transformers", "torch"]:
        try:
            __import__(pkg)
        except ImportError:
            missing.append(pkg)

    if missing:
        print(f"Missing dependencies: {', '.join(missing)}")
        print("Install with: uv add optimum[exporters] transformers torch")
        sys.exit(1)


def export_model() -> None:
    check_dependencies()

    from optimum.exporters.onnx import main_export  # type: ignore[import-untyped]

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    print(f"Exporting {MODEL_ID} to ONNX...")
    print(f"Output directory: {OUTPUT_DIR}")
    print("This may take several minutes on first run (downloads ~400MB).\n")

    main_export(
        model_name_or_path=MODEL_ID,
        output=str(OUTPUT_DIR),
        task="token-classification",
        opset=17,
        optimize="O2",  # Basic optimizations safe for all hardware
        monolith=True,  # Single ONNX file
    )

    onnx_files = list(OUTPUT_DIR.glob("*.onnx"))
    if onnx_files:
        size_mb = sum(f.stat().st_size for f in onnx_files) / (1024 * 1024)
        print(f"\nExport complete! Files written to: {OUTPUT_DIR}")
        print(f"Total ONNX size: {size_mb:.1f}MB")
        for f in onnx_files:
            print(f"  {f.name} ({f.stat().st_size / (1024*1024):.1f}MB)")
    else:
        print("\nWarning: No .onnx files found in output directory.")
        sys.exit(1)


if __name__ == "__main__":
    export_model()

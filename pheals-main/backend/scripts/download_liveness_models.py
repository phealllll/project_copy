import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.liveness import ensure_liveness_models


def main() -> None:
    ensure_liveness_models(verbose=True)


if __name__ == "__main__":
    main()
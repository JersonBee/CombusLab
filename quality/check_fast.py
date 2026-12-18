"""Run the small, real-source pipeline and parser checks without remote services."""
from pathlib import Path
import hashlib
import json
import shutil
import tempfile
import unittest
from unittest.mock import patch

from src import build_dataset

ROOT = Path(__file__).resolve().parents[1]


def main():
    # Never overwrite a developer's downloaded sources or historical release.
    with tempfile.TemporaryDirectory(prefix="combuslab-quality-") as work:
        base = Path(work)
        shutil.copytree(ROOT / "tests/fixtures/nasa", base / "data/raw")
        pins = (ROOT / 'requirements.txt').read_bytes()
        (base / 'requirements.txt').write_bytes(pins)
        for item in json.loads((base / "data/raw/manifest.json").read_text(encoding="utf-8")):
            if hashlib.sha256((base / item["local_file"]).read_bytes()).hexdigest() != item["sha256"]:
                raise ValueError("A committed NASA source fixture has changed")
        with patch.object(build_dataset, "ROOT", base), patch.object(build_dataset, "DATA", base / "data"):
            build_dataset.main()
            if (base / 'requirements.txt').read_bytes() != pins:
                raise ValueError('The data build changed its dependency pins')
            suite = unittest.TestSuite()
            for pattern in ("test_pipeline.py", "test_acme_quality.py", "test_quality_contracts.py", "test_forecast_protocol.py", "test_forecast_training.py"):
                suite.addTests(unittest.defaultTestLoader.discover(str(ROOT / "tests"), pattern=pattern))
            # test_pipeline imports ROOT from the patched module on first load.
            result = unittest.TextTestRunner(verbosity=2).run(suite)
            if not result.wasSuccessful():
                raise SystemExit(1)
            if result.skipped:
                raise SystemExit("Mandatory fast checks were skipped")


if __name__ == "__main__":
    main()

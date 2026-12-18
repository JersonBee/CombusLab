"""Package only the explicit scientific inputs and tests for a Colab UI upload."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "forecast/__init__.py", "forecast/protocol.py",
    "tests/test_forecast_protocol.py", "forecast/reports/data-readiness.json",
    "forecast-results/colab-data.json.gz",
)

RUNNER = '''import gzip, hashlib, json, platform, sys, unittest
from pathlib import Path
from forecast.protocol import Grid, digest, history, targets, validate_partition

root = Path(__file__).resolve().parent
manifest = json.loads((root / "forecast/reports/data-readiness.json").read_text())
expected = manifest.pop("manifest_sha256")
assert digest(manifest) == expected, "Manifest hash mismatch"
manifest["manifest_sha256"] = expected
payload = json.loads(gzip.decompress((root / "forecast-results/colab-data.json.gz").read_bytes()))
assert payload["manifest"] == manifest, "Bundle provenance mismatch"
assert set(payload["grids"]) == set(manifest["split"]["development"] + manifest["split"]["final"])
checks = 0
for trial in manifest["trials"]:
    key = trial["experiment_id"]
    for hz in (1, 5):
        grid = Grid(key, hz, tuple(None if row is None else tuple(row)
                   for row in payload["grids"][key][str(hz)]))
        for origin in trial["common_selection_origins_s"]:
            for hist in (30, 60):
                observed = history(grid, origin, hist)
                future = targets(grid, origin, 30)
                assert len(observed) == hist * hz
                assert len(future) == 30 * hz
                assert targets(grid, origin, 5) == future[:5 * hz]
                assert targets(grid, origin, 10) == future[:10 * hz]
                checks += 1
suite = unittest.defaultTestLoader.discover(str(root / "tests"), pattern="test_forecast_protocol.py")
result = unittest.TextTestRunner(verbosity=2).run(suite)
assert result.wasSuccessful() and not result.skipped, "Contract regressions failed"
report = {"status": "COMBUSLAB_STAGE0_COLAB_OK", "python": sys.version.split()[0],
    "platform": platform.system(), "manifest_sha256": expected,
    "common_window_checks": checks, "tests_run": result.testsRun,
    "failures": len(result.failures), "errors": len(result.errors), "models_trained": False}
(root / "colab-validation.json").write_text(json.dumps(report, indent=2) + "\\n")
print(json.dumps(report, indent=2))
'''


def main():
    dest = ROOT / "forecast-results/stage0-colab.zip"
    dest.parent.mkdir(parents=True, exist_ok=True)
    hashes = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES}
    with ZipFile(dest, "w", ZIP_DEFLATED) as archive:
        def write(name, data):
            info = ZipInfo(name, date_time=(2026, 12, 18, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            archive.writestr(info, data)
        for name in FILES:
            write(name, (ROOT / name).read_bytes())
        write("validate_stage0.py", RUNNER)
        write("file-hashes.json", json.dumps(hashes, indent=2))
    sha = hashlib.sha256(dest.read_bytes()).hexdigest()
    code = f'''from pathlib import Path
from zipfile import ZipFile
import hashlib, json, subprocess, sys
archive_path = Path("/content/stage0-colab.zip")
assert hashlib.sha256(archive_path.read_bytes()).hexdigest() == "{sha}", "Unexpected upload"
workspace = Path("/content/combuslab-stage0")
workspace.mkdir(exist_ok=True)
with ZipFile(archive_path) as archive:
    for name in archive.namelist():
        destination = (workspace / name).resolve()
        assert workspace.resolve() in destination.parents, "Unsafe archive member"
    archive.extractall(workspace)
hashes = json.loads((workspace / "file-hashes.json").read_text())
for name, expected in hashes.items():
    assert hashlib.sha256((workspace / name).read_bytes()).hexdigest() == expected, name
subprocess.run([sys.executable, "validate_stage0.py"], cwd=workspace, check=True)
print((workspace / "colab-validation.json").read_text())
'''
    (dest.parent / "run-stage0-colab.py").write_text(code, encoding="utf-8")
    notebook = {"nbformat": 4, "nbformat_minor": 5,
        "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3"}},
        "cells": [
            {"cell_type": "markdown", "id": "stage0-intro", "metadata": {}, "source": [
                "# CombusLab · Forecast Lab data contracts\n",
                "Upload `stage0-colab.zip` to the runtime Files panel, then run the next cell.\n",
                "This validates frozen data and leakage regressions. It does not train or evaluate a predictive model.\n"]},
            {"cell_type": "code", "id": "stage0-check", "metadata": {},
             "execution_count": None, "outputs": [], "source": code.splitlines(keepends=True)}]}
    (ROOT / "forecast/notebooks").mkdir(parents=True, exist_ok=True)
    (ROOT / "forecast/notebooks/01_data_contracts.ipynb").write_text(
        json.dumps(notebook, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"archive": str(dest), "sha256": sha, "bytes": dest.stat().st_size,
                      "files": list(FILES)}, indent=2))


if __name__ == "__main__":
    main()

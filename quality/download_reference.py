"""Download only the 13 calibrated sensor workbooks, streaming with size limits."""
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def main():
    inventory = json.loads((ROOT / "data/inventory/files.json").read_text(encoding="utf-8"))
    files = [item for item in inventory if item["investigation_id"] in ("PSI-98", "PSI-99", "PSI-100")
             and item["file_name"].lower().endswith(".xlsx")
             and ("sensor data" in item["file_name"].lower() or item["file_name"].lower().endswith(" sensors.xlsx"))]
    if len(files) != 13 or sum(item["bytes"] for item in files) > 350_000_000:
        raise ValueError("Sensor inventory differs from the audited release; review before downloading")
    dest = ROOT / "quality-results/sensors"
    dest.mkdir(parents=True, exist_ok=True)

    def download(item):
        if item["restricted"] or not 0 < item["bytes"] <= 64_000_000:
            raise ValueError("Restricted or unexpectedly large source")
        target = dest / (item["file_id"] + ".xlsx")
        if not target.exists():
            endpoint = "https://psi.nasa.gov/geode-py/ws/studies/" + item["investigation_id"] + "/download?" + urlencode({
                "file": item["file_id"], "version": item["file_version"], "redirect": "false"})
            with urlopen(endpoint, timeout=30) as response:
                signed = response.read().decode().strip().strip('"')
            if not signed.startswith("https://"):
                raise ValueError("Unexpected PSI download response")
            part = target.with_suffix(".part")
            size = 0
            try:
                with urlopen(signed, timeout=45) as response, part.open("wb") as output:
                    while chunk := response.read(1024 * 1024):
                        size += len(chunk)
                        if size > item["bytes"]:
                            raise ValueError("Source exceeds declared size")
                        output.write(chunk)
                if size != item["bytes"]:
                    raise ValueError("Source size mismatch")
                part.replace(target)
            finally:
                part.unlink(missing_ok=True)
        with target.open("rb") as stream:
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        if target.stat().st_size != item["bytes"]:
            raise ValueError("Cached source size mismatch")
        print("Verified", item["investigation_id"], item["file_name"], flush=True)
        return {**item, "local_file": str(target.relative_to(ROOT)), "sha256": checksum}

    with ThreadPoolExecutor(max_workers=2) as executor:
        manifest = list(executor.map(download, files))
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

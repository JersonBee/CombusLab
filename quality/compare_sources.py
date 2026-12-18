"""Compare all published calibrated gas readings with original NASA worksheet XML.

This reader is independent of the pandas/Calamine ingestion code. Workbooks and
worksheet rows are streamed one at a time; the historical master is not rebuilt.
"""
import hashlib
import json
import math
import posixpath
import re
from pathlib import Path
from zipfile import ZipFile

import duckdb
from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def cells(row):
    return {re.sub(r"[0-9]+$", "", cell.get("r")): cell for cell in row}


def numeric(cell):
    if cell is None or cell.get("t") in ("s", "str", "inlineStr", "b", "e"):
        return None
    node = cell.find("s:v", NS)
    if node is None:
        return None
    try:
        number = float(node.text)
        return number if math.isfinite(number) else None
    except (ValueError, TypeError):
        return None


def worksheet_path(archive):
    workbook = etree.fromstring(archive.read("xl/workbook.xml"))
    sheet = next(item for item in workbook.find("s:sheets", NS) if item.get("name") == "Calibrated Data")
    relationship = sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
    links = etree.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    target = next(item.get("Target") for item in links if item.get("Id") == relationship)
    return target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)


def shared_values(archive, required):
    result = {}
    if not required:
        return result
    with archive.open("xl/sharedStrings.xml") as stream:
        for index, (_, item) in enumerate(etree.iterparse(stream, events=("end",), tag="{*}si")):
            if index in required:
                result[index] = "".join(item.itertext())
            item.clear()
            while item.getprevious() is not None:
                del item.getparent()[0]
            if index >= max(required):
                break
    return result


def read_label(cell, shared):
    if cell is None:
        return ""
    node = cell.find("s:v", NS)
    if cell.get("t") == "s":
        return shared[int(node.text)].strip()
    if cell.get("t") == "inlineStr":
        return "".join(cell.itertext()).strip()
    return (node.text or "").strip() if node is not None else ""


def source_trial(item, catalog):
    """Verify which original experimental-table trial owns a sensor workbook."""
    sample = re.search(r'\bSample ([1-9][0-9]*)\b', item['file_name'], re.I)
    if sample is None:
        raise ValueError('Sensor source lacks an unambiguous sample identifier')
    test = ('2-' if item['investigation_id'] == 'PSI-99' else 'S') + sample[1]
    matches = [row['experiment_id'] for row in catalog if row['investigation_id'] == item['investigation_id'] and row['source_test_id'] == test]
    if len(matches) != 1:
        raise ValueError('Sensor source does not resolve to exactly one original-table trial')
    return matches[0]


def compare_workbook(path, expected):
    """Expected maps original source row to epoch, relative time, O2 and CO2."""
    seen = set()
    clock_zero = None
    maximum_error = 0.0
    with ZipFile(path) as archive:
        worksheet = worksheet_path(archive)
        with archive.open(worksheet) as stream:
            headers = []
            for _, row in etree.iterparse(stream, events=("end",), tag="{*}row"):
                if int(row.get("r")) > 2:
                    break
                headers.append(cells(row))
            required = {int(c.find("s:v", NS).text) for row in headers for c in row.values() if c.get("t") == "s"}
            shared = shared_values(archive, required)
            names = {read_label(cell, shared).lower(): column for column, cell in headers[0].items()}
            columns = {key: names[name] for key, name in {"elapsed": "elapsed time (s)", "epoch": "epoch time", "o2": "o2", "co2": "co2"}.items()}
            if any(read_label(headers[1].get(columns[channel]), shared) != "%" for channel in ("o2", "co2")):
                raise ValueError("Gas source units differ from the verified release")
        with archive.open(worksheet) as stream:
            for _, row in etree.iterparse(stream, events=("end",), tag="{*}row"):
                row_number = int(row.get("r"))
                values = cells(row)
                elapsed = numeric(values.get(columns["elapsed"]))
                if row_number >= 3 and elapsed is not None:
                    if row_number not in expected:
                        raise ValueError(f"Original calibrated row is absent from publication: {row_number}")
                    epoch, relative, o2, co2 = expected[row_number]
                    source_epoch = numeric(values.get(columns["epoch"]))
                    if source_epoch is None or source_epoch != int(epoch):
                        raise ValueError(f"Epoch differs at source row {row_number}")
                    clock_zero = source_epoch if clock_zero is None else clock_zero
                    if abs(relative - (source_epoch - clock_zero) / 1000) > 1e-9 or abs(source_epoch-clock_zero-elapsed*1000) > 0.5:
                        raise ValueError(f"Relative clock differs at source row {row_number}")
                    for channel, published in (("o2", o2), ("co2", co2)):
                        original = numeric(values.get(columns[channel]))
                        if (original is None) != (published is None):
                            raise ValueError(f"Null mask differs: {channel} at row {row_number}")
                        if original is not None:
                            error = abs(original - published)
                            maximum_error = max(maximum_error, error)
                            if not math.isclose(original, published, rel_tol=1e-12, abs_tol=1e-12):
                                raise ValueError(f"Value differs: {channel} at row {row_number}")
                    seen.add(row_number)
                row.clear()
                while row.getprevious() is not None:
                    del row.getparent()[0]
    if seen != set(expected):
        raise ValueError("Published source rows are absent from the original worksheet")
    return {"rows": len(seen), "maximum_gas_error": maximum_error}


def main():
    folder = ROOT / "quality-results"
    published = json.loads((folder / "published.json").read_text(encoding="utf-8"))
    readings = folder / "measurements.ndjson"
    with readings.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != published["measurementSha256"]:
            raise ValueError("The audited database snapshot has changed")
    manifest = json.loads((folder / "sensors/manifest.json").read_text(encoding="utf-8"))
    results = []
    with duckdb.connect() as db:
        db.execute("SET memory_limit='256MB'")
        db.execute("SET threads=2")
        db.execute("CREATE TABLE published AS SELECT * FROM read_ndjson_auto(?)", [str(readings)])
        actual_files = {row[0] for row in db.execute("SELECT DISTINCT saffire_file_id FROM published WHERE saffire_file_id IS NOT NULL").fetchall()}
        if actual_files != {item["file_id"] for item in manifest}:
            raise ValueError("The source manifest does not cover every published calibrated file")
        for item in manifest:
            trial = source_trial(item, published['tables']['experiment_catalog'])
            linked = db.execute('SELECT DISTINCT experiment_id FROM published WHERE saffire_file_id=?', [item['file_id']]).fetchall()
            if linked != [(trial,)]:
                raise ValueError('Published sensor file is assigned to the wrong trial')
            path = ROOT / item["local_file"]
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != item["sha256"]:
                    raise ValueError("Source workbook checksum mismatch")
            expected = {int(row): (epoch, time, o2, co2) for row, epoch, time, o2, co2 in db.execute(
                "SELECT saffire_source_row, epoch_ms, time_s, o2, co2 FROM published WHERE saffire_file_id=?", [item["file_id"]]).fetchall()}
            metadata = next(row for row in published['tables']['experiment_catalog'] if row['experiment_id'] == trial)
            telemetry_rows = db.execute('SELECT count(*) FROM published WHERE experiment_id=? AND cygnus_file_id IS NOT NULL', [trial]).fetchone()[0]
            if len(expected) != int(metadata['saffire_filas'] or 0) or telemetry_rows != int(metadata['cygnus_filas'] or 0):
                raise ValueError('Per-trial catalog coverage differs from published measurements')
            result = {"file_id": item["file_id"], "experiment_id": trial, "investigation_id": item["investigation_id"], "sha256": item["sha256"],
                      "telemetry_rows": telemetry_rows, **compare_workbook(path, expected)}
            results.append(result)
            print("Source values reconciled", item["investigation_id"], result["rows"], flush=True)
    if sum(item["rows"] for item in results) != 225300:
        raise ValueError("Unexpected calibrated row count")
    report = {"status": "passed", "scope": "all 225300 calibrated O2/CO2 rows, original epochs, relative clocks, units and null positions",
              "files": results, "limitations": ["Physical sensor calibration and response delays are not independently revalidated.",
              "Other sensor channels and original telemetry values require their own source comparison; SQL invariants cover their published clocks and policy."]}
    (folder / "source-comparison.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

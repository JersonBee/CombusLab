"""Source-specific ACME regressions; fixtures are synthetic, not NASA records."""
import csv
import hashlib
import io
import json
import unittest
from unittest.mock import patch

from src import prepare_acme_cld as acme


def source(*rows):
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(acme.HEADERS)
    for day, count, kind in rows:
        writer.writerow([kind, day, "MFC-1", "MFC-2", "Bottle-7", "", count, ""])
    return buffer.getvalue().encode("utf-8")


def parse_fixture(raw):
    # Isolate semantic validation while keeping the production checksum gate intact.
    with patch.object(acme, "SHA256", hashlib.sha256(raw).hexdigest()):
        return acme.read_days(raw)


class AcmeQualityTests(unittest.TestCase):
    def test_original_source_and_bundled_snapshot_match(self):
        actual = acme.read_days(acme.SOURCE.read_bytes())
        snapshot = json.loads(acme.OUTPUT.read_text(encoding="utf-8"))
        self.assertEqual(actual, snapshot["rows"])
        self.assertEqual(len(actual), 32)
        self.assertEqual(sum(row["flames_ignited"] for row in actual), 344)
        self.assertEqual(snapshot["source"]["sha256"], acme.SHA256)

    def test_zero_and_valid_leap_day_are_preserved(self):
        rows = parse_fixture(source(("20366", "0", "Coflow"), ("20060", "3", "Coflow")))
        self.assertEqual([row["date"] for row in rows], ["2020-02-29", "2020-12-31"])
        self.assertEqual(rows[1]["flames_ignited"], 0)
        self.assertNotIn("ignition_rate", rows[0])

    def test_rejects_invalid_days_counts_and_types(self):
        for day, count, kind in [
            ("20000", "1", "Coflow"), ("19366", "1", "Coflow"),
            ("20367", "1", "Coflow"), ("20００１", "1", "Coflow"),
            ("20001", "-1", "Coflow"), ("20001", "1.5", "Coflow"),
            ("20001", "", "Coflow"), ("20001", "１", "Coflow"),
            ("20001", "2", "   "),
        ]:
            with self.subTest(day=day, count=count, kind=kind), self.assertRaises(ValueError):
                parse_fixture(source((day, count, kind)))

    def test_rejects_duplicate_source_days(self):
        with self.assertRaises(ValueError):
            parse_fixture(source(("20001", "2", "Coflow"), ("20001", "3", "Smoke")))

    def test_rejects_changed_checksum_and_headers(self):
        with self.assertRaises(ValueError):
            acme.read_days(acme.SOURCE.read_bytes() + b"\n")
        with self.assertRaises(ValueError):
            parse_fixture(source(("20001", "2", "Coflow")).replace(b"Test Day", b"Date"))

    def test_rejects_ragged_and_empty_source_tables(self):
        for raw in [source(), source(("20001", "2", "Coflow")).replace(b",\r\n", b",extra,\r\n"),
                    b",".join(name.encode() for name in acme.HEADERS) + b"\nCoflow,20001\n"]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_fixture(raw)


if __name__ == "__main__":
    unittest.main()

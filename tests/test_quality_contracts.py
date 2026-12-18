"""Golden cases for scientific meaning, provenance and the independent XML audit."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from quality.compare_sources import compare_workbook, source_trial

ROOT = Path(__file__).resolve().parents[1]


def workbook(path, *, o2="0", units="%", epoch="1000", elapsed="0"):
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    def label(address, text):
        return f'<c r="{address}" t="inlineStr"><is><t>{text}</t></is></c>'
    headers = '<row r="1">' + ''.join(label(f'{col}1', text) for col, text in
        zip('ABFG', ['Elapsed Time (s)', 'Epoch Time', 'CO2', 'O2'])) + '</row>'
    unit_row = '<row r="2">' + label('F2', units) + label('G2', units) + '</row>'
    data = f'<row r="3"><c r="A3"><v>{elapsed}</v></c><c r="B3"><v>{epoch}</v></c>'
    data += '<c r="F3"><v>-0.01</v></c>'
    data += f'<c r="G3"><v>{o2}</v></c></row>' if o2 is not None else '</row>'
    with ZipFile(path, 'w') as archive:
        archive.writestr('xl/workbook.xml', f'<workbook xmlns="{ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Calibrated Data" r:id="r1"/></sheets></workbook>')
        archive.writestr('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>')
        archive.writestr('xl/worksheets/sheet1.xml', f'<worksheet xmlns="{ns}"><sheetData>{headers}{unit_row}{data}</sheetData></worksheet>')


class QualityContractTests(unittest.TestCase):
    def test_sensor_files_resolve_to_the_original_experimental_trial(self):
        catalog = [{'investigation_id': 'PSI-98', 'source_test_id': 'S1', 'experiment_id': 'PSI-98:S1:r2'},
                   {'investigation_id': 'PSI-99', 'source_test_id': '2-9', 'experiment_id': 'PSI-99:2-9:r10'}]
        self.assertEqual(source_trial({'investigation_id': 'PSI-98', 'file_name': 'SAFFIRE-I Sample 1 Sensors.xlsx'}, catalog), 'PSI-98:S1:r2')
        self.assertEqual(source_trial({'investigation_id': 'PSI-99', 'file_name': 'SAFFIRE-II Sample 9 Sensors.xlsx'}, catalog), 'PSI-99:2-9:r10')

    def test_sensor_files_cannot_use_an_unmatched_or_ambiguous_trial(self):
        item = {'investigation_id': 'PSI-98', 'file_name': 'Sample 1 Sensors.xlsx'}
        with self.assertRaises(ValueError):
            source_trial(item, [])
        row = {'investigation_id': 'PSI-98', 'source_test_id': 'S1', 'experiment_id': 'trial'}
        with self.assertRaises(ValueError):
            source_trial(item, [row, row])
        with self.assertRaises(ValueError):
            source_trial({**item, 'file_name': 'Sensors.xlsx'}, [row])

    def test_source_fixture_versions_and_hashes_are_pinned(self):
        folder = ROOT / 'tests/fixtures/nasa'
        manifest = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual({r['investigation_id']: r['repository_version'] for r in manifest},
                         {'PSI-98': 4, 'PSI-99': 5, 'PSI-100': 4, 'PSI-26': 4, 'PSI-25': 4})
        for item in manifest:
            raw = (folder / (item['investigation_id'] + '.csv')).read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), item['sha256'])
            self.assertEqual(len(raw), item['bytes'])
            self.assertEqual(item['landing_url'], 'https://psi.nasa.gov/physci/repo/data/investigations/' + item['investigation_id'])

    def test_xml_reader_preserves_zero_and_negative_instrument_baselines(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'source.xlsx'
            workbook(path)
            self.assertEqual(compare_workbook(path, {3: ('1000', 0, 0, -0.01)}), {'rows': 1, 'maximum_gas_error': 0})

    def test_xml_reader_preserves_missing_values_and_rejects_wrong_values(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'source.xlsx'
            workbook(path, o2=None)
            self.assertEqual(compare_workbook(path, {3: ('1000', 0, None, -0.01)})['rows'], 1)
            for expected in [{3: ('1000', 0, 0, -0.01)}, {3: ('1000', 1, None, -0.01)},
                             {3: ('1001', 0, None, -0.01)}, {}]:
                with self.subTest(expected=expected), self.assertRaises(ValueError):
                    compare_workbook(path, expected)

    def test_xml_reader_rejects_undocumented_units_and_omitted_source_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'source.xlsx'
            workbook(path, units='ppm')
            with self.assertRaises(ValueError):
                compare_workbook(path, {3: ('1000', 0, 0, -0.01)})
            workbook(path)
            with self.assertRaises(ValueError):
                compare_workbook(path, {3: ('1000', 0, 0, -0.01), 4: ('1001', .001, 0, 0)})

    def test_packaging_guides_exist(self):
        for module in ['prepare_app_data.py', 'package_expanded.py']:
            code = (ROOT / 'src' / module).read_text(encoding='utf-8')
            self.assertNotIn('DATOS_APLICATIVO.md', code)
            self.assertNotIn('DATASET_README.md', code)
            self.assertIn('README.en.md', code)
        self.assertTrue((ROOT / 'datasets/README.en.md').is_file())


if __name__ == '__main__':
    unittest.main()

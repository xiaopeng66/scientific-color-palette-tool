"""Run with: python -I -S -B -X utf8 -m unittest discover -s tests -p test_verify_paper_package.py -v"""

from contextlib import redirect_stdout
from io import BytesIO, StringIO
import math
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from unittest.mock import patch
from zipfile import ZIP_BZIP2, ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
VALIDATOR = runpy.run_path(str(ROOT / 'scripts/verify-paper-package.py'))
VALIDATOR_GLOBALS = VALIDATOR['verify'].__globals__
SVG = '{http://www.w3.org/2000/svg}'
FONT = 'Arial, Microsoft YaHei, PingFang SC, sans-serif'


class ArchiveResourceLimitTests(unittest.TestCase):
    def make_archive(self, entries):
        output = BytesIO()
        with ZipFile(output, 'w', compression=ZIP_DEFLATED) as archive:
            for name, payload in entries:
                archive.writestr(name, payload)
        return output.getvalue()

    def test_regular_zip_directory_is_accepted(self):
        data = self.make_archive([('manifest.json', b'{}'), ('payload.txt', b'palette')])
        self.assertEqual(VALIDATOR['check_archive_directory'](data), 2)

    def test_input_limit_is_checked_before_zipfile_construction(self):
        data = self.make_archive([('manifest.json', b'{}')])
        limits = {'MAX_ARCHIVE_BYTES': len(data) - 1, 'ZipFile': lambda *args, **kwargs: self.fail('opened ZIP')}
        with patch.dict(VALIDATOR_GLOBALS, limits):
            with self.assertRaisesRegex(VALIDATOR['InvalidPackage'], '32 MiB'):
                VALIDATOR['verify'](data, [])

    def test_entry_count_is_checked_before_zipfile_construction(self):
        data = self.make_archive([(f'item-{index}', b'') for index in range(33)])
        with patch.dict(VALIDATOR_GLOBALS, {'ZipFile': lambda *args, **kwargs: self.fail('opened ZIP')}):
            with self.assertRaisesRegex(VALIDATOR['InvalidPackage'], 'too many entries'):
                VALIDATOR['verify'](data, [])

    def test_member_size_is_checked_before_payload_decompression(self):
        data = self.make_archive([('manifest.json', b'x' * (256 * 1024))])
        with patch.dict(VALIDATOR_GLOBALS, {'MAX_MEMBER_BYTES': 1024}), patch.object(ZipFile, 'read', side_effect=AssertionError('decompressed')):
            with self.assertRaisesRegex(VALIDATOR['InvalidPackage'], '16 MiB'):
                VALIDATOR['read_archive'](data, [])

    def test_total_uncompressed_size_is_checked_before_payload_decompression(self):
        data = self.make_archive([('one.txt', b'123456'), ('two.txt', b'abcdef')])
        limits = {'MAX_MEMBER_BYTES': 8, 'MAX_TOTAL_UNCOMPRESSED_BYTES': 10}
        with patch.dict(VALIDATOR_GLOBALS, limits), patch.object(ZipFile, 'read', side_effect=AssertionError('decompressed')):
            with self.assertRaisesRegex(VALIDATOR['InvalidPackage'], 'expands beyond 32 MiB'):
                VALIDATOR['read_archive'](data, [])

    def test_unbounded_zip_compression_methods_are_rejected_before_read(self):
        output = BytesIO()
        with ZipFile(output, 'w', compression=ZIP_BZIP2) as archive:
            archive.writestr('manifest.json', b'{}')
        with patch.object(ZipFile, 'read', side_effect=AssertionError('decompressed')):
            with self.assertRaisesRegex(VALIDATOR['InvalidPackage'], 'Unsupported ZIP compression method'):
                VALIDATOR['read_archive'](output.getvalue(), [])

    def test_cli_rejects_oversized_file_before_opening_it(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'oversized.zip'
            path.write_bytes(b'x' * 17)
            output = StringIO()
            with patch.dict(VALIDATOR_GLOBALS, {'MAX_ARCHIVE_BYTES': 16}), patch.object(Path, 'open', side_effect=AssertionError('opened file')):
                with patch.object(sys, 'argv', ['verify-paper-package.py', str(path)]), redirect_stdout(output):
                    exit_code = VALIDATOR['main']()
            self.assertEqual(exit_code, 1)
            self.assertIn('ZIP exceeds 32 MiB limit', output.getvalue())


class EffectiveTextSizeTests(unittest.TestCase):
    def setUp(self):
        self.palette = dict(chartKind='line', colors=['#123456'], redundantEncoding=False,
                            settings=dict(background='#FFFFFF', fontFamily='Arial', fontSize=12,
                                          lineStyle='solid', lineWidth=1, pointSize=6, axisWidth=1))
        self.document = ET.fromstring(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="100mm" height="60mm">
<rect x="0" y="0" width="200" height="120" fill="#FFFFFF"/>
<g data-panel="line"><g data-layer="axes" fill="#18313D" font-family="{FONT}" font-size="12">
<text x="40" y="60">A<tspan baseline-shift="super" font-size="72%">2</tspan></text>
</g></g><text x="20" y="105" fill="#18313D" font-family="{FONT}" font-size="12" opacity=".75">Proof</text>
</svg>''')
        self.text = self.document.find(f'.//{SVG}g/{SVG}g/{SVG}text')
        self.exponent = self.text.find(SVG + 'tspan')

    def check(self):
        VALIDATOR['check_svg_rendering'](self.document, 'figure-demo-normal.svg', self.palette)

    def around_anchor(self, node, operation):
        node.set('transform', f'translate(40 60) {operation} translate(-40 -60)')

    def test_minimum_scale_stays_stable_for_rotations_shear_and_extreme_magnitudes(self):
        diagonal = [(1, 1), (2, .5), (1e300, 1), (1e150, 1e-150), (1e200, 1e-200),
                    (1, 1e-300), (1e308, 1e308), (1e-300, 1e-300), (-2, .5), (2, -.5)]
        for horizontal, vertical in diagonal:
            with self.subTest(diagonal=(horizontal, vertical)):
                actual = VALIDATOR['svg_minimum_scale']((horizontal, 0, 0, vertical, 0, 0))
                self.assertTrue(math.isclose(actual, min(abs(horizontal), abs(vertical)), rel_tol=1e-14))
        angle = math.radians(37)
        self.assertAlmostEqual(VALIDATOR['svg_minimum_scale']((math.cos(angle), math.sin(angle), -math.sin(angle), math.cos(angle), 0, 0)), 1)
        self.assertAlmostEqual(VALIDATOR['svg_minimum_scale']((1, 0, 1, 1, 0, 0)), (math.sqrt(5) - 1) / 2)
        self.assertEqual(VALIDATOR['svg_minimum_scale']((0, 0, 0, 0, 0, 0)), 0)
        self.assertEqual(VALIDATOR['svg_minimum_scale']((1, 1, 1, 1, 0, 0)), 0)
        self.assertTrue(math.isclose(VALIDATOR['svg_minimum_scale']((1, 1, 1, math.nextafter(1, 2), 0, 0)),
                                     math.ulp(1) / 2, rel_tol=1e-14))

    def test_unmodified_supported_figure_is_accepted(self):
        self.check()

    def test_readable_rotations_enlargement_and_nonuniform_transforms_are_accepted(self):
        for operation in ['matrix(1 0 0 1 0 0)', 'rotate(37)', 'scale(1.1)', 'scale(1.05 1)',
                          'scale(.9 .75)', 'scale(-1 1)', 'scale(1 -1)']:
            with self.subTest(operation=operation):
                self.around_anchor(self.text, operation)
                self.check()

    def test_tiny_or_near_singular_text_transforms_are_rejected(self):
        for operation in ['scale(1e-20)', 'scale(1 1e-20)', 'scale(1e-20 1)', 'matrix(1 0 1 1e-20 0 0)']:
            with self.subTest(operation=operation):
                self.around_anchor(self.text, operation)
                with self.assertRaises(VALIDATOR['InvalidPackage']):
                    self.check()

    def test_ordinary_text_effective_size_threshold(self):
        self.text.remove(self.exponent)
        for effective, accepted in [(5.26, True), (5.25, True), (5.24, False)]:
            with self.subTest(effective=effective):
                self.around_anchor(self.text, f'scale({effective / 12})')
                if accepted:
                    self.check()
                else:
                    with self.assertRaises(VALIDATOR['InvalidPackage']):
                        self.check()

    def test_scientific_exponent_effective_size_threshold(self):
        minimum = 5.25 * .72
        for effective, accepted in [(minimum + .01, True), (minimum, True), (minimum - .01, False)]:
            with self.subTest(effective=effective):
                self.around_anchor(self.exponent, f'scale({effective / (12 * .72)})')
                if accepted:
                    self.check()
                else:
                    with self.assertRaises(VALIDATOR['InvalidPackage']):
                        self.check()

    def test_small_font_preset_keeps_its_existing_relative_minimum(self):
        self.palette['settings']['fontSize'] = 7
        self.document.find(f'.//{SVG}g/{SVG}g').set('font-size', '7')
        self.document.find(SVG + 'text').set('font-size', '7')
        for scale, accepted in [(.501, True), (.5, True), (.499, False)]:
            with self.subTest(scale=scale):
                self.around_anchor(self.text, f'scale({scale})')
                if accepted:
                    self.check()
                else:
                    with self.assertRaises(VALIDATOR['InvalidPackage']):
                        self.check()

    def test_exponent_enlargement_does_not_hide_an_unreadable_parent(self):
        self.around_anchor(self.text, 'scale(.25)')
        self.around_anchor(self.exponent, 'scale(4)')
        with self.assertRaises(VALIDATOR['InvalidPackage']):
            self.check()

    def test_compressed_ancestor_is_checked(self):
        axes = self.document.find(f'.//{SVG}g/{SVG}g')
        self.around_anchor(axes, 'scale(.1)')
        with self.assertRaises(VALIDATOR['InvalidPackage']):
            self.check()

    def test_compensating_ancestor_and_text_transforms_are_accepted(self):
        axes = self.document.find(f'.//{SVG}g/{SVG}g')
        self.around_anchor(axes, 'scale(.5)')
        self.around_anchor(self.text, 'scale(2)')
        self.check()


if __name__ == '__main__':
    unittest.main()

"""Bounded input tests for release and palette-maintenance scripts."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
FIELD_REGRESSION = runpy.run_path(str(ROOT / 'scripts/verify-field-regression.py'))
PALETTE_REFRESH = runpy.run_path(str(ROOT / 'scripts/refresh-palette-data.py'))


class Response:
    def __init__(self, payload):
        self.payload = payload
        self.limit = None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def read(self, limit):
        self.limit = limit
        return self.payload[:limit]


class MaintenanceInputLimitTests(unittest.TestCase):
    def test_field_regression_rejects_oversized_archive_before_opening(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'large.zip'
            path.write_bytes(b'12345')
            with patch.dict(FIELD_REGRESSION['read_archive_bytes'].__globals__, {'MAX_ARCHIVE_BYTES': 4}), \
                    patch.object(Path, 'open', side_effect=AssertionError('opened oversized archive')):
                with self.assertRaisesRegex(ValueError, '32 MiB'):
                    FIELD_REGRESSION['read_archive_bytes'](path)

    def test_field_regression_reads_valid_archive_with_one_byte_overread_guard(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'small.zip'
            path.write_bytes(b'1234')
            with patch.dict(FIELD_REGRESSION['read_archive_bytes'].__globals__, {'MAX_ARCHIVE_BYTES': 4}):
                self.assertEqual(FIELD_REGRESSION['read_archive_bytes'](path), b'1234')

    def test_palette_refresh_limits_network_response_bytes(self):
        buffer = BytesIO()
        with ZipFile(buffer, 'w') as archive:
            archive.writestr('payload', b'wheel')
        payload = buffer.getvalue()
        response = Response(payload)
        variables = {
            'MAX_WHEEL_BYTES': len(payload),
            'WHEELS': {'test': ('pinned-wheel.whl', sha256(payload).hexdigest())},
            'urlopen': lambda *_args, **_kwargs: response,
        }
        with patch.dict(PALETTE_REFRESH['download'].__globals__, variables):
            self.assertEqual(PALETTE_REFRESH['download']('test').read('payload'), b'wheel')
        self.assertEqual(response.limit, len(payload) + 1)

    def test_palette_refresh_rejects_oversized_network_response(self):
        payload = b'oversized'
        response = Response(payload)
        variables = {
            'MAX_WHEEL_BYTES': 4,
            'WHEELS': {'test': ('pinned-wheel.whl', sha256(payload).hexdigest())},
            'urlopen': lambda *_args, **_kwargs: response,
        }
        with patch.dict(PALETTE_REFRESH['download'].__globals__, variables):
            with self.assertRaisesRegex(ValueError, '64 MiB'):
                PALETTE_REFRESH['download']('test')
        self.assertEqual(response.limit, 5)


if __name__ == '__main__':
    unittest.main()

import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import desktop


class Download(io.BytesIO):
    url = 'https://example.invalid/test'


class ModelTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        with_file = {'data': [Download.url, hashlib.sha256(b'valid').hexdigest()]}
        for override in [patch.object(desktop, 'STATE', self.root),
                         patch.object(desktop, 'CATALOG', {'demo': with_file})]:
            override.start()
            self.addCleanup(override.stop)

    def test_install_repair_and_preserve_unrelated_data(self):
        with patch('urllib.request.urlopen', side_effect=lambda *a, **kw: Download(b'valid')):
            desktop.manage('install', 'demo')
            folder = desktop.model('demo')
            with self.assertRaises(ValueError):
                desktop.manage('install', 'demo')
            (folder / 'data').write_bytes(b'corruption')
            with self.assertRaises(ValueError):
                desktop.model('demo')
            desktop.manage('remove', 'demo')
            self.assertIsNone(desktop.model('demo'))
            desktop.manage('install', 'demo')
            (folder / 'keep').write_text('unrelated')
            with self.assertRaises(OSError):
                desktop.manage('remove', 'demo')
            self.assertEqual((folder / 'keep').read_text(), 'unrelated')

    def test_incomplete_download_never_activates(self):
        with patch('urllib.request.urlopen', return_value=Download(b'partial')):
            with self.assertRaises(ValueError):
                desktop.manage('install', 'demo')
        self.assertEqual(list(self.root.iterdir()), [])


if __name__ == '__main__':
    unittest.main()

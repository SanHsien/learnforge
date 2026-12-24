import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import desktop
from inventory import inventory
from zipfile import ZipFile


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

    def test_crash_leftovers_are_removed_but_open_and_user_files_stay(self):
        for name in ['tmpabcd1234', 'tmp_bcd1234.old', 'WebView', 'e5', 'tmpnotours-long']:
            (self.root / name).mkdir()
            (self.root / name / 'data.pyd').write_bytes(b'x')
        (self.root / 'tmpfile1234').write_bytes(b'x')
        used = self.root / 'tmpinuse123'
        used.mkdir()
        with (used / 'data.pyd').open('wb'):
            desktop.remove_stale_runtimes()
            self.assertTrue((used / 'data.pyd').exists())
        self.assertEqual({path.name for path in self.root.iterdir()},
                         {'WebView', 'e5', 'tmpnotours-long', 'tmpfile1234', 'tmpinuse123'})

    def test_optional_engine_integrity(self):
        wheel = self.root / 'demo.whl'
        target = self.root / 'runtime'
        with ZipFile(wheel, 'w') as archive:
            archive.writestr('demo.py', 'pass')
        digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
        with patch.object(desktop, 'ENGINE', {wheel.name: [Download.url, digest]}):
            desktop.extract_engine(self.root, target)
            self.assertEqual((target / 'demo.py').read_text(), 'pass')
            wheel.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'Invalid engine'):
                desktop.extract_engine(self.root, self.root / 'bad')
            self.assertFalse((self.root / 'bad').exists())
            wheel.unlink()
            with self.assertRaises(FileNotFoundError):
                desktop.extract_engine(self.root, target)

    def test_block_unreviewed_components(self):
        for name, error in [('msvcp140-example.dll', 'Optional runtime'),
                            ('libx264.dll', 'Optional runtime'), ('demo.whl', 'Optional runtime'),
                            ('unknown.dll', 'Review changed native')]:
            file = self.root / name
            file.touch()
            with self.assertRaisesRegex(ValueError, error):
                inventory(self.root)
            file.unlink()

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

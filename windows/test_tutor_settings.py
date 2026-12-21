"""Exercise real Windows DPAPI and synthetic tutor responses, never user data."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tutor_settings as settings


class SettingsTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / 'tutor.dpapi'
        self.enterContext(patch.object(settings, 'FILE', self.path))
        self.data = ['openai', 'synthetic-model', 'synthetic-secret']

    def test_save_change_disable(self):
        self.assertEqual(settings.command('status', []), 'disabled')
        settings.command('save', self.data)
        self.assertNotIn(b'synthetic-secret', self.path.read_bytes())
        self.assertEqual(settings.command('status', []), 'openai synthetic-model')
        settings.command('save', ['openai', 'next', ''])
        self.assertEqual(settings.current()['OPENAI_API_KEY'], self.data[2])
        self.assertEqual(settings.current()['OPENAI_MODEL'], 'next')
        settings.command('disable', [])
        self.assertFalse(self.path.exists())
        self.assertEqual(settings.current(), {})

    def test_bad_input_and_cross_provider_reuse(self):
        settings.command('save', self.data)
        before = self.path.read_bytes()
        with patch.object(settings, 'request_tutor') as call:
            for data in [['google', 'test', ''], ['unknown', 'a', 'b'],
                         ['openai', '../invalid', 'test'], ['openai', 'test', 'a\nb']]:
                for action in ['save', 'test']:
                    with self.assertRaises((KeyError, ValueError)):
                        settings.command(action, data)
            call.assert_not_called()
        self.assertEqual(self.path.read_bytes(), before)

    def test_corrupt_settings_fail_closed(self):
        settings.command('save', self.data)
        self.path.write_bytes(self.path.read_bytes()[:16])
        self.assertEqual(settings.current(), {})
        settings.command('disable', [])

    def test_connection_only_uses_fixed_prompt(self):
        for provider in settings.PROVIDERS:
            with patch.object(settings, 'request_tutor', return_value='OK') as call:
                self.assertEqual(settings.command('test', [provider, 'demo', 'synthetic']), 'connected')
                self.assertEqual(call.call_args.args, (provider, 'Reply only with OK.'))
                self.assertEqual(settings.configured_providers(call.call_args.kwargs['env']), [provider])
                self.assertFalse(self.path.exists())


if __name__ == '__main__':
    unittest.main()

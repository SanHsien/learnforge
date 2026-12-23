"""Exercise real Windows DPAPI and synthetic tutor responses, never user data."""
from pathlib import Path
import io
import json
from urllib.error import HTTPError
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tutor_settings as settings
import tutor_models


class SettingsTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / 'tutor.dpapi'
        self.enterContext(patch.object(settings, 'FILE', self.path))
        self.data = ['openai', 'synthetic-model', 'synthetic-secret']

    def discover(self, provider, pages, key='synthetic-secret'):
        with patch('tutor_models.build_opener') as factory:
            get = factory.return_value.open
            get.side_effect = [io.BytesIO(json.dumps(page).encode()) for page in pages]
            result = settings.command('models', [provider, '', key])
            requests = [call.args[0] for call in get.call_args_list]
            for req in requests:
                self.assertIsNone(req.data)
                self.assertEqual(req.get_method(), 'GET')
                self.assertEqual(req.full_url.split('?')[0], tutor_models.ENDPOINTS[provider])
                self.assertNotIn('synthetic-secret', req.full_url)
            return result, requests

    def test_saved_key_and_safe_ids(self):
        settings.command('save', self.data)
        result, requests = self.discover('openai', [{'data': [{'id': x} for x in
            ['z', 'a', 'a', '../bad', 'a b', 'synthetic-secret']]}], key='')
        self.assertEqual(result, 'models a z')
        self.assertEqual(requests[0].get_header('Authorization'), 'Bearer synthetic-secret')
        with self.assertRaises(ValueError):
            settings.command('models', ['anthropic', '', ''])

    def test_anthropic_pagination(self):
        result, requests = self.discover('anthropic', [
            {'data': [{'id': 'a'}], 'has_more': True, 'last_id': 'a'},
            {'data': [{'id': 'b'}], 'has_more': False}])
        self.assertEqual(result, 'models a b')
        self.assertIn('after_id=a', requests[1].full_url)
        self.assertEqual(requests[1].get_header('X-api-key'), 'synthetic-secret')
        self.assertFalse(self.path.exists())

    def test_google_filters_and_paginates(self):
        result, requests = self.discover('google', [
            {'models': [{'name': 'models/embed', 'supportedGenerationMethods': ['embedContent']}],
             'nextPageToken': 'a&b'},
            {'models': [{'name': 'models/demo', 'supportedGenerationMethods': ['generateContent']}]}])
        self.assertEqual(result, 'models demo')
        self.assertIn('pageToken=a%26b', requests[1].full_url)
        self.assertEqual(requests[1].get_header('X-goog-api-key'), 'synthetic-secret')

    def test_discovery_errors(self):
        self.assertEqual(self.discover('openai', [{'data': []}])[0], 'empty')
        with self.assertRaises(settings.TutorError):
            self.discover('google', [{'models': [], 'nextPageToken': 'repeat'}] * 2)
        for code, expected in [(401, 'denied'), (403, 'denied'), (429, 'limited'), (500, 'failed')]:
            with patch('tutor_models.build_opener') as factory:
                factory.return_value.open.side_effect = HTTPError('test', code, 'private', {}, None)
                self.assertEqual(settings.command('models', self.data), expected)
        self.assertFalse(self.path.exists())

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
                self.assertTrue(call.call_args.kwargs["probe"])
                self.assertEqual(call.call_args.args, (provider, 'Reply only with OK.'))
                self.assertEqual(settings.configured_providers(call.call_args.kwargs['env']), [provider])
                self.assertFalse(self.path.exists())

    def test_connection_counts_a_reply_that_used_up_the_probe_budget(self):
        from tutor_provider import TutorTruncated
        with patch.object(settings, 'request_tutor', side_effect=TutorTruncated('cut')):
            self.assertEqual(settings.command('test', self.data), 'connected')


if __name__ == '__main__':
    unittest.main()

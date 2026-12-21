"""Bounded model discovery for the desktop's native settings dialog."""
import json
import re
import time
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener

from tutor_provider import NoRedirect, TutorError

ENDPOINTS = {
    'openai': 'https://api.openai.com/v1/models',
    'anthropic': 'https://api.anthropic.com/v1/models',
    'google': 'https://generativelanguage.googleapis.com/v1beta/models',
}
LIMIT = 2_000_000


def discover(provider, key):
    headers = {'Accept': 'application/json'}
    if provider == 'openai':
        headers['Authorization'] = 'Bearer ' + key
    elif provider == 'anthropic':
        headers.update({'x-api-key': key, 'anthropic-version': '2023-06-01'})
    else:
        headers['x-goog-api-key'] = key
    opener = build_opener(ProxyHandler({}), NoRedirect())
    base = ENDPOINTS[provider]
    query = {'google': {'pageSize': 100}, 'anthropic': {'limit': 100}}.get(provider, {})
    models, seen = set(), set()
    deadline = time.monotonic() + 15
    try:
        for _ in range(10):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError()
            url = base + ('?' + urlencode(query) if query else '')
            with opener.open(Request(url, headers=headers), timeout=remaining) as response:
                raw = response.read(LIMIT + 1)
            if len(raw) > LIMIT:
                raise ValueError()
            page = json.loads(raw)
            rows = page['models' if provider == 'google' else 'data']
            if not isinstance(rows, list):
                raise ValueError()
            for item in rows:
                if provider == 'google':
                    methods = item.get('supportedGenerationMethods', [])
                    if not isinstance(methods, list) or 'generateContent' not in methods:
                        continue
                    name = item['name'].removeprefix('models/')
                else:
                    name = item['id']
                if (isinstance(name, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{0,127}', name)
                        and key not in name):
                    models.add(name)
            if provider == 'google':
                cursor = page.get('nextPageToken')
            elif provider == 'anthropic' and page.get('has_more'):
                cursor = page['last_id']
            else:
                cursor = None
            if not cursor:
                return 'models ' + ' '.join(sorted(models)) if models else 'empty'
            if not isinstance(cursor, str) or len(cursor) > 2048 or cursor in seen or key in cursor:
                raise ValueError()
            seen.add(cursor)
            query['pageToken' if provider == 'google' else 'after_id'] = cursor
        raise ValueError()
    except HTTPError as error:
        error.close()
        return {401: 'denied', 403: 'denied', 429: 'limited'}.get(error.code, 'failed')
    except (HTTPException, OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise TutorError('Model discovery failed.') from None

"""Desktop-only settings. The HTTP interface never accepts credentials."""
import ctypes as c
import os
from pathlib import Path
import re
import sys
import tempfile

from tutor_provider import PROVIDERS, TutorError, TutorTruncated, configured_providers, request_tutor

FILE = Path(os.environ['LOCALAPPDATA']) / 'LearnForge' / 'tutor.dpapi'


class Blob(c.Structure):
    _fields_ = [('size', c.c_uint32), ('data', c.c_void_p)]


def protect(data, *, decrypt=False):
    buf = c.create_string_buffer(data)
    source = Blob(len(data), c.addressof(buf))
    dest = Blob()
    dll = c.WinDLL('crypt32.dll', use_last_error=True)
    func = dll.CryptUnprotectData if decrypt else dll.CryptProtectData
    if not func(c.byref(source), None, None, None, None, 1, c.byref(dest)):
        raise c.WinError(c.get_last_error())
    try:
        return c.string_at(dest.data, dest.size)
    finally:
        c.memset(dest.data, 0, dest.size)
        c.windll.kernel32.LocalFree(c.c_void_p(dest.data))


def environment(provider, model, key):
    prefix = PROVIDERS[provider][0]
    env = {'LEARNFORGE_TUTOR_ENABLED': '1', prefix + '_MODEL': model, prefix + '_API_KEY': key}
    if not re.fullmatch(r'[!-~]{1,4096}', key) or configured_providers(env) != [provider]:
        raise ValueError('Invalid settings')
    return env


def read():
    provider, model, key = protect(FILE.read_bytes(), decrypt=True).decode('ascii').split('\n')
    environment(provider, model, key)
    return provider, model, key


def current():
    try:
        return environment(*read())
    except (OSError, ValueError, KeyError):
        return {}


def command(action, fields):
    if action == 'disable':
        FILE.unlink(missing_ok=True)
        return 'disabled'
    if action == 'status':
        if not FILE.exists():
            return 'disabled'
        provider, model, _ = read()
        return provider + ' ' + model
    if action not in ('test', 'save', 'models'):
        raise ValueError()
    provider, model, key = fields
    if not key:
        old, _, key = read()
        if provider != old:
            raise ValueError()
    if action == 'models':
        from tutor_models import discover
        environment(provider, 'discovery', key)
        return discover(provider, key)
    env = environment(provider, model, key)
    if action == 'test':
        try:
            request_tutor(provider, 'Reply only with OK.', env=env, probe=True)
        except TutorTruncated:
            pass  # The model answered; only the small probe budget ran out.
        return 'connected'
    encrypted = protect('\n'.join((provider, model, key)).encode('ascii'))
    FILE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            tmp.write(encrypted)
            tmp.close()
            os.replace(temp, FILE)
        finally:
            temp.unlink(missing_ok=True)
    return 'saved'


if __name__ == '__main__':
    try:
        print(command(sys.argv[1], sys.stdin.buffer.read(8192).decode('ascii').split('\n')))
    except TutorError:
        print('failed')
    except (OSError, ValueError, KeyError):
        print('invalid')

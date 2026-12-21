"""Run against a disposable user-data path, never the regular LearnForge profile."""
from pathlib import Path
import hashlib
import os
import socket
import subprocess
import tempfile
import time
import zipfile
from inventory import inventory

OUT = Path(__file__).resolve().parents[1] / 'dist' / 'release'


def invoke(*args, profile, timeout=180):
    env = dict(os.environ, LOCALAPPDATA=str(profile))
    subprocess.run(args, env=env, check=True, timeout=timeout, cwd=profile)


def check_app(folder, profile):
    invoke(folder / 'LearnForge.exe', '--smoke', profile=profile, timeout=90)
    if not (profile / 'LearnForge/AcceptanceWebView').is_dir():
        raise RuntimeError('Missing WebView2 profile')
    with socket.socket() as sock:
        if sock.connect_ex(('127.0.0.1', 4173)) == 0:
            raise RuntimeError('Desktop server did not stop')


def main():
    for entry in (OUT / 'SHA256SUMS.txt').read_text().splitlines():
        digest, name = entry.split('  ')
        with (OUT / name).open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                raise RuntimeError(name)
    with tempfile.TemporaryDirectory(prefix='learnforge-') as tmp:
        profile = Path(tmp)
        portable, installed = profile / '免安裝', profile / '安裝 測試'
        with zipfile.ZipFile(OUT / 'LearnForge-Portable.zip') as archive:
            archive.extractall(portable)
        inventory(portable)
        check_app(portable, profile)
        print('Portable WebView2 passed', flush=True)
        sentinel = profile / 'LearnForge/acceptance.seeded'
        for step in ['install', 'reinstall']:
            invoke(OUT / 'LearnForge-Setup.exe', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART',
                   '/LearnForgeTest=1', '/DIR=' + str(installed), profile=profile)
            check_app(installed, profile)
            if sentinel.read_text() != '1':
                raise RuntimeError('Profile changed during ' + step)
            print(step + ' passed', flush=True)
        invoke(installed / 'unins000.exe', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', profile=profile)
        for _ in range(40):
            if not (installed / 'LearnForge.exe').exists():
                break
            time.sleep(.25)
        if (installed / 'LearnForge.exe').exists() or sentinel.read_text() != '1':
            raise RuntimeError('Uninstall state invalid')
        check_app(portable, profile)
        print('Uninstall preserved synthetic IndexedDB learner', flush=True)
        time.sleep(2)


if __name__ == '__main__':
    main()

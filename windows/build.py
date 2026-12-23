"""Build from an allowlist and pinned Windows x64 inputs."""
from pathlib import Path
from zipfile import ZipFile
import hashlib
import shutil
import subprocess
import sys
import urllib.request
import os
import json

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
APP = DIST / 'app'
WIN = ROOT / 'windows'


def run(*args):
    subprocess.run(args, check=True, cwd=ROOT)


def package(name, url, digest):
    path = DIST / name
    if not path.exists():
        urllib.request.urlretrieve(url, path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('Invalid download: ' + name)
    return ZipFile(path)


def build():
    if sys.platform != 'win32' or sys.version_info[:2] != (3, 14):
        raise RuntimeError('Build with Windows x64 Python 3.14')
    APP.mkdir(parents=True, exist_ok=False)
    runtime = APP / 'runtime'
    with package('py.zip', 'https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip',
                 '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964') as archive:
        archive.extractall(runtime)
    (runtime / 'python314._pth').write_text('python314.zip\n.\n../tools\n../libraries\n', encoding='ascii')
    with package('web.zip', 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3650.58/microsoft.web.webview2.1.0.3650.58.nupkg',
                 '911a472128c82ac8baa0c486c23342cc9dd6e7dc50d754e676726642ca065c60') as archive:
        for member in ['build/native/x64/WebView2Loader.dll', 'lib/net462/Microsoft.Web.WebView2.Core.dll',
                       'lib/net462/Microsoft.Web.WebView2.WinForms.dll', 'LICENSE.txt', 'NOTICE.txt']:
            (APP / Path(member).name).write_bytes(archive.read(member))
    run(sys.executable, '-m', 'pip', 'install', '--no-compile', '--only-binary=:all:', '--require-hashes',
        '--no-deps', '--target', APP / 'libraries', '-r', WIN / 'requirements.txt')
    # Exclude pip-generated local launchers and example ONNX models.
    for name in ('bin/onnxruntime_test.exe',
                 'onnxruntime/datasets/logreg_iris.onnx', 'onnxruntime/datasets/mul_1.onnx',
                 'onnxruntime/datasets/sigmoid.onnx'):
        (APP / 'libraries' / name).unlink(missing_ok=True)
    for name in subprocess.check_output(['git','ls-files','src','vendor','index.html','styles.css','LICENSE'], cwd=ROOT, text=True).splitlines():
        (APP / name).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / name, APP / name)
    index = APP / 'index.html'
    html = index.read_text(encoding='utf8').replace('<body>', '<body data-desktop>')
    index.write_text(html, encoding='utf8')
    (APP / 'tools').mkdir()
    for name in 'boot_cleanup windows_storage windows_job temp_cleanup transcribe_local semantic_search tutor_provider local_server'.split():
        shutil.copy(ROOT / 'tools' / (name + '.py'), APP / 'tools')
    for name in ['desktop.py', 'models.json', 'engine.json', 'desktop_worker.py', 'tutor_settings.py', 'tutor_models.py']:
        shutil.copy(WIN / name, APP / 'tools')
    run(runtime / 'python.exe', '-B', '-c', 'import desktop,local_server,tokenizers')
    compile_host()


def compile_host():
    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    run(compiler, '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
        '/out:' + str(APP / 'LearnForge.exe'), '/r:' + str(APP / 'Microsoft.Web.WebView2.Core.dll'),
        '/r:' + str(APP / 'Microsoft.Web.WebView2.WinForms.dll'), WIN / 'Desktop.cs', WIN / 'TutorSettings.cs')


if __name__ == '__main__':
    build()

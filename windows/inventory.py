"""Check the packaged wheels against the lockfile and inventory bundled notices."""
from importlib.metadata import distributions
from pathlib import Path
import re
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]


def normalized(name):
    return re.sub(r'[-_.]+', '-', name).lower()


def inventory(app):
    native = {}
    for path in app.rglob('*'):
        name = path.name.lower()
        if (name in {'numpy', 'numpy.libs', 'deps', 'av', 'av.libs', 'faster_whisper', 'ctranslate2'} or
                name.endswith(('.whl', '.onnx')) or
                name.startswith(('msvcp', 'avcodec-', 'avformat-', 'libx264', 'libx265', 'cudnn', 'libiomp5'))):
            raise ValueError('Optional runtime must not ship: ' + name)
        if path.is_file() and path.suffix.lower() in {'.dll', '.pyd', '.wasm', '.exe', '.lib', '.so', '.dylib'}:
            relative = path.relative_to(app).as_posix()
            if relative != 'LearnForge.exe':
                native[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
    baseline = json.loads((ROOT / 'windows/native.json').read_text())
    if native != baseline:
        changes = sorted(name for name in native.keys() | baseline.keys() if native.get(name) != baseline.get(name))
        raise ValueError('Review changed native distribution: ' + ', '.join(changes[:10]))
    expected = {}
    for line in (ROOT / 'windows/requirements.txt').read_text().splitlines():
        name, version = line.split()[0].split('==')
        expected[normalized(name)] = version
    rows = []
    for dist in distributions(path=[str(app / 'libraries')]):
        if expected.pop(normalized(dist.name), None) != dist.version:
            raise ValueError('Unexpected package or version: ' + dist.name)
        notices = [path for path in dist.files or []
                   if path.name.upper().startswith(('LICENSE', 'LICENCE', 'COPYING', 'NOTICE'))
                   and dist.locate_file(path).is_file()]
        supplement = app / 'notices' / (normalized(dist.name) + '-' + dist.version + '.txt')
        if supplement.is_file() and supplement.stat().st_size:
            notices.append(supplement)
        if not notices:
            raise ValueError('Review missing notices for ' + dist.name)
        native = sum(path.suffix.lower() in ('.dll', '.pyd') for path in dist.files or [])
        rows.append((dist.name, dist.version, native, len(notices)))
    if expected:
        raise ValueError('Missing packages: ' + ', '.join(expected))
    for name in ('libraries/onnxruntime/ThirdPartyNotices.txt', 'notices/ThirdParty.txt',
                 'notices/RuntimeTerms.txt', 'notices/Browser.txt',
                 'vendor/ocr/tesseract.min.js.LICENSE.txt', 'vendor/ocr/worker.min.js.LICENSE.txt',
                 'LICENSE.txt', 'NOTICE.txt', 'runtime/LICENSE.txt',
                 'vendor/mammoth-LICENSE.txt', 'vendor/pdfjs-LICENSE.txt',
                 'vendor/ocr/core/LICENSE'):
        if not (app / name).is_file() or not (app / name).stat().st_size:
            raise ValueError('Missing notice: ' + name)
    return sorted(rows, key=lambda row: row[0].lower())


if __name__ == '__main__':
    print('Package,Version,Native files,License or notice files')
    for row in inventory(ROOT / 'dist/app'):
        print(*row, sep=',')

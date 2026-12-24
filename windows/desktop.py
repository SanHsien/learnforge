"""Packaged Windows server. The owning desktop supplies a private lifetime pipe."""
import hashlib
import io
from zipfile import ZipFile
import json
import os
from pathlib import Path
import sys
import re
import shutil
import subprocess
import tempfile
import threading
import urllib.request

HERE = Path(__file__).resolve().parent
ENGINE = json.loads((HERE / 'engine.json').read_text())
STATE = Path(os.environ['LOCALAPPDATA']) / 'LearnForge'
CATALOG = json.loads((HERE / 'models.json').read_text())


CATALOG['engine'] = ENGINE


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def model(key):
    root = STATE / key
    if not root.exists():
        return None
    if any(not (root / name).is_file() or checksum(root / name) != digest
           for name, (_, digest) in CATALOG[key].items()):
        raise ValueError('Model integrity error: ' + key)
    return root


def manage(action, key):
    files = CATALOG[key]
    root = STATE / key
    if action == 'remove':
        if root.is_junction() or root.is_symlink():
            raise ValueError('Unexpected model directory')
        for name in files:
            (root / name).unlink(missing_ok=True)
        if root.exists():
            root.rmdir()
        return
    if action != 'install' or root.exists():
        raise ValueError('Remove existing model first')
    STATE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        stage = Path(tmp) / key
        stage.mkdir()
        for name, (url, digest) in files.items():
            dest = stage / name
            with urllib.request.urlopen(url, timeout=60) as response, dest.open('xb') as out:
                if not response.url.startswith('https://'):
                    raise ValueError('HTTPS required')
                while block := response.read(1024 * 1024):
                    out.write(block)
                    if out.tell() > 550_000_000:
                        raise ValueError('Oversized model')
                    print(name, out.tell() // 1048576, 'MiB', flush=True)
            if checksum(dest) != digest:
                raise ValueError('Model checksum mismatch')
        stage.rename(root)


def extract_engine(root, destination, files=None):
    # Read and verify the same bytes we unpack. No wheel installation scripts run.
    for name, (_, digest) in (ENGINE if files is None else files).items():
        data = (root / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('Invalid engine wheel: ' + name)
        with ZipFile(io.BytesIO(data)) as wheel:
            for member in wheel.namelist():
                if '..' in Path(member).parts or Path(member).anchor or ':' in member:
                    raise ValueError('Unsafe archive entry')
            wheel.extractall(destination)


def remove_stale_runtimes():
    """Delete unpacked components left by a crash; a running copy keeps its files open."""
    for path in STATE.iterdir():
        if not re.fullmatch(r'tmp[a-z0-9_]{8}(?:\.old)?', path.name) or not path.is_dir() or path.is_symlink() or path.is_junction():
            continue
        try:
            # Windows refuses to rename a directory whose DLLs are still loaded.
            stale = path if path.suffix else path.rename(path.with_name(path.name + '.old'))
        except OSError:
            continue
        shutil.rmtree(stale, ignore_errors=True)


def launch():
    # The server loads NumPy DLLs. Remove the private directory only after it exits.
    with tempfile.TemporaryDirectory(dir=STATE) as folder:
        try:
            extract_engine(STATE / 'numpy', folder, CATALOG['numpy'])
        except (OSError, ValueError):
            return serve(False)
        result = subprocess.run([sys.executable, '-B', __file__, 'serve', folder],
                                stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr)
        raise SystemExit(result.returncode)


def serve(numeric):
    from boot_cleanup import boot_id, prepare_storage
    os.environ['HF_HUB_OFFLINE'] = '1'
    STATE.mkdir(parents=True, exist_ok=True)
    storage = prepare_storage(STATE.parent / 'adaptive-learning-os-transcription', boot_id())
    def available(key):
        try:
            return model(key)
        except (ValueError, OSError):
            return None
    search = available('e5') if numeric else None
    whisper = available('whisper') if numeric else None
    with tempfile.TemporaryDirectory(dir=STATE) as runtime:
        if whisper:
            try:
                extract_engine(STATE / 'engine', runtime)
            except (OSError, ValueError):
                whisper = None
        serve_local(storage, search, whisper, runtime, numeric)


def serve_local(storage, search, whisper, runtime, numeric):
    from local_server import LocalServer, Handler
    from tutor_settings import current
    from semantic_search import LocalEmbedder
    with LocalServer(('127.0.0.1', 4173), Handler, str(whisper) if whisper else None,
                     storage=storage, semantic_embedder=LocalEmbedder(search) if search else None) as server:
        server.tutor_config = current
        server.transcription_lib = (runtime, numeric) if whisper else None

        def monitor():
            sys.stdin.buffer.read()
            server.shutdown()
        threading.Thread(target=monitor, daemon=True).start()
        print('READY', flush=True)
        server.serve_forever(poll_interval=0.2)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == 'serve':
        sys.path.insert(0, sys.argv[2])
        serve(sys.argv[2])
    elif len(sys.argv) == 3:
        manage(*sys.argv[1:])
    else:
        STATE.mkdir(parents=True, exist_ok=True)
        remove_stale_runtimes()
        launch()

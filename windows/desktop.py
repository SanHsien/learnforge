"""Packaged Windows server. The owning desktop supplies a private lifetime pipe."""
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import urllib.request

HERE = Path(__file__).resolve().parent
STATE = Path(os.environ['LOCALAPPDATA']) / 'LearnForge'
CATALOG = json.loads((HERE / 'models.json').read_text())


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


def serve():
    from boot_cleanup import boot_id, prepare_storage
    from local_server import LocalServer, Handler
    from semantic_search import LocalEmbedder
    os.environ['HF_HUB_OFFLINE'] = '1'
    storage = prepare_storage(STATE.parent / 'adaptive-learning-os-transcription', boot_id())
    def available(key):
        try:
            return model(key)
        except (ValueError, OSError):
            return None
    search = available('e5')
    whisper = available('whisper')
    with LocalServer(('127.0.0.1', 4173), Handler, str(whisper) if whisper else None,
                     storage=storage, semantic_embedder=LocalEmbedder(search) if search else None) as server:
        def monitor():
            sys.stdin.buffer.read()
            server.shutdown()
        threading.Thread(target=monitor, daemon=True).start()
        print('READY', flush=True)
        server.serve_forever(poll_interval=0.2)


if __name__ == '__main__':
    if len(sys.argv) == 3:
        manage(*sys.argv[1:])
    else:
        serve()

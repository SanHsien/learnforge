"""Check main's approved Windows build. Only --draft creates a GitHub release."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

REPO = 'SanHsien/learnforge'


def gh(*args):
    return subprocess.check_output(['gh', *args, '--repo', REPO], text=True, encoding='utf8', timeout=600 if 'download' in args else 60).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--draft', action='store_true')
    args = parser.parse_args()
    sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    if subprocess.check_output(['gh', 'api', 'repos/' + REPO + '/commits/main', '--jq', '.sha'], text=True).strip() != sha:
        raise RuntimeError('Check out the current main first')
    runs = json.loads(gh('run', 'list', '--branch', 'main', '--commit', sha, '--limit', '50',
                         '--json', 'name,conclusion,databaseId'))
    checks = {}
    for run in runs:
        checks.setdefault(run['name'], run)
    for name in ['CI', 'CodeQL', 'Dependency freshness']:
        if checks.get(name, {}).get('conclusion') != 'success':
            raise RuntimeError('Missing successful check: ' + name)
    version = json.loads(subprocess.check_output(['git', 'show', sha + ':package.json']))['version']
    with tempfile.TemporaryDirectory() as tmp:
        gh('run', 'download', str(checks['CI']['databaseId']), '--name', 'LearnForge-Windows-x64-' + sha,
           '--dir', tmp)
        files = {'LearnForge-Setup.exe', 'LearnForge-Portable.zip', 'Manual.pdf', 'Quickstart.pdf'}
        sums = Path(tmp) / 'SHA256SUMS.txt'
        for entry in sums.read_text('ascii').splitlines():
            digest, name = entry.split('  ')
            files.remove(name)
            with (Path(tmp) / name).open('rb') as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                    raise RuntimeError('Invalid artifact: ' + name)
        if files:
            raise RuntimeError('Missing release files')
        print('Checked Windows artifacts for', version, sha)
        if args.draft:
            names = ['LearnForge-Setup.exe', 'LearnForge-Portable.zip', 'Manual.pdf', 'Quickstart.pdf', sums.name]
            print(gh('release', 'create', 'v' + version, '--target', sha, '--draft',
                     '--title', 'LearnForge ' + version + ' for Windows x64', '--generate-notes',
                     *(str(Path(tmp) / name) for name in names)))


if __name__ == '__main__':
    main()

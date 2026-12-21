"""Create PDF guides, per-user installer and portable Windows delivery."""
import hashlib
import json
from pathlib import Path
import shutil
from zipfile import ZipFile, ZIP_DEFLATED
from playwright.sync_api import sync_playwright
from build import APP, DIST, WIN, ROOT, run
from inventory import inventory

OUT = DIST / 'release'


def guides():
    with sync_playwright() as lib:
        browser = lib.chromium.launch(channel='msedge', headless=True)
        page = browser.new_page()
        page.goto((WIN / 'guide.html').as_uri())
        page.emulate_media(media='print')
        page.evaluate('document.fonts.ready')
        if page.locator('section').count() != 4 or page.locator('section').evaluate_all(
                'sections => sections.some(section => section.offsetHeight > 297 * 96 / 25.4)'):
            raise RuntimeError('Manual sections must each fit one A4 page')
        for name, pages in [('Manual', ''), ('Quickstart', '1')]:
            page.evaluate('(name) => { document.title = name; }',
                          'LearnForge 學習工坊｜' + ('快速入門' if name == 'Quickstart' else '使用手冊'))
            page.pdf(path=APP / (name + '.pdf'), prefer_css_page_size=True,
                     page_ranges=pages, print_background=True)
            shutil.copy(APP / (name + '.pdf'), OUT / (name + '.pdf'))
        browser.close()


def package():
    OUT.mkdir(exist_ok=True)
    shutil.copytree(WIN / 'notices', APP / 'notices', dirs_exist_ok=True)
    rows = inventory(APP)
    manifest = 'Package,Version,Native files,License or notice files\n'
    manifest += ''.join(','.join(map(str, row)) + '\n' for row in rows)
    (APP / 'Python-packages.csv').write_text(manifest, encoding='utf8')
    guides()
    version = json.loads((ROOT / 'package.json').read_text())['version']
    iscc = shutil.which('ISCC.exe') or r'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
    run(iscc, '/Q', '/DVersion=' + version, WIN / 'setup.iss')
    with ZipFile(OUT / 'LearnForge-Portable.zip', 'w', ZIP_DEFLATED, compresslevel=3) as archive:
        for path in sorted(APP.rglob('*')):
            if path.is_file():
                archive.write(path, path.relative_to(APP))
    lines = []
    for name in ['LearnForge-Setup.exe', 'LearnForge-Portable.zip', 'Manual.pdf', 'Quickstart.pdf']:
        with (OUT / name).open('rb') as stream:
            lines.append(hashlib.file_digest(stream, 'sha256').hexdigest() + '  ' + name)
    (OUT / 'SHA256SUMS.txt').write_text('\n'.join(lines) + '\n', encoding='ascii')


if __name__ == '__main__':
    package()

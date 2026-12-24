"""Browser checks for text files, PDF text, unsaved drafts, double clicks and upgrades."""
import os
from pathlib import Path
import shutil
import tempfile
import threading
import time

from playwright.sync_api import expect, sync_playwright

from browser_smoke import create_learner, select_learner, select_subject
import local_server

PROSE = '水在一大氣壓下約 100°C 沸騰，外界氣壓降低，水的沸點也降低。想一想：在高山煮飯為什麼需要更多時間？'


def upload(page, name, content):
    page.locator('#material').fill('')
    page.locator('#materialFile').set_input_files({'name': name, 'mimeType': 'application/octet-stream', 'buffer': content})
    try:
        page.wait_for_function("document.querySelector('#material').value !== ''", timeout=30000)
    except Exception:
        raise AssertionError(f"{name}: {page.locator('#message').inner_text()}") from None
    return page.locator('#material').input_value()


def run():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as playwright:
        # Serve a copy so that the upgrade check can replace a module.
        root = Path(folder).resolve()
        for name in ('src', 'vendor'):
            shutil.copytree(local_server.ROOT / name, root / name)
        for name in ('index.html', 'styles.css'):
            shutil.copy(local_server.ROOT / name, root / name)
        original, local_server.ROOT = local_server.ROOT, root
        server = local_server.LocalServer(('127.0.0.1', 0), local_server.Handler, None)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch()
        try:
            page = browser.new_context().new_page()
            page.set_content('<meta charset="utf-8"><body style="font:16px Microsoft JhengHei"><h1>第一章 沸點</h1><p>'
                             + PROSE + '</p><p>The boiling point of <i>water</i> drops.</p>')
            pdf = page.pdf(width='120mm', height='150mm')
            module = root / 'src' / 'encrypted-backup.js'
            old = time.time() - 100 * 86400
            os.utime(module, (old, old))
            page.goto(f'http://127.0.0.1:{server.server_port}/')

            # One submission per click, even when the first is still being stored.
            page.locator('#learnerName').fill('Once')
            page.evaluate("() => { const f = document.querySelector('#addLearner'); f.requestSubmit(); f.requestSubmit(); }")
            expect(page.locator('#message')).to_contain_text('已新增')
            page.wait_for_timeout(300)
            assert page.locator('#learner option').count() == 2, 'duplicate learner'
            for subject in ('A', 'B'):
                page.locator('#subjectName').fill(subject)
                page.locator('#addSubject button').click()
                select_subject(page, subject)
            page.locator('#question').fill('Q')
            page.locator('#answer').fill('A')
            page.evaluate("""() => { const f = document.querySelector('#attemptForm'),
                b = f.querySelector('button[value=correct]'); f.requestSubmit(b); f.requestSubmit(b); }""")
            expect(page.locator('#message')).to_contain_text('已儲存作答')
            page.wait_for_timeout(300)
            expect(page.locator('#total')).to_have_text('1')

            assert upload(page, 'big5.txt', PROSE.replace('°', '度').encode('big5')) == PROSE.replace('°', '度')
            text = upload(page, 'lesson.pdf', pdf)
            assert PROSE in text.replace('\n', ''), text
            assert 'The boiling point of water drops.' in text.replace('\n', ' '), text
            assert '第一章 沸點\n' in text, text

            # Drafts stay with their own learner and subject and return with it.
            page.locator('#material').fill('B draft')
            select_subject(page, 'A')
            expect(page.locator('#material')).to_have_value('')
            create_learner(page, 'Other')
            select_learner(page, 'Once')
            select_subject(page, 'B')
            expect(page.locator('#material')).to_have_value('B draft')
            blocked = "!window.dispatchEvent(new Event('beforeunload', {cancelable: true}))"
            assert page.evaluate(blocked), 'unsaved draft may be closed silently'
            page.locator('#materialForm button[type=submit]').click()
            expect(page.locator('#materialOrigin')).to_contain_text('版本 1')
            assert not page.evaluate(blocked), 'saved material still blocks closing'

            # An upgraded module replaces the cached one on the next start, even with an older timestamp.
            module.write_text(module.read_text(encoding='utf-8') + '\nwindow.upgraded = true;\n', encoding='utf-8')
            recent = old - 86400
            os.utime(module, (recent, recent))
            again = page.context.new_page()
            again.goto(f'http://127.0.0.1:{server.server_port}/')
            again.wait_for_function('window.upgraded === true', timeout=5000)
        finally:
            browser.close()
            server.shutdown()
            server.server_close()
            local_server.ROOT = original
    print('material browser smoke passed')


if __name__ == '__main__':
    run()

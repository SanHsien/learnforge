"""Two isolated Chromium contexts exercise the actual encrypted sync API."""
import json
import sys
from playwright.sync_api import sync_playwright, expect


def main():
    config = json.load(sys.stdin)
    origin = config["origin"]
    scope = config["scope"]
    household, learner, subject = (scope[k] for k in
                                   ("householdId", "learnerId", "subjectId"))
    ids = [learner, subject]
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--ignore-certificate-errors-spki-list=" + config["spki"]])
        try:
            def device(token):
                context = browser.new_context()
                context.set_default_timeout(10000)
                context.route("**/*", lambda route: route.continue_()
                              if route.request.url.startswith(origin + "/")
                              else route.abort())
                context.add_cookies([{
                    "name": "__Host-learnforge-session", "value": token,
                    "url": origin + "/", "secure": True,
                    "httpOnly": True, "sameSite": "Lax"}])
                page = context.new_page()
                page.goto(origin + "/?mode=cloud")
                expect(page.locator("main")).to_be_visible()
                return page

            def select_scope(page):
                page.locator("#learner").select_option(learner)
                page.locator("#subject").select_option(subject)

            def preview(page):
                page.locator("#cloudLoad").click()
                page.locator("#cloudHousehold").select_option(household)
                page.locator("#cloudPreviewButton").click()
                expect(page.locator("#cloudConsent")).to_be_enabled()
                expect(page.locator("#cloudSubmit")).to_be_disabled()

            def upload(page):
                preview(page)
                page.locator("#cloudConsent").check()
                page.locator("#cloudSubmit").click()
                expect(page.locator("#cloudStatus")).to_contain_text("同步成功")

            def export(page):
                return page.evaluate("""async ([learner, subject]) =>
                    (await import('/src/storage.js')).exportSyncScope(learner, subject)""", ids)

            source = device(config["sessions"][0])
            source.evaluate("""async config => {
                const db = await import('/src/storage.js');
                const { householdId, learnerId, subjectId } = config.scope;
                await db.bootstrapSyncScope(householdId, learnerId, 'Synthetic source',
                    subjectId, config.payload);
            }""", {"scope": scope, "payload": config["payload"]})
            source.reload()
            expect(source.locator("main")).to_be_visible()
            select_scope(source)
            payload = export(source)
            upload(source)

            target = device(config["sessions"][1])
            target.locator("#bootstrapLoad").click()
            target.locator("#bootstrapScope").select_option(
                label=" / ".join([household, learner, subject]))
            target.locator("#bootstrapName").fill("Synthetic restored")
            target.locator("#bootstrapPreview").click()
            expect(target.locator("#bootstrapConsent")).to_be_enabled()
            expect(target.locator("#bootstrapApply")).to_be_disabled()
            assert json.loads(target.locator("#bootstrapRemote").input_value())["payload"] == payload
            target.locator("#bootstrapConsent").check()
            target.locator("#bootstrapApply").click()
            expect(target.locator("#bootstrapStatus")).to_contain_text("已建立本機學習空間")
            assert export(target) == payload

            source.evaluate("""async ([learner, subject, marker]) => {
                const db = await import('/src/storage.js');
                await db.saveMaterial(learner, subject, marker + '-2');
            }""", ids + [config["marker"]])
            updated = export(source)
            upload(source)
            select_scope(target)
            preview(target)
            expect(target.locator("#cloudRestore")).to_be_disabled()
            target.locator("#cloudRestoreConsent").check()
            target.locator("#cloudRestore").click()
            expect(target.locator("#cloudStatus")).to_contain_text("已還原雲端快照")
            assert export(target) == updated
            print(json.dumps(updated, ensure_ascii=False))
        finally:
            browser.close()


if __name__ == "__main__":
    main()

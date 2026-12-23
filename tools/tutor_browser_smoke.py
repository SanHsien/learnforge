"""Chrome tutor integration smoke; all provider replies are synthetic."""
import io
import json
import os
import sys
from threading import Thread
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_smoke import create_learner, create_subject, select_learner, select_subject
from local_server import Handler, LocalServer


def check_tutor_cases(page, preview, calls):
    """Exercise consent and scope only. Mock replies cannot establish teaching quality."""
    distance = "距離＝速度×時間"
    heat = "熱由高溫向低溫傳遞；金屬通常較木材易傳熱"
    interest = "單利利息＝本金×年利率×年數"
    first = "每分鐘走 3 公尺，8 分鐘走多遠？我不懂，請給提示。"
    hint = "想想速度乘時間。"

    def subject(name, material):
        page.locator("#subjectName").fill(name)
        page.locator("#addSubject button").click()
        select_subject(page, name)
        page.locator("#material").fill(material)
        page.locator("#materialForm button").click()
        expect(page.locator("#materialVersions")).to_have_value("1")

    def attempts(question, rows):
        page.locator("#conceptName").fill("概念")
        page.locator("#conceptForm button").click()
        page.locator("#conceptChoice").select_option(label="概念")
        page.locator("#bankQuestion").fill(question)
        page.locator("#questionForm button").click()
        for result, hints, state in rows:
            page.locator("#questionBank").get_by_text(question, exact=True).click()
            page.locator("#answer").fill("不應出現的原始作答")
            page.locator("#hints").fill(str(hints))
            page.locator(f'button[name="result"][value="{result}"]').click()
            expect(page.locator(f"#dashboard-{state}")).to_have_text("1")

    def send(question, material=None, diagnosis=None, history=False):
        page.locator("#tutorMaterial").set_checked(material is not None)
        page.locator("#tutorAttempts").set_checked(diagnosis is not None)
        if history:
            assert first not in preview("ChatGPT", question)
            page.locator("#tutorHistoryConsent").check()
        before = len(calls)
        prompt = preview("ChatGPT", question)
        assert question in prompt and len(calls) == before
        for text in (distance, heat, interest, "未選取的天文教材"):
            assert (text in prompt) == (text == material)
        assert ("本機診斷摘要" in prompt) == bool(diagnosis)
        if diagnosis:
            assert diagnosis in prompt
        assert (hint in prompt) == history
        assert (first in prompt) == (history or question == first)
        for private in ("Synthetic A", "Synthetic B", "Astronomy saved material", "不應出現的原始作答"):
            assert private not in prompt
        page.locator("#tutorConsent").check()
        page.locator("#sendTutor").click()
        expect(page.locator("#tutorConsent")).not_to_be_checked()
        expect(page.locator("#tutorAnswer")).to_have_text(hint if question == first else "<b>synthetic answer</b>")
        assert calls[before:] == [("openai", prompt)]

    subject("正比例", distance)
    send(first, distance)
    send("我算出 24 公尺，下一題呢？", distance, history=True)
    subject("熱傳導", heat)
    attempts("熱往哪個方向傳？", [("correct", 1, "hinted")])
    send("我是不是已經完全會了？", heat, "提示後答對 1")
    subject("財金", interest)
    attempts("本金 1000、年利率 5%、2 年之利息？",
             [("correct", 0, "recall"), ("incorrect", 0, "incorrect")])
    send("我把 5% 當成 5 乘，怎麼改？", interest, "退步 1")
    subject("自然", "未選取的天文教材")
    send("為何月球會造成潮汐？")
    print("PASS: T1-T5 synthetic tutor scope and consent")


def check_step_questions(page, preview):
    """Pasted replies, step questions, proof and hint modes, and unsaved material."""
    status, step_status = page.locator("#tutorStatus"), page.locator("#tutorStepStatus")
    pasted, answer = page.locator("#manualTutorAnswer"), page.locator("#tutorAnswer")
    question, proof, hint = page.locator("#tutorQuestion"), page.locator("#tutorProofMode"), page.locator("#tutorHintLevel")
    page.locator("#tutorProvider").select_option("")
    page.locator("summary", has_text="貼回外部家教回覆").click()
    pasted.fill("x = 1")
    page.locator("#useManualTutorAnswer").click()
    expect(status).to_contain_text("請先選擇家教平台")
    page.locator("#tutorProvider").select_option("ChatGPT")
    expect(pasted).to_have_value("x = 1")
    question.fill("Original question")
    page.locator("#useManualTutorAnswer").click()
    expect(answer).to_have_text("x = 1")
    expect(step_status).to_contain_text("選取最新回覆")
    page.locator("#expandTutorStep").click()
    expect(step_status).to_contain_text("請先選取")
    expect(question).to_have_value("Original question")
    # The last line of the reply: Chrome ends this selection outside the answer.
    hint.select_option("1")
    assert "不列公式" in preview("ChatGPT", "Original question")
    answer.click(click_count=3)
    page.locator("#expandTutorStep").click()
    expect(question).to_have_value("請展開以下步驟，列出中間等式、每一步的操作與理由：\nx = 1")
    expect(hint).to_have_value("")
    prompt = preview("ChatGPT", question.input_value())
    assert "x = 1" in prompt and "不列公式" not in prompt and "Original question" not in prompt
    proof.check()
    expect(hint).to_have_value("")
    assert "完整證明模式" in preview("ChatGPT", "Prove it")
    hint.select_option("2")
    expect(proof).not_to_be_checked()
    proof.check()
    question.fill("")
    page.locator("#previewPrompt").click()
    expect(page.locator("#message")).to_contain_text("要證明的題目")
    expect(page.locator("#tutorConsent")).to_be_disabled()
    proof.uncheck()
    # A paste over the limit is refused as a whole, never shortened silently.
    pasted.evaluate("node => { node.focus(); document.execCommand('insertText', false, 'y'.repeat(24001)); }")
    page.locator("#useManualTutorAnswer").click()
    expect(status).to_contain_text("24001 字")
    expect(answer).to_have_text("x = 1")
    page.locator("#clearTutorHistory").click()
    expect(pasted).to_have_value("")
    # Unsaved material survives other saves in the same subject, and nothing else.
    material, saved = page.locator("#material"), page.locator("#material").input_value()
    material.fill("Unsaved draft")
    page.locator("#conceptName").fill("Draft check")
    page.locator("#conceptForm button").click()
    expect(page.locator("#conceptChoice option").filter(has_text="Draft check")).to_have_count(1)
    expect(material).to_have_value("Unsaved draft")
    page.locator("#materialForm button").click()
    expect(page.locator("#materialVersions option")).to_have_count(2)
    expect(material).to_have_value("Unsaved draft")
    material.fill("Second draft")
    subject = page.locator("#subject option:checked").inner_text()
    page.locator("#subject").select_option("")
    select_subject(page, subject)
    expect(material).to_have_value("Unsaved draft")
    assert saved != "Unsaved draft"
    print("PASS: pasted replies, step selection, proof and hint modes, unsaved material")


def run():
    with LocalServer(("127.0.0.1", 0), Handler) as server, sync_playwright() as playwright:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        calls = []
        external = []
        # Exercise the real provider serializers and parsers. Stop at the HTTP transport.
        env = {"LEARNFORGE_TUTOR_ENABLED": "1"}
        for prefix in ("OPENAI", "ANTHROPIC", "GEMINI"):
            env[prefix + "_API_KEY"] = "synthetic-" + prefix
            env[prefix + "_MODEL"] = "fixture-model"

        def answer(request, timeout):
            assert request.get_method() == "POST" and timeout > 0
            body = json.loads(request.data)
            assert b"synthetic-" not in request.data
            if request.full_url == "https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent":
                provider = "google"
                assert request.get_header("X-goog-api-key") == "synthetic-GEMINI"
                prompt = body["contents"][0]["parts"][0]["text"]
                assert body == {"contents": [{"parts": [{"text": prompt}]}],
                                "generationConfig": {"maxOutputTokens": 4096}}
            else:
                prompt = body["messages"][0]["content"]
                expected = {"model": "fixture-model", "messages": [{"role": "user", "content": prompt}]}
                if request.full_url == "https://api.openai.com/v1/chat/completions":
                    provider = "openai"
                    assert request.get_header("Authorization") == "Bearer synthetic-OPENAI"
                    assert body == expected | {"max_completion_tokens": 4096}
                else:
                    provider = "anthropic"
                    assert request.full_url == "https://api.anthropic.com/v1/messages"
                    assert request.get_header("X-api-key") == "synthetic-ANTHROPIC"
                    assert body == expected | {"max_tokens": 4096}
            calls.append((provider, prompt))
            text = "<b>synthetic answer</b>"
            if "每分鐘走 3 公尺" in prompt and "下一題呢" not in prompt:
                text = "想想速度乘時間。"
            response = {
                "google": {"candidates": [{"content": {"parts": [{"text": text}]}}]},
                "openai": {"choices": [{"message": {"content": text}}]},
                "anthropic": {"content": [{"type": "text", "text": text}]},
            }
            if provider == "openai" and "Synthetic truncated reply" in prompt:
                response[provider]["choices"][0]["finish_reason"] = "length"
            return io.BytesIO(json.dumps(response[provider]).encode())

        try:
            with patch.dict(os.environ, env), patch("tutor_provider.build_opener") as transport:
                transport.return_value.open.side_effect = answer
                browser = playwright.chromium.launch(channel=None if "--chromium" in sys.argv else "chrome", headless=True)
                try:
                    context = browser.new_context()
                    def guard(route):
                        url = urlsplit(route.request.url)
                        if url.scheme in ("http", "https") and f"{url.scheme}://{url.netloc}" != origin:
                            external.append(route.request.url)
                            route.abort()
                        else:
                            route.continue_()
                    context.route("**/*", guard)
                    page = context.new_page()
                    page.goto(origin)
                    create_learner(page, "Synthetic A")
                    create_subject(page, "Physics", "Physics saved material", "Physics practice")
                    create_subject(page, "Biology", "Biology saved material", "Biology practice")
                    create_learner(page, "Synthetic B")
                    create_subject(page, "Astronomy", "Astronomy saved material", "Astronomy practice")
                    # Observe the switch before IndexedDB can resolve the new subject list.
                    assert page.evaluate("""() => {
                        const learner = document.querySelector('#learner');
                        learner.value = Array.from(learner.options).find(o => o.text === 'Synthetic A').value;
                        learner.dispatchEvent(new Event('change'));
                        const subject = document.querySelector('#subject');
                        return document.querySelector('#workspace').hidden && subject.disabled &&
                            subject.options.length === 1 && !subject.value;
                    }""")
                    select_subject(page, "Physics")
                    page.locator('#subject').press('Home')
                    assert page.locator('#workspace').is_hidden()
                    select_subject(page, "Physics")

                    def preview(provider, question):
                        if page.locator('#tutorProvider').input_value() != provider:
                            page.locator('#tutorProvider').select_option(provider)
                        page.locator("#tutorQuestion").fill(question)
                        page.locator("#previewPrompt").click()
                        expect(page.locator("#tutorConsent")).to_be_enabled()
                        expect(page.locator("#sendTutor")).to_be_disabled()
                        return page.locator("#tutorPreview").input_value()
                    truncated = preview("ChatGPT", "Synthetic truncated reply")
                    page.locator("#tutorConsent").check()
                    page.locator("#sendTutor").click()
                    expect(page.locator("#tutorStatus")).to_contain_text("回覆達長度上限")
                    expect(page.locator("#tutorAnswer")).to_be_empty()
                    expect(page.locator("#tutorHistoryConsent")).to_be_disabled()
                    assert calls == [("openai", truncated)]
                    calls.clear()
                    for label, provider in [("ChatGPT", "openai"), ("Claude", "anthropic"), ("Gemini", "google")]:
                        prompt = preview(label, "Synthetic question")
                        assert "Synthetic A" not in prompt and "Physics saved material" not in prompt
                        assert "Synthetic question" in prompt
                        before = len(calls)
                        page.locator("#tutorConsent").check()
                        expect(page.locator("#sendTutor")).to_be_enabled()
                        page.locator("#sendTutor").click()
                        expect(page.locator("#tutorAnswer")).to_have_text("<b>synthetic answer</b>")
                        expect(page.locator("#tutorAnswer b")).to_have_count(0)
                        assert calls[before:] == [(provider, prompt)]
                        expect(page.locator("#tutorConsent")).not_to_be_checked()
                    # Follow-up is excluded by default; explicit inclusion must be previewed and sent verbatim.
                    page.locator("#tutorQuestion").fill("Follow-up question")
                    expect(page.locator("#tutorAnswer")).to_have_text("<b>synthetic answer</b>")
                    page.locator("#previewPrompt").click()
                    expect(page.locator("#tutorConsent")).to_be_enabled()
                    assert "Synthetic question" not in page.locator("#tutorPreview").input_value()
                    page.locator("#tutorConsent").check()
                    page.locator("#tutorHistoryConsent").check()
                    expect(page.locator("#sendTutor")).to_be_disabled()
                    page.locator("#previewPrompt").click()
                    expect(page.locator("#tutorConsent")).to_be_enabled()
                    prompt = page.locator("#tutorPreview").input_value()
                    assert "Synthetic question" in prompt and "synthetic answer" in prompt and "Follow-up question" in prompt
                    before = len(calls)
                    page.locator("#tutorConsent").check()
                    page.locator("#sendTutor").click()
                    expect(page.locator("#tutorStatus")).to_contain_text("已收到回覆")
                    assert calls[before:] == [("google", prompt)]
                    expect(page.locator("#tutorHistoryConsent")).not_to_be_checked()
                    expect(page.locator("#tutorHistory")).to_contain_text("Synthetic question")
                    page.locator("#clearTutorHistory").click()
                    expect(page.locator("#tutorHistoryConsent")).to_be_disabled()
                    expect(page.locator("#tutorHistory")).to_be_empty()
                    expect(page.locator("#tutorAnswer")).to_be_empty()
                    # Diagnosis is derived only from the current catalog and explicitly selected attempts.
                    page.locator("#conceptName").fill("Synthetic concept marker")
                    page.locator("#conceptForm button").click()
                    expect(page.locator("#conceptChoice option").filter(has_text="Synthetic concept marker")).to_have_count(1)
                    page.locator("#conceptChoice").select_option(label="Synthetic concept marker")
                    page.locator("#bankQuestion").fill("Diagnostic recall marker")
                    page.locator("#questionForm button").click()
                    expect(page.locator("#questionBank").get_by_text("Diagnostic recall marker", exact=True)).to_be_visible()
                    page.locator("#questionBank").get_by_text("Diagnostic recall marker", exact=True).click()
                    page.locator("#answer").fill("Private answer marker")
                    page.locator("#hints").fill("1")
                    page.locator('button[name="result"][value="correct"]').click()
                    expect(page.locator("#dashboard-hinted")).to_have_text("1")
                    prompt = preview("ChatGPT", "Diagnostic opt-in")
                    assert "本機診斷摘要" not in prompt and "Diagnostic recall marker" not in prompt
                    page.locator("#tutorAttempts").check()
                    prompt = preview("ChatGPT", "Diagnostic opt-in")
                    assert "提示後答對 1" in prompt and "Diagnostic recall marker" in prompt
                    assert "Private answer marker" not in prompt and "Synthetic concept marker" not in prompt
                    assert "Astronomy practice" not in prompt and "Biology practice" not in prompt
                    before = len(calls)
                    page.locator("#tutorConsent").check()
                    page.locator("#sendTutor").click()
                    expect(page.locator("#tutorStatus")).to_contain_text("已收到回覆")
                    assert calls[before:] == [("openai", prompt)]
                    page.locator("#tutorAttempts").uncheck()
                    assert "本機診斷摘要" not in preview("ChatGPT", "Diagnostic opt-out")
                    page.locator("#tutorMaterial").check()
                    prompt = preview("ChatGPT", "Scope check")
                    assert "Physics saved material" in prompt and "Biology saved material" not in prompt
                    page.locator("#tutorConsent").check()
                    page.locator("#tutorQuestion").fill("Changed")
                    expect(page.locator("#sendTutor")).to_be_disabled()
                    preview("ChatGPT", "Stale response")
                    page.locator("#tutorConsent").check()
                    page.evaluate("""() => {
                        const original = window.fetch;
                        window.fetch = (input, options) =>
                          input === '/api/tutor' && JSON.parse(options.body).consent === true
                          ? new Promise(resolve => { window.releaseTutor = () => resolve(new Response(JSON.stringify({answer:'STALE RESPONSE'}), {status:200})); })
                          : original(input, options);
                    }""")
                    page.locator("#sendTutor").click()
                    page.wait_for_function("typeof window.releaseTutor === 'function'")
                    select_learner(page, "Synthetic B")
                    select_subject(page, "Astronomy")
                    page.evaluate("() => window.releaseTutor()")
                    page.evaluate("() => new Promise(resolve => setTimeout(resolve, 0))")
                    expect(page.locator("#tutorAnswer")).to_be_empty()
                    expect(page.locator("#tutorQuestion")).to_be_empty()
                    expect(page.locator("#tutorConsent")).not_to_be_checked()
                    page.reload()
                    select_learner(page, "Synthetic B")
                    select_subject(page, "Astronomy")
                    check_step_questions(page, preview)
                    check_tutor_cases(page, preview, calls)
                    assert not external, external
                    print("PASS: three provider wire formats with synthetic transport, exact consent payload, plaintext response, multi-turn consent, history clear, diagnostic opt-in/out and exact payload, scope isolation, stale response rejection, zero external browser requests")
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join(timeout=5)


if __name__ == "__main__":
    run()

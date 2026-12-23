"""Opt-in tutor API transport with fixed provider destinations."""
import json
from http.client import HTTPException
import os
import re
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

MAX_PROMPT = 24000
MAX_RESPONSE = 256000
# Replies are not streamed, so this covers generating the whole answer.
TIMEOUT = 90
PROBE_TIMEOUT = 30
MAX_ANSWER_TOKENS = 4096
PROBE_TOKENS = 1024
PROVIDERS = {
    "openai": ("OPENAI", "https://api.openai.com/v1/chat/completions"),
    "anthropic": ("ANTHROPIC", "https://api.anthropic.com/v1/messages"),
    "google": ("GEMINI", "https://generativelanguage.googleapis.com/v1beta/models/"),
}


class TutorError(Exception):
    pass


class TutorTruncated(TutorError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def configured_providers(env=None):
    env = os.environ if env is None else env
    if env.get("LEARNFORGE_TUTOR_ENABLED") != "1":
        return []
    return [
        name for name, (prefix, _) in PROVIDERS.items()
        if env.get(prefix + "_API_KEY")
        and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", env.get(prefix + "_MODEL", ""))
    ]


def request_tutor(provider, prompt, *, env=None, opener=None, probe=False):
    env = os.environ if env is None else env
    if provider not in configured_providers(env):
        raise TutorError("Tutor provider is unavailable.")
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > MAX_PROMPT:
        raise TutorError("Invalid tutor prompt.")
    budget = PROBE_TOKENS if probe else MAX_ANSWER_TOKENS
    prefix, url = PROVIDERS[provider]
    model = env[prefix + "_MODEL"]
    key = env[prefix + "_API_KEY"]
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if provider == "openai":
        headers["Authorization"] = "Bearer " + key
        body = {"model": model, "messages": [{"role": "user", "content": prompt}], "max_completion_tokens": budget}
    elif provider == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
        body = {"model": model, "max_tokens": budget, "messages": [{"role": "user", "content": prompt}]}
    else:
        url += model + ":generateContent"
        headers["x-goog-api-key"] = key
        body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"maxOutputTokens": budget}}
    opener = opener or build_opener(ProxyHandler({}), NoRedirect())
    try:
        request = Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
        with opener.open(request, timeout=PROBE_TIMEOUT if probe else TIMEOUT) as response:
            raw = response.read(MAX_RESPONSE + 1)
        if len(raw) > MAX_RESPONSE:
            raise ValueError("oversize")
        data = json.loads(raw)
        if provider == "openai":
            choice = data["choices"][0]
            if choice.get("finish_reason") == "length":
                raise TutorTruncated("Tutor answer incomplete.")
            answer = choice["message"]["content"]
        elif provider == "anthropic":
            if data.get("stop_reason") == "max_tokens":
                raise TutorTruncated("Tutor answer incomplete.")
            answer = "\n".join(block["text"] for block in data["content"] if block.get("type") == "text")
        else:
            candidate = data["candidates"][0]
            # A reply cut off while the model was still reasoning has no text parts at all.
            if candidate.get("finishReason") == "MAX_TOKENS":
                raise TutorTruncated("Tutor answer incomplete.")
            answer = "\n".join(part["text"] for part in candidate["content"]["parts"] if "text" in part)
        if not isinstance(answer, str) or not answer.strip() or len(answer) > MAX_PROMPT:
            raise ValueError("invalid answer")
        return answer
    except (HTTPException, OSError, URLError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise TutorError("Tutor provider request failed.") from None

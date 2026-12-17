import asyncio
import base64
import random
import time
import uuid
from collections import Counter
from dataclasses import dataclass

import httpx

from .config import MODEL
from .core import APIError, Busy


@dataclass
class Result:
    answers: dict
    tokens: int
    cost: float
    ms: float


class Jev:
    def __init__(self, config, budget, transport=None):
        self.budget = budget
        self.url = config.typesafe_base_url.rstrip("/") + "/v1/systemone"
        self.limit = asyncio.Semaphore(config.max_inflight)
        self.client = httpx.AsyncClient(
            http2=False,
            timeout=httpx.Timeout(4),
            transport=transport,
            limits=httpx.Limits(
                max_connections=config.max_inflight, max_keepalive_connections=config.max_inflight
            ),
            headers={
                "Authorization": "Bearer " + config.api_key,
                "TypeSafe-Danger-Zone-Images": "true",
                "TypeSafe-Danger-Zone-Long-Context": "true",
            },
        )
        self.latencies = []
        self.errors = {}

    async def call(self, body, *, icl=False):
        self.budget.check(icl)
        try:
            await asyncio.wait_for(self.limit.acquire(), 2)
        except TimeoutError:
            raise Busy() from None
        start = time.perf_counter()
        try:
            for attempt in range(2):
                self.budget.check(icl)
                try:
                    response = await self.client.post(self.url, json=body)
                except httpx.HTTPError:
                    self.errors["transport"] = self.errors.get("transport", 0) + 1
                    raise APIError(502, "jev_unavailable", "Jev could not answer in time") from None
                status = response.status_code
                if status in (401, 402, 403):
                    self.budget.stopped = True
                    self.errors[str(status)] = self.errors.get(str(status), 0) + 1
                    self.budget.check()
                if status != 200:
                    self.errors[str(status)] = self.errors.get(str(status), 0) + 1
                    if attempt == 0 and (status in (429, 529) or status >= 500):
                        await asyncio.sleep(random.uniform(0.08, 0.25))
                        continue
                    raise APIError(502, "jev_error", "Jev could not answer this drawing")
                try:
                    payload = response.json()
                    tokens = int(payload["usage"]["input_tokens"])
                    if tokens < 0:
                        raise ValueError()
                    cost = self.budget.meter(tokens)
                    answers = payload["answers"]
                    if not isinstance(answers, dict):
                        raise ValueError()
                except (ValueError, KeyError, TypeError):
                    raise APIError(
                        502, "jev_response", "Jev returned an incomplete answer"
                    ) from None
                ms = (time.perf_counter() - start) * 1000
                self.latencies.append(ms)
                if len(self.latencies) > 100_000:
                    del self.latencies[:10_000]
                return Result(answers, tokens, cost, ms)
        finally:
            self.limit.release()

    async def close(self):
        await self.client.aclose()


def asset(body, png):
    ref = str(uuid.uuid4())
    body.setdefault("assets", {})[ref] = {
        "type": "image",
        "format": "png",
        "data_base64": base64.b64encode(png).decode(),
    }
    return ref


def image_body(png, questions):
    body = {"model": MODEL, "questions": questions}
    body["state"] = {"drawing": asset(body, png)}
    return body


def noul(text):
    return {"type": "noul", "instructions": text}


def checks(data):
    return {
        **{q["id"]: noul(q["text"]) for q in data.safety},
        "written": noul(data.questions["written"]["text"]),
    }


def look_body(data, png, deck, deck_id, *, icl=False, taught=None):
    questions = {}
    questions["what"] = {
        "type": "choice",
        "instructions": data.questions["choice_instruction"],
        "criteria": {},
    }
    if not icl:
        questions.update(checks(data))
    body = image_body(png, questions)
    keys = option_keys(deck)
    for word in deck:
        blobs = (
            taught["pngs"]
            if taught and word["id"] == taught["id"]
            else (data.examples.get((deck_id, word["id"]), []) if icl and not taught else [])
        )
        criterion = {} if keys[word["id"]] == word["label"] else {"description": word["label"]}
        if blobs:
            criterion["examples"] = [asset(body, blob) for blob in blobs]
        questions["what"]["criteria"][keys[word["id"]]] = criterion or None
    if not icl:
        for decoy in data.decoys:
            questions["what"]["criteria"][decoy["option"]] = (
                {"description": decoy["description"]} if "description" in decoy else None
            )
    return body


def option_keys(deck):
    """Use measured word labels on the wire, preserving distinct duplicate taught names."""
    counts = Counter(w["label"] for w in deck)
    return {w["id"]: w["label"] if counts[w["label"]] == 1 else w["id"] for w in deck}


def word_answer(answers, deck):
    """Translate Jev's labels back to public word IDs; hidden options stay internal."""
    answer = answers["what"]
    ids = {key: wid for wid, key in option_keys(deck).items()}
    return {
        **answer,
        "choice": ids.get(answer["choice"], answer["choice"]),
        "probabilities": {ids.get(k, k): p for k, p in answer["probabilities"].items()},
    }


def fingerprint_bodies(data, png):
    config = data.questions["fingerprint"]
    questions = config["questions"]
    parts = config.get("request_parts", 1)
    if not isinstance(parts, int) or not 1 <= parts <= len(questions):
        raise ValueError("Invalid fingerprint request_parts")
    size = (len(questions) + parts - 1) // parts
    return [
        image_body(png, {q["id"]: noul(q["text"]) for q in questions[i : i + size]})
        for i in range(0, len(questions), size)
    ]


def probability(answers, key):
    try:
        value = float(answers[key]["noul"])
        if not 0 <= value <= 1:
            raise ValueError()
        return value
    except (KeyError, TypeError, ValueError):
        raise APIError(502, "jev_response", "Jev returned an incomplete safety answer") from None

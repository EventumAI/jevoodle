import asyncio
import secrets
from collections import Counter

async def burst(client, spoof=False):
    async def one():
        headers = {"X-Forwarded-For": f"198.51.100.{secrets.randbelow(254) + 1}"} if spoof else {}
        response = await client.get("/v1/status", headers=headers)
        if response.status_code == 200:
            return "ok"
        if response.status_code == 429 and response.json().get("error") == "rate_limited":
            return "rate_limited"
        return f"unexpected_{response.status_code}"

    counts = Counter(await asyncio.gather(*(one() for _ in range(80))))
    return {"requests": 80, **counts}

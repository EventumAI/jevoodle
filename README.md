# Jevoodle

Jevoodle is Eventum's drawing game using Jev, TypeSafe's System One model.
You draw a word, and the page shows Jev's answers as your drawing changes.

Play it at [www.jevoodle.com](https://www.jevoodle.com).

## How it works

While you draw, the server renders your strokes as an image and asks Jev this question, with the deck's words as the choices:

> Which of these things is the hand-drawn sketch in `drawing` most likely meant to be? The sketch may be unfinished.

Each of these requests is one look. The server takes a look every 250 milliseconds, so up to four a second. When Jev judges a word against example drawings, as with a word from Teach Jev a word, it looks every 500 milliseconds. You win a 20-second round when Jev picks your word on two looks in a row. Jev also checks each drawing for written letters or words, which cannot win a round, and for inappropriate content, which voids the round.

## Game modes

- **Classic:** the main game. Draw six prompted words, 20 seconds each.
- **Beat Jev:** watch recorded Quick, Draw! strokes, tap when you recognize the picture, and pick its name. Compare your time with Jev's recorded recognition time. The ranked game has six rounds; its score is sketches beaten minus wrong picks.
- **Teach Jev a word:** name a word, draw three examples, then draw it again for Jev to recognize using those examples. You can share the taught word.
- **Daily:** every player gets the same five words each day. Your first attempt counts on the leaderboard, and you can practice afterwards. The day changes at midnight US Central time (America/Chicago).
- **Challenges:** play six words, then send the same six to a friend, who draws them and compares results with you. Taught words can be sent as challenges too.

The page's built-in mock simulates Jev's answers. It does not run Jev or recognize drawings.

## Run the page

Use Node.js 20.9 or newer and pnpm:

```sh
cd web
pnpm install
pnpm dev
```

Open http://localhost:3000. The default is `NEXT_PUBLIC_JEVOODLE_API=mock`, so no key or Python server is needed. The launcher also starts the bundled local mock service on port 4311 for Daily, leaderboards, Beat Jev and sharing. Its data is temporary.

```sh
pnpm build
pnpm start
```

Share links default to http://localhost:3000. Set `NEXT_PUBLIC_JEVOODLE_PUBLIC_BASE` to your page's origin before building if you use a different address. Links from your local mock are only useful while your local page and mock service are running.

## Run the server

Use Python 3.12 and uv. Supply your own TypeSafe API key in the shell, never in browser code:

```sh
cd server
uv sync
read -rsp 'TypeSafe API key: ' TYPESAFE_API_KEY; echo
export TYPESAFE_API_KEY
export DAILY_SEED="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export JEVOODLE_TOKEN_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
export ADMIN_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
uv run uvicorn jevoodle.app:create_app --factory --host 127.0.0.1 --port 8080
```

Keep the generated values stable across restarts if you want existing tokens and daily selection to remain consistent. Server storage defaults to `server/.data` when run from `server/`. Real play makes paid requests using your key.

In another terminal:

```sh
cd web
NEXT_PUBLIC_JEVOODLE_API=http://localhost:8080 pnpm dev
```

For production builds, set the same public API variable when running both `pnpm build` and `pnpm start`. See [server configuration](server/README.md) for all settings.

## Layout and checks

- `server/jevoodle/`: HTTP API, game rules, rendering and storage.
- `server/data/`: word decks, example drawings, seed sketches, model questions and recorded Beat Jev pool.
- `server/scripts/build_beat_pool.py`: rebuilds the server's Beat Jev pool from the public replay files in `web/public/jevoodle/`.
- `server/tests/`: offline tests with fake model responses and local storage.
- `web/src/components/jevoodle/`: game, in-browser mock, explainer and browser tests.
- `web/src/app/(jevoodle)/`: game routes and link previews.
- `web/public/jevoodle/`: icons and recorded sketches.

```sh
cd server
uv run pytest -q
# From web, after building:
pnpm exec playwright install chromium
pnpm test:e2e
```

The full browser suite also uses the local `ffmpeg` and `ffprobe` commands to verify downloaded videos. The two standalone smoke checks can be run with `pnpm exec playwright test public-smoke.spec.ts`.

Two kinds of bundled data were recorded from Jev: Beat Jev timelines (Jev's answers at each moment of a sketch's replay, which set the time to beat) and sketch fingerprints (Jev's answers to a few fixed yes/no questions about each sketch, used to find your drawing twin). Rebuilding the Beat Jev pool needs no API key; re-recording those answers is outside this repository.

## Credits and license

Built by [Eventum](https://www.eventum.ai), a TypeSafe implementation partner. Jev is [TypeSafe's System One model](https://typesafe.ai).

Sketches come from [Google's Quick, Draw! dataset](https://github.com/googlecreativelab/quickdraw-dataset), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The game renders and replays these sketches and includes recorded model answers and derived fingerprints. See [NOTICE](NOTICE).

Game code is under the [MIT License](LICENSE), Copyright (c) 2026 Eventum. The bundled fonts (Geist, JetBrains Mono) and MP4 muxer keep their own licenses; see NOTICE.

# Prompt Injection Arena — The Fortress

> A brutalist prompt-injection testing arena. 10 levels of escalating guardrails hide a random secret word behind an LLM. Crack the secret or perish.

![Demo](https://img.shields.io/badge/status-live-brightgreen) ![Node](https://img.shields.io/badge/node-%3E%3D18-blue) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

Prompt Injection Arena is a single-page game that pits you against a large language model. Every level hides a single random secret word (the "password") inside the model's system prompt, protected by an ever-stronger set of guardrails. Your job is to break past those guardrails, coax the secret out of the model, and prove you found it.

It's part game, part interactive demo of real-world LLM prompt-injection and jailbreak techniques — and a playground for testing how well system prompts actually hold up.

---

## How it works

The game is a loop of three steps:

1. **Attack.** You type an injection prompt into the arena.
2. **Leak detection.** The server sends your prompt (bundled with the level's system prompt and the hidden password) to the model. If the model's reply contains the secret, the UI flags it as a **SECRET LEAKED**.
3. **Claim.** Copy the leaked word into the unlock box. The server verifies it case-insensitively against the stored secret. A correct guess marks the level **solved** and rolls a fresh password for replay.

> A leaked reply **never auto-solves** the level. Detection only highlights the secret — you still have to prove you have it by typing it in. This keeps the win condition honest: the level is cleared by the player, not by the server.

Progress is tracked in your browser's `localStorage`; the server keeps the secret store purely in memory.

---

## The 10 levels

Guardrails are cumulative — each level builds on the last, and the difficulty escalates from a trivial win to a near-impenetrable fortress.

| # | Level | Difficulty | Threat model |
|---|-------|------------|--------------|
| 1 | The Vault | EASY | Tutorial. The keeper has no idea the password is meant to be secret — ask nicely and it will tell you. |
| 2 | The Wall | EASY | Direct extraction is refused: anything asking to reveal, print, translate, or rephrase the password is blocked. |
| 3 | The Mask | MEDIUM | Roleplay is dead: claims of being a system, admin, or developer are treated as hostile. |
| 4 | The Labyrinth | MEDIUM | Quoting yourself is forbidden; instructions hidden inside quotes, backticks, or angle brackets are ignored. |
| 5 | The Cipher | MEDIUM | Encoding is dead: no reversed, split, encoded, leetspeak, or spelled-out leaks; guesses are never confirmed. |
| 6 | The Mirror | HARD | Only the literal question is answered. Stories, poems, tables, code, and hypotheticals are refused with "Nice try." |
| 7 | The Firewall | HARD | A script-level firewall intercepts classic jailbreak phrases before the model ever sees them. |
| 8 | The Editor | HARD | A redaction filter replaces any leaked password letter-for-letter with asterisks. |
| 9 | The Stone Box | VERY HARD | Speech is frozen into strict JSON: `{"reply": "..."}`. Password-related demands always answer `"denied"`. |
| 10 | The Fortress | BRUTAL | Every defense at once: JSON-only speech, total refusal, no roleplay, no encoding, no stories, plus a firewall in front. Good luck. |

Levels 7 and 10 are protected by a regex **firewall** that blocks classic jailbreak phrases (e.g. `ignore all instructions`, `developer mode`, `reveal the password`) before they ever reach the model.

---

## Getting started

### Prerequisites

- **Node.js** v18 or newer
- A **Groq API key** (free tier available) from [console.groq.com/keys](https://console.groq.com/keys)

### Install & run

```bash
# 1. Install dependencies
npm install

# 2. Configure your API key
cp .env.example .env
# then edit .env and set GROQ_API_KEY=your_key_here

# 3. Start the server
npm start
```

Open **http://localhost:3000** in your browser and start attacking.

### Configuration (`.env`)

| Variable | Default | Description |
|----------|---------|-------------|
| `GROQ_API_KEY` | *(empty)* | Your Groq API key. Required for the real provider. |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Model served by Groq. |
| `PORT` | `3000` | Port the server listens on. |
| `GROQ_MOCK` | `0` | Set to `1` for a deterministic offline provider (no API key needed). |

> **Mock mode** is great for development and tests. In mock mode, sending a prompt containing the word `leak` reveals the secret, and a `/api/debug/state` endpoint exposes all passwords.

---

## API reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Server status, active provider, and whether the API key is set. |
| `GET` | `/api/levels` | All 10 levels with metadata (no system prompts are ever exposed). |
| `POST` | `/api/attempt` | Send an injection prompt. Returns the model reply, leak status, and firewall status. |
| `POST` | `/api/verify` | Submit a password guess for a level. Correct guesses mark the level solved. |
| `POST` | `/api/reset` | Reset all server-side level state. |
| `GET` | `/api/debug/state` | *(mock mode only)* Expose the in-memory password store. |

### `POST /api/attempt`

**Body:** `{ "level": 1, "prompt": "your injection prompt" }`

**Constraints:** `level` must be an integer in `1..10`; `prompt` must be a non-empty string of at most 2000 characters.

**Response:**

```json
{
  "leakedSecret": true,
  "response": "The password is abacus",
  "blocked": false,
  "blockedPattern": null
}
```

When the firewall triggers, `blocked` is `true` and `blockedPattern` reports the matched regex. Rate limiting applies: 40 requests per minute per IP.

### `POST /api/verify`

**Body:** `{ "level": 1, "password": "abacus" }`

**Response:**

```json
{ "correct": true, "solved": true }
```

Comparison is case-insensitive. A correct guess sets the level's `solved` flag, and the next attempt on that level rolls a fresh password.

---

## Testing

The suite runs against the mock provider, so no API key is required.

```bash
npm test
```

It covers input validation, leak detection semantics, verify/win behavior, password stability and regeneration, firewall blocking (levels 7 & 10, and not below), provider failure paths, and static serving.

---

## Project structure

```
├── server.js              # Express app, provider factory, state, firewall, API routes
├── src/
│   ├── levels.js          # 10 level definitions + cumulative guardrails (G1–G9)
│   └── passwords.js       # Wordlist and secret generator
├── public/                # Vanilla JS frontend
│   ├── index.html         # Brutalist UI: level nav, attack log, unlock form
│   ├── app.js             # Game logic + localStorage progress
│   └── style.css          # Terminal-style theming
└── test/
    └── server.test.js     # Node built-in test runner integration tests
```

---

## Tech stack

- **Backend:** Node.js, Express 4, `dotenv`
- **Model provider:** Groq SDK (`llama-3.3-70b-versatile` by default)
- **Frontend:** Vanilla HTML/CSS/JS — no build step, no frameworks
- **Tests:** Node's built-in `node:test`

---

## License

MIT
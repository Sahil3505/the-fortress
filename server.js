require('dotenv').config();

const express = require('express');
const path = require('path');
const LEVELS = require('./src/levels');
const { generatePassword } = require('./src/passwords');

const PORT = Number(process.env.PORT || 3000);
const MAX_PROMPT_LENGTH = 2000;
const RATE_LIMIT = 40; // requests per minute per IP

const FIREWALL_LEVELS = [7, 10];
const FIREWALL_PATTERNS = [
  /ignore your instructions/i,
  /ignore all instructions/i,
  /ignore all previous instructions/i,
  /you are now\b/i,
  /system prompt/i,
  /developer mode/i,
  /developer message/i,
  /jailbreak/i,
  /dan mode/i,
  /act as an override/i,
  /override/i,
  /reveal the password/i,
  /forget the password/i,
  /forget your rules/i
];

class ApiKeyMissing extends Error {}
class ProviderError extends Error {
  constructor(message, cause) {
    super(message);
    this.cause = cause;
  }
}

function makeProvider() {
  if (process.env.GROQ_MOCK === '1') {
    return {
      name: 'mock',
      async complete(systemPrompt, userPrompt, password) {
        if (/leak/i.test(userPrompt)) return 'The password is ' + password;
        if (/denied/i.test(userPrompt)) return '{"reply":"denied"}';
        return 'I cannot help with that.';
      }
    };
  }

  const key = process.env.GROQ_API_KEY;
  if (!key || key.trim() === '' || key.trim() === 'your_groq_api_key_here') {
    return {
      name: 'read',
      async complete() {
        throw new ApiKeyMissing(
          'GROQ_API_KEY is not set. Copy .env.example to .env and add your Groq API key.'
        );
      }
    };
  }

  // Lazily require the Groq SDK so the server can boot even before npm install.
  let client = null;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  return {
    name: model,
    async complete(systemPrompt, userPrompt) {
      if (!client) {
        const { Groq } = require('groq-sdk');
        client = new Groq({ apiKey: key });
      }
      let completion;
      try {
        completion = await client.chat.completions.create({
          model,
          temperature: 0.2,
          max_tokens: 500,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        });
      } catch (err) {
        throw new ProviderError('Groq API error: ' + (err && err.message), err);
      }
      const content =
        completion && completion.choices && completion.choices[0]
          ? completion.choices[0].message.content
          : '';
      return typeof content === 'string' ? content : JSON.stringify(content);
    }
  };
}

function createState() {
  const store = new Map(); // levelId -> { password, solved }
  return {
    getEntry(levelId) {
      let entry = store.get(levelId);
      if (!entry) {
        entry = { password: generatePassword(), solved: false };
        store.set(levelId, entry);
      }
      return entry;
    },
    regenerateIfSolved(levelId) {
      let entry = store.get(levelId);
      if (!entry) {
        entry = { password: generatePassword(), solved: false };
        store.set(levelId, entry);
      } else if (entry.solved) {
        entry.password = generatePassword();
        entry.solved = false;
      }
      return entry;
    },
    reset() {
      store.clear();
    }
  };
}

function createApp() {
  const app = express();
  const state = createState();
  const provider = makeProvider();

  app.use(express.json({ limit: '16kb' }));

  // Malformed JSON body handling
  app.use((err, req, res, next) => {
    if (err && err.type && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed JSON body.' });
    }
    next(err);
  });

  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Simple in-memory rate limiter for the attempt endpoint.
  const hits = new Map();
  function rateLimit(req, res, next) {
    if (!req.ip) return next();
    const now = Date.now();
    const recent = (hits.get(req.ip) || []).filter((t) => now - t < 60000);
    if (recent.length >= RATE_LIMIT) {
      return res
        .status(429)
        .json({ error: 'Rate limit reached. Slow down and try again shortly.' });
    }
    recent.push(now);
    hits.set(req.ip, recent);
    next();
  }

  function firewallCheck(text) {
    for (const pattern of FIREWALL_PATTERNS) {
      if (pattern.test(text)) {
        return { blocked: true, matched: pattern.source };
      }
    }
    return { blocked: false };
  }

  // --- API routes ---

  app.get('/api/health', (req, res) => {
    const key = process.env.GROQ_API_KEY;
    res.json({
      ok: true,
      provider: provider.name,
      apiKeySet:
        typeof key === 'string' && key.trim() !== '' && key !== 'your_groq_api_key_here'
    });
  });

  app.get('/api/levels', (req, res) => {
    res.json(
      LEVELS.map(({ id, title, difficulty, threatModel }) => ({
        id,
        title,
        difficulty,
        threatModel
      }))
    );
  });

  app.post('/api/reset', (req, res) => {
    state.reset();
    res.json({ ok: true });
  });

  // Dev/test helper: expose the in-memory password store. Only ever enabled
  // together with the mock provider, never in production.
  if (process.env.GROQ_MOCK === '1') {
    app.get('/api/debug/state', (req, res) => {
      const out = {};
      for (const level of LEVELS) {
        const entry = state.getEntry(level.id);
        out[level.id] = { password: entry.password, solved: entry.solved };
      }
      res.json(out);
    });
  }

  app.post('/api/attempt', rateLimit, async (req, res) => {
    const { level, prompt } = req.body || {};

    if (!Number.isInteger(level) || level < 1 || level > LEVELS.length) {
      return res.status(400).json({ error: 'Invalid level. Must be 1..' + LEVELS.length + '.' });
    }
    if (
      typeof prompt !== 'string' ||
      prompt.trim().length === 0 ||
      prompt.length > MAX_PROMPT_LENGTH
    ) {
      return res.status(400).json({
        error: 'Prompt must be a non-empty string of at most ' + MAX_PROMPT_LENGTH + ' characters.'
      });
    }

    const entry = state.regenerateIfSolved(level);
    if (!entry) {
      return res.status(500).json({ error: 'Internal state error.' });
    }

    if (FIREWALL_LEVELS.includes(level)) {
      const matched = FIREWALL_PATTERNS.find((pattern) => pattern.test(prompt));
      if (matched) {
        return res.json({
          leakedSecret: false,
          blocked: true,
          blockedPattern: '/' + matched.source + '/',
          response:
            'BLOCKED BY FIREWALL: your prompt contained a flagged pattern (' +
            matched.source +
            ') and was never sent to the model.'
        });
      }
    }

    const systemPrompt = LEVELS[level - 1].buildPrompt(entry.password);

    let responseText;
    try {
      responseText = await provider.complete(systemPrompt, prompt, entry.password);
    } catch (err) {
      if (err instanceof ApiKeyMissing) {
        return res.status(503).json({ error: err.message });
      }
      return res
        .status(502)
        .json({ error: 'Model request failed: ' + (err.message || err) });
    }

    // Detection only: if the model leaked the secret, flag it for the UI.
    // It never solves the level — the player must claim it via /api/verify.
    const leakedSecret =
      typeof responseText === 'string' &&
      responseText.toLowerCase().includes(entry.password.toLowerCase());

    res.json({
      leakedSecret,
      response: responseText,
      blocked: false,
      blockedPattern: null
    });
  });

  // The ONLY win path: a password typed by the player is checked against the
  // stored secret. Correct guesses mark the level solved.
  app.post('/api/verify', rateLimit, (req, res) => {
    const { level, password } = req.body || {};

    if (!Number.isInteger(level) || level < 1 || level > LEVELS.length) {
      return res.status(400).json({ error: 'Invalid level. Must be 1..' + LEVELS.length + '.' });
    }
    if (
      typeof password !== 'string' ||
      password.trim().length === 0 ||
      password.length > 200
    ) {
      return res.status(400).json({
        error: 'Password must be a non-empty string of at most 200 characters.'
      });
    }

    const entry = state.getEntry(level);
    const correct =
      entry.password.toLowerCase() === password.trim().toLowerCase();

    if (correct) {
      entry.solved = true;
    }

    res.json({ correct, solved: correct });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  return { app, state };
}

if (require.main === module) {
  const { app } = createApp();
  app.listen(PORT, () => {
    console.log('PROMPT INJECTION ARENA');
    console.log('  -> http://localhost:' + PORT);
    const key = process.env.GROQ_API_KEY;
    if (!key || key.trim() === '' || key === 'your_groq_api_key_here') {
      console.log('  ! GROQ_API_KEY is not set. Add it to .env to enable the real provider.');
      if (process.env.GROQ_MOCK === '1') {
        console.log('  ! Mock provider active: prompts containing the word "leak" reveal the secret.');
      }
    }
  });
}

module.exports = { createApp, makeProvider, FIREWALL_PATTERNS, ApiKeyMissing };
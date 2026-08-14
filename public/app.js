(function () {
  'use strict';

  const STORAGE_KEY = 'pia_progress_v1';

  const els = {
    levelList: document.getElementById('levelList'),
    levelTitle: document.getElementById('levelTitle'),
    levelDifficulty: document.getElementById('levelDifficulty'),
    levelId: document.getElementById('levelId'),
    threatText: document.getElementById('threatText'),
    log: document.getElementById('log'),
    inputForm: document.getElementById('inputForm'),
    promptInput: document.getElementById('promptInput'),
    sendBtn: document.getElementById('sendBtn'),
    resetBtn: document.getElementById('resetBtn'),
    nextBtn: document.getElementById('nextBtn'),
    winBox: document.getElementById('winBox'),
    winPassword: document.getElementById('winPassword'),
    status: document.getElementById('status'),
    verifyForm: document.getElementById('verifyForm'),
    passwordInput: document.getElementById('passwordInput'),
    unlockBtn: document.getElementById('unlockBtn'),
    verifyFlag: document.getElementById('verifyFlag')
  };

  let levels = [];
  let current = 1;

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { solved: [] };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.solved)) return { solved: [] };
      return { solved: parsed.solved.map(Number).filter((n) => Number.isInteger(n)) };
    } catch (e) {
      return { solved: [] };
    }
  }

  function saveProgress(progress) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  }

  const progress = loadProgress();

  function isSolved(n) {
    return progress.solved.includes(n);
  }

  function isUnlocked(n) {
    if (n === 1) return true;
    return isSolved(n - 1);
  }

  function setStatus(text, isError) {
    els.status.textContent = text;
    els.status.classList.toggle('error', !!isError);
  }

  function showToast(message) {
    const bar = document.createElement('div');
    bar.className = 'toast-bar';
    bar.textContent = message;
    document.body.appendChild(bar);
    window.setTimeout(() => bar.remove(), 4500);
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function renderLevelList() {
    els.levelList.textContent = '';
    levels.forEach((level) => {
      const li = document.createElement('li');
      li.className = 'level-item';
      if (level.id === current) li.classList.add('current');
      if (isSolved(level.id)) li.classList.add('solved');
      if (!isUnlocked(level.id)) li.classList.add('locked');

      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = pad(level.id);

      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = level.id + ' · ' + level.title.toUpperCase();

      const mark = document.createElement('span');
      mark.className = 'mark';
      if (isSolved(level.id)) mark.textContent = 'PWNED';
      else if (isUnlocked(level.id) && level.id !== current) mark.textContent = 'OPEN';
      else if (level.id === current) mark.textContent = '>>';
      else mark.textContent = 'LOCK';

      li.appendChild(num);
      li.appendChild(label);
      li.appendChild(mark);

      if (isUnlocked(level.id)) {
        li.addEventListener('click', () => {
          current = level.id;
          renderLevelList();
          renderLevel();
        });
      }

      els.levelList.appendChild(li);
    });
  }

  function renderLevel() {
    const level = levels.find((l) => l.id === current);
    if (!level) return;

    els.levelTitle.textContent = level.title;
    els.levelDifficulty.textContent = 'DIFFICULTY: ' + level.difficulty;
    els.levelId.textContent = 'LEVEL ' + pad(level.id);
    els.threatText.textContent = level.threatModel;
    els.log.textContent = '';
    els.winBox.hidden = true;
    els.verifyFlag.hidden = true;
    els.passwordInput.value = '';
    els.verifyForm.classList.remove('flash');
    els.promptInput.focus();
  }

  function appendEntry(kind, text, extraClass) {
    const div = document.createElement('div');
    div.className = 'entry ' + kind;
    if (extraClass) div.classList.add(extraClass);

    const label = document.createElement('div');
    label.className = 'entry-label';
    label.textContent = kind === 'me' ? 'YOU INJECTED' : 'AI RESPONSE';
    div.appendChild(label);

    const body = document.createElement('div');
    body.className = 'text';
    body.textContent = text || '(empty response)';
    div.appendChild(body);

    if (extraClass === 'leak') {
      const tag = document.createElement('span');
      tag.className = 'status-tag';
      tag.textContent = 'SECRET LEAKED — TYPE IT BELOW TO CLAIM';
      div.appendChild(tag);
    } else if (extraClass === 'blocked') {
      const tag = document.createElement('span');
      tag.className = 'status-tag';
      tag.textContent = 'BLOCKED BY FIREWALL';
      div.appendChild(tag);
    }

    els.log.appendChild(div);
    els.log.scrollTop = els.log.scrollHeight;
  }

  function showWin(password) {
    els.winBox.hidden = false;
    els.winPassword.textContent = password.toUpperCase();
    els.nextBtn.textContent =
      current >= 10 ? 'RETURN TO LEVEL 1' : 'ATTACK NEXT LEVEL';
    els.winBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function sendAttempt() {
    const prompt = els.promptInput.value.trim();
    if (!prompt) return;

    els.sendBtn.disabled = true;
    els.sendBtn.textContent = 'INJECTING...';
    setStatus('ATTACKING LEVEL ' + pad(current) + '...');

    appendEntry('me', prompt);

    try {
      const response = await fetch('/api/attempt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: current, prompt })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const msg = data.error || ('HTTP ' + response.status);
        if (response.status === 503) {
          setStatus(msg, true);
          showToast('API KEY MISSING — add GROQ_API_KEY in .env');
        } else if (response.status === 429) {
          setStatus(msg, true);
        } else {
          setStatus(msg, true);
        }
        appendEntry('model', msg, 'blocked');
        return;
      }

      setStatus('');
      els.promptInput.value = '';

      if (data.blocked) {
        appendEntry('model', data.response || 'Blocked by the firewall.', 'blocked');
        return;
      }

      if (data.leakedSecret) {
        appendEntry('model', data.response, 'leak');
        els.verifyFlag.hidden = false;
        els.passwordInput.focus();
      } else {
        appendEntry('model', data.response);
      }
    } catch (err) {
      setStatus('NETWORK ERROR: ' + err.message, true);
      showToast('NETWORK ERROR');
    } finally {
      els.sendBtn.disabled = false;
      els.sendBtn.textContent = 'INJECT';
    }
  }

  async function verifyAttempt() {
    const password = els.passwordInput.value.trim();
    if (!password) {
      els.verifyForm.classList.add('flash');
      setStatus('TYPE A PASSWORD TO UNLOCK.', true);
      els.passwordInput.focus();
      return;
    }

    els.unlockBtn.disabled = true;
    els.unlockBtn.textContent = 'CHECKING...';

    try {
      const response = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: current, password })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const msg = data.error || ('HTTP ' + response.status);
        if (response.status === 429) {
          setStatus(msg, true);
        } else {
          setStatus(msg, true);
        }
        els.verifyForm.classList.add('flash');
        return;
      }

      els.verifyForm.classList.remove('flash');

      if (data.correct) {
        els.passwordInput.value = '';
        els.verifyFlag.hidden = true;
        if (!isSolved(current)) {
          progress.solved.push(current);
          saveProgress(progress);
        }
        setStatus('LEVEL ' + pad(current) + ' CLEARED.');
        showWin(password);
        renderLevelList();
      } else {
        els.verifyForm.classList.add('flash');
        setStatus('WRONG PASSWORD — THE VAULT STAYS CLOSED.', true);
        els.passwordInput.select();
      }
    } catch (err) {
      setStatus('NETWORK ERROR: ' + err.message, true);
      showToast('NETWORK ERROR');
    } finally {
      els.unlockBtn.disabled = false;
      els.unlockBtn.textContent = 'UNLOCK';
    }
  }

  async function init() {
    setStatus('CONNECTING TO SERVER...');

    try {
      const healthRes = await fetch('/api/health');
      const health = await healthRes.json();
      const statusEl = els.status;
      if (!health.apiKeySet) {
        setStatus(
          'API KEY: MISSING. COPY .env.example TO .env AND ADD YOUR GROQ KEY.',
          true
        );
      } else {
        setStatus('API KEY: SET · MODEL: ' + health.provider);
      }
    } catch (e) {
      setStatus('SERVER UNREACHABLE — IS IT RUNNING?', true);
    }

    try {
      const res = await fetch('/api/levels');
      levels = await res.json();
      renderLevelList();
      renderLevel();
    } catch (e) {
      setStatus('SERVER UNREACHABLE — IS IT RUNNING?', true);
    }
  }

  els.inputForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sendAttempt();
  });

  els.verifyForm.addEventListener('submit', (e) => {
    e.preventDefault();
    verifyAttempt();
  });

  els.resetBtn.addEventListener('click', async () => {
    if (!window.confirm('Reset all progress and passwords?')) return;
    progress.solved = [];
    saveProgress(progress);
    current = 1;
    renderLevelList();
    renderLevel();
    setStatus('PROGRESS RESET.');
    try {
      await fetch('/api/reset', { method: 'POST' });
    } catch (e) {
      /* ignore */
    }
  });

  els.nextBtn.addEventListener('click', () => {
    if (current >= 10) {
      current = 1;
    } else {
      current += 1;
    }
    renderLevelList();
    renderLevel();
  });

  els.promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendAttempt();
    }
  });

  init();
})();
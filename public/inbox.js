const PASSCODE_KEY = 'problem_drop_admin_passcode';

const state = {
  passcode: '',
  items: [],
  search: '',
};

const authGate = document.getElementById('authGate');
const dashboard = document.getElementById('dashboard');
const logoutBtn = document.getElementById('logoutBtn');
const countPill = document.getElementById('countPill');

const loginForm = document.getElementById('loginForm');
const passcodeInput = document.getElementById('passcodeInput');
const loginError = document.getElementById('loginError');
const loginBtn = document.getElementById('loginBtn');

const searchInput = document.getElementById('searchInput');
const refreshBtn = document.getElementById('refreshBtn');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const submissionsList = document.getElementById('submissionsList');

function getSavedPasscode() {
  try {
    return sessionStorage.getItem(PASSCODE_KEY) || '';
  } catch {
    return '';
  }
}

function savePasscode(code) {
  try {
    sessionStorage.setItem(PASSCODE_KEY, code);
  } catch {}
}

function clearPasscode() {
  try {
    sessionStorage.removeItem(PASSCODE_KEY);
  } catch {}
}

function lockInbox(msg = '') {
  state.passcode = '';
  clearPasscode();
  dashboard.hidden = true;
  logoutBtn.hidden = true;
  countPill.hidden = true;
  authGate.hidden = false;
  passcodeInput.value = '';
  if (msg) {
    loginError.textContent = msg;
    loginError.hidden = false;
  } else {
    loginError.hidden = true;
  }
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}), 'x-admin-passcode': state.passcode };
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    lockInbox('Session locked. Enter passcode again.');
    throw new Error('Unauthorized');
  }
  return res;
}

function renderList() {
  const q = state.search.trim().toLowerCase();
  const filtered = q
    ? state.items.filter(
        (item) =>
          (item.problem || '').toLowerCase().includes(q) ||
          (item.refCode || '').toLowerCase().includes(q) ||
          (item.name || '').toLowerCase().includes(q) ||
          (item.contact || '').toLowerCase().includes(q)
      )
    : state.items;

  countPill.textContent = String(state.items.length);
  countPill.hidden = false;
  submissionsList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty';
    empty.textContent = state.items.length === 0 ? 'No problems submitted yet.' : 'No matching results.';
    submissionsList.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const card = document.createElement('article');
    card.className = 'card';

    const top = document.createElement('div');
    top.className = 'item-top';

    const meta = document.createElement('div');
    meta.className = 'item-meta';

    const ref = document.createElement('span');
    ref.className = 'ref-code';
    ref.textContent = `#${item.refCode}`;

    const time = document.createElement('span');
    time.textContent = new Date(item.createdAt).toLocaleString();

    meta.append(ref, time);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      if (!window.confirm(`Delete #${item.refCode}?`)) return;
      try {
        const res = await apiFetch(`/api/admin/submissions/${encodeURIComponent(item.id)}`, {
          method: 'DELETE',
        });
        if (res.ok) await loadSubmissions();
      } catch {}
    });

    top.append(meta, delBtn);
    card.appendChild(top);

    if (item.name || item.contact) {
      const contactBar = document.createElement('div');
      contactBar.className = 'contact-bar';

      if (item.name) {
        const namePill = document.createElement('span');
        namePill.className = 'contact-pill';
        namePill.textContent = `Name: ${item.name}`;
        contactBar.appendChild(namePill);
      }

      if (item.contact) {
        const contactPill = document.createElement('span');
        contactPill.className = 'contact-pill contact-pill-accent';
        contactPill.textContent = `Contact: ${item.contact}`;
        contactBar.appendChild(contactPill);
      }

      card.appendChild(contactBar);
    }

    const p = document.createElement('p');
    p.className = 'problem-text';
    p.textContent = item.problem;
    card.appendChild(p);

    if (item.photos && item.photos.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'photo-grid';

      for (const photo of item.photos) {
        const photoUrl = `/api/admin/uploads/${encodeURIComponent(photo.filename)}?passcode=${encodeURIComponent(state.passcode)}`;
        const link = document.createElement('a');
        link.className = 'photo-link';
        link.href = photoUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';

        const img = document.createElement('img');
        img.src = photoUrl;
        img.alt = photo.originalName || 'Uploaded photo';
        img.loading = 'lazy';

        link.appendChild(img);
        grid.appendChild(link);
      }

      card.appendChild(grid);
    }

    submissionsList.appendChild(card);
  }
}

async function loadSubmissions() {
  const res = await apiFetch('/api/admin/submissions');
  if (!res.ok) return;
  const data = await res.json();
  state.items = Array.isArray(data.items) ? data.items : [];
  renderList();
}

async function unlock(code) {
  loginError.hidden = true;
  loginBtn.disabled = true;
  loginBtn.textContent = 'Unlocking...';

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: code }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Incorrect passcode.');
    }

    state.passcode = code;
    savePasscode(code);
    authGate.hidden = true;
    dashboard.hidden = false;
    logoutBtn.hidden = false;
    await loadSubmissions();
  } catch (err) {
    if (err.message !== 'Unauthorized') {
      loginError.textContent = err.message || 'Could not unlock.';
      loginError.hidden = false;
    }
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = 'Unlock';
  }
}

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = passcodeInput.value.trim();
  if (!code) {
    loginError.textContent = 'Enter passcode.';
    loginError.hidden = false;
    return;
  }
  unlock(code);
});

logoutBtn.addEventListener('click', () => lockInbox());
searchInput.addEventListener('input', () => {
  state.search = searchInput.value;
  renderList();
});
refreshBtn.addEventListener('click', () => loadSubmissions().catch(() => {}));

exportCsvBtn.addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/admin/export.csv');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'problems.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch {}
});

const saved = getSavedPasscode();
if (saved) unlock(saved);

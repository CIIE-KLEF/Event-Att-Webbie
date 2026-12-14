const PORTAL = 'https://ciie-portal.pages.dev/';
const API = 'https://ciie-portal-api.ciieklef.workers.dev';
const status = document.getElementById('status');
const fillBtn = document.getElementById('fill');

function say(text) { status.textContent = text; }

// Runs inside the portal tab, so the request comes from the portal's own origin.
// It reads only the student's own sign-in token from the page's storage and asks the API for their profile.
function loadProfileInPortal(apiBase) {
  let token = null;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (/^sb-.*-auth-token$/.test(key)) {
      try { token = JSON.parse(localStorage.getItem(key)).access_token || null; } catch { token = null; }
      break;
    }
  }
  if (!token) return { error: 'signed-out' };
  return fetch(apiBase + '/api/profile', { headers: { Authorization: 'Bearer ' + token } })
    .then((r) => (r.ok ? r.json() : { error: 'failed' }))
    .then((body) => (body.profile ? { profile: body.profile } : body))
    .catch(() => ({ error: 'failed' }));
}

document.getElementById('sync').addEventListener('click', async () => {
  say('Looking for an open portal tab…');
  const tabs = await chrome.tabs.query({ url: PORTAL + '*' });
  if (tabs.length === 0) {
    say('Open the portal in this browser and sign in, then try again.');
    return;
  }
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id },
    func: loadProfileInPortal,
    args: [API]
  });
  if (!result || result.error === 'signed-out') {
    say('Sign in to the portal first, then try again.');
    return;
  }
  if (result.error) {
    say('Could not load your profile. Sign in to the portal again.');
    return;
  }
  await chrome.storage.session.set({ profile: result.profile });
  say('Profile loaded for ' + result.profile.name + '. Open the form and click Fill.');
  fillBtn.disabled = false;
});

fillBtn.addEventListener('click', async () => {
  const { profile } = await chrome.storage.session.get('profile');
  if (!profile) { say('Load your profile first.'); return; }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['matcher.js', 'autofill.js'] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (p) => window.CIIEAutofill(p),
    args: [profile]
  });
  const names = { name: 'name', email: 'email', phone: 'phone', studentId: 'student ID', dept: 'department', year: 'year' };
  const filled = result.filled.map((k) => names[k]).join(', ') || 'nothing';
  const missing = result.missing.length ? ' Not in your profile: ' + result.missing.map((k) => names[k]).join(', ') + '.' : '';
  say('Filled: ' + filled + '. Check every field before you submit.' + missing);
});

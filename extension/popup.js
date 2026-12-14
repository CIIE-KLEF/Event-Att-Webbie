const PORTAL = 'https://ciie-portal.pages.dev/';
const API = 'https://ciie-portal-api.ciieklef.workers.dev';
const status = document.getElementById('status');
const fillBtn = document.getElementById('fill');

function say(text) { status.textContent = text; }

async function readSession(tabId) {
  // Reads the student's own Supabase session from the portal tab. Nothing else is read.
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (/^sb-.*-auth-token$/.test(key)) {
          try { return JSON.parse(localStorage.getItem(key)).access_token || null; } catch { return null; }
        }
      }
      return null;
    }
  });
  return result;
}

document.getElementById('sync').addEventListener('click', async () => {
  say('Looking for an open portal tab…');
  const tabs = await chrome.tabs.query({ url: PORTAL + '*' });
  if (tabs.length === 0) {
    say('Open the portal in this browser and sign in, then try again.');
    return;
  }
  const token = await readSession(tabs[0].id);
  if (!token) {
    say('Sign in to the portal first, then try again.');
    return;
  }
  const res = await fetch(API + '/api/profile', { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) {
    say('Could not load your profile. Sign in to the portal again.');
    return;
  }
  const body = await res.json();
  await chrome.storage.session.set({ profile: body.profile });
  say('Profile loaded for ' + body.profile.name + '. Open the form and click Fill.');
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

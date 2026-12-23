const endpoint = 'https://welfare-hit.1847531284.workers.dev/palette';
const visitKey = 'scientific-palette:visits:v1';
const lifetime = 90 * 86400000;
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
let disabledHere = false;

export function isOnlineStudio() {
  return location.origin === 'https://xiaopeng66.github.io'
    && /^\/scientific-color-palette-tool\/(?:index\.html)?$/.test(location.pathname);
}

export function privacyRequested() {
  return navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function visitsDisabled() {
  if (disabledHere || privacyRequested()) return true;
  try { return localStorage.getItem(visitKey) === 'off'; }
  catch { return false; }
}

export function disableVisits(disabled: boolean) {
  disabledHere = disabled;
  try {
    if (disabled) localStorage.setItem(visitKey, 'off');
    else localStorage.removeItem(visitKey);
    return true;
  } catch { return false; }
}

function visitorId() {
  try {
    const now = Date.now();
    const [created, previous] = (localStorage.getItem(visitKey) ?? '').split(':');
    const age = now - Number(created);
    if (age >= 0 && age < lifetime && uuid.test(previous)) return previous;
    const id = crypto.randomUUID();
    localStorage.setItem(visitKey, `${now}:${id}`);
    return id;
  } catch { return ''; }
}

function sourceDomain() {
  try {
    const ref = new URL(document.referrer);
    return /^https?:$/.test(ref.protocol) ? `${ref.protocol}//${ref.hostname}` : '';
  } catch { return ''; }
}

async function sendView() {
  try {
    if (visitsDisabled()) return;
    await fetch(endpoint, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', keepalive: true,
      headers: { 'X-Palette-View': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ k: 'view', v: visitorId(), r: sourceDomain() }),
    });
  } catch { return; }
}

export function scheduleVisit() {
  if (!isOnlineStudio()) return;
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', onVisible);
    void sendView();
  };
  const onLoad = () => {
    if (document.visibilityState === 'visible') onVisible();
    else document.addEventListener('visibilitychange', onVisible);
  };
  if (document.readyState === 'complete') onLoad();
  else window.addEventListener('load', onLoad, { once: true });
}

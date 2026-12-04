const $ = (id) => document.getElementById(id);
const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra });

function showMsg(text, kind = 'info') {
  const el = $('msg');
  el.textContent = text;
  el.className = `msg ${kind}`;
}

async function refresh() {
  const res = await send('GET_STATE');
  if (!res || !res.ok) return showMsg((res && res.error) || 'Could not load state', 'error');
  const { status } = res.collection;
  $('statusDot').className = `dot ${status}`;
  $('statusText').textContent = { running: 'Collection running', paused: 'Collection paused', idle: 'No collection running' }[status];
  $('btnStart').disabled = status !== 'idle';
  $('btnPause').disabled = status !== 'running';
  $('btnResume').disabled = status !== 'paused';
  $('btnStop').disabled = status === 'idle';
  $('statTotal').textContent = res.stats.total.toLocaleString();
  $('statDup').textContent = res.stats.duplicates.toLocaleString();
  $('statFail').textContent = res.stats.failed.toLocaleString();
}

for (const [id, type, ok] of [
  ['btnStart', 'START', 'Collection started. Open candidate profiles in Resdex.'],
  ['btnPause', 'PAUSE', 'Collection paused.'],
  ['btnResume', 'RESUME', 'Collection resumed.'],
  ['btnStop', 'STOP', 'Collection stopped.'],
]) {
  $(id).addEventListener('click', async () => {
    const res = await send(type);
    res && res.ok ? showMsg(ok, 'success') : showMsg((res && res.error) || 'Failed', 'error');
    refresh();
  });
}

$('btnCapture').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !/^https:\/\/resdex\.naukri\.com\//.test(tab.url)) {
    return showMsg('Open a candidate profile on resdex.naukri.com first.', 'error');
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'MANUAL_CAPTURE' });
    showMsg(res.message || res.error, res.kind || (res.ok ? 'success' : 'error'));
  } catch {
    showMsg('Refresh the Resdex tab once (extension was just installed or reloaded).', 'error');
  }
  refresh();
});

$('btnDashboard').addEventListener('click', () => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'DATA_CHANGED') refresh();
});
refresh();

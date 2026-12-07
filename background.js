/**
 * Service worker: owns the collection state (idle / running / paused),
 * receives captured records from the content script and writes them to
 * IndexedDB. State lives in chrome.storage.local, so a running collection
 * survives the worker being suspended and Chrome being restarted.
 */
import { createSession, updateSession, upsertBatch, getStats } from './lib/db.js';

const IDLE = { status: 'idle', sessionId: null, startedAt: null };

async function getCollection() {
  const { collection } = await chrome.storage.local.get('collection');
  return collection || IDLE;
}

async function setCollection(collection) {
  await chrome.storage.local.set({ collection });
  await updateBadge(collection);
  broadcast();
}

async function updateBadge(collection) {
  const badge = {
    running: { text: 'REC', color: '#16a34a' },
    paused: { text: 'II', color: '#f59e0b' },
    idle: { text: '', color: '#2563eb' },
  }[collection.status] || { text: '', color: '#2563eb' };
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
}

/** Tell open extension pages (dashboard, popup) to refresh. */
function broadcast() {
  chrome.runtime.sendMessage({ type: 'DATA_CHANGED' }).catch(() => {});
}

/** Manual captures made while no collection is running go into a per-day session. */
async function getManualSessionId() {
  const today = new Date().toISOString().slice(0, 10);
  const { manualSession } = await chrome.storage.local.get('manualSession');
  if (manualSession && manualSession.date === today) return manualSession.id;
  const session = await createSession({ type: 'manual', label: `Manual captures ${today}`, status: 'completed' });
  await chrome.storage.local.set({ manualSession: { id: session.id, date: today } });
  return session.id;
}

const handlers = {
  async GET_STATE() {
    return { ok: true, collection: await getCollection(), stats: await getStats() };
  },

  async START() {
    const c = await getCollection();
    if (c.status !== 'idle') return { ok: false, error: 'A collection is already in progress.' };
    const session = await createSession({ type: 'capture', label: 'Browser collection', status: 'running' });
    await setCollection({ status: 'running', sessionId: session.id, startedAt: session.startedAt });
    return { ok: true };
  },

  async PAUSE() {
    const c = await getCollection();
    if (c.status !== 'running') return { ok: false, error: 'No running collection to pause.' };
    await updateSession(c.sessionId, { status: 'paused' });
    await setCollection({ ...c, status: 'paused' });
    return { ok: true };
  },

  async RESUME() {
    const c = await getCollection();
    if (c.status !== 'paused') return { ok: false, error: 'Collection is not paused.' };
    await updateSession(c.sessionId, { status: 'running' });
    await setCollection({ ...c, status: 'running' });
    return { ok: true };
  },

  async STOP() {
    const c = await getCollection();
    if (c.status === 'idle') return { ok: false, error: 'No collection in progress.' };
    await updateSession(c.sessionId, { status: 'completed', endedAt: new Date().toISOString() });
    await setCollection(IDLE);
    return { ok: true };
  },

  async CAPTURE_RECORD(msg) {
    const c = await getCollection();
    if (msg.mode === 'auto' && c.status !== 'running') return { ok: false, ignored: true };
    const sessionId = c.status === 'idle' ? await getManualSessionId() : c.sessionId;
    const records = Array.isArray(msg.records) ? msg.records : [msg.record];
    const result = await upsertBatch(records.map((record) => ({ record })), { sessionId, source: 'capture' });
    broadcast();
    return { ok: true, result };
  },

  async NOTIFY_CHANGED() {
    broadcast();
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from this extension's own pages and content scripts.
  if (sender.id !== chrome.runtime.id) return false;
  const handler = handlers[msg && msg.type];
  if (!handler) return false;
  handler(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Unexpected error' }));
  return true; // keep the channel open for the async response
});

chrome.runtime.onStartup.addListener(async () => updateBadge(await getCollection()));
chrome.runtime.onInstalled.addListener(async () => updateBadge(await getCollection()));

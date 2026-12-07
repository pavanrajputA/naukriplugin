/**
 * Local IndexedDB storage for candidates, collection sessions and failed rows.
 * Used by both the service worker and the dashboard (same extension origin,
 * so they share one database). Nothing here touches the network.
 */
import { normalizeRecord, dedupeKeys, isValidRecord, mergeInto } from './fields.js';

const DB_NAME = 'resdex-candidate-manager';
const DB_VERSION = 1;
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const c = db.createObjectStore('candidates', { keyPath: 'id' });
      c.createIndex('keyProfileId', 'keyProfileId');
      c.createIndex('keyEmail', 'keyEmail');
      c.createIndex('keyMobile', 'keyMobile');
      c.createIndex('keyFallback', 'keyFallback');
      c.createIndex('collectedAt', 'collectedAt');
      db.createObjectStore('sessions', { keyPath: 'id' });
      const f = db.createObjectStore('failures', { keyPath: 'id', autoIncrement: true });
      f.createIndex('sessionId', 'sessionId');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

const reqP = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const txDone = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });

/**
 * Insert or merge a batch of records in one transaction.
 * items: [{ record, rowNumber?, sheet? }]
 * ctx:   { sessionId, source: 'import'|'capture', sourceFile? }
 * Returns { added, duplicates, failed, updated }.
 */
export async function upsertBatch(items, ctx) {
  const db = await openDB();
  const tx = db.transaction(['candidates', 'sessions', 'failures'], 'readwrite');
  const done = txDone(tx);
  const cs = tx.objectStore('candidates');
  const fs = tx.objectStore('failures');
  const ss = tx.objectStore('sessions');
  const now = new Date().toISOString();
  const result = { added: 0, duplicates: 0, failed: 0, updated: 0 };

  for (const item of items) {
    const rec = normalizeRecord(item.record);
    if (!isValidRecord(rec)) {
      result.failed++;
      // Store only the reason and location, never the candidate's data.
      fs.add({
        sessionId: ctx.sessionId || null,
        at: now,
        source: ctx.source,
        sourceFile: ctx.sourceFile || '',
        sheet: item.sheet || '',
        rowNumber: item.rowNumber ?? null,
        reason: 'No candidate name and no profile ID, email or valid mobile number',
      });
      continue;
    }

    const keys = dedupeKeys(rec);
    let existing = null;
    for (const idx of ['keyProfileId', 'keyEmail', 'keyMobile']) {
      if (!keys[idx]) continue;
      existing = await reqP(cs.index(idx).get(keys[idx]));
      if (existing) break;
    }
    // Weak match (name + company + designation, etc.), accepted only when no
    // strong identifier conflicts. Lets a contact revealed later fill in the
    // row first saved from the search list instead of creating a duplicate.
    if (!existing && keys.keyFallback) {
      const sameName = await reqP(cs.index('keyFallback').getAll(keys.keyFallback));
      existing = sameName.find((c) => !['keyProfileId', 'keyEmail', 'keyMobile'].some((k) => c[k] && keys[k] && c[k] !== keys[k])) || null;
    }

    if (existing) {
      result.duplicates++;
      if (mergeInto(existing, rec)) {
        Object.assign(existing, dedupeKeys(existing), { updatedAt: now });
        cs.put(existing);
        result.updated++;
      }
    } else {
      cs.add({
        id: crypto.randomUUID(),
        ...rec,
        ...keys,
        collectedAt: now,
        updatedAt: now,
        source: ctx.source,
        sourceFile: ctx.sourceFile || '',
        sessionId: ctx.sessionId || null,
      });
      result.added++;
    }
  }

  if (ctx.sessionId) {
    const s = await reqP(ss.get(ctx.sessionId));
    if (s) {
      s.added += result.added;
      s.duplicates += result.duplicates;
      s.failed += result.failed;
      s.lastActivityAt = now;
      ss.put(s);
    }
  }
  await done;
  return result;
}

export async function getAllCandidates() {
  const db = await openDB();
  return reqP(db.transaction('candidates').objectStore('candidates').getAll());
}

export async function deleteCandidates(ids) {
  const db = await openDB();
  const tx = db.transaction('candidates', 'readwrite');
  const done = txDone(tx);
  const store = tx.objectStore('candidates');
  for (const id of ids) store.delete(id);
  await done;
}

export async function createSession({ type, label, status = 'running' }) {
  const db = await openDB();
  const session = {
    id: crypto.randomUUID(),
    type,
    label,
    status,
    startedAt: new Date().toISOString(),
    endedAt: null,
    lastActivityAt: null,
    added: 0,
    duplicates: 0,
    failed: 0,
  };
  const tx = db.transaction('sessions', 'readwrite');
  const done = txDone(tx);
  tx.objectStore('sessions').add(session);
  await done;
  return session;
}

export async function updateSession(id, patch) {
  const db = await openDB();
  const tx = db.transaction('sessions', 'readwrite');
  const done = txDone(tx);
  const store = tx.objectStore('sessions');
  const s = await reqP(store.get(id));
  if (s) store.put({ ...s, ...patch });
  await done;
}

export async function getSessions() {
  const db = await openDB();
  const all = await reqP(db.transaction('sessions').objectStore('sessions').getAll());
  return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function getFailures() {
  const db = await openDB();
  const all = await reqP(db.transaction('failures').objectStore('failures').getAll());
  return all.reverse();
}

export async function clearFailures() {
  const db = await openDB();
  const tx = db.transaction('failures', 'readwrite');
  const done = txDone(tx);
  tx.objectStore('failures').clear();
  await done;
}

export async function getStats() {
  const db = await openDB();
  const tx = db.transaction(['candidates', 'sessions', 'failures']);
  const [total, sessions, failed] = await Promise.all([
    reqP(tx.objectStore('candidates').count()),
    reqP(tx.objectStore('sessions').getAll()),
    reqP(tx.objectStore('failures').count()),
  ]);
  const duplicates = sessions.reduce((n, s) => n + (s.duplicates || 0), 0);
  return { total, duplicates, failed, sessions: sessions.length };
}

export async function deleteAllData() {
  const db = await openDB();
  const tx = db.transaction(['candidates', 'sessions', 'failures'], 'readwrite');
  const done = txDone(tx);
  for (const name of ['candidates', 'sessions', 'failures']) tx.objectStore(name).clear();
  await done;
}

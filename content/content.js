/**
 * Content script for resdex.naukri.com.
 *
 * What it does:
 *  - Reads candidate details that are ALREADY VISIBLE on the profile page
 *    you opened yourself (label/value pairs, mailto:/tel: links, the URL).
 *  - "Save profile" button: saves the current profile on demand.
 *  - While a collection is RUNNING: saves each profile page you open.
 *
 * What it never does: click, navigate, open profiles, unlock contacts,
 * download resumes, solve CAPTCHAs or call Naukri APIs. Masked contact
 * details (e.g. 98XXXXXX10) are left blank.
 */
(() => {
  if (window.__resdexCMLoaded) return;
  window.__resdexCMLoaded = true;

  // ---------- Field labels as they appear on profile pages ----------
  const LABELS = [
    ['designation', ['current designation', 'designation', 'current role', 'job title']],
    ['company', ['current company', 'current employer', 'current organization', 'current organisation', 'company', 'employer']],
    ['totalExperience', ['total experience', 'total exp', 'work experience', 'experience']],
    ['relevantExperience', ['relevant experience', 'relevant exp']],
    ['currentLocation', ['current location', 'current city', 'location']],
    ['preferredLocation', ['preferred location', 'preferred locations', 'preferred location(s)', 'pref. location', 'pref location']],
    ['skills', ['key skills', 'skills', 'it skills', 'skill set']],
    ['education', ['highest qualification', 'highest education', 'education', 'qualification']],
    ['currentCtc', ['current ctc', 'ctc', 'annual salary', 'current salary']],
    ['expectedCtc', ['expected ctc', 'expected salary']],
    ['noticePeriod', ['notice period', 'notice']],
    ['summary', ['profile summary', 'summary', 'resume headline', 'headline']],
    ['email', ['email', 'email id', 'email address', 'e-mail']],
    ['mobile', ['mobile', 'mobile no', 'mobile no.', 'mobile number', 'phone', 'phone number', 'contact number']],
  ];
  const normLabel = (s) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[\s:：\-–]+$/, '').trim();
  const LOOKUP = new Map();
  LABELS.forEach(([field, labels]) => labels.forEach((l, i) => LOOKUP.set(l, { field, priority: i })));

  const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const MAX_NODES = 25000;
  let host; // shadow host for our UI; excluded from extraction

  const textOf = (el) => (el.innerText || el.textContent || '').replace(/ /g, ' ').trim();
  const isChrome = (el) => !!el.closest('header, nav, footer, [role="navigation"], [role="banner"]');
  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  const looksLikeLabel = (s) => LOOKUP.has(normLabel(s));

  function valueNear(el) {
    let sib = el.nextElementSibling;
    while (sib && !textOf(sib)) sib = sib.nextElementSibling;
    if (sib) return textOf(sib);
    const parent = el.parentElement;
    if (parent) {
      const own = textOf(el);
      const pt = textOf(parent);
      if (pt.length <= 3000 && pt.startsWith(own) && pt.length > own.length) return pt.slice(own.length).replace(/^[\s:：\-–]+/, '');
      let psib = parent.nextElementSibling;
      while (psib && !textOf(psib)) psib = psib.nextElementSibling;
      if (psib) return textOf(psib);
    }
    return '';
  }

  function clip(field, value) {
    const v = value.replace(/[ \t]+/g, ' ').trim();
    const max = field === 'summary' ? 5000 : 600;
    return v.length > max ? v.slice(0, max) : v;
  }

  function extractByLabels() {
    const found = {};
    const prio = {};
    const consider = (field, priority, value) => {
      if (!value || looksLikeLabel(value)) return;
      if (field in prio && prio[field] <= priority) return;
      found[field] = clip(field, value);
      prio[field] = priority;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) =>
        n === host || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'svg'].includes(n.tagName)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    let n = 0;
    for (let el = walker.nextNode(); el && n < MAX_NODES; el = walker.nextNode(), n++) {
      if (el.childElementCount > 1) continue;
      const raw = (el.textContent || '').trim();
      if (!raw || raw.length > 300) continue;
      // "Label" in its own element, value in a sibling/parent.
      if (raw.length <= 40) {
        const hit = LOOKUP.get(normLabel(raw));
        if (hit && el.childElementCount === 0 && !isChrome(el) && isVisible(el)) {
          consider(hit.field, hit.priority, valueNear(el));
          continue;
        }
      }
      // "Label: value" in one element.
      const m = raw.match(/^([A-Za-z.() ]{2,30})\s*[:：]\s*(.+)$/s);
      if (m) {
        const hit = LOOKUP.get(normLabel(m[1]));
        if (hit && !isChrome(el) && isVisible(el)) consider(hit.field, hit.priority, m[2]);
      }
    }
    return found;
  }

  function extractName() {
    const selectors = [
      '[class*="candidate-name" i]', '[class*="candidateName" i]', '[class*="cand-name" i]', '[class*="candName" i]',
      '[class*="profile-name" i]', '[class*="profileName" i]', '[itemprop="name"]', 'h1',
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (host && host.contains(el)) continue;
        if (isChrome(el) || !isVisible(el)) continue;
        const t = textOf(el).split('\n')[0].trim();
        if (t.length >= 2 && t.length <= 80 && !/[@\d]/.test(t) && !looksLikeLabel(t)) return t;
      }
    }
    return '';
  }

  function validEmail(s) {
    const m = s && s.match(EMAIL_RE);
    return m ? m[0] : '';
  }
  function validMobile(s) {
    if (!s || /[x*•]/i.test(s)) return '';
    const m = s.match(/\+?\d[\d\s-]{8,}\d/);
    return m && m[0].replace(/\D/g, '').length >= 10 ? m[0].trim() : '';
  }
  function fromLinks(prefix, validate) {
    for (const a of document.querySelectorAll(`a[href^="${prefix}"]`)) {
      if (isChrome(a) || !isVisible(a)) continue;
      const v = validate(decodeURIComponent(a.getAttribute('href').slice(prefix.length)).split('?')[0]);
      if (v) return v;
    }
    return '';
  }

  function extractProfileId() {
    const params = new URLSearchParams(location.search);
    const hashQuery = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '';
    for (const p of [params, new URLSearchParams(hashQuery)]) {
      for (const [k, v] of p) if (/^(uniq|res|resume|profile|cand|candidate)_?id$/i.test(k) && v) return v;
    }
    return '';
  }

  function extract() {
    const rec = extractByLabels();
    rec.name = extractName();
    rec.email = validEmail(rec.email) || fromLinks('mailto:', validEmail);
    rec.mobile = validMobile(rec.mobile) || fromLinks('tel:', validMobile);
    if (!rec.company && rec.designation && / at /i.test(rec.designation)) {
      const [d, ...c] = rec.designation.split(/ at /i);
      rec.designation = d.trim();
      rec.company = c.join(' at ').trim();
    }
    rec.profileUrl = location.href;
    rec.profileId = extractProfileId();
    return rec;
  }

  const filledCount = (rec) => Object.entries(rec).filter(([k, v]) => v && k !== 'profileUrl').length;
  const hasIdentity = (rec) => Boolean(rec.name || rec.email || rec.mobile || rec.profileId);
  // Auto-capture only on pages that clearly look like a single candidate profile.
  const looksLikeProfile = (rec) => Boolean(rec.name) && filledCount(rec) >= 4;

  // ---------- Search results list (many candidate cards on one page) ----------
  // Card labels as shown on Resdex search results.
  const CARD_LABELS = new Map([
    ['current', 'current'], ['previous', 'previous'], ['education', 'education'],
    ['pref. locations', 'preferredLocation'], ['pref locations', 'preferredLocation'], ['preferred locations', 'preferredLocation'], ['pref. location', 'preferredLocation'],
    ['key skills', 'skills'], ['skills', 'skills'], ['may also know', 'alsoKnow'],
  ]);

  function findCardLabels(scope) {
    const out = [];
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n === host || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'svg', 'SVG'].includes(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n = 0;
    for (let el = walker.nextNode(); el && n < MAX_NODES; el = walker.nextNode(), n++) {
      if (el.childElementCount !== 0) continue;
      const t = (el.textContent || '').trim();
      if (!t || t.length > 25) continue;
      const type = CARD_LABELS.get(normLabel(t));
      if (type && !isChrome(el) && isVisible(el)) out.push({ el, type });
    }
    return out;
  }

  /** Each card = the largest ancestor of its labels that holds no label type twice. */
  function findCards() {
    const labels = findCardLabels(document.body);
    const cards = new Set();
    for (const { el } of labels) {
      let node = el;
      while (node.parentElement && node.parentElement !== document.body) {
        const p = node.parentElement;
        const types = labels.filter((l) => p.contains(l.el)).map((l) => l.type);
        if (new Set(types).size !== types.length) break;
        node = p;
      }
      cards.add(node);
    }
    return [...cards].filter((c) => c !== document.body && textOf(c).length < 8000);
  }

  const isListPage = (cards) => cards.length >= 2 || /\/search/i.test(location.pathname);

  function labelValue(labelEl) {
    let valEl = labelEl.nextElementSibling;
    while (valEl && !textOf(valEl)) valEl = valEl.nextElementSibling;
    if (!valEl) {
      let p = labelEl.parentElement;
      // label wrapped in its own cell: value is the next cell
      for (let i = 0; i < 3 && p && !valEl; i++, p = p.parentElement) {
        valEl = p.nextElementSibling;
        while (valEl && !textOf(valEl)) valEl = valEl.nextElementSibling;
      }
    }
    if (!valEl) return '';
    // Skills are often separate chips with CSS-only separators: join the chips.
    const ownText = [...valEl.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').replace(/[|•·,\s]/g, '');
    const kids = [...valEl.children].filter((k) => textOf(k));
    const raw = kids.length >= 2 && !ownText ? kids.map(textOf).join(', ') : textOf(valEl);
    return raw
      .replace(/\s*\+\s*\d+\s*more\s*$/i, '')
      .replace(/\s*[|•·]\s*/g, ', ')
      .replace(/\s*\n+\s*/g, ', ')
      .replace(/(,\s*){2,}/g, ', ')
      .replace(/^[,\s]+|[,\s]+$/g, '');
  }

  function splitAt(v) {
    const i = v.search(/\s+at\s+/i);
    if (i === -1) return [v, ''];
    return [v.slice(0, i).trim(), v.slice(i).replace(/^\s+at\s+/i, '').trim()];
  }

  const NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,60}$/;
  const EXP_RE = /\b(\d+\s*y(?:rs?|ears?)?(?:\s*\d+\s*m(?:onths?)?)?|\d+\s*m(?:onths?)?|fresher)\b/i;
  const CTC_RE = /(₹\s*[\d.,]+\s*(?:lacs?|lakhs?|crores?|cr|k)?|not disclosed)/i;

  function extractCard(card) {
    const rec = {};
    const labels = findCardLabels(card);
    for (const { el, type } of labels) {
      const v = labelValue(el);
      if (!v) continue;
      if (type === 'current') [rec.designation, rec.company] = splitAt(v);
      else if (type === 'previous' && !rec.designation) {
        const [d, c] = splitAt(v);
        rec.designation = d;
        rec.company = c ? `${c} (previous)` : '';
      } else if (type === 'education') rec.education = v;
      else if (type === 'preferredLocation') rec.preferredLocation = v;
      else if (type === 'skills') rec.skills = v;
    }

    const lines = textOf(card).split('\n').map((s) => s.trim()).filter(Boolean);
    // The name is the first line of the card (the checkbox has no text).
    const isNameLine = (l) => l.length >= 2 && l.length <= 60 && /[A-Za-z]{2}/.test(l) && !/[₹|@]/.test(l) &&
      !CARD_LABELS.has(normLabel(l)) && !/^(select|hide|view|call|save|comment)\b/i.test(l) && !EXP_RE.test(l);
    let nameIdx = lines.findIndex((l) => NAME_RE.test(l) && isNameLine(l));
    if (nameIdx > 2 || nameIdx === -1) nameIdx = lines.findIndex(isNameLine);
    if (nameIdx > 2) nameIdx = -1; // too far down the card: not a name
    if (nameIdx !== -1) rec.name = lines[nameIdx];
    else return rec;
    // Meta row (experience, CTC, location) sits between the name and the first label.
    const firstLabel = lines.findIndex((l, i) => i > nameIdx && [...CARD_LABELS.keys()].some((k) => normLabel(l).startsWith(k)));
    const head = lines.slice(nameIdx + 1, firstLabel === -1 ? nameIdx + 4 : firstLabel).join(' \n ');
    const exp = head.match(EXP_RE);
    const ctc = head.match(CTC_RE);
    if (exp) rec.totalExperience = exp[0].trim();
    if (ctc) rec.currentCtc = ctc[0].replace(/\s+/g, ' ').trim();
    const loc = head.replace(EXP_RE, ' ').replace(CTC_RE, ' ').split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s && /[A-Za-z]/.test(s));
    if (loc.length) rec.currentLocation = loc.join(', ');

    // Headline sits just above "View phone number".
    const vp = lines.findIndex((l) => /^(view phone number|call candidate|view contact)/i.test(l));
    if (vp > 0 && lines[vp - 1].length > 15 && lines[vp - 1] !== rec.name) rec.summary = lines[vp - 1];

    // Profile link / ID, if the card has a real link.
    for (const a of card.querySelectorAll('a[href]')) {
      const href = a.href;
      if (!/^https?:/i.test(href) || !/(preview|profile|resid|uniq|cand)/i.test(href)) continue;
      rec.profileUrl = href;
      try {
        for (const [k, v] of new URL(href).searchParams) if (/^(uniq|res|resume|profile|cand|candidate)_?id$/i.test(k) && v) rec.profileId = v;
      } catch { /* ignore bad URLs */ }
      break;
    }
    // Contacts appear only after the recruiter clicks "View phone number"
    // themselves. Pick them up when visible; masked numbers never match.
    const cardText = textOf(card);
    rec.email = validEmail(cardText) || '';
    for (const a of card.querySelectorAll('a[href^="mailto:"]')) if (!rec.email) rec.email = validEmail(a.getAttribute('href').slice(7));
    const phone = cardText.match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/);
    rec.mobile = (phone && validMobile(phone[0])) || '';
    for (const a of card.querySelectorAll('a[href^="tel:"]')) if (!rec.mobile) rec.mobile = validMobile(a.getAttribute('href').slice(4));
    return rec;
  }

  const cardSig = (r) => [r.name, r.totalExperience, r.currentCtc, r.currentLocation, r.company, r.mobile, r.email].map((v) => (v || '').toLowerCase()).join('|');

  function extractList() {
    return findCards().map(extractCard).filter((r) => r.name);
  }

  // ---------- Messaging ----------
  async function save(records, mode) {
    try {
      return await chrome.runtime.sendMessage({ type: 'CAPTURE_RECORD', records, mode });
    } catch {
      return { ok: false, error: 'Extension was reloaded. Refresh this page and try again.' };
    }
  }

  function describe(res, rec) {
    if (!res || !res.ok) return { kind: 'error', text: (res && res.error) || 'Could not save this profile.' };
    const r = res.result;
    const fields = filledCount(rec);
    if (r.added) return { kind: 'success', text: `Saved new candidate (${fields} fields found).` };
    if (r.duplicates) return { kind: 'info', text: r.updated ? 'Already saved: filled in missing fields.' : 'Already saved: no new details.' };
    return { kind: 'error', text: 'Not enough candidate details on this page.' };
  }

  function describeList(res, count) {
    if (!res || !res.ok) return { kind: 'error', text: (res && res.error) || 'Could not save this page.' };
    const r = res.result;
    return { kind: 'success', text: `Page saved: ${count} candidates (${r.added} new, ${r.duplicates} already saved${r.failed ? `, ${r.failed} failed` : ''}).` };
  }

  async function manualCapture() {
    const cards = findCards();
    if (isListPage(cards)) {
      const recs = cards.map(extractCard).filter((r) => r.name);
      if (!recs.length) {
        const msg = { kind: 'error', text: 'No candidate cards found on this page yet. Wait for results to load.' };
        toast(msg);
        return { ok: false, error: msg.text };
      }
      recs.forEach((r) => sent.add(cardSig(r)));
      const res = await save(recs, 'manual');
      const msg = describeList(res, recs.length);
      toast(msg);
      return { ok: res && res.ok, message: msg.text, kind: msg.kind };
    }
    const rec = extract();
    if (!hasIdentity(rec)) {
      const msg = { kind: 'error', text: 'No candidate details found. Open a candidate profile or search results first.' };
      toast(msg);
      return { ok: false, error: msg.text };
    }
    const res = await save([rec], 'manual');
    const msg = describe(res, rec);
    toast(msg);
    return { ok: res && res.ok, message: msg.text, kind: msg.kind };
  }

  // ---------- Auto-capture while a collection is running ----------
  let status = 'idle';
  let timer = null;
  let pageMode = 'profile';
  let cardCount = 0;
  const sent = new Set();

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(onPageSettled, 1500);
  }

  async function onPageSettled() {
    const cards = findCards();
    pageMode = isListPage(cards) ? 'list' : 'profile';
    cardCount = cards.length;
    renderStatus();
    if (status !== 'running') return;

    if (pageMode === 'list') {
      const recs = cards.map(extractCard).filter((r) => r.name && !sent.has(cardSig(r)));
      if (!recs.length) return;
      recs.forEach((r) => sent.add(cardSig(r)));
      const res = await save(recs, 'auto');
      if (res && res.ignored) return;
      toast(describeList(res, recs.length));
      return;
    }
    const rec = extract();
    if (!looksLikeProfile(rec)) return;
    const sig = `${location.href}|${rec.name.toLowerCase()}`;
    if (sent.has(sig)) return;
    sent.add(sig);
    const res = await save([rec], 'auto');
    if (res && res.ignored) return;
    toast(describe(res, rec));
  }

  chrome.storage.local.get('collection').then(({ collection }) => {
    status = (collection && collection.status) || 'idle';
    schedule();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.collection) return;
    status = (changes.collection.newValue && changes.collection.newValue.status) || 'idle';
    renderStatus();
    schedule();
  });
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg.type === 'PING') {
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'MANUAL_CAPTURE') {
      manualCapture().then(sendResponse);
      return true;
    }
    return false;
  });

  // ---------- Floating button + toasts (Shadow DOM, isolated from page CSS) ----------
  host = document.createElement('div');
  host.id = 'resdex-cm-host';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      .wrap { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
      button { display: flex; align-items: center; gap: 8px; border: 0; border-radius: 999px; padding: 10px 16px; background: #2563eb; color: #fff; font: 600 13px/1 inherit; font-family: inherit; cursor: pointer; box-shadow: 0 6px 18px rgba(37,99,235,.35); }
      button:hover { background: #1d4ed8; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #cbd5e1; }
      .dot.running { background: #4ade80; box-shadow: 0 0 0 3px rgba(74,222,128,.35); }
      .dot.paused { background: #fbbf24; }
      .toast { max-width: 300px; padding: 10px 14px; border-radius: 10px; color: #fff; box-shadow: 0 6px 18px rgba(15,23,42,.25); opacity: 0; transform: translateY(6px); transition: all .2s; }
      .toast.show { opacity: 1; transform: none; }
      .success { background: #16a34a; } .info { background: #2563eb; } .error { background: #dc2626; }
    </style>
    <div class="wrap"><div class="toasts"></div><button type="button" title="Save the candidate profile shown on this page to your local database"><span class="dot"></span><span class="lbl">Save profile</span></button></div>`;
  const btn = root.querySelector('button');
  const dot = root.querySelector('.dot');
  const toasts = root.querySelector('.toasts');
  btn.addEventListener('click', manualCapture);

  function renderStatus() {
    dot.className = `dot ${status}`;
    root.querySelector('.lbl').textContent = pageMode === 'list' ? `Save this page (${cardCount})` : 'Save profile';
    btn.title = status === 'running' ? 'Collection running: candidates on pages you open are saved automatically. Click to save now.' : status === 'paused' ? 'Collection paused. Click to save this profile.' : 'Save the candidate profile shown on this page';
  }

  function toast({ kind, text }) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = text;
    toasts.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 250);
    }, 3500);
  }

  (document.body || document.documentElement).appendChild(host);
  renderStatus();
})();

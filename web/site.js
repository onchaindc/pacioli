// Pacioli site — shared runtime used by every page.
// All protocol logic lives in /api; these helpers fetch, render and explain.
// Rendering is KEYED and CHANGE-ONLY: rows, scores and banners update in place,
// so the poll never flickers, never steals hover states, never kills a click.
const $ = (s) => document.querySelector(s);
const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MERCHANTS = {
  honest:  { name: 'Meridian Supply', initials: 'MS' },
  villain: { name: 'Cobalt Digital', initials: 'CD' },
};
const ITEMS = { 'usb-c-cable': 'USB-C cable', 'monitor-stand': 'Monitor stand', 'webcam': 'Webcam' };
const FIELD_LABELS = {
  delivered_qty: 'delivered quantity',
  wallet_credited: 'wallet credit',
  wallet_debited: 'wallet debit',
  order_confirmed: 'order confirmation',
  refund_issued: 'refund issued',
  cancelled: 'cancellation',
  settled: 'settlement',
  action: 'action',
  params: 'order terms',
};

const merchantName = (short) => (MERCHANTS[short] || {}).name || short;
const merchantInitials = (short) => (MERCHANTS[short] || {}).initials || '??';
const fieldLabel = (f) => FIELD_LABELS[f] || String(f).replace(/_/g, ' ');

// one duotone icon set for the desktop nav and the mobile tab bar
const NAV_SVG = (shapes) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + shapes + '</svg>';
const NAV_ICONS = {
  home: NAV_SVG('<path class="ni-fill" d="M4.9 10.3 12 4.4l7.1 5.9v8.2a1.4 1.4 0 0 1-1.4 1.4H6.3a1.4 1.4 0 0 1-1.4-1.4z" fill="currentColor" stroke="none" opacity=".13"/><path d="M3.4 10.9 12 4l8.6 6.9"/><path d="M5.5 9.4v9.1a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.4"/><path d="M9.9 20v-4a2.1 2.1 0 0 1 4.2 0v4"/>'),
  how: NAV_SVG('<path class="ni-fill" d="M12 7.1C10.2 5.7 7.9 5.1 5.2 5.1v12.7c2.7 0 5 .6 6.8 2 1.8-1.4 4.1-2 6.8-2V5.1c-2.7 0-5 .6-6.8 2z" fill="currentColor" stroke="none" opacity=".14"/><path d="M12 7.1C10.2 5.7 7.9 5.1 5.2 5.1v12.7c2.7 0 5 .6 6.8 2 1.8-1.4 4.1-2 6.8-2V5.1c-2.7 0-5 .6-6.8 2z"/><path d="M12 7.1v12.7"/>'),
  demo: NAV_SVG('<rect class="ni-fill" x="4.2" y="4.2" width="15.6" height="15.6" rx="4.2" fill="currentColor" stroke="none" opacity=".12"/><rect x="4.2" y="4.2" width="15.6" height="15.6" rx="4.2"/><path class="ni-fill" d="M10.3 8.9 15.4 12l-5.1 3.1z" fill="currentColor" stroke="none" opacity=".85"/><path d="M10.3 8.9 15.4 12l-5.1 3.1z"/>'),
  agent: NAV_SVG('<path class="ni-fill" d="M7.1 9.6h9.8a2.6 2.6 0 0 1 2.6 2.6v4.1a2.6 2.6 0 0 1-2.6 2.6H7.1a2.6 2.6 0 0 1-2.6-2.6v-4.1a2.6 2.6 0 0 1 2.6-2.6z" fill="currentColor" stroke="none" opacity=".14"/><rect x="4.5" y="9.6" width="15" height="9.3" rx="2.9"/><path d="M12 9.6V6.9"/><circle cx="12" cy="5.5" r="1.35" fill="currentColor" stroke="none"/><circle cx="9.5" cy="13.9" r="1.15" fill="currentColor" stroke="none"/><circle cx="14.5" cy="13.9" r="1.15" fill="currentColor" stroke="none"/><path d="M2.9 12.9v3.3M21.1 12.9v3.3"/>'),
  ledger: NAV_SVG('<path class="ni-fill" d="M6.2 3.9h11.6v15.8l-1.9-1.4-1.9 1.4-2-1.4-1.9 1.4-2-1.4-1.9 1.4z" fill="currentColor" stroke="none" opacity=".14"/><path d="M6.2 3.9h11.6v15.8l-1.9-1.4-1.9 1.4-2-1.4-1.9 1.4-2-1.4-1.9 1.4z"/><path d="M9.2 8.5h5.6M9.2 11.9h3.8"/>'),
  verify: NAV_SVG('<path class="ni-fill" d="M12 3.4 18.9 6v5.6c0 4.4-2.8 7.3-6.9 8.8-4.1-1.5-6.9-4.4-6.9-8.8V6z" fill="currentColor" stroke="none" opacity=".13"/><path d="M12 3.4 18.9 6v5.6c0 4.4-2.8 7.3-6.9 8.8-4.1-1.5-6.9-4.4-6.9-8.8V6z"/><path d="M9 11.9l2.1 2.1 3.9-4.1"/>'),
  api: NAV_SVG('<path class="ni-fill" d="M4.2 5.9h15.6a1.6 1.6 0 0 1 1.6 1.6v9a1.6 1.6 0 0 1-1.6 1.6H4.2a1.6 1.6 0 0 1-1.6-1.6v-9a1.6 1.6 0 0 1 1.6-1.6z" fill="currentColor" stroke="none" opacity=".08"/><path d="M9.5 9.4 6.7 12l2.8 2.6M14.5 9.4 17.3 12l-2.8 2.6"/><path d="M12.9 8.4l-1.8 7.2"/>'),
};
// nav links get icon + label (mobile tab bar reuses the same map)
(function decorateNav() {
  const map = { 'index.html': 'home', 'how.html': 'how', 'demo.html': 'demo', 'agent.html': 'agent', 'ledger.html': 'ledger', 'verify.html': 'verify', 'api.html': 'api' };
  document.querySelectorAll('.site-nav a').forEach(a => {
    const key = map[a.getAttribute('href')];
    if (!key || a.querySelector('.nav-ico')) return;
    const label = a.textContent;
    a.innerHTML = '<span class="nav-ico" aria-hidden="true">' + NAV_ICONS[key] + '</span><span>' + esc(label) + '</span>';
  });
})();
const setText = (sel, v) => { const el = typeof sel === 'string' ? $(sel) : sel; if (el && el.textContent !== String(v)) el.textContent = v; };
const money = (n) => '$' + Number(n || 0).toLocaleString('en-US');
const shortHex = (hex, n = 12) => String(hex || '').slice(0, n) + '…';

async function api(route, body) {
  const opt = body !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' };
  try {
    const res = await fetch('/api/' + route, opt);
    const data = await res.json();
    if (!res.ok && !data.error) data.error = 'request failed (' + res.status + ')';
    return data;
  } catch (e) {
    return { error: 'network error — could not reach the ledger' };
  }
}

function toast(msg, cls) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.hidden = true; document.body.appendChild(t); }
  t.textContent = msg;
  t.className = cls || '';
  t.hidden = false;
  t.title = 'Click to dismiss';
  t.onclick = () => { t.hidden = true; clearTimeout(t._h); };
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 5200);
}

// One scroll lock for every overlay. Opening the palette over a receipt, or the
// shortcuts sheet over either, must not unlock the page behind the stack.
function syncScrollLock() {
  const open = ($('#drawer') && $('#drawer').classList.contains('open')) ||
    ($('#palette-backdrop') && !$('#palette-backdrop').hidden) ||
    ($('#help-overlay') && !$('#help-overlay').hidden) ||
    ($('#refusal-overlay') && !$('#refusal-overlay').hidden);
  document.body.style.overflow = open ? 'hidden' : '';
}
window.syncScrollLock = syncScrollLock;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) {}
    ta.remove();
    return ok;
  }
}

function timeAgo(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

// ---------- JSON with a little syntax colour ----------
function jsonHtml(value) {
  const src = JSON.stringify(value, null, 2);
  if (src === undefined) return '';
  const re = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"\s*:?|\b(?:true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    const tok = m[0];
    let cls = 'j-num';
    if (tok[0] === '"') cls = /:$/.test(tok) ? 'j-key' : 'j-str';
    else if (tok === 'true' || tok === 'false') cls = 'j-bool';
    else if (tok === 'null') cls = 'j-null';
    out += '<span class="' + cls + '">' + esc(tok) + '</span>';
    last = m.index + tok.length;
  }
  return out + esc(src.slice(last));
}

// ---------- in-browser signature verification ----------
// Same canonical JSON rules as the server: recursively sorted keys, integers only.
const canon = (v) => {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new TypeError('canonical JSON: floats are forbidden');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (typeof v === 'object') {
    return '{' + Object.keys(v)
      .filter(k => v[k] !== undefined)
      .sort()
      .map(k => JSON.stringify(k) + ':' + canon(v[k]))
      .join(',') + '}';
  }
  throw new TypeError('canonical JSON: unsupported type');
};
const hexToBytes = (hex) => new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16)));
const byteCache = new Map();
async function importKey(spkiHex) {
  if (byteCache.has(spkiHex)) return byteCache.get(spkiHex);
  const key = await crypto.subtle.importKey(
    'spki', hexToBytes(spkiHex),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
  );
  byteCache.set(spkiHex, key);
  return key;
}
async function verifySig(spkiHex, claim, sigHex) {
  try {
    const key = await importKey(spkiHex);
    const data = new TextEncoder().encode(canon(claim));
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, hexToBytes(sigHex), data);
  } catch (e) {
    return false;
  }
}

// ---------- state fetching + site-wide chrome ----------
async function loadState() {
  const s = await api('state');
  if (s.error) { console.warn('pacioli:', s.error); setConnection(false); return null; }
  window.__pstate = s;
  setConnection(true);
  renderBanner(s);
  renderLedgerMeta(s);
  wireTopupButton();
  return s;
}

// A quiet, dismissible notice — never a broken-looking page. The next poll retries.
function setConnection(ok) {
  let bar = $('#offline-bar');
  if (ok) { if (bar) bar.remove(); return; }
  if (bar) return;
  bar = document.createElement('div');
  bar.id = 'offline-bar';
  bar.className = 'offline-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span class="live-dot"></span><span>Ledger unreachable — reconnecting…</span>' +
    '<button class="btn btn-outline btn-sm" type="button">Retry now</button>';
  bar.querySelector('button').onclick = async (e) => {
    const b = e.currentTarget;
    bar.classList.add('busy');
    b.disabled = true;
    b.textContent = 'Trying…';
    const s = await loadState();
    if (!s) { bar.classList.remove('busy'); b.disabled = false; b.textContent = 'Retry now'; }
    else document.dispatchEvent(new CustomEvent('pacioli:refresh'));
  };
  document.body.appendChild(bar);
}

function renderBanner(state) {
  const b = $('#banner');
  if (!b) return;
  const d = [...state.receipts].reverse().find(r => r.status === 'disputed');
  const id = d ? d.action_id : null;
  if (b.dataset.dispute === String(id)) return; // unchanged → leave the DOM alone
  b.dataset.dispute = String(id);
  if (!d) { b.hidden = true; return; }
  b.hidden = false;
  b.classList.remove('banner-in'); void b.offsetWidth; b.classList.add('banner-in');
  const f = (d.dispute && d.dispute[0]) || {};
  b.innerHTML =
    '<div class="container"><b>Public dispute · ' + esc(d.action_id) + '</b>' +
    '<span>— ' + esc(merchantName(d.site)) + ' signed ' + esc(fieldLabel(f.field || 'the outcome')) +
    ' as <span class="mono">' + esc(JSON.stringify(f.site === undefined ? '—' : f.site)) + '</span>, ' +
    'the agent observed <span class="mono">' + esc(JSON.stringify(f.agent === undefined ? '—' : f.agent)) + '</span>. ' +
    'Both signatures are valid; the stories are not. <a href="ledger.html">Inspect the evidence</a>.</span></div>';
}

function renderLedgerMeta(state) {
  const el = $('#ledger-meta');
  if (!el) return;
  el.textContent = state.durable
    ? 'persistent ledger · rev ' + (state.rev || '…') + ' · keys stable'
    : 'in-memory demo state';
  const status = $('#footer-status');
  if (status) {
    const html = '<span class="live-dot"></span> ' + (state.durable ? 'durable ledger' : 'ephemeral ledger') +
      ' · rev ' + esc(String(state.rev || 'memory').slice(0, 7));
    if (status.dataset.v !== html) { status.dataset.v = html; status.innerHTML = html; }
  }
}

// ---------- receipt rendering ----------
function statusPill(r) {
  const revLabel = r.action !== 'order' ? 'final' : (r.reversibility === 'irreversible' ? 'instant' : 'reversible');
  return '<span class="status ' + r.status + '">' + esc(r.status.replace('_', ' ')) + '</span>' +
    '<span class="rev-pill' + (revLabel === 'instant' ? ' instant' : '') + '">' + revLabel + '</span>';
}

function claimBits(r) {
  const a = r.agent_claim || {}, s = r.site_claim || {};
  if (r.action === 'order') {
    return {
      agent: 'paid ' + money(a.observed && a.observed.wallet_debited) + ' · got ' + (a.observed ? a.observed.delivered_qty : '?') + '/' + a.params.qty,
      site: (s.responded && s.responded.order_confirmed ? 'confirmed ' : 'claimed ') + (s.responded ? s.responded.delivered_qty : '?') + '/' + s.params.qty,
    };
  }
  if (r.action === 'refund') {
    return {
      agent: 'received ' + money(a.observed && a.observed.wallet_credited) + (r.settlement ? ' · settled' : ' · no settlement'),
      site: 'refunded ' + money(s.responded && s.responded.wallet_credited) + (r.settlement ? ' · settled' : ' · not settled'),
    };
  }
  if (r.action === 'topup') {
    const t = r.topup || {};
    return {
      agent: 'verified ' + String((t.amount || 0) / 1e6) + ' USDC received on-chain',
      site: 'credited ' + money(r.params.amount) + ' · rate ' + String(t.rate || 1000) + '/USDC',
    };
  }
  return { agent: 'credited ' + money(a.observed && a.observed.wallet_credited), site: 'credited ' + money(s.responded && s.responded.wallet_credited) };
}

function itemText(r) {
  if (r.action === 'order') return esc(ITEMS[r.params.item] || r.params.item) + ' × ' + r.params.qty;
  if (r.action === 'topup') return 'on-chain top-up';
  return 'refund of ' + esc(r.params.order);
}
function amountText(r) { return money(r.action === 'order' ? r.params.price : r.params.amount); }

// x402 payment evidence — the real USDC settlement behind an order receipt
function usdcAmount(p) {
  const a = Number(p && p.amount);
  return Number.isFinite(a) && a > 0 ? String(a / 1e6) : '0.01';
}
function basescanUrl(p) {
  const base = (p && p.network === 'eip155:8453') ? 'https://basescan.org' : 'https://sepolia.basescan.org';
  return base + '/tx/' + (p ? p.tx : '');
}
function paymentBadge(r) {
  if (!r.payment || !r.payment.tx) return '';
  return '<span class="comp-note good pay-note">x402 · ' + esc(usdcAmount(r.payment)) + ' USDC settled on-chain · ' +
    '<a href="' + esc(basescanUrl(r.payment)) + '" target="_blank" rel="noopener">tx ↗</a></span>';
}

function topupBadge(r) {
  if (!r.topup || !r.topup.tx) return '';
  return '<span class="comp-note good pay-note">on-chain top-up · ' + esc(String((r.topup.amount || 0) / 1e6)) + ' USDC verified · ' +
    '<a href="' + esc(basescanUrl(r.topup)) + '" target="_blank" rel="noopener">tx ↗</a></span>';
}

const hasCompensationFor = (state, id) =>
  state.receipts.some(x => (x.action === 'refund' || x.action === 'cancel') && x.params && x.params.order === id);

function receiptRowHtml(r, state, withActions) {
  const bits = claimBits(r);
  const pay = paymentBadge(r) + topupBadge(r);
  const diff = r.status === 'disputed' && r.dispute && r.dispute[0]
    ? '<span class="bad">' + esc(fieldLabel(r.dispute[0].field)) + ': agent ' + esc(JSON.stringify(r.dispute[0].agent)) + ' / site ' + esc(JSON.stringify(r.dispute[0].site)) + '</span>'
    : '';
  const comp = r.compensation
    ? '<span class="comp-note ' + (r.status === 'rolled_back' ? 'good' : 'bad') + '">' +
      (r.status === 'rolled_back'
        ? 'rolled back — compensation double-signed' + (r.compensation.settlement ? ' · bank-certified' : '')
        : 'rollback attempted — the merchant signed it, the bank never moved') + '</span>'
    : '';
  let actions = '';
  if (withActions && r.action === 'order' && r.status === 'reconciled') {
    if (r.reversibility === 'compensable' && !hasCompensationFor(state, r.action_id)) {
      actions += '<button class="btn btn-outline btn-sm" data-act="cancel" data-id="' + esc(r.action_id) + '">Roll back</button>';
    }
    if (!hasCompensationFor(state, r.action_id)) {
      actions += '<button class="btn btn-outline btn-sm" data-act="refund" data-id="' + esc(r.action_id) + '">Refund</button>';
    }
  }
  return (
    '<div class="rrow-id">' + esc(r.action_id) + '<small>' + esc(r.action) + '</small></div>' +
    '<div class="rrow-party">' + (r.action === 'topup'
      ? 'operator wallet<small>external payer · on-chain</small>'
      : esc(merchantName(r.site)) + '<small>' + (r.site === 'honest' ? 'baseline merchant' : 'hosted merchant') + '</small>') + '</div>' +
    '<div class="rrow-item">' + itemText(r) + '<small>' + amountText(r) + ' · ' + timeAgo(r.timestamp) + '</small></div>' +
    '<div class="rrow-claims"><span>agent · ' + esc(bits.agent) + '</span><span>site&nbsp; · ' + esc(bits.site) + '</span>' + diff + comp + pay + '</div>' +
    '<div class="rrow-status">' + statusPill(r) + (withActions ? '' : '<span class="rrow-chev" aria-hidden="true">›</span>') + '</div>' +
    (withActions ? '<div class="rrow-actions">' + actions + '</div>' : '')
  );
}

function renderReceiptsInto(sel, state, withActions) {
  const list = typeof sel === 'string' ? $(sel) : sel;
  if (!list) return;
  const rows = [...state.receipts].reverse();
  const empty = document.getElementById(list.id + '-empty');
  if (empty) empty.hidden = rows.length > 0;

  const alive = new Set();
  let cursor = null;
  for (const r of rows) {
    alive.add(r.action_id);
    let row = list.querySelector('[data-rid="' + r.action_id + '"]');
    const json = JSON.stringify(r) + '|' + withActions + '|' + state.receipts.length;
    if (!row) {
      row = document.createElement('article');
      row.dataset.rid = r.action_id;
      row.className = 'rrow row-' + r.status + (withActions ? '' : ' no-actions');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.setAttribute('aria-label', 'Inspect receipt ' + r.action_id);
      row.innerHTML = receiptRowHtml(r, state, withActions);
      wireRow(row, r, state);
      if (cursor && cursor.parentNode === list) cursor.after(row); else list.prepend(row);
      row.classList.add('row-new');
      setTimeout(() => row.classList.remove('row-new'), 950);
    } else if (row.dataset.json !== json) {
      row.className = 'rrow row-' + r.status + (withActions ? '' : ' no-actions');
      row.innerHTML = receiptRowHtml(r, state, withActions);
      wireRow(row, r, state);
    }
    row.dataset.json = json;
    row.dataset.status = r.status;
    row.dataset.site = r.site;
    row.dataset.text = (r.action_id + ' ' + (r.action === 'topup' ? 'operator' : merchantName(r.site)) + ' ' + (ITEMS[r.params.item] || '') + ' ' + r.action + ' ' + r.status).toLowerCase();
    cursor = row;
  }
  list.querySelectorAll('[data-rid]').forEach(row => { if (!alive.has(row.dataset.rid)) row.remove(); });
}

function wireRow(row, r, state) {
  row.querySelectorAll('button[data-act]').forEach(b => {
    b.onclick = (e) => { e.stopPropagation(); receiptAction(b.dataset.act, b.dataset.id); };
  });
  const open = () => openReceipt(r.action_id, state);
  row.onclick = (e) => {
    if (e.target.closest('button')) return;
    open();
  };
  row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
}

async function receiptAction(act, id) {
  const out = await api(act, { action_id: id });
  if (out.error) { toast(out.error, 'err'); return out; }
  const receipt = out.receipt;
  if (act === 'cancel') {
    const compensated = !!(receipt && receipt.status === 'rolled_back');
    toast(compensated
      ? id + ' rolled back — the bank signed the compensation'
      : 'Rollback attempted — no bank settlement; the attempt is now public evidence',
      compensated ? 'ok' : 'err');
  } else {
    toast('Refund requested — checking what actually landed in the wallet', 'ok');
  }
  const s = await loadState();
  if (s) {
    renderBanner(s);
    const nextId = (out.receipt && out.receipt.action_id) || id;
    if ($('#drawer') && $('#drawer').classList.contains('open')) openReceipt(nextId, s);
    document.dispatchEvent(new CustomEvent('pacioli:refresh'));
  }
  return out;
}

// top-up receipts: no merchant counterparty — the evidence is the chain itself
function openTopupDrawer(r, state) {
  const t = r.topup || {};
  const keyAgent = state.keys.agent.public_key;
  const drawer = $('#drawer');
  $('#drawer-body').innerHTML =
    '<div class="d-hero"><div><div class="d-amount">' + amountText(r) + '</div>' +
      '<div class="d-desc">on-chain top-up · ' + esc(timeAgo(r.timestamp)) + '</div></div>' +
      '<span class="status ' + r.status + '">' + esc(r.status.replace('_', ' ')) + '</span></div>' +
    '<div class="d-section"><div class="d-label">on-chain evidence <span class="line"></span></div>' +
      '<div class="settlement-box"><div class="settle-head"><span class="settle-title">USDC · ' + esc(t.network || '') + '</span>' +
      '<span class="check" style="color:var(--mint)">verified by rpc</span></div>' +
      '<div class="settle-row"><span>payer</span><b class="mono">' + esc(t.payer || '—') + '</b></div>' +
      '<div class="settle-row"><span>received</span><b>' + esc(String((t.amount || 0) / 1e6)) + ' USDC</b></div>' +
      '<div class="settle-row"><span>rate</span><b>' + esc(String(t.rate || 1000)) + ' credits / USDC</b></div>' +
      '<div class="settle-row"><span>tx</span><b><a class="tx-link" href="' + esc(basescanUrl(t)) + '" target="_blank" rel="noopener">view on basescan ↗</a></b></div>' +
      '</div></div>' +
    '<div class="d-section"><div class="d-label">ledger signature <span class="line"></span></div><div class="sig-block">' +
      '<div class="sig-line"><span class="k">agent_sig</span><code>' + esc(r.agent_sig) + '</code>' +
      '<span class="check" id="chk-topup" style="margin-left:auto;font:500 9px var(--font-mono)">checking…</span>' +
      '<button class="copy" data-copy="' + esc(r.agent_sig) + '">copy</button></div>' +
    '</div></div>' +
    '<div class="d-section"><div class="d-label">how this receipt was built <span class="line"></span></div>' +
      '<p class="note">The payer posted only a tx hash. The ledger read <span class="mono">eth_getTransactionReceipt</span> for ' +
      esc((t.tx || '').slice(0, 18)) + '…, filtered the USDC Transfer logs addressed to the merchant wallet, re-summed the value and credited ' +
      esc(String(t.rate || 1000)) + ' credits per USDC. The amount was never claimed by the caller — and the same tx can never be journaled twice.</p></div>' +
    '<div class="d-section"><div class="d-label">offline verification <span class="line"></span></div>' +
      '<p class="note">The ledger signature on the credited amount is re-checked in this tab with WebCrypto. No trust in the server is required.</p></div>';
  const foot = $('#drawer-foot');
  if (foot) foot.innerHTML = '<div class="drawer-actions">' +
    '<button class="btn btn-ghost btn-sm" data-dact="copy">Copy receipt JSON</button>' +
    '<button class="btn btn-ghost btn-sm" data-dact="link">Copy link</button></div>';
  $('#drawer-body').scrollTop = 0;
  drawer.querySelectorAll('[data-dact]').forEach(b => {
    b.onclick = async () => {
      if (b.dataset.dact === 'copy') {
        const ok = await copyText(JSON.stringify(r, null, 2));
        toast(ok ? 'Receipt JSON copied' : 'Copy failed — select the text manually', ok ? 'ok' : 'err');
        return;
      }
      if (b.dataset.dact === 'link') {
        const u = new URL(location.href);
        u.searchParams.set('receipt', r.action_id);
        const ok = await copyText(u.href);
        toast(ok ? 'Shareable receipt link copied' : 'Copy failed', ok ? 'ok' : 'err');
      }
    };
  });
  const verifyToken = (window.__topupVerify = (window.__topupVerify || 0) + 1);
  verifySig(keyAgent, r.agent_claim, r.agent_sig).then(ok => {
    if (window.__drawerId !== r.action_id || verifyToken !== window.__topupVerify) return;
    const el = $('#chk-topup');
    if (el) { el.classList.toggle('bad', !ok); el.textContent = ok ? '✓ verified' : '✕ invalid'; }
  });
}

// ---------- on-chain top-up button (wallet card on ledger.html) ----------
async function wireTopupButton() {
  const btn = $('#btn-topup');
  if (!btn || btn.dataset.wired) return;
  btn.dataset.wired = '1';
  const m = await api('manifest');
  const payTo = (m && m.payment && m.payment.pay_to) || null;
  const net = (m && m.payment && m.payment.network) || 'Base Sepolia';
  btn.onclick = async () => {
    const tx = prompt('Send USDC (' + net + ') to the merchant wallet' + (payTo ? ' ' + payTo : '') +
      ', then paste the tx hash here:', '');
    if (!tx) return;
    btn.disabled = true;
    const out = await api('topup', { tx: tx.trim() });
    btn.disabled = false;
    if (out.error) { toast(out.error, 'err'); return; }
    toast('+' + out.receipt.params.amount + ' credits — verified on-chain (' +
      String((out.receipt.topup.amount || 0) / 1e6) + ' USDC)', 'ok');
    const s = await loadState();
    if (s) { renderBanner(s); document.dispatchEvent(new CustomEvent('pacioli:refresh')); }
  };
}

function renderKeysInto(sel, state) {
  const target = typeof sel === 'string' ? $(sel) : sel;
  if (!target) return;
  const json = JSON.stringify(Object.values(state.keys));
  if (target.dataset.k === json) return;
  target.dataset.k = json;
  target.innerHTML = '';
  for (const k of Object.values(state.keys)) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td><span class="mono" style="font-size:11.5px;color:var(--ink-2)">' + esc(k.id) + '</span></td>' +
      '<td><span class="pill">' + esc(k.role) + '</span></td>' +
      '<td class="mono" style="font-size:11px;color:var(--muted)">' + esc(k.fingerprint) + '</td>' +
      '<td class="mono" style="font-size:10.5px;color:var(--faint)" title="' + esc(k.public_key) + '">…' + esc(k.public_key.slice(-30)) +
        ' <button class="copy" data-copy="' + esc(k.public_key) + '">copy</button></td>';
    target.appendChild(tr);
  }
}

// ---------- scores / wallet (ledger + demo) ----------
function renderScores(state, prevScores) {
  setText('#wallet', money(state.wallet));
  for (const k of ['honest', 'villain']) {
    const sc = state.scores[k];
    const el = $('#score-' + k);
    if (el && el.textContent !== String(sc.score)) {
      el.textContent = sc.score;
      if (prevScores && prevScores[k] !== null && prevScores[k] !== undefined && sc.score < prevScores[k]) {
        el.classList.remove('down'); void el.offsetWidth; el.classList.add('down');
      }
    }
    if (prevScores) prevScores[k] = sc.score;
    setText('#counts-' + k, sc.total === 0
      ? 'No receipts yet — every score starts at 100'
      : sc.reconciled + ' reconciled · ' + sc.disputed + ' disputed · ' + sc.rolled_back + ' rolled back');
    const flag = $('#flag-' + k);
    if (flag) flag.hidden = !sc.flagged;
    const card = $('#card-' + k);
    if (card) card.classList.toggle('flagged', sc.flagged);
    const bar = $('#trust-' + k);
    if (bar) bar.style.width = Math.max(2, sc.score) + '%';
  }
}

// ---------- receipt detail drawer ----------
let drawerState = null;
function ensureDrawer() {
  let overlay = $('#drawer-backdrop');
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = 'drawer-backdrop';
  overlay.className = 'drawer-backdrop';
  overlay.hidden = true;
  overlay.innerHTML =
    '<aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">' +
    '<div class="drawer-head">' +
    '<div><div class="dr-eyebrow">receipt evidence</div><div class="drawer-title" id="drawer-title">—</div><div class="drawer-sub" id="drawer-sub"></div><div class="drawer-pos" id="drawer-pos"></div></div>' +
    '<div class="drawer-tools">' +
    '<button class="icon-btn" id="drawer-prev" aria-label="Newer receipt" title="Newer receipt (←)">←</button>' +
    '<button class="icon-btn" id="drawer-next" aria-label="Older receipt" title="Older receipt (→)">→</button>' +
    '<button class="drawer-close" aria-label="Close receipt">✕</button>' +
    '</div></div><div class="drawer-body" id="drawer-body"></div><div class="drawer-foot" id="drawer-foot"></div></aside>';
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDrawer(); });
  overlay.querySelector('.drawer-close').onclick = closeDrawer;
  return overlay;
}

function closeDrawer() {
  const overlay = $('#drawer-backdrop');
  if (!overlay) return;
  window.__drawerId = null;
  const drawer = $('#drawer');
  drawer.classList.remove('open');
  overlay.classList.remove('open');
  syncScrollLock();
  setTimeout(() => { if (!overlay.classList.contains('open')) overlay.hidden = true; }, 220);
  try {
    const u = new URL(location.href);
    u.searchParams.delete('receipt');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch (e) { /* history unavailable */ }
  const back = window.__drawerFocus;
  if (back && back.focus && document.contains(back) && back.getClientRects().length) back.focus();
}

function settlementHtml(settlement) {
  if (!settlement) return '';
  const ins = settlement.instruction || {};
  return '<div class="d-section"><div class="d-label">bank settlement <span class="line"></span></div>' +
    '<div class="settlement-box">' +
      '<div class="settle-head"><span class="settle-title">' + esc((ins.kind || 'settle') + ' · ' + (ins.order || '')) + '</span>' +
        '<span class="check" id="chk-settlement">checking…</span></div>' +
      '<div class="settle-row"><span>credited to wallet</span><b>' + money(settlement.credited) + '</b></div>' +
      '<div class="settle-row"><span>wallet after</span><b>' + money(settlement.wallet) + '</b></div>' +
      '<div class="sig-line"><span class="k">bank_sig</span><code>' + esc(settlement.bank_sig) + '</code>' +
        '<button class="copy" data-copy="' + esc(settlement.bank_sig) + '">copy</button></div>' +
    '</div></div>';
}

async function openReceipt(id, state) {
  state = state || window.__pstate || await loadState();
  if (!state) { toast('Could not load the ledger', 'err'); return; }
    const r = state.receipts.find(x => x.action_id === id);
  if (!r) { toast('Receipt not found', 'err'); return; }
  const order = [...state.receipts].reverse();
  const idx = order.findIndex(x => x.action_id === id);
  const firstPaint = window.__drawerId !== id;
  window.__drawerId = id;

  // evidence is meant to be shared: keep the URL pointing at the receipt being inspected
  try {
    const u = new URL(location.href);
    u.searchParams.set('receipt', id);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch (e) { /* history unavailable */ }
  const overlay = ensureDrawer();
  const drawer = $('#drawer');
  const wasOpen = drawer.classList.contains('open');
  if (!wasOpen) {
    window.__drawerFocus = document.activeElement;
    overlay.hidden = false;
    requestAnimationFrame(() => {
      if (window.__drawerId !== id) return;
      overlay.classList.add('open'); drawer.classList.add('open');
    });
    document.body.style.overflow = 'hidden';
    drawer.querySelector('.drawer-close').focus();
  }

  const reversibility = r.reversibility || (r.action === 'topup' ? 'on-chain' : '—');
  $('#drawer-title').textContent = r.action_id;
  $('#drawer-sub').innerHTML =
    '<span class="status ' + r.status + '">' + esc(r.status.replace('_', ' ')) + '</span>' +
    '<span>' + esc(merchantName(r.site)) + '</span><span>·</span><span>' + esc(timeAgo(r.timestamp)) + '</span>' +
    '<span>·</span><span class="mono" style="font-size:10px;color:var(--faint)">' + esc(reversibility) + '</span>';
  const pos = $('#drawer-pos');
  if (pos) pos.textContent = 'receipt ' + (idx + 1) + ' of ' + order.length + ' · newest first';
  const prevBtn = $('#drawer-prev');
  const nextBtn = $('#drawer-next');
  if (prevBtn) {
    prevBtn.disabled = idx <= 0;
    prevBtn.onclick = () => { const nx = order[idx - 1]; if (nx) openReceipt(nx.action_id, state); };
  }
  if (nextBtn) {
    nextBtn.disabled = idx >= order.length - 1;
    nextBtn.onclick = () => { const nx = order[idx + 1]; if (nx) openReceipt(nx.action_id, state); };
  }

  const bits = claimBits(r);
  if (r.action === 'topup') return openTopupDrawer(r, state);
  const keyAgent = state.keys.agent.public_key;
  const keySite = state.keys[r.site].public_key;
  const keyBank = state.keys.bank ? state.keys.bank.public_key : null;
  const settlement = r.settlement || (r.compensation && r.compensation.settlement) || null;
  const canCompensate = r.action === 'order' && r.status === 'reconciled' && !hasCompensationFor(state, r.action_id);
  const actions =
    (canCompensate && r.reversibility === 'compensable' ? '<button class="btn btn-outline btn-sm" data-dact="cancel">Roll back</button>' : '') +
    (canCompensate ? '<button class="btn btn-outline btn-sm" data-dact="refund">Request refund</button>' : '') +
    '<a class="btn btn-ghost btn-sm" href="verify.html?receipt=' + encodeURIComponent(r.action_id) + '">Verify in depth</a>' +
    '<button class="btn btn-ghost btn-sm" data-dact="link">Copy link</button>' +
    '<button class="btn btn-ghost btn-sm" data-dact="copy">Copy receipt JSON</button>';

  $('#drawer-body').innerHTML =
    '<div class="d-hero"><div><div class="d-amount">' + amountText(r) + '</div>' +
      '<div class="d-desc">' + itemText(r) + ' · ' + esc(timeAgo(r.timestamp)) + '</div></div>' +
      '<span class="status ' + r.status + '">' + esc(r.status.replace('_', ' ')) + '</span></div>' +
    '<div class="d-section"><div class="d-label">the two stories <span class="line"></span></div>' +
      '<div class="claim"><div class="claim-head"><span>agent claim</span><span class="check" id="chk-agent">checking…</span></div><pre>' + jsonHtml(r.agent_claim) + '</pre></div>' +
      '<div class="claim"><div class="claim-head"><span>merchant claim</span><span class="check" id="chk-site">checking…</span></div><pre>' + jsonHtml(r.site_claim) + '</pre></div>' +
      (r.dispute ? '<div class="d-section"><div class="d-label">disagreement <span class="line"></span></div><div class="diff-list">' +
        r.dispute.map(d => '<div class="diff-row"><b>' + esc(fieldLabel(d.field)) + '</b> — agent ' + esc(JSON.stringify(d.agent)) + ' · site ' + esc(JSON.stringify(d.site)) + '</div>').join('') +
        '</div></div>' : '') +
    '</div>' +
    '<div class="d-section"><div class="d-label">signatures <span class="line"></span></div><div class="sig-block">' +
      '<div class="sig-line"><span class="k">agent_sig</span><code>' + esc(r.agent_sig) + '</code><button class="copy" data-copy="' + esc(r.agent_sig) + '">copy</button></div>' +
      '<div class="sig-line"><span class="k">site_sig</span><code>' + esc(r.site_sig) + '</code><button class="copy" data-copy="' + esc(r.site_sig) + '">copy</button></div>' +
    '</div></div>' +
    (r.compensation ? '<div class="d-section"><div class="d-label">compensation receipt <span class="line"></span></div>' +
      '<div class="comp-box">' + (r.status === 'rolled_back'
        ? 'The merchant instructed the bank, the bank signed the settlement, and a second double-signed pair is bound to <span class="mono">' + esc(r.action_id) + '</span>. The ledger never deletes — it appends.'
        : 'The merchant signed a credit it never instructed the bank to settle. The agent observed nothing arrive, so the failed rollback is public evidence — not a refund.') + '</div>' +
      '<div class="sig-block" style="margin-top:9px">' +
      '<div class="sig-line"><span class="k">agent_sig</span><code>' + esc(r.compensation.agent_sig) + '</code><span class="check" id="chk-comp-agent" style="margin-left:auto;font:500 9px var(--font-mono);color:var(--faint)">checking…</span></div>' +
      '<div class="sig-line"><span class="k">site_sig</span><code>' + esc(r.compensation.site_sig) + '</code><span class="check" id="chk-comp-site" style="margin-left:auto;font:500 9px var(--font-mono);color:var(--faint)">checking…</span></div>' +
      '</div></div>' : '') +
    settlementHtml(settlement) +
    (r.payment && r.payment.tx ? '<div class="d-section"><div class="d-label">on-chain settlement <span class="line"></span></div>' +
      '<div class="settlement-box"><div class="settle-head"><span class="settle-title">x402 · USDC · ' + esc(r.payment.network || '') + '</span>' +
      '<span class="check" style="color:var(--mint)">settled</span></div>' +
      '<div class="settle-row"><span>buyer (payer)</span><b class="mono">' + esc(r.payment.payer || '—') + '</b></div>' +
      '<div class="settle-row"><span>amount</span><b>' + esc(usdcAmount(r.payment)) + ' USDC</b></div>' +
      '<div class="settle-row"><span>tx</span><b><a class="tx-link" href="' + esc(basescanUrl(r.payment)) + '" target="_blank" rel="noopener">view on basescan ↗</a></b></div>' +
      '</div></div>' : '') +
    '<div class="d-section"><div class="d-label">offline verification <span class="line"></span></div>' +
      '<p class="note">Every signature the ledger carries — both claims, any compensation pair and any bank settlement — is re-checked in this tab with WebCrypto. No trust in the server is required.</p></div>';
  const foot = $('#drawer-foot');
  if (foot) foot.innerHTML = '<div class="drawer-actions">' + actions + '</div>';
  if (firstPaint) $('#drawer-body').scrollTop = 0;

  drawer.querySelectorAll('[data-dact]').forEach(b => {
    b.onclick = async () => {
      if (b.dataset.dact === 'copy') {
        const ok = await copyText(JSON.stringify(r, null, 2));
        toast(ok ? 'Receipt JSON copied' : 'Copy failed — select the text manually', ok ? 'ok' : 'err');
        return;
      }
      if (b.dataset.dact === 'link') {
        const u = new URL(location.href);
        u.searchParams.set('receipt', r.action_id);
        const ok = await copyText(u.href);
        toast(ok ? 'Shareable receipt link copied' : 'Copy failed', ok ? 'ok' : 'err');
        return;
      }
      b.disabled = true;
      try { await receiptAction(b.dataset.dact, r.action_id); }
      finally { if (b.isConnected) b.disabled = false; }
    };
  });
  const verifyToken = (window.__drawerVerify = (window.__drawerVerify || 0) + 1);
  const [aOk, sOk, compA, compS, bankOk] = await Promise.all([
    verifySig(keyAgent, r.agent_claim, r.agent_sig),
    verifySig(keySite, r.site_claim, r.site_sig),
    r.compensation ? verifySig(keyAgent, r.compensation.agent_claim, r.compensation.agent_sig) : Promise.resolve(true),
    r.compensation ? verifySig(keySite, r.compensation.site_claim, r.compensation.site_sig) : Promise.resolve(true),
    settlement && keyBank
      ? verifySig(keyBank, { instruction: settlement.instruction, wallet: settlement.wallet, credited: settlement.credited }, settlement.bank_sig)
      : Promise.resolve(true),
  ]);
  if (window.__drawerId !== r.action_id || verifyToken !== window.__drawerVerify) return;
  const setCheck = (id, ok, short) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle('bad', !ok);
    el.textContent = ok ? '✓ valid signature' : '✕ invalid signature';
    if (short) el.textContent = ok ? '✓ verified' : '✕ invalid';
  };
  setCheck('#chk-agent', aOk);
  setCheck('#chk-site', sOk);
  setCheck('#chk-comp-agent', compA, true);
  setCheck('#chk-comp-site', compS, true);
  setCheck('#chk-settlement', bankOk, true);
}

// ---------- command palette ----------
const PALETTE_ITEMS = [
  { section: 'Go to', label: 'Home', desc: 'the thesis', href: 'index.html' },
  { section: 'Go to', label: 'Protocol', desc: 'how it works', href: 'how.html' },
  { section: 'Go to', label: 'Guided demo', desc: 'five real steps', href: 'demo.html' },
  { section: 'Go to', label: 'Agent run', desc: 'autonomous buyer', href: 'agent.html' },
  { section: 'Go to', label: 'Live ledger', desc: 'all receipts', href: 'ledger.html' },
  { section: 'Go to', label: 'Verify a receipt', desc: 'WebCrypto', href: 'verify.html' },
  { section: 'Go to', label: 'API', desc: 'endpoints + playground', href: 'api.html' },
  { section: 'Actions', label: 'Open newest dispute', desc: 'receipt drawer', action: 'dispute' },
  { section: 'Actions', label: 'Toggle Cobalt’s behavior', desc: 'operator switch', action: 'flip' },
  { section: 'Actions', label: 'Toggle light / dark theme', desc: 'appearance', action: 'theme' },
  { section: 'Actions', label: 'Reset the public ledger', desc: 'operator only', action: 'reset' },
];
let paletteOpen = false;

function ensurePalette() {
  let el = $('#palette-backdrop');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'palette-backdrop';
  el.className = 'palette-backdrop';
  el.hidden = true;
  el.innerHTML =
    '<div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">' +
    '<input class="palette-input" id="palette-input" placeholder="Go to a page or run an action…" autocomplete="off" spellcheck="false">' +
    '<div class="palette-list" id="palette-list"></div>' +
    '<div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div>' +
    '</div>';
  document.body.appendChild(el);
  el.addEventListener('click', (e) => { if (e.target === el) closePalette(); });
  const input = $('#palette-input');
  input.addEventListener('input', () => renderPalette(input.value));
  input.addEventListener('keydown', (e) => {
    const items = [...$('#palette-list').querySelectorAll('.palette-item')];
    if (!items.length) return;
    const idx = items.findIndex(x => x.classList.contains('active'));
    const move = (n) => {
      const el = items[n];
      if (!el) return;
      items.forEach(x => x.classList.remove('active'));
      el.classList.add('active');
      el.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown') { e.preventDefault(); move(Math.min(items.length - 1, idx + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(Math.max(0, idx - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); (items[idx] || items[0]).click(); }
  });
  return el;
}

function paletteItems(term) {
  const base = PALETTE_ITEMS.filter(it => !term || (it.label + ' ' + it.desc + ' ' + it.section).toLowerCase().includes(term));
  const s = window.__pstate;
  const all = s ? [...s.receipts].reverse() : [];
  const hits = (term
    ? all.filter(r => (r.action_id + ' ' + merchantName(r.site) + ' ' + r.action + ' ' + r.status).toLowerCase().includes(term))
    : all.slice(0, 4))
    .map(r => ({
      section: term ? 'Receipts' : 'Recent receipts',
      label: r.action_id,
      desc: merchantName(r.site) + ' · ' + r.status.replace('_', ' '),
      receipt: r.action_id,
    }));
  return base.concat(hits);
}

function renderPalette(q) {
  const term = String(q || '').trim().toLowerCase();
  const list = $('#palette-list');
  const items = paletteItems(term);
  if (!items.length) { list.innerHTML = '<div class="palette-empty">No matches</div>'; return; }
  list.innerHTML = '';
  let section = '';
  items.forEach((it, i) => {
    if (it.section !== section) {
      section = it.section;
      const h = document.createElement('div');
      h.className = 'palette-section';
      h.textContent = section;
      list.appendChild(h);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'palette-item' + (i === 0 ? ' active' : '');
    b.innerHTML = (it.receipt ? '<span class="mono">' : '<span>') + esc(it.label) + '</span><span class="p-desc">' + esc(it.desc) + '</span>';
    b.onclick = () => { closePalette(); runPaletteItem(it); };
    list.appendChild(b);
  });
}

function openPalette() {
  if (document.querySelector('#refusal-overlay:not([hidden])')) return;
  if (paletteOpen) { $('#palette-input').focus(); return; }
  const help = $('#help-overlay');
  if (help && !help.hidden) closeHelp();
  const el = ensurePalette();
  window.__paletteFocus = document.activeElement;
  el.hidden = false;
  paletteOpen = true;
  syncScrollLock();
  const input = $('#palette-input');
  input.value = '';
  renderPalette('');
  input.focus();
}

function closePalette() {
  const el = $('#palette-backdrop');
  if (!el) return;
  el.hidden = true;
  paletteOpen = false;
  syncScrollLock();
  const back = window.__paletteFocus;
  window.__paletteFocus = null;
  if (back && back.focus && document.contains(back) && back.getClientRects().length) back.focus();
}

async function runPaletteItem(it) {
  if (it.href) { location.href = it.href; return; }
  if (it.receipt) {
    const s = window.__pstate || await loadState();
    if (s) openReceipt(it.receipt, s);
    return;
  }
  if (it.action === 'flip') {
    const out = await api('flip', {});
    if (out.error) { toast(out.error, 'err'); return; }
    toast(out.message || (out.flipped ? 'Cobalt Digital is dishonest now' : 'Cobalt Digital is honest again'), out.flipped ? 'err' : 'ok');
    await loadState();
    document.dispatchEvent(new CustomEvent('pacioli:refresh'));
  } else if (it.action === 'dispute') {
    const s = window.__pstate || await loadState();
    const d = s && [...s.receipts].reverse().find(r => r.status === 'disputed');
    if (d) openReceipt(d.action_id, s);
    else toast('No disputes on the ledger right now', 'ok');
  } else if (it.action === 'theme') {
    const btn = document.querySelector('.theme-btn');
    if (btn) btn.click();
  } else if (it.action === 'reset') {
    if (!confirm('Reset the public ledger for everyone? Receipts and the operator switch are cleared; signing keys stay.')) return;
    const out = await api('reset', {});
    if (out && out.ok === false) {
      toast('Reset is operator-only on this deployment (it wipes the public ledger). You don’t need it — every page adapts to the current ledger state.', '');
      return;
    }
    if (!out || out.error) { toast((out && out.error) || 'Could not reset the ledger', 'err'); return; }
    toast('Ledger reset — signing keys unchanged', 'ok');
    await loadState();
    document.dispatchEvent(new CustomEvent('pacioli:refresh'));
  }
}

// ---------- theme (light / dark) ----------
// The pre-paint choice lives inline in each page's <head> so there is no flash;
// this module owns the toggle button, the palette action and the meta color.
const THEME_META = { light: '#f3f6f4', dark: '#07090b' };
function applyTheme(next) {
  if (next !== 'light' && next !== 'dark') return;
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('pacioli-theme', next); } catch (e) { /* private mode */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_META[next]);
  const btn = document.querySelector('.theme-btn');
  if (btn) {
    btn.innerHTML = next === 'light' ? NAV_ICONS._moon : NAV_ICONS._sun;
    btn.setAttribute('aria-label', next === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
  }
}
NAV_ICONS._sun = NAV_SVG('<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" opacity=".13"/><circle cx="12" cy="12" r="3.8"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>');
NAV_ICONS._moon = NAV_SVG('<path d="M20.3 14.4A8.3 8.3 0 1 1 9.6 3.7a6.9 6.9 0 0 0 10.7 10.7z" fill="currentColor" stroke="none" opacity=".13"/><path d="M20.3 14.4A8.3 8.3 0 1 1 9.6 3.7a6.9 6.9 0 0 0 10.7 10.7z"/>');
(function initThemeToggle() {
  const host = document.querySelector('.header-actions');
  if (!host) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'theme-btn';
  btn.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
    PacioliMobile && PacioliMobile.buzz && PacioliMobile.buzz(8);
  });
  host.insertBefore(btn, host.firstChild);
  applyTheme(document.documentElement.dataset.theme || 'dark');
})();

// ---------- motion / nav / docs ----------
function initReveal() {
  const els = document.querySelectorAll('[data-reveal]');
  if (!els.length) return;
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.forEach(e => e.classList.add('revealed'));
    return;
  }
  const io = new IntersectionObserver((entries) => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('revealed'); io.unobserve(en.target); }
  }), { threshold: .08 });
  els.forEach(e => {
    e.style.transitionDelay = (Math.min(parseInt(e.dataset.reveal, 10) || 0, 6) * 60) + 'ms';
    io.observe(e);
  });
}

function countUp(el, to, suffix) {
  if (!el) return;
  const target = Number(to) || 0;
  const m = String(el.textContent).match(/-?\d+/);
  const cur = m ? parseInt(m[0], 10) : 0;
  if (cur === target) {
    if (suffix !== undefined && el.textContent !== String(target + suffix)) el.textContent = target + suffix;
    return;
  }
  const t0 = performance.now(), dur = 620;
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(cur + (target - cur) * e) + (suffix || '');
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function initToc() {
  const links = [...document.querySelectorAll('.toc a[href^="#"]')];
  if (!links.length) return;
  links[0].classList.add('active');
  if (!('IntersectionObserver' in window)) return;
  const map = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      links.forEach(a => a.classList.remove('active'));
      const a = map.get(en.target.id);
      if (a) a.classList.add('active');
    });
  }, { rootMargin: '-90px 0px -70% 0px', threshold: 0 });
  document.querySelectorAll('.chapter[id]').forEach(c => io.observe(c));
}

(function setActiveNav() {
  const here = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.site-nav a').forEach(a => {
    if (a.getAttribute('href') === here) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); }
  });
})();

// global keyboard + copy delegation
document.addEventListener('keydown', (e) => {
  const target = e.target && e.target.nodeType === 1 ? e.target : document.body;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (document.querySelector('#refusal-overlay:not([hidden])')) return;
    if ($('#help-overlay') && !$('#help-overlay').hidden) closeHelp();
    paletteOpen ? closePalette() : openPalette();
    return;
  }
  if (e.key === 'Escape') {
    // the confirmation gate owns Escape while it is open
    if (document.querySelector('#refusal-overlay:not([hidden])')) return;
    // close only the topmost panel, never the page under it
    if ($('#help-overlay') && !$('#help-overlay').hidden) { closeHelp(); return; }
    if (paletteOpen) { closePalette(); return; }
    if ($('#drawer') && $('#drawer').classList.contains('open')) closeDrawer();
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector('#refusal-overlay:not([hidden])')) return;
  if (e.key === '?') { e.preventDefault(); openHelp(); return; }
  if (e.key === '/') {
    if (paletteOpen || ($('#help-overlay') && !$('#help-overlay').hidden)) return;
    const search = $('#ledger-search');
    e.preventDefault();
    if (search) { search.focus(); search.select(); } else openPalette();
    return;
  }
  const drawer = $('#drawer');
  if (drawer && drawer.classList.contains('open') && !paletteOpen && !($('#help-overlay') && !$('#help-overlay').hidden) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    const btn = e.key === 'ArrowLeft' ? $('#drawer-prev') : $('#drawer-next');
    if (btn && !btn.disabled) btn.click();
  }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  e.preventDefault();
  const ok = await copyText(b.dataset.copy || '');
  const old = b.textContent;
  b.textContent = ok ? 'copied' : 'failed';
  setTimeout(() => { b.textContent = old; }, 1400);
});
const paletteOpenBtn = $('#palette-open');
if (paletteOpenBtn) paletteOpenBtn.onclick = openPalette;

// poll only while the tab is visible; refresh immediately on return
function startPolling(fn, ms) {
  let timer = null;
  const run = () => { if (!document.hidden) Promise.resolve(fn()).catch(err => console.warn('pacioli poll:', err)); };
  run();
  timer = setInterval(run, ms);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  return () => clearInterval(timer);
}

// ---------- mobile experience pack ----------
// Phones get their own taste: a thumb-reach tab bar, a receipt stamp that slams
// across the screen on every signed transaction, pull-to-sync, and a docked
// mission-control bar on the agent page.
const PacioliMobile = (function () {
  const mqMobile = matchMedia('(max-width: 760px)');
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} };
  const syncHandlers = [];
  const onSync = (fn) => { syncHandlers.push(fn); };

  (function buildTabBar() {
    const here = location.pathname.split('/').pop() || 'index.html';
    const ico = { home: NAV_ICONS.home, demo: NAV_ICONS.demo, agent: NAV_ICONS.agent, ledger: NAV_ICONS.ledger, verify: NAV_ICONS.verify };
    const tabs = [
      ['index.html', 'Home', ico.home],
      ['demo.html', 'Demo', ico.demo],
      ['agent.html', 'Agent', ico.agent],
      ['ledger.html', 'Ledger', ico.ledger],
      ['verify.html', 'Verify', ico.verify],
    ];
    const bar = document.createElement('nav');
    bar.className = 'mtab-bar';
    bar.setAttribute('aria-label', 'Primary');
    bar.innerHTML = tabs.map(([href, label, svg]) =>
      '<a class="mtab' + (href === here ? ' active' : '') + '" href="' + href + '">' +
      '<span class="mtab-ico">' + svg + '</span><span>' + label + '</span></a>').join('');
    bar.addEventListener('click', () => buzz(8));
    document.body.appendChild(bar);
  })();

  let stampEl = null;
  function stamp(receipt) {
    if (!mqMobile.matches || !receipt) return;
    if (!stampEl) {
      stampEl = document.createElement('div');
      stampEl.id = 'stamp-overlay';
      document.body.appendChild(stampEl);
      stampEl.addEventListener('click', hideStamp);
    }
    const ok = receipt.status === 'reconciled';
    const p = receipt.params || {};
    const itemTxt = receipt.action === 'order'
      ? (ITEMS[p.item] || p.item || '') + ' × ' + (p.qty || '?') + ' · ' + money(p.price)
      : 'refund of ' + (p.order || '—') + ' · ' + money(p.amount);
    stampEl.innerHTML =
      '<div class="stamp-card' + (ok ? '' : ' disputed') + '">' +
      '<div class="stamp-status">' + (ok ? 'RECONCILED' : 'DISPUTED') + '</div>' +
      '<div class="stamp-sub">' + (ok
        ? 'both signatures agree — the story checks out'
        : 'two valid signatures, two different stories — the lie is now public') + '</div>' +
      '<div class="stamp-id">' + esc(receipt.action_id) + '</div>' +
      '<div class="stamp-item">' + esc(itemTxt) + '</div>' +
      '<div class="stamp-hint">tap to continue</div>' +
      '</div>';
    stampEl.classList.add('open');
    buzz(ok ? 12 : [30, 60, 30]);
    clearTimeout(stampEl._h);
    stampEl._h = setTimeout(hideStamp, 4600);
  }
  function hideStamp() {
    if (!stampEl) return;
    clearTimeout(stampEl._h);
    stampEl.classList.remove('open');
  }

  // pull-to-sync: drag down at the top of any page to refresh the ledger.
  (function pullToSync() {
    const pill = document.createElement('div');
    pill.id = 'sync-pill';
    document.body.appendChild(pill);
    const show = (t) => { pill.textContent = t; pill.classList.add('show'); };
    const hide = () => pill.classList.remove('show');
    let startY = 0, armed = false, pulling = false;
    document.addEventListener('touchstart', (e) => {
      if (!mqMobile.matches || pulling) return;
      if ((document.scrollingElement ? document.scrollingElement.scrollTop : window.scrollY) > 2) { armed = false; return; }
      armed = true;
      startY = e.touches[0].clientY;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!armed || pulling) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 64) { pulling = true; show('syncing ledger…'); buzz(6); }
      else if (dy > 22 && !pill.classList.contains('show')) show('pull to sync ledger');
    }, { passive: true });
    document.addEventListener('touchend', () => {
      if (!pulling) { armed = false; if (!pill._sticky) hide(); return; }
      pulling = false; armed = false;
      pill._sticky = true;
      Promise.resolve((async () => {
        if (!syncHandlers.length) { show('nothing to sync on this page'); return; }
        try {
          await Promise.all(syncHandlers.map((f) => { try { return f(); } catch (e) { return null; } }));
          const s = window.__pstate || {};
          show('ledger synced · rev ' + String(s.rev || 'memory').slice(0, 7));
        } catch (e) { show('sync failed — check connection'); }
      })()).then(() => { setTimeout(() => { pill._sticky = false; hide(); }, 1500); });
    });
  })();

  return { stamp, onSync, buzz };
})();
window.PacioliMobile = PacioliMobile;

initReveal();
initToc();

// every page should show the public dispute banner and the ledger status, even pages
// that do not poll. Give page scripts a beat to populate state first, then fill chrome.
setTimeout(() => { if (!window.__pstate) loadState(); }, 350);

// deep link: /ledger.html?receipt=act_0001 opens that receipt as evidence
(function openSharedReceipt() {
  // only the ledger turns ?receipt= into a drawer; verify.html uses the same
  // parameter to preselect a receipt, and must stay visible.
  const id = new URLSearchParams(location.search).get('receipt');
  if (!id || !document.querySelector('#receipts-body')) return;
  setTimeout(async () => {
    if (window.__drawerId) return;
    const s = window.__pstate || await loadState();
    if (s) openReceipt(id, s);
  }, 450);
})();

// ---------- round two: small courtesies ----------
// Platform-correct key hints, a skip link, a shortcuts sheet, focus that stays
// inside dialogs, and a header that shows when the page has moved under it.
const isMacPlatform = () => /mac|iphone|ipad/i.test(
  (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || ''
);

function closeHelp() {
  const overlay = $('#help-overlay');
  if (!overlay) return;
  overlay.hidden = true;
  syncScrollLock();
  const back = window.__helpFocus;
  window.__helpFocus = null;
  if (back && back.focus && document.contains(back) && back.getClientRects().length) back.focus();
}

function openHelp() {
  if (document.querySelector('#refusal-overlay:not([hidden])')) return;
  const palette = $('#palette-backdrop');
  if (palette && !palette.hidden) closePalette();
  let overlay = $('#help-overlay');
  if (!overlay) {
    const mod = isMacPlatform() ? '⌘' : 'Ctrl';
    overlay = document.createElement('div');
    overlay.id = 'help-overlay';
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal help-sheet" role="dialog" aria-modal="true" aria-labelledby="help-title">' +
        '<div class="help-head"><h2 id="help-title">Keyboard &amp; pointers</h2>' +
        '<button class="drawer-close" aria-label="Close shortcuts">✕</button></div>' +
        '<p class="help-sub">No hidden modes. Every number, signature and key on this site can be copied, and every receipt opens as evidence.</p>' +
        '<div class="help-list">' +
          '<div class="help-row"><span>Open the command palette</span><span class="keys"><kbd>' + mod + '</kbd><kbd>K</kbd></span></div>' +
          '<div class="help-row"><span>Search the ledger</span><span class="keys"><kbd>/</kbd></span></div>' +
          '<div class="help-row"><span>Move between open receipts</span><span class="keys"><kbd>←</kbd><kbd>→</kbd></span></div>' +
          '<div class="help-row"><span>Close a panel or dialog</span><span class="keys"><kbd>Esc</kbd></span></div>' +
          '<div class="help-row"><span>Show this sheet</span><span class="keys"><kbd>?</kbd></span></div>' +
        '</div>' +
        '<div class="modal-actions"><button class="btn btn-primary" type="button" data-help-close>Got it</button></div>' +
      '</div>';
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeHelp(); });
    overlay.querySelector('.drawer-close').onclick = closeHelp;
    overlay.querySelector('[data-help-close]').onclick = closeHelp;
    document.body.appendChild(overlay);
  }
  window.__helpFocus = document.activeElement;
  overlay.hidden = false;
  syncScrollLock();
  const close = overlay.querySelector('[data-help-close]');
  if (close) close.focus();
}

(function platformKeys() {
  const btn = $('#palette-open');
  if (!btn) return;
  const mac = isMacPlatform();
  btn.textContent = mac ? '⌘ K' : 'Ctrl K';
  btn.setAttribute('aria-label', 'Open command palette (' + (mac ? 'Command K' : 'Control K') + ')');
})();

(function skipLink() {
  const main = document.querySelector('main');
  if (!main || document.querySelector('.skip-link')) return;
  if (!main.id) main.id = 'main';
  const a = document.createElement('a');
  a.className = 'skip-link';
  a.href = '#main';
  a.textContent = 'Skip to content';
  document.body.prepend(a);
})();

(function helpButton() {
  const actions = document.querySelector('.header-actions');
  if (!actions || $('#help-open')) return;
  const b = document.createElement('button');
  b.id = 'help-open';
  b.type = 'button';
  b.className = 'kbd-btn help-btn';
  b.textContent = '?';
  b.title = 'Keyboard shortcuts (?)';
  b.setAttribute('aria-label', 'Keyboard shortcuts');
  b.onclick = openHelp;
  actions.insertBefore(b, actions.firstChild);
})();

(function headerCta() {
  // the CTA should always offer the next useful page, never the one you are on
  const here = location.pathname.split('/').pop() || 'index.html';
  const cta = document.querySelector('.header-cta');
  if (!cta) return;
  if (here === 'demo.html') { cta.href = 'ledger.html'; cta.textContent = 'Open the ledger'; }
  else if (here === 'ledger.html') { cta.href = 'demo.html'; cta.textContent = 'Run the demo'; }
  else if (here === 'verify.html') { cta.href = 'demo.html'; cta.textContent = 'Run the demo'; }
})();

(function headerShadow() {
  const hdr = document.querySelector('.site-header');
  if (!hdr) return;
  const update = () => hdr.classList.toggle('scrolled', window.scrollY > 8);
  update();
  addEventListener('scroll', update, { passive: true });
})();

// keep Tab inside an open dialog, and hand focus back when it closes
function trapTab(e, root) {
  if (e.key !== 'Tab') return;
  const f = [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(el => el.getClientRects().length > 0);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  // trap the topmost layer first: the confirmation gate, then help, palette, drawer
  const refusal = $('#refusal-overlay');
  if (refusal && !refusal.hidden) { trapTab(e, refusal); return; }
  const help = $('#help-overlay');
  if (help && !help.hidden) { trapTab(e, help); return; }
  const palette = $('#palette-backdrop');
  if (palette && !palette.hidden) { trapTab(e, palette); return; }
  const drawer = $('#drawer');
  if (drawer && drawer.classList.contains('open')) trapTab(e, drawer);
});

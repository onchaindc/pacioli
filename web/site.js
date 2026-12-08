// Pacioli site — shared code used by every page.
// All protocol logic lives in /api; these helpers fetch, render and explain.
// Rendering is KEYED and CHANGE-ONLY: rows, scores and banners update in place,
// so the 2.5s poll never flickers, never steals hover states, never kills a
// click that is in flight.
const $ = (s) => document.querySelector(s);
const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MERCHANTS = {
  honest:  { name: 'Meridian Supply' },
  villain: { name: 'Cobalt Digital' },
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
const fieldLabel = (f) => FIELD_LABELS[f] || String(f).replace(/_/g, ' ');
const setText = (sel, v) => { const el = typeof sel === 'string' ? $(sel) : sel; if (el && el.textContent !== String(v)) el.textContent = v; };

async function api(route, body) {
  const opt = body !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined;
  const res = await fetch('/api/' + route, opt);
  return res.json();
}

function toast(msg, cls) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.className = cls || '';
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 4000);
}

// ---------- in-browser signature verification (shared by verify + agent pages) ----------
// Same canonical JSON rules as the server: sorted keys, integers only.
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
async function verifySig(spkiHex, claim, sigHex) {
  try {
    const key = await crypto.subtle.importKey(
      'spki', hexToBytes(spkiHex),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    const data = new TextEncoder().encode(canon(claim));
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, hexToBytes(sigHex), data);
  } catch (e) {
    return false;
  }
}

// ---------- state fetching + site-wide chrome ----------
// Fetch a fresh snapshot and render the public dispute banner (present on every page:
// a dispute is public evidence, so it follows you around the site until resolved).
// The banner and the ledger-rev chip only touch the DOM when their value changes.
async function loadState() {
  const s = await api('state');
  renderBanner(s);
  renderLedgerMeta(s);
  return s;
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
    '<div class="container"><b>Public dispute on ' + esc(d.action_id) + '</b> — ' +
    esc(merchantName(d.site)) + ' reported ' + esc(fieldLabel(f.field || 'the outcome')) + ' as ' +
    '<b class="mono">' + esc(JSON.stringify(f.site === undefined ? '—' : f.site)) + '</b>, ' +
    'while the agent observed <b class="mono">' + esc(JSON.stringify(f.agent === undefined ? '—' : f.agent)) + '</b>. ' +
    'Both signatures are valid; the two stories disagree. See the <a href="ledger.html">ledger</a>.</div>';
}

function renderLedgerMeta(state) {
  const el = $('#ledger-meta');
  if (!el) return;
  const txt = state.durable
    ? 'persistent ledger · rev ' + (state.rev || '…') + ' · keys stable'
    : 'in-memory demo state';
  setText(el, txt);
}

// ---------- receipt table: keyed rows, updated in place ----------
function sigChip(ok) {
  return '<span class="sig ' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'signature valid' : 'SIGNATURE INVALID') + '</span>';
}

function receiptRowHtml(r, withActions) {
  const a = r.agent_claim || {}, s = r.site_claim || {};
  let agentTxt = '', siteTxt = '';
  if (r.action === 'order') {
    agentTxt = 'delivered ' + (a.observed ? a.observed.delivered_qty : '?') + ' of ' + a.params.qty +
      ', paid $' + (a.observed ? a.observed.wallet_debited : '?');
    siteTxt = 'delivered ' + (s.responded ? s.responded.delivered_qty : '?') +
      ', settled ' + (s.responded ? (s.responded.settled ? 'yes' : 'no') : '?');
  } else if (r.action === 'refund') {
    agentTxt = 'refund received: $' + (a.observed ? a.observed.wallet_credited : '?');
    siteTxt = 'refund issued: $' + (s.responded ? s.responded.wallet_credited : '?');
  }
  const paramsTxt = r.action === 'order'
    ? esc(ITEMS[r.params.item] || r.params.item) + ' × ' + r.params.qty + ' — $' + r.params.price
    : 'refund of ' + esc(r.params.order) + ' — $' + r.params.amount;
  const rev = '<span class="rev-pill' + (r.reversibility === 'irreversible' ? ' instant' : '') + '">' +
    (r.reversibility === 'irreversible' ? 'instant' : 'reversible') + '</span>';
  const status = rev + '<span class="status-pill sp-' + r.status + '">' + r.status.replace('_', ' ') + '</span>';
  let detail = '';
  if (r.status === 'disputed' && r.dispute) {
    detail = '<div class="dispute-detail">' + esc(
      r.dispute.map(d => fieldLabel(d.field) + ': agent ' + JSON.stringify(d.agent) + ' · site ' + JSON.stringify(d.site)).join('  |  ')
    ) + '</div>';
  }
  if (r.compensation) {
    detail += '<div class="comp-note">rolled back — compensation receipt double-signed</div>';
  }
  let btns = '';
  if (withActions && r.action === 'order' && r.status === 'reconciled') {
    if (r.reversibility === 'compensable') {
      btns += '<button class="btn btn-outline btn-sm" data-act="cancel" data-id="' + r.action_id + '">Roll back</button>';
    }
    btns += '<button class="btn btn-outline btn-sm" data-act="refund" data-id="' + r.action_id + '">Request refund</button>';
  }
  return (
    '<td class="mono">' + esc(r.action_id) + '<br><span class="dim small">' + esc(r.action) + '</span></td>' +
    '<td>' + esc(merchantName(r.site)) + '</td>' +
    '<td class="small">' + paramsTxt + '</td>' +
    '<td class="small">' + esc(agentTxt) + '<br>' + sigChip(r.agent_sig_ok) + '</td>' +
    '<td class="small">' + esc(siteTxt) + '<br>' + sigChip(r.site_sig_ok) + '</td>' +
    '<td>' + status + detail + '</td>' +
    (withActions ? '<td class="actions-cell">' + btns + '</td>' : '')
  );
}

const wireRowActions = (tr) => {
  tr.querySelectorAll('button').forEach(b => { b.onclick = () => rowAction(b.dataset.act, b.dataset.id); });
};

function renderReceiptsInto(tbodySel, state, withActions) {
  const tb = $(tbodySel);
  if (!tb) return;
  const list = [...state.receipts].reverse();
  const empty = $(tbodySel === '#receipts-body' ? '#ledger-empty' : '#' + tb.id + '-empty');
  if (empty) empty.hidden = list.length > 0;
  const alive = new Set();
  let cursor = null;
  for (const r of list) {
    alive.add(r.action_id);
    let tr = tb.querySelector('tr[data-rid="' + r.action_id + '"]');
    const json = JSON.stringify(r);
    if (!tr) {
      tr = document.createElement('tr');
      tr.dataset.rid = r.action_id;
      tr.innerHTML = receiptRowHtml(r, withActions);
      wireRowActions(tr);
      if (cursor && cursor.parentNode === tb) cursor.after(tr); else tb.prepend(tr);
      tr.classList.add('row-new');
      setTimeout(() => tr.classList.remove('row-new'), 950);
    } else if (tr.dataset.json !== json) {
      tr.innerHTML = receiptRowHtml(r, withActions); // update in place — same DOM node
      wireRowActions(tr);
    }
    tr.dataset.json = json;
    tr.className = 'row-' + r.status + (tr.classList.contains('row-new') ? ' row-new' : '');
    cursor = tr;
  }
  tb.querySelectorAll('tr[data-rid]').forEach(tr => { if (!alive.has(tr.dataset.rid)) tr.remove(); });
}

async function rowAction(act, id) {
  const out = await api(act, { action_id: id });
  if (out.error) toast(out.error, 'err');
  else if (act === 'cancel') toast(id + ' rolled back — compensation receipt double-signed', 'ok');
  else toast('Refund requested — checking what actually landed in the wallet', 'ok');
  return out;
}

// ---------- scores: text only ever changes when the value changes ----------
function renderScores(state, prevScores) {
  setText('#wallet', '$' + state.wallet);
  for (const k of ['honest', 'villain']) {
    const sc = state.scores[k];
    const el = $('#score-' + k);
    if (el && el.textContent !== String(sc.score)) {
      el.textContent = sc.score;
      if (prevScores && prevScores[k] !== null && sc.score < prevScores[k]) {
        el.classList.remove('down'); void el.offsetWidth; el.classList.add('down');
      }
    }
    if (prevScores) prevScores[k] = sc.score;
    setText('#counts-' + k, sc.total === 0
      ? 'No receipts yet'
      : sc.reconciled + ' reconciled · ' + sc.disputed + ' disputed · ' + sc.rolled_back + ' rolled back');
    const flag = $('#flag-' + k);
    if (flag) flag.hidden = !sc.flagged;
    const card = $('#card-' + k);
    if (card) card.classList.toggle('flagged', sc.flagged);
  }
}

function renderKeysInto(tbodySel, state) {
  const tb = $(tbodySel);
  if (!tb) return;
  const json = JSON.stringify(Object.values(state.keys));
  if (tb.dataset.k === json) return; // keys are stable — build once
  tb.dataset.k = json;
  tb.innerHTML = '';
  for (const k of Object.values(state.keys)) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + esc(k.id) + '</td>' +
      '<td>' + esc(k.role) + '</td>' +
      '<td>' + esc(k.algorithm) + '</td>' +
      '<td>' + esc(k.fingerprint) + '</td>' +
      '<td class="dim">' + esc(k.public_key.slice(0, 24)) + '…</td>';
    tb.appendChild(tr);
  }
}

// ---------- motion helpers ----------
function countUp(el, to, suffix) {
  if (!el) return;
  const target = Number(to) || 0;
  const cur = parseInt(String(el.textContent).replace(/[^0-9-]/g, ''), 10) || 0;
  if (cur === target) { if (suffix !== undefined && el.textContent !== String(target + suffix)) el.textContent = target + suffix; return; }
  const t0 = performance.now(), dur = 650;
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(cur + (target - cur) * e) + (suffix || '');
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// scroll-reveal: elements with [data-reveal] slide in as they enter the viewport
(function revealOnScroll() {
  const els = document.querySelectorAll('[data-reveal]');
  if (!els.length) return;
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.forEach(e => e.classList.add('revealed'));
    return;
  }
  const io = new IntersectionObserver((entries) => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('revealed'); io.unobserve(en.target); }
  }), { threshold: .1 });
  els.forEach(e => {
    e.style.transitionDelay = (Math.min(parseInt(e.dataset.reveal, 10) || 0, 6) * 70) + 'ms';
    io.observe(e);
  });
})();

// highlight the current page in the header nav
(function setActiveNav() {
  const here = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.site-nav a').forEach(a => {
    if (a.getAttribute('href') === here) a.classList.add('active');
  });
})();

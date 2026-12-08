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
  window.__pstate = s; // stash for pull-to-sync's "ledger synced · rev …" feedback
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
    agentTxt = 'refund received: $' + (a.observed ? a.observed.wallet_credited : '?') +
      (r.settlement ? ' · bank-certified' : '');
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
    detail += '<div class="comp-note">' + (r.status === 'rolled_back'
      ? 'rolled back — compensation receipt double-signed' + (r.compensation.settlement ? ' · bank-certified' : '')
      : 'rollback attempted — the merchant signed it, the bank never moved') + '</div>';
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

// ---------- mobile experience pack ----------
// Phones get their own taste: a thumb-reach tab bar, a receipt stamp that slams
// across the screen on every signed transaction, pull-to-sync, and a docked
// mission-control bar on the agent page. Everything is injected here so pages
// stay clean; all motion respects prefers-reduced-motion.
const PacioliMobile = (function () {
  const mqMobile = matchMedia('(max-width: 640px)');
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} };
  const syncHandlers = [];
  const onSync = (fn) => { syncHandlers.push(fn); };

  // — bottom tab bar: mobile's own navigation. How-it-works and API stay reachable
  //   from the home page's numbered list and the footer on every page.
  (function buildTabBar() {
    const here = location.pathname.split('/').pop() || 'index.html';
    const ico = {
      home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
      demo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1.2 13H7.2L6 8z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg>',
      agent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="14" height="11" rx="2.5"/><path d="M12 8V4.5M9.5 4.5h5"/><circle cx="9.5" cy="13" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="13" r="1.1" fill="currentColor" stroke="none"/><path d="M9.5 16.5h5"/></svg>',
      ledger: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 9h6M9 12.5h6M9 16h4"/></svg>',
      verify: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z"/><path d="M9 12l2.2 2.2L15.5 9.7"/></svg>',
    };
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

  // — receipt stamp: the payoff moment. Fires on mobile only; desktop keeps the
  //   quiet toast + row animation.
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
      ? (ITEMS[p.item] || p.item || '') + ' × ' + (p.qty || '?') + ' · $' + (p.price || '?')
      : 'refund of ' + (p.order || '—') + ' · $' + (p.amount || '?');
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
    stampEl.classList.remove('out');
    stampEl.classList.add('open');
    buzz(ok ? 12 : [30, 60, 30]);
    clearTimeout(stampEl._h);
    stampEl._h = setTimeout(hideStamp, 2800);
  }
  function hideStamp() {
    if (!stampEl) return;
    clearTimeout(stampEl._h);
    stampEl.classList.add('out');
    setTimeout(() => { if (stampEl) { stampEl.classList.remove('open', 'out'); } }, 160);
  }

  // — pull-to-sync: drag down at the top of any page to refresh the ledger.
  //   Pages register their refresh via onSync(); pages without one say so honestly.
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

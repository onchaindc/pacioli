// Pacioli site — shared code used by every page.
// All protocol logic lives in /api; these helpers only fetch, render and explain.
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

// Fetch a fresh snapshot and render the public dispute banner (present on every page:
// a dispute is public evidence, so it follows you around the site until resolved).
async function loadState() {
  const s = await api('state');
  renderBanner(s);
  return s;
}

function renderBanner(state) {
  const b = $('#banner');
  if (!b) return;
  const d = [...state.receipts].reverse().find(r => r.status === 'disputed');
  if (!d) { b.hidden = true; return; }
  b.hidden = false;
  const f = (d.dispute && d.dispute[0]) || {};
  b.innerHTML =
    '<div class="container"><b>Public dispute on ' + esc(d.action_id) + '</b> — ' +
    esc(merchantName(d.site)) + ' reported ' + esc(fieldLabel(f.field || 'the outcome')) + ' as ' +
    '<b class="mono">' + esc(JSON.stringify(f.site === undefined ? '—' : f.site)) + '</b>, ' +
    'while the agent observed <b class="mono">' + esc(JSON.stringify(f.agent === undefined ? '—' : f.agent)) + '</b>. ' +
    'Both signatures are valid; the two stories disagree. See the <a href="ledger.html">ledger</a>.</div>';
}

function sigChip(ok) {
  return '<span class="sig ' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'signature valid' : 'SIGNATURE INVALID') + '</span>';
}

// Render the receipt table into a tbody. withActions adds Roll back / Request refund
// buttons for reconciled orders (the undo window and the refund flow).
function renderReceiptsInto(tbodySel, state, withActions) {
  const tb = $(tbodySel);
  if (!tb) return;
  tb.innerHTML = '';
  const list = [...state.receipts].reverse();
  const empty = $(tbodySel === '#receipts-body' ? '#ledger-empty' : '#' + tb.id + '-empty');
  if (empty) empty.hidden = list.length > 0;
  for (const r of list) {
    const tr = document.createElement('tr');
    tr.className = 'row-' + r.status;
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
    tr.innerHTML =
      '<td class="mono">' + esc(r.action_id) + '<br><span class="dim small">' + esc(r.action) + '</span></td>' +
      '<td>' + esc(merchantName(r.site)) + '</td>' +
      '<td class="small">' + paramsTxt + '</td>' +
      '<td class="small">' + esc(agentTxt) + '<br>' + sigChip(r.agent_sig_ok) + '</td>' +
      '<td class="small">' + esc(siteTxt) + '<br>' + sigChip(r.site_sig_ok) + '</td>' +
      '<td>' + status + detail + '</td>' +
      (withActions ? '<td class="actions-cell">' + btns + '</td>' : '');
    tb.appendChild(tr);
  }
  if (withActions) {
    tb.querySelectorAll('button').forEach(b => {
      b.onclick = () => rowAction(b.dataset.act, b.dataset.id);
    });
  }
}

async function rowAction(act, id) {
  const out = await api(act, { action_id: id });
  if (out.error) toast(out.error, 'err');
  else if (act === 'cancel') toast(id + ' rolled back — compensation receipt double-signed', 'ok');
  else toast('Refund requested — checking what actually landed in the wallet', 'ok');
  return out;
}

function renderScores(state, prevScores) {
  for (const k of ['honest', 'villain']) {
    const sc = state.scores[k];
    const el = $('#score-' + k);
    if (!el) continue;
    el.textContent = sc.score;
    if (prevScores) {
      el.classList.toggle('down', prevScores[k] !== null && sc.score < prevScores[k]);
      prevScores[k] = sc.score;
    }
    const counts = $('#counts-' + k);
    if (counts) counts.textContent = sc.total === 0
      ? 'No receipts yet'
      : sc.reconciled + ' reconciled · ' + sc.disputed + ' disputed · ' + sc.rolled_back + ' rolled back';
    const flag = $('#flag-' + k);
    if (flag) flag.hidden = !sc.flagged;
    const card = $('#card-' + k);
    if (card) card.classList.toggle('flagged', sc.flagged);
  }
}

function renderKeysInto(tbodySel, state) {
  const tb = $(tbodySel);
  if (!tb) return;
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

// Highlight the current page in the header nav.
(function setActiveNav() {
  const here = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.site-nav a').forEach(a => {
    const target = a.getAttribute('href');
    if (target === here || (here === 'index.html' && target === 'index.html')) a.classList.add('active');
  });
})();

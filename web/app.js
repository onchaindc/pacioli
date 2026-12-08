// Pacioli dashboard. Talks to the same REST API software agents use — see the API
// section of the page. All protocol logic lives in /api; this file only renders.
const $ = (s) => document.querySelector(s);
const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MERCHANTS = {
  honest:  { name: 'Meridian Supply', host: 'site://meridian-supply' },
  villain: { name: 'Cobalt Digital',  host: 'site://cobalt-digital' },
};
const ITEMS = { 'usb-c-cable': 'USB-C cable', 'monitor-stand': 'Monitor stand', 'webcam': 'Webcam' };
const FIELD_LABELS = {
  delivered_qty: 'delivered quantity',
  wallet_credited: 'wallet credit',
  wallet_debited: 'wallet debit',
  order_confirmed: 'order confirmation',
  refund_issued: 'refund issued',
  settled: 'settlement',
  action: 'action',
  params: 'order terms',
};

let state = null;
let prevScores = { honest: null, villain: null };
let pendingOrder = null;

async function api(route, body) {
  const opt = body !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined;
  const res = await fetch('/api/' + route, opt);
  return res.json();
}

function toast(msg, cls) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = cls || '';
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 4000);
}

async function refresh() {
  state = await api('state');
  render();
}

const merchantName = (short) => (MERCHANTS[short] || {}).name || short;
const fieldLabel = (f) => FIELD_LABELS[f] || String(f).replace(/_/g, ' ');

function render() {
  $('#wallet').textContent = '$' + state.wallet;
  for (const k of ['honest', 'villain']) {
    const sc = state.scores[k];
    const el = $('#score-' + k);
    el.textContent = sc.score;
    el.classList.toggle('down', prevScores[k] !== null && sc.score < prevScores[k]);
    $('#counts-' + k).textContent = sc.total === 0
      ? 'No receipts yet'
      : sc.reconciled + ' reconciled · ' + sc.disputed + ' disputed · ' + sc.rolled_back + ' rolled back';
    $('#flag-' + k).hidden = !sc.flagged;
    $('#card-' + k).classList.toggle('flagged', sc.flagged);
    prevScores[k] = sc.score;
  }
  $('#sim-villain').hidden = !state.flipped;
  $('#flip').textContent = state.flipped ? 'Restore honest behavior' : 'Simulate dishonest merchant';
  $('#fp-agent').textContent = state.keys.agent.id + ' · fp ' + state.keys.agent.fingerprint;
  $('#fp-honest').textContent = state.keys.honest.id + ' · fp ' + state.keys.honest.fingerprint;
  $('#fp-villain').textContent = state.keys.villain.id + ' · fp ' + state.keys.villain.fingerprint;
  renderBanner();
  renderLedger();
  renderKeys();
}

function renderBanner() {
  const b = $('#banner');
  const d = [...state.receipts].reverse().find(r => r.status === 'disputed');
  if (!d) { b.hidden = true; return; }
  b.hidden = false;
  const f = (d.dispute && d.dispute[0]) || {};
  b.innerHTML =
    '<div class="container"><b>Public dispute on ' + esc(d.action_id) + '</b> — ' +
    esc(merchantName(d.site)) + ' reported ' + esc(fieldLabel(f.field || 'the outcome')) + ' as ' +
    '<b class="mono">' + esc(JSON.stringify(f.site === undefined ? '—' : f.site)) + '</b>, ' +
    'while the agent observed <b class="mono">' + esc(JSON.stringify(f.agent === undefined ? '—' : f.agent)) + '</b>. ' +
    'Both signatures are valid; the two stories disagree. See the ledger below.</div>';
}

function sigChip(ok) {
  return '<span class="sig ' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'signature valid' : 'SIGNATURE INVALID') + '</span>';
}

function renderLedger() {
  const tb = $('#receipts-body');
  tb.innerHTML = '';
  const list = [...state.receipts].reverse();
  $('#ledger-empty').hidden = list.length > 0;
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
    if (r.action === 'order' && r.status === 'reconciled' && r.reversibility === 'compensable') {
      btns += '<button class="btn btn-outline" data-act="cancel" data-id="' + r.action_id + '">Roll back</button>';
    }
    if (r.action === 'order' && r.status === 'reconciled') {
      btns += '<button class="btn btn-outline" data-act="refund" data-id="' + r.action_id + '">Request refund</button>';
    }
    tr.innerHTML =
      '<td class="mono">' + esc(r.action_id) + '<br><span class="dim small">' + esc(r.action) + '</span></td>' +
      '<td>' + esc(merchantName(r.site)) + '</td>' +
      '<td class="small">' + paramsTxt + '</td>' +
      '<td class="small">' + esc(agentTxt) + '<br>' + sigChip(r.agent_sig_ok) + '</td>' +
      '<td class="small">' + esc(siteTxt) + '<br>' + sigChip(r.site_sig_ok) + '</td>' +
      '<td>' + status + detail + '</td>' +
      '<td class="actions-cell">' + btns + '</td>';
    tb.appendChild(tr);
  }
  tb.querySelectorAll('button').forEach(b => {
    b.onclick = () => rowAction(b.dataset.act, b.dataset.id);
  });
}

async function rowAction(act, id) {
  const out = await api(act, { action_id: id });
  if (out.error) toast(out.error, 'err');
  else if (act === 'cancel') toast(id + ' rolled back — compensation receipt double-signed', 'ok');
  else toast('Refund requested — verifying what actually landed in the wallet', 'ok');
  refresh();
}

function renderKeys() {
  const tb = $('#keys-body');
  tb.innerHTML = '';
  for (const k of Object.values(state.keys)) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + esc(k.id) + '</td>' +
      '<td>' + esc(k.role) + '</td>' +
      '<td>Ed25519</td>' +
      '<td>' + esc(k.fingerprint) + '</td>' +
      '<td class="dim">' + esc(k.public_key.slice(0, 24)) + '…</td>';
    tb.appendChild(tr);
  }
}

// ---------- console actions ----------
$('#buy').onclick = async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value });
  if (out.error) toast(out.error, 'err');
  else if (out.receipt.status === 'reconciled') toast(out.receipt.action_id + ' reconciled — both signatures agree', 'ok');
  else toast(out.receipt.action_id + ' disputed — the two signatures disagree', 'err');
  refresh();
};

$('#irrev').onclick = async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value, irreversible: true });
  if (out.refusal) {
    pendingOrder = { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value };
    $('#refusal-warning').textContent = out.warning;
    $('#refusal-preview').textContent = JSON.stringify(out.preview, null, 2);
    $('#refusal-overlay').hidden = false;
  } else if (out.error) {
    toast(out.error, 'err');
  }
  refresh();
};

$('#refusal-cancel').onclick = () => {
  $('#refusal-overlay').hidden = true;
  pendingOrder = null;
  toast('Cancelled — no order was placed', 'ok');
};

$('#refusal-proceed').onclick = async () => {
  $('#refusal-overlay').hidden = true;
  if (!pendingOrder) return; // no pending order — nothing to sign
  const out = await api('buy', { ...pendingOrder, irreversible: true, confirm: true });
  if (out.receipt) toast(out.receipt.action_id + ' signed — instant orders are permanent', 'ok');
  else toast(out.error || 'error', 'err');
  refresh();
};

$('#flip').onclick = async () => {
  const out = await api('flip', {});
  toast(out.message, out.flipped ? 'err' : 'ok');
  refresh();
};

$('#reset').onclick = async () => {
  await api('reset', {});
  prevScores = { honest: null, villain: null };
  toast('Ledger reset — new signing keys generated', 'ok');
  refresh();
};

refresh();
setInterval(refresh, 2500);

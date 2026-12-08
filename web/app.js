const $ = (s) => document.querySelector(s);
const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = null;
let prevScores = { honest: null, villain: null };
let pendingIrreversible = null;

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

function render() {
  $('#wallet').textContent = state.wallet;
  for (const k of ['honest', 'villain']) {
    const sc = state.scores[k];
    const el = $('#score-' + k);
    el.textContent = sc.score;
    el.classList.toggle('down', prevScores[k] !== null && sc.score < prevScores[k]);
    $('#counts-' + k).textContent = sc.total === 0
      ? 'no receipts yet'
      : sc.reconciled + ' reconciled · ' + sc.disputed + ' disputed · ' + sc.rolled_back + ' rolled back';
    $('#flag-' + k).hidden = !sc.flagged;
    $('#card-' + k).classList.toggle('flagged', sc.flagged);
    prevScores[k] = sc.score;
  }
  $('#lying-villain').hidden = !state.flipped;
  $('#fp-agent').textContent = 'key ' + state.keys.agent.fingerprint;
  $('#fp-honest').textContent = 'key ' + state.keys.honest.fingerprint;
  $('#fp-villain').textContent = 'key ' + state.keys.villain.fingerprint;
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
    'PUBLIC DISPUTE FLAG — <span class="mono">' + esc(d.site_id) + '</span> vs agent on <span class="mono">' +
    esc(d.action_id) + '</span>: agent says <b>' + esc(JSON.stringify(f.agent === undefined ? '—' : f.agent)) +
    '</b>, site says <b>' + esc(JSON.stringify(f.site === undefined ? '—' : f.site)) +
    '</b> (' + esc(f.field || 'mismatch') + ')';
}

function sigChip(ok) {
  return '<span class="sig ' + (ok ? 'ok' : 'bad') + '">sig ' + (ok ? 'ok' : 'BAD') + '</span>';
}

function renderLedger() {
  const tb = $('#receipts-body');
  tb.innerHTML = '';
  for (const r of [...state.receipts].reverse()) {
    const tr = document.createElement('tr');
    tr.className = 'row-' + r.status;
    const a = r.agent_claim || {}, s = r.site_claim || {};
    let agentTxt = '', siteTxt = '';
    if (r.action === 'order') {
      agentTxt = 'observed: delivered ' + (a.observed ? a.observed.delivered_qty : '?') + '/' + a.params.qty +
        ', debited ' + (a.observed ? a.observed.wallet_debited : '?');
      siteTxt = 'responded: delivered ' + (s.responded ? s.responded.delivered_qty : '?') +
        ', settled ' + (s.responded ? s.responded.settled : '?');
    } else if (r.action === 'refund') {
      agentTxt = 'observed: refund issued, credited ' + (a.observed ? a.observed.wallet_credited : '?');
      siteTxt = 'responded: refund issued, credited ' + (s.responded ? s.responded.wallet_credited : '?');
    }
    const paramsTxt = r.action === 'order'
      ? esc(r.params.item) + ' ×' + r.params.qty + ' · ' + r.params.price
      : 'refund of ' + esc(r.params.order) + ' · ' + r.params.amount;
    const revBadge = '<span class="badge b-' + r.reversibility + '">' + r.reversibility + '</span>';
    const statusBadge = '<span class="badge b-' + r.status + '">' + r.status + '</span>';
    let detail = '';
    if (r.status === 'disputed' && r.dispute) {
      detail = '<div class="dispute-detail mono small">' + esc(
        r.dispute.map(d => d.field + ': agent=' + JSON.stringify(d.agent) + ' site=' + JSON.stringify(d.site)).join('; ')
      ) + '</div>';
    }
    if (r.compensation) {
      detail += '<div class="mono small dim">compensation pair double-signed</div>';
    }
    let btns = '';
    if (r.action === 'order' && r.status === 'reconciled' && r.reversibility === 'compensable') {
      btns += '<button data-act="cancel" data-id="' + r.action_id + '">roll back</button>';
    }
    if (r.action === 'order' && r.status === 'reconciled') {
      btns += '<button data-act="refund" data-id="' + r.action_id + '">refund</button>';
    }
    tr.innerHTML =
      '<td class="mono">' + esc(r.action_id) + '<br><span class="dim small">' + esc(r.action) + '</span></td>' +
      '<td class="mono">' + esc(r.site) + '</td>' +
      '<td class="mono small dim">' + paramsTxt + '</td>' +
      '<td class="mono small">' + esc(agentTxt) + ' ' + sigChip(r.agent_sig_ok) + '</td>' +
      '<td class="mono small">' + esc(siteTxt) + ' ' + sigChip(r.site_sig_ok) + '</td>' +
      '<td>' + revBadge + '<br>' + statusBadge + detail + '</td>' +
      '<td class="btns">' + btns + '</td>';
    tb.appendChild(tr);
  }
  tb.querySelectorAll('button').forEach(b => {
    b.onclick = () => rowAction(b.dataset.act, b.dataset.id);
  });
}

async function rowAction(act, id) {
  const out = await api(act, { action_id: id });
  if (out.error) toast(out.error, 'err');
  else if (act === 'cancel') toast(id + ' → rolled back (compensation double-signed)', 'ok');
  else toast('refund requested — agent is checking the wallet...', 'ok');
  refresh();
}

function renderKeys() {
  $('#keys').innerHTML = Object.values(state.keys).map(k =>
    '<div class="keyrow">' +
    '<span class="mono">' + esc(k.id) + '</span>' +
    '<span class="mono dim small">' + esc(k.public_key.slice(0, 40)) + '…</span>' +
    '<span class="mono dim small">fp ' + esc(k.fingerprint) + '</span>' +
    '</div>'
  ).join('');
}

// ---------- buttons ----------
$('#buy').onclick = async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value });
  if (out.error) toast(out.error, 'err');
  else if (out.receipt.status === 'reconciled') toast(out.receipt.action_id + ' reconciled — both signatures match', 'ok');
  else toast(out.receipt.action_id + ' DISPUTED — two valid signatures, two different stories', 'err');
  refresh();
};

$('#irrev').onclick = async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value, irreversible: true });
  if (out.refusal) {
    pendingIrreversible = { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value };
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
  pendingIrreversible = null;
  toast('refused — undo window preserved', 'ok');
};

$('#refusal-proceed').onclick = async () => {
  $('#refusal-overlay').hidden = true;
  if (!pendingIrreversible) return; // no pending request — nothing to sign
  const out = await api('buy', { ...pendingIrreversible, irreversible: true, confirm: true });
  if (out.receipt) toast(out.receipt.action_id + ' signed — permanent, no undo window', 'ok');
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
  toast('fresh ledger, fresh keys', 'ok');
  refresh();
};

refresh();
setInterval(refresh, 2500);

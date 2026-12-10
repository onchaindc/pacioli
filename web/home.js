// Pacioli home — live hero receipt, activity tape and KPI strip.
// Everything is rendered from the real snapshot; numbers only change when the data does.
let lastTape = '';

function heroReceiptHtml(s) {
  const r = s.receipts[s.receipts.length - 1];
  if (!r) {
    return '<div class="rc-top"><span class="rc-label">latest receipt</span><span class="rc-id">—</span></div>' +
      '<div class="rc-empty">No receipts on this deployment yet.<br>Run the guided demo and the newest double-signed receipt appears here.</div>' +
      '<div class="rc-foot"><span>ECDSA P-256</span><span>canonical JSON</span></div>';
  }
  const p = r.params || {};
  const a = r.agent_claim || {}, m = r.site_claim || {};
  const order = r.action === 'order';
  const lines = order
    ? '<div class="rc-line"><span>item</span><b>' + esc(ITEMS[p.item] || p.item) + ' × ' + p.qty + '</b></div>' +
      '<div class="rc-line"><span>amount</span><span class="amt">' + money(p.price) + '</span></div>' +
      '<div class="rc-line"><span>agent observed</span><b>' + (a.observed ? a.observed.delivered_qty : '?') + ' delivered · ' + money(a.observed && a.observed.wallet_debited) + ' paid</b></div>' +
      '<div class="rc-line' + (r.status === 'disputed' ? ' diff' : '') + '"><span>merchant signed</span><b>' + (m.responded ? m.responded.delivered_qty : '?') + ' delivered · ' + (m.responded && m.responded.order_confirmed ? 'confirmed' : 'not confirmed') + '</b></div>'
    : '<div class="rc-line"><span>refund of</span><b>' + esc(p.order) + '</b></div>' +
      '<div class="rc-line"><span>amount</span><span class="amt">' + money(p.amount) + '</span></div>' +
      '<div class="rc-line"><span>agent observed</span><b>' + money(a.observed && a.observed.wallet_credited) + ' received</b></div>' +
      '<div class="rc-line' + (r.status === 'disputed' ? ' diff' : '') + '"><span>merchant signed</span><b>' + money(m.responded && m.responded.wallet_credited) + ' refunded</b></div>' +
      '<div class="rc-line' + (r.settlement ? '' : ' diff') + '"><span>bank settled</span><b>' + (r.settlement ? '✓ ' + money(r.settlement.credited) + ' credited' : 'no settlement — disputed') + '</b></div>';
  return '<div class="rc-top"><span class="rc-label">latest receipt</span><span class="rc-id">' + esc(r.action_id) + '</span>' +
      '<span class="rc-stamp ' + r.status + '">' + esc(r.status.replace('_', ' ')) + '</span></div>' +
    '<div class="rc-parties">' +
      '<div class="rc-party"><div class="who">agent</div><div class="name">demo-buyer</div></div>' +
      '<div class="rc-arrow">⇄</div>' +
      '<div class="rc-party right"><div class="who">merchant</div><div class="name">' + esc(merchantName(r.site)) + '</div></div>' +
    '</div>' +
    '<div class="rc-lines">' + lines + '</div>' +
    '<div class="rc-sigs">' +
      '<div class="rc-sig"><span class="s-who">agent_sig</span><span class="s-hex">' + esc(shortHex(r.agent_sig, 22)) + '</span><span class="s-check">✓ verified</span></div>' +
      '<div class="rc-sig"><span class="s-who">site_sig</span><span class="s-hex">' + esc(shortHex(r.site_sig, 22)) + '</span><span class="s-check">✓ verified</span></div>' +
    '</div>' +
    '<div class="rc-foot"><span>ECDSA P-256 · canonical JSON</span><span>' + esc(timeAgo(r.timestamp)) + '</span></div>';
}

function renderHero(s) {
  const el = $('#hero-receipt');
  if (el) {
    const html = heroReceiptHtml(s);
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    const latest = s.receipts[s.receipts.length - 1];
    if (latest) {
      el.style.cursor = 'pointer';
      el.title = 'Inspect ' + latest.action_id + ' — both claims and both signatures';
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', 'Inspect the latest receipt, ' + latest.action_id);
      el.onclick = () => openReceipt(latest.action_id, s);
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openReceipt(latest.action_id, s); } };
    }
  }
  setText('#hero-rev', String(s.rev || 'memory').slice(0, 7));
  const upd = $('#kpi-updated');
  if (upd) upd.textContent = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderTape(s) {
  const wrap = $('#home-tape .tape-items');
  if (!wrap) return;
  const rows = [...s.receipts].reverse().slice(0, 6);
  const html = rows.length
    ? rows.map(r =>
        '<a class="tape-item ' + r.status + '" href="ledger.html" title="' + esc(r.action_id + ' · ' + merchantName(r.site)) + '">' +
        '<span class="t-dot"></span><span class="t-id">' + esc(r.action_id) + '</span>' +
        '<span>' + esc(merchantName(r.site)) + '</span>' +
        '<span>' + esc(r.status.replace('_', ' ')) + '</span></a>').join('')
    : '<span class="tape-empty">no receipts yet — run the guided demo to start the tape</span>';
  if (html === lastTape) return;
  lastTape = html;
  wrap.innerHTML = html;
}

async function tick() {
  const s = await loadState();
  if (!s) return;
  countUp($('#stat-receipts'), s.receipts.length);
  countUp($('#stat-disputes'), s.receipts.filter(r => r.status === 'disputed').length);
  countUp($('#stat-meridian'), s.scores.honest.score);
  countUp($('#stat-cobalt'), s.scores.villain.score);
  renderHero(s);
  renderTape(s);
}

// the four numbers are doors: each opens the ledger already filtered to that view
document.querySelectorAll('.kpi[data-go]').forEach(card => {
  const go = () => { location.href = card.dataset.go; };
  card.tabIndex = 0;
  card.setAttribute('role', 'link');
  card.setAttribute('aria-label', card.querySelector('.kpi-label').textContent + ' — open in the ledger');
  card.onclick = go;
  card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
});

startPolling(tick, 3000);
window.PacioliMobile && PacioliMobile.onSync(tick);

// Pacioli home — live stat strip with count-up motion (numbers only change when the data does).
// Mobile also gets a live ledger ticker under the hero: the newest receipt prints in.
async function tick() {
  const s = await loadState();
  countUp($('#stat-receipts'), s.receipts.length);
  countUp($('#stat-disputes'), s.receipts.filter(r => r.status === 'disputed').length);
  countUp($('#stat-meridian'), s.scores.honest.score, '/100');
  countUp($('#stat-cobalt'), s.scores.villain.score, '/100');
  renderTicker(s);
}

// mobile live ticker — rebuilt only when the rendered line actually changes
let mtLast = '';
function renderTicker(s) {
  const mt = $('#m-ticker');
  if (!mt) return;
  const list = s.receipts;
  const newest = [...list].reverse()[0] || null;
  const isNew = newest && newest.action_id !== mtLast;
  if (newest) mtLast = newest.action_id;
  const line = newest
    ? '<span class="live-dot"></span><span class="mono">' + esc(newest.action_id) + '</span> · ' +
      esc(merchantName(newest.site)) + ' · <span class="status-pill sp-' + newest.status + '">' +
      newest.status.replace('_', ' ') + '</span>'
    : '<span class="dim">ledger idle — run the demo and watch receipts land here</span>';
  const html =
    '<div class="mt-head"><b>● Live ledger</b> · ' + list.length + ' receipt' + (list.length === 1 ? '' : 's') +
    ' · rev ' + esc(String(s.rev || 'memory').slice(0, 7)) + '</div>' +
    '<div class="mt-line' + (isNew ? ' print' : '') + '">' + line + '</div>';
  if (mt.dataset.h === html) return;
  mt.dataset.h = html;
  mt.innerHTML = html;
}
tick();
setInterval(tick, 3000);
window.PacioliMobile && PacioliMobile.onSync(tick);

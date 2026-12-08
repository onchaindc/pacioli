// Pacioli ledger — live scores, filters, receipts and published keys.
// All renders are change-only (see site.js) — the poll never flickers.
let state = null;
let prevScores = { honest: null, villain: null };
let statusFilter = 'all';
let siteFilter = 'all';

function setFilters() {
  document.querySelectorAll('#status-chips .chip').forEach(c => c.classList.toggle('active', c.dataset.status === statusFilter));
  document.querySelectorAll('#site-chips .chip').forEach(c => c.classList.toggle('active', c.dataset.site === siteFilter));
}

function applyFilters() {
  const q = ($('#ledger-search').value || '').trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll('#receipts-body .rrow').forEach(row => {
    const ok = (statusFilter === 'all' || row.dataset.status === statusFilter) &&
      (siteFilter === 'all' || row.dataset.site === siteFilter) &&
      (!q || (row.dataset.text || '').includes(q));
    row.hidden = !ok;
    if (ok) shown++;
  });
  const total = state ? state.receipts.length : 0;
  setText('#filter-count', shown + ' of ' + total);
  const noMatch = $('#ledger-no-match');
  if (noMatch) noMatch.hidden = !(total > 0 && shown === 0);
}

function renderCounts(s) {
  const count = (st) => s.receipts.filter(r => r.status === st).length;
  setText('#n-all', s.receipts.length);
  setText('#n-reconciled', count('reconciled'));
  setText('#n-disputed', count('disputed'));
  setText('#n-rolled_back', count('rolled_back'));
}

async function refresh() {
  const s = await loadState();
  if (!s) return;
  state = s;
  renderScores(state, prevScores); // wallet, scores, counts, dispute flags
  renderCounts(state);
  const sim = $('#sim-villain');
  if (sim && sim.hidden === state.flipped) sim.hidden = !state.flipped;
  setText('#fp-agent', state.keys.agent.id + ' · fp ' + state.keys.agent.fingerprint);
  setText('#fp-honest', state.keys.honest.id + ' · fp ' + state.keys.honest.fingerprint);
  setText('#fp-villain', state.keys.villain.id + ' · fp ' + state.keys.villain.fingerprint);
  if (state.keys.bank) setText('#fp-bank', state.keys.bank.id + ' · fp ' + state.keys.bank.fingerprint);
  renderReceiptsInto('#receipts-body', state, true);
  renderKeysInto('#keys-body', state);
  applyFilters();
}

// filter wiring
document.querySelectorAll('#status-chips .chip').forEach(c => {
  c.onclick = () => { statusFilter = c.dataset.status; setFilters(); applyFilters(); };
});
document.querySelectorAll('#site-chips .chip').forEach(c => {
  c.onclick = () => { siteFilter = c.dataset.site; setFilters(); applyFilters(); };
});
setFilters();
$('#ledger-search').addEventListener('input', applyFilters);
$('#clear-filters').onclick = () => {
  statusFilter = 'all'; siteFilter = 'all'; $('#ledger-search').value = '';
  setFilters(); applyFilters();
};

startPolling(refresh, 2500);
document.addEventListener('pacioli:refresh', refresh);
window.PacioliMobile && PacioliMobile.onSync(refresh);

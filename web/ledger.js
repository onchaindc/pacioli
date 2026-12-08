// Pacioli ledger — live scores, receipts and published keys.
// All renders are change-only (see site.js) — the poll never flickers.
let state = null;
let prevScores = { honest: null, villain: null };

async function refresh() {
  state = await loadState();
  renderScores(state, prevScores); // wallet, scores, counts, dispute flags
  const sim = $('#sim-villain');
  if (sim && sim.hidden === state.flipped) sim.hidden = !state.flipped;
  setText('#fp-agent', state.keys.agent.id + ' · fp ' + state.keys.agent.fingerprint);
  setText('#fp-honest', state.keys.honest.id + ' · fp ' + state.keys.honest.fingerprint);
  setText('#fp-villain', state.keys.villain.id + ' · fp ' + state.keys.villain.fingerprint);
  renderReceiptsInto('#receipts-body', state, true);
  renderKeysInto('#keys-body', state);
}
refresh();
setInterval(refresh, 2500);
window.PacioliMobile && PacioliMobile.onSync(refresh);

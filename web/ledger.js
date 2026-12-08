// Pacioli ledger — live scores, receipts and published keys.
let state = null;
let prevScores = { honest: null, villain: null };

async function refresh() {
  state = await loadState();
  $('#wallet').textContent = '$' + state.wallet;
  renderScores(state, prevScores);
  $('#sim-villain').hidden = !state.flipped;
  $('#fp-agent').textContent = state.keys.agent.id + ' · fp ' + state.keys.agent.fingerprint;
  $('#fp-honest').textContent = state.keys.honest.id + ' · fp ' + state.keys.honest.fingerprint;
  $('#fp-villain').textContent = state.keys.villain.id + ' · fp ' + state.keys.villain.fingerprint;
  renderReceiptsInto('#receipts-body', state, true);
  renderKeysInto('#keys-body', state);
}
refresh();
setInterval(refresh, 2500);

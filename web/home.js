// Pacioli home — live stat strip.
loadState().then(state => {
  const disputes = state.receipts.filter(r => r.status === 'disputed').length;
  $('#stat-receipts').textContent = state.receipts.length;
  $('#stat-disputes').textContent = disputes;
  $('#stat-meridian').textContent = state.scores.honest.score + '/100';
  $('#stat-cobalt').textContent = state.scores.villain.score + '/100';
});
setInterval(async () => {
  const state = await loadState();
  $('#stat-receipts').textContent = state.receipts.length;
  $('#stat-disputes').textContent = state.receipts.filter(r => r.status === 'disputed').length;
  $('#stat-meridian').textContent = state.scores.honest.score + '/100';
  $('#stat-cobalt').textContent = state.scores.villain.score + '/100';
}, 3000);

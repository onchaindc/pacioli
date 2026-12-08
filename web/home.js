// Pacioli home — live stat strip with count-up motion (numbers only change when the data does).
async function tick() {
  const s = await loadState();
  countUp($('#stat-receipts'), s.receipts.length);
  countUp($('#stat-disputes'), s.receipts.filter(r => r.status === 'disputed').length);
  countUp($('#stat-meridian'), s.scores.honest.score, '/100');
  countUp($('#stat-cobalt'), s.scores.villain.score, '/100');
}
tick();
setInterval(tick, 3000);

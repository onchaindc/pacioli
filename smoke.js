// End-to-end smoke test — run against any live PACIOLI instance.
//   node smoke.js                                 (http://localhost:3000)
//   node smoke.js https://your-app.vercel.app     (after deploying)
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const api = async (route, body) => {
  const res = await fetch(base + '/api/' + route,
    body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  return res.json();
};

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name);
  if (!cond) { fails++; if (extra !== undefined) console.log('        got: ' + JSON.stringify(extra)); }
}

(async () => {
  await api('reset', {});

  let r = await api('buy', { site: 'honest', item: 'usb-c-cable', qty: 2 });
  const honestOrder = r.receipt && r.receipt.action_id;
  check('1  honest order reconciles', r.receipt && r.receipt.status === 'reconciled', r);

  r = await api('buy', { site: 'villain', item: 'monitor-stand', qty: 1 });
  const villainOrder = r.receipt && r.receipt.action_id;
  check('2  villain (honest phase) reconciles', r.receipt && r.receipt.status === 'reconciled', r);

  r = await api('buy', { site: 'honest', item: 'webcam', qty: 1, irreversible: true });
  check('3  irreversible attempt triggers pre-flight refusal', r.refusal === true, r);

  r = await api('buy', { site: 'honest', item: 'webcam', qty: 1, irreversible: true, confirm: true });
  check('4  confirmed irreversible receipt is signed permanent', r.receipt && r.receipt.reversibility === 'irreversible' && r.receipt.status === 'reconciled', r);

  r = await api('flip', {});
  check('5  villain flip engaged', r.flipped === true, r);

  r = await api('buy', { site: 'villain', item: 'usb-c-cable', qty: 1 });
  check('6  post-flip order DISPUTED (delivered_qty mismatch)', r.receipt && r.receipt.status === 'disputed' && r.receipt.dispute && r.receipt.dispute[0].field === 'delivered_qty', r);

  r = await api('refund', { action_id: villainOrder });
  check('7  post-flip refund DISPUTED (wallet_credited mismatch)', r.receipt && r.receipt.status === 'disputed' && r.receipt.dispute && r.receipt.dispute[0].field === 'wallet_credited', r);

  r = await api('cancel', { action_id: honestOrder });
  check('8  compensable order rolls back (double-signed compensation)', r.receipt && r.receipt.status === 'rolled_back' && r.receipt.compensation && r.receipt.compensation.agent_sig && r.receipt.compensation.site_sig, r);

  r = await api('cancel', { action_id: villainOrder });
  check('9  refund then rollback is rejected (no double compensation)', r.error && /already refunded/.test(r.error), r);

  r = await api('refund', { action_id: villainOrder });
  check('10 duplicate refund is rejected (no minted money)', r.error && /already compensated/.test(r.error), r);

  const st = await api('state');
  check('11 wallet ends at 55 (100 -18 -24 -12 -9 +0 +18)', st.wallet === 55, st.wallet);
  check('12 honest score 100, villain score 33', st.scores.honest.score === 100 && st.scores.villain.score === 33, st.scores);
  check('13 villain publicly flagged, honest not flagged', st.scores.villain.flagged === true && st.scores.honest.flagged === false, st.scores);
  check('14 every receipt double-verifies against public keys', st.receipts.every(x => x.agent_sig_ok && x.site_sig_ok),
    st.receipts.map(x => [x.action_id, x.agent_sig_ok, x.site_sig_ok]));
  const rolled = st.receipts.find(x => x.status === 'rolled_back');
  check('15 compensation signatures verify too', rolled && rolled.compensation && rolled.compensation.agent_sig_ok && rolled.compensation.site_sig_ok,
    rolled && rolled.compensation);

  console.log(fails === 0 ? '\nALL CHECKS PASSED' : '\n' + fails + ' CHECK(S) FAILED');
  process.exit(fails === 0 ? 0 : 1);
})().catch(e => { console.error('smoke error:', e.message); process.exit(1); });

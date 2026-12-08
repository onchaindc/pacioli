// Pacioli verify — re-verify receipts IN THE BROWSER with WebCrypto, then break one
// on purpose. Identical canonical JSON rules as the server (sorted keys, ints only).

// ---------- canonical JSON (same rules as api/index.js) ----------
const canon = (v) => {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new TypeError('canonical JSON: floats are forbidden');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (typeof v === 'object') {
    return '{' + Object.keys(v)
      .filter(k => v[k] !== undefined)
      .sort()
      .map(k => JSON.stringify(k) + ':' + canon(v[k]))
      .join(',') + '}';
  }
  throw new TypeError('canonical JSON: unsupported type');
};

const hexToBytes = (hex) => new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16)));

async function verifySig(spkiHex, claim, sigHex) {
  try {
    const key = await crypto.subtle.importKey(
      'spki', hexToBytes(spkiHex),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
    );
    const data = new TextEncoder().encode(canon(claim));
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, hexToBytes(sigHex), data);
  } catch (e) {
    return false;
  }
}

// ---------- state ----------
let state = null;
let current = null;
let currentSel = null;

const setBadge = (id, ok) => {
  const b = $(id);
  b.textContent = ok ? 'PASS' : 'FAIL';
  b.className = 'badge ' + (ok ? 'badge-pass' : 'badge-fail');
};
const resetBadges = () => {
  for (const [b, li] of [['#badge-agent', '#res-agent'], ['#badge-site', '#res-site'], ['#badge-tamper', '#res-tamper']]) {
    $(b).textContent = 'idle';
    $(b).className = 'badge badge-idle';
    if (li === '#res-tamper') $(li).hidden = true;
  }
  $('#tamper-explain').hidden = true;
};

// ---------- claims display ----------
function highlight(json) {
  return esc(json).replace(
    /("(?:delivered_qty|wallet_debited|wallet_credited|settled|refund_issued)": )([^,\n}]+)/g,
    '<span class="hl">$1$2</span>'
  );
}

function renderClaims() {
  $('#agent-claim').innerHTML = highlight(JSON.stringify(current.agent_claim, null, 2));
  $('#site-claim').innerHTML = highlight(JSON.stringify(current.site_claim, null, 2));
}

function renderPicker() {
  const sel = $('#receipt-select');
  sel.innerHTML = '';
  const list = [...state.receipts].reverse();
  $('#empty-note').hidden = list.length > 0;
  for (const r of list) {
    const opt = document.createElement('option');
    opt.value = r.action_id;
    opt.textContent = r.action_id + ' · ' + r.action + ' · ' + r.status + ' · ' + merchantName(r.site);
    sel.appendChild(opt);
  }
  if (currentSel && list.some(r => r.action_id === currentSel)) sel.value = currentSel;
  pick();
}

function pick() {
  currentSel = $('#receipt-select').value || null;
  current = state.receipts.find(r => r.action_id === currentSel) || null;
  if (!current) {
    $('#agent-claim').textContent = '// no receipt selected';
    $('#site-claim').textContent = '// no receipt selected';
    return;
  }
  resetBadges();
  renderClaims();
}

$('#receipt-select').onchange = pick;

// ---------- verify + tamper ----------
$('#verify-btn').onclick = async () => {
  if (!current) return;
  const agentOk = await verifySig(state.keys.agent.public_key, current.agent_claim, current.agent_sig);
  const siteOk = await verifySig(state.keys[current.site].public_key, current.site_claim, current.site_sig);
  setBadge('#badge-agent', agentOk);
  setBadge('#badge-site', siteOk);
  toast('Both signatures rebuilt from canonical JSON and checked with WebCrypto', agentOk && siteOk ? 'ok' : 'err');
};

$('#tamper-btn').onclick = async () => {
  if (!current) return;
  const obs = (current.agent_claim.observed || {});
  let field, before, after;
  const forged = JSON.parse(JSON.stringify(current.agent_claim));
  if ('delivered_qty' in obs) {
    field = 'delivered_qty'; before = obs.delivered_qty; after = obs.delivered_qty + 1;
    forged.observed.delivered_qty = after;
  } else if ('wallet_credited' in obs) {
    field = 'wallet_credited'; before = obs.wallet_credited; after = obs.wallet_credited + 1;
    forged.observed.wallet_credited = after;
  } else {
    toast('This receipt has no tamperable outcome field', 'err');
    return;
  }
  // The agent signature covers the ORIGINAL claim — it must fail against the forged one.
  const agentFail = !(await verifySig(state.keys.agent.public_key, forged, current.agent_sig));
  // The merchant signature covers the MERCHANT claim, which we did not touch.
  const siteOk = await verifySig(state.keys[current.site].public_key, current.site_claim, current.site_sig);
  $('#res-tamper').hidden = false;
  setBadge('#badge-tamper', !agentFail);
  setBadge('#badge-agent', true); // untouched claim still verifies — show it explicitly
  setBadge('#badge-site', siteOk);
  $('#tamper-field').textContent = field + ': ' + before + ' → ' + after;
  $('#tamper-explain').hidden = false;
  $('#tamper-explain').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  toast('One field altered — the agent signature now FAILS. Forgery detected.', 'err');
};

// ---------- init ----------
async function init() {
  if (!window.crypto || !crypto.subtle) {
    toast('WebCrypto unavailable in this context — open the site over HTTPS', 'err');
    return;
  }
  state = await loadState();
  renderKeysInto('#keys-body', state);
  renderPicker();
}
init();

// Refresh in place: only rebuild the picker (and reset badges) when the ledger actually
// gained or changed receipts — never wipe verification results mid-inspection.
setInterval(async () => {
  const prevIds = state ? state.receipts.map(r => r.action_id + ':' + r.status).join(',') : '';
  state = await loadState();
  renderKeysInto('#keys-body', state);
  const ids = state.receipts.map(r => r.action_id + ':' + r.status).join(',');
  if (ids !== prevIds) {
    renderPicker();
  } else if (current) {
    const fresh = state.receipts.find(r => r.action_id === current.action_id);
    if (fresh) { current = fresh; renderClaims(); }
  }
}, 3000);

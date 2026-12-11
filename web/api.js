// Pacioli API page — live base URL, endpoint presets and a real request playground.

const BASE = location.origin;
document.querySelectorAll('.js-base').forEach(el => { el.textContent = BASE; });

let pgState = null;
let currentEp = 'buy';
let lastRaw = '';

async function loadForPresets() {
  pgState = await loadState();
  const lastOrder = pgState && [...pgState.receipts].reverse().find(r => r.action === 'order' && r.status === 'reconciled');
  if (lastOrder) pgState._lastOrder = lastOrder.action_id;
  if (currentEp === 'refund' || currentEp === 'cancel') setEndpoint(currentEp, false);
}

function presetBody(ep) {
  const id = (pgState && pgState._lastOrder) || 'act_0001';
  switch (ep) {
    case 'buy': return { site: 'honest', item: 'monitor-stand', qty: 1 };
    case 'refund': return { action_id: id };
    case 'cancel': return { action_id: id };
    case 'flip': return {};
    case 'reset': return {};
    case 'topup': return { tx: '0x0b8645b1fd6db9852feb9f2a92d64b106e20b95b7d0459db92469d7dfe52d593' };
    default: return null;
  }
}

function setEndpoint(ep, resetText = true) {
  currentEp = ep;
  $('#pg-endpoint').value = ep;
  const body = presetBody(ep);
  const ta = $('#pg-body');
  if (body === null) {
    ta.value = '— no request body for GET —';
    ta.disabled = true;
  } else {
    ta.disabled = false;
    if (resetText) ta.value = JSON.stringify(body, null, 2);
  }
  $('#pg-response').textContent = '// ready — press “Send request”';
  $('#pg-meta').textContent = 'ready';
  $('#pg-meta').className = 'pg-meta';
  $('#pg-warning').hidden = ep !== 'reset';
  const last = $('#pg-last');
  if (last) last.hidden = !(ep === 'refund' || ep === 'cancel');
}

function curlFor(ep, bodyText) {
  const base = location.origin + '/api/' + ep;
  if (ep === 'state') return 'curl -s ' + base;
  return 'curl -s -X POST ' + base + " \\\n  -H 'Content-Type: application/json' \\\n  -d '" + bodyText.replace(/\n/g, '') + "'";
}

async function sendRequest() {
  const ep = currentEp;
  const method = ep === 'state' ? 'GET' : 'POST';
  let body;
  if (method === 'POST') {
    const raw = $('#pg-body').value;
    try { body = JSON.parse(raw); }
    catch (e) { toast('Request body is not valid JSON', 'err'); $('#pg-meta').textContent = 'invalid JSON'; $('#pg-meta').className = 'pg-meta err'; return; }
    if (ep === 'reset' && !confirm('Reset the public ledger for everyone? This clears every receipt.')) return;
  }
  const btn = $('#pg-send');
  btn.disabled = true;
  $('#pg-meta').textContent = 'sending…';
  $('#pg-meta').className = 'pg-meta';
  $('#pg-response').textContent = '// waiting for the ledger…';
  const started = performance.now();
  try {
    const res = await fetch('/api/' + ep, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const ms = Math.round(performance.now() - started);
    const text = await res.text();
    lastRaw = text;
    let data;
    try { data = JSON.parse(text); } catch (e) { data = text; }
    $('#pg-response').innerHTML = typeof data === 'object' ? jsonHtml(data) : esc(String(data));
    const size = text.length > 1024 ? (text.length / 1024).toFixed(1) + ' KB' : text.length + ' B';
    $('#pg-meta').textContent = res.status + ' ' + (res.statusText || '') + ' · ' + ms + ' ms · ' + size;
    $('#pg-meta').className = 'pg-meta ' + (res.ok ? 'ok' : 'err');
    if (res.ok && method === 'POST') {
      if (data && typeof data === 'object' && data.error) {
        $('#pg-meta').className = 'pg-meta err';
        toast(data.error, 'err');
        return;
      }
      toast('Request succeeded — the public ledger changed', 'ok');
      await loadState();
      document.dispatchEvent(new CustomEvent('pacioli:refresh'));
      if (ep === 'refund' || ep === 'cancel') setEndpoint(ep, false);
    } else if (!res.ok) {
      toast((data && data.error) || 'Request failed', 'err');
    }
  } catch (e) {
    $('#pg-meta').textContent = 'network error';
    $('#pg-meta').className = 'pg-meta err';
    $('#pg-response').textContent = '// could not reach the API';
  } finally {
    btn.disabled = false;
  }
}

$('#pg-endpoint').onchange = () => setEndpoint($('#pg-endpoint').value);
$('#pg-send').onclick = sendRequest;
$('#pg-copy').onclick = async () => {
  if (!lastRaw) { toast('Send a request first — then copy the exact response', 'err'); return; }
  const ok = await copyText(lastRaw);
  toast(ok ? 'Raw response copied' : 'Copy failed', ok ? 'ok' : 'err');
};
$('#pg-last').onclick = () => {
  const s = pgState;
  const latest = s && [...s.receipts].reverse().find(r => r.action === 'order' && r.status === 'reconciled');
  if (!latest) { toast('No reconciled order yet — place one on the demo page', 'err'); return; }
  const body = { action_id: latest.action_id };
  $('#pg-body').value = JSON.stringify(body, null, 2);
  $('#pg-body').focus();
  toast('Newest reconciled order: ' + latest.action_id, 'ok');
};
$('#pg-curl').onclick = async () => {
  const text = curlFor(currentEp, currentEp === 'state' ? '' : $('#pg-body').value);
  const ok = await copyText(text);
  toast(ok ? 'curl command copied' : 'Copy failed', ok ? 'ok' : 'err');
};

document.querySelectorAll('[data-curl]').forEach(b => {
  b.addEventListener('click', async () => {
    const key = b.dataset.curl;
    const map = {
      state: curlFor('state', ''),
      buy: curlFor('buy', '{"site":"honest","item":"monitor-stand","qty":1}'),
      irreversible: curlFor('buy', '{"site":"honest","item":"webcam","qty":1,"irreversible":true,"confirm":true}'),
    };
    const ok = await copyText(map[key] || '');
    const old = b.textContent;
    b.textContent = ok ? 'copied' : 'failed';
    setTimeout(() => { b.textContent = old; }, 1400);
  });
});

document.querySelectorAll('.endpoint-row').forEach(row => {
  row.onclick = () => {
    setEndpoint(row.dataset.ep);
    $('#playground').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#pg-body').focus();
  };
});

setEndpoint('buy');
loadForPresets();

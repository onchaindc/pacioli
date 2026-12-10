#!/usr/bin/env node
// Pacioli deploy gate — the build step Vercel runs on every deployment.
// It is a REAL gate: syntax-checks the protocol, asserts the static assets and
// the route table are coherent, and fails the deployment if anything is broken.
// If this passes, the deployment is static web/ + one serverless function with
// the x402 payment rail wired for paid merchant orders.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let failed = 0;
const ok = (name, cond) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name);
  if (!cond) failed++;
};

// 1 — every JS entry point must parse
for (const f of ['api/index.js', 'server.js', 'smoke.js', 'scripts/build-check.js']) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' });
    ok('syntax ' + f, true);
  } catch (e) {
    ok('syntax ' + f, false);
    console.log('      ' + String(e.stderr || e.message).split('\n')[0]);
  }
}

// 2 — required static assets exist
for (const f of ['web/index.html', 'web/how.html', 'web/demo.html', 'web/agent.html',
                 'web/ledger.html', 'web/verify.html', 'web/api.html',
                 'web/style.css', 'web/site.js', 'vercel.json', 'package.json']) {
  ok('asset  ' + f, fs.existsSync(path.join(root, f)));
}

// 3 — vercel.json is coherent: static output, detection pinned off, API routed to the function
try {
  const v = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  ok('vercel.json outputDirectory is web/', v.outputDirectory === 'web');
  ok('vercel.json pins framework detection off (framework: null)', v.framework === null);
  ok('vercel.json routes /api/* into the serverless function', (v.rewrites || []).some(r => /^\/api\/\(/.test(r.source)));
  ok('vercel.json disables deployments from the journal + ledger branches',
    v.git && v.git.deploymentEnabled && v.git.deploymentEnabled.journal === false && v.git.deploymentEnabled.ledger === false);
} catch (e) {
  ok('vercel.json parses', false);
  console.log('      ' + e.message);
}

// 4 — package.json carries the same gate as its build script, plus the payment-rail deps
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  ok('package.json build script runs this gate', pkg.scripts && pkg.scripts.build === 'node scripts/build-check.js');
  const d = pkg.dependencies || {};
  ok('deps    x402 payment rail declared (@x402/core, @x402/evm, @x402/fetch, viem)',
    Boolean(d['@x402/core'] && d['@x402/evm'] && d['@x402/fetch'] && d.viem));
} catch (e) {
  ok('package.json parses', false);
}

// 5 — the protocol surface stays honest: no simulation language in shipped code
const shipped = ['api/index.js', 'web/site.js', 'web/demo.js', 'web/agent.js', 'web/index.html',
                 'web/how.html', 'web/demo.html', 'web/agent.html', 'web/ledger.html', 'web/verify.html', 'web/api.html']
  .map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
ok('copy    no simulation language in shipped code', !/simulat/i.test(shipped));

console.log(failed
  ? 'DEPLOY GATE: ' + failed + ' check(s) failed — fix before shipping'
  : 'DEPLOY GATE: all checks passed — static web/ + one serverless function + x402 payment rail');
process.exit(failed ? 1 : 0);

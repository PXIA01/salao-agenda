'use strict';
// Redirects Netlify: /agendar/* e /cartao-padrao.png forçados no
// netlify.toml (prévia cartão não pode ser sombreada por arquivo
// estático/SPA) e public/_redirects espelhando as regras, com o
// fallback SPA sem força para não sombrear /app.js e /styles.css.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('netlify.toml: force=true em /agendar/* e /cartao-padrao.png', () => {
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  const blocks = toml.split('[[redirects]]').slice(1);
  const byFrom = {};
  for (const block of blocks) {
    const from = (block.match(/from\s*=\s*"([^"]+)"/) || [])[1];
    if (from) byFrom[from] = block;
  }
  for (const from of ['/api/*', '/agendar/*', '/cartao-padrao.png', '/*']) {
    assert.ok(byFrom[from], `netlify.toml sem redirect ${from}`);
    assert.match(byFrom[from], /status\s*=\s*200/, `${from} sem status 200`);
  }
  for (const from of ['/agendar/*', '/cartao-padrao.png']) {
    assert.match(byFrom[from], /force\s*=\s*true/, `${from} sem force = true`);
  }
  assert.match(byFrom['/agendar/*'], /to\s*=\s*"\/\.netlify\/functions\/api\/agendar\/:splat"/);
  assert.match(byFrom['/cartao-padrao.png'], /to\s*=\s*"\/\.netlify\/functions\/api\/cartao-padrao\.png"/);
});

test('public/_redirects: regras conforme netlify.toml, fallback SPA sem força', () => {
  const lines = fs.readFileSync(path.join(root, 'public/_redirects'), 'utf8')
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(lines, [
    '/api/* /.netlify/functions/api/:splat 200!',
    '/agendar/* /.netlify/functions/api/agendar/:splat 200!',
    '/cartao-padrao.png /.netlify/functions/api/cartao-padrao.png 200!',
    '/* /index.html 200',
  ]);
});

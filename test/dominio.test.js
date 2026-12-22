'use strict';
// Domínio público atual do Salão Agenda (grafia exata do Deulen):
// arante-softwere-salao-agenda.netlify.app
// Sem PUBLIC_URL configurada, o fallback de produção precisa gerar esse
// domínio no link de convite/share/cartão e no retorno/webhook do checkout,
// preservando o slug do salão (ex.: studio-la-belle).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, client, registerSalon, mockInfinitePayPaid } = require('./helpers');

const BASE = 'https://arante-softwere-salao-agenda.netlify.app';
const OLD = 'salao-agenda-pxia01.netlify.app';
// Grafia errada corrigida pelo Deulen (montada em partes para não recitá-la):
const WRONG = 'arante-' + 'softewre' + '-salao-agenda.netlify.app';

test('fallback PUBLIC_URL: convite/share/cartão no domínio novo, slug preservado', async () => {
  const calls = [];
  const { app } = makeApp({
    // Sem PUBLIC_URL: só produção/Netlify, para exercitar o fallback do código.
    env: { NODE_ENV: 'production', NETLIFY: 'true', INFINITEPAY_HANDLE: 'arantedev' },
    fetchImpl: mockInfinitePayPaid(calls),
  });
  const { c, salon } = await registerSalon(app, {
    salonName: 'STUDIO LÁ BELLE', slug: 'studio-la-belle',
    email: 'belle@salao.test',
  });
  assert.equal(salon.slug, 'studio-la-belle');

  const card = await c.get('/api/salon/card');
  assert.equal(card.status, 200);
  assert.equal(card.body.publicUrl, `${BASE}/agendar/studio-la-belle`);
  assert.equal(
    card.body.shareText,
    `Agende seu horário no STUDIO LÁ BELLE pelo link: ${BASE}/agendar/studio-la-belle`,
  );
  assert.ok(decodeURIComponent(card.body.whatsappShareUrl).includes(card.body.shareText));
  assert.ok(!JSON.stringify(card.body).includes(OLD));
  assert.ok(!JSON.stringify(card.body).includes(WRONG));

  // Checkout (ativação feita no registerSalon) já saiu com retorno/webhook novos.
  const links = calls.find((x) => x.url.endsWith('/links'));
  assert.ok(links, 'checkout /links chamado');
  assert.match(links.payload.redirect_url, new RegExp(`^${BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/pagamento/retorno\\?order_nsu=`));
  assert.equal(links.payload.webhook_url, `${BASE}/api/webhooks/infinitepay`);
});

test('OG e código sem domínio antigo; PUBLIC_URL configurada continua vencendo', async () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.ok(index.includes(`<meta property="og:url" content="${BASE}/">`));
  for (const rel of ['lib/app.js', 'lib/card-image.js', 'public/index.html', 'public/app.js', 'netlify.toml', 'README.md']) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!text.includes(OLD), `${rel} ainda cita o domínio antigo`);
    assert.ok(!text.includes(WRONG), `${rel} ainda cita a grafia errada do domínio`);
  }

  // Com PUBLIC_URL explícita (ex.: domínio próprio), ela manda no fallback.
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app, { email: 'proprio@salao.test' });
  const card = await c.get('/api/salon/card');
  assert.equal(card.body.publicUrl, `https://salao.test/agendar/${salon.slug}`);
  assert.equal((await client(app).get('/api/salon/card')).status, 401);
});

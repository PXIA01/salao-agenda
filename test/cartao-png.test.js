'use strict';
// Cartão PNG do app: dados sempre atuais (sem cache), domínio novo,
// capa/logo/cores do salão e layout que não corta o rodapé.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, registerSalon } = require('./helpers');

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('cartão: API no-store e reflete nome/slug/WhatsApp/capa/logo/cores após edição', async () => {
  const { app } = makeApp({
    env: { NODE_ENV: 'production', NETLIFY: 'true', INFINITEPAY_HANDLE: 'arantedev' },
  });
  const { c } = await registerSalon(app, {
    salonName: 'STUDIO LÁ BELLE', slug: 'studio-la-belle', email: 'cartao@salao.test',
  });

  let card = await c.get('/api/salon/card');
  assert.equal(card.status, 200);
  assert.equal(card.headers['cache-control'], 'no-store');
  assert.equal(card.body.publicUrl, 'https://arante-softewre-salao-agenda.netlify.app/agendar/studio-la-belle');
  assert.equal(card.body.salon.coverDataUrl, '');

  // Edita tudo que aparece no cartão e busca de novo: nada pode vir velho.
  assert.equal((await c.post('/api/salon/logo', { logoDataUrl: PNG_1PX })).status, 200);
  const saved = await c.put('/api/salon', {
    name: 'STUDIO LÁ BELLE NOVO', slug: 'studio-la-belle-novo',
    whatsapp: '(92) 98600-1217', coverDataUrl: PNG_1PX,
    theme: { paletteId: 'verde' },
  });
  assert.equal(saved.status, 200);

  card = await c.get('/api/salon/card');
  assert.equal(card.headers['cache-control'], 'no-store');
  assert.equal(card.body.salon.name, 'STUDIO LÁ BELLE NOVO');
  assert.equal(card.body.salon.slug, 'studio-la-belle-novo');
  assert.equal(card.body.salon.whatsapp, '92986001217'); // normalizado; o PNG formata (92) 98600-1217
  assert.equal(card.body.salon.logoDataUrl, PNG_1PX);
  assert.equal(card.body.salon.coverDataUrl, PNG_1PX);
  assert.equal(card.body.salon.theme.paletteId, 'verde');
  assert.equal(card.body.publicUrl, 'https://arante-softewre-salao-agenda.netlify.app/agendar/studio-la-belle-novo');
  assert.equal(
    card.body.shareText,
    'Agende seu horário no STUDIO LÁ BELLE NOVO pelo link: https://arante-softewre-salao-agenda.netlify.app/agendar/studio-la-belle-novo',
  );
  assert.ok(card.body.qrSvg.includes('<svg'));
  assert.ok(!JSON.stringify(card.body).includes('salao-agenda-pxia01'));
});

test('frontend cartão: sem cache em memória, busca fresca e QR dinâmico', () => {
  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.ok(!app.includes('cardDataCache'), 'cartão não pode guardar dados em cache');
  for (const text of [
    'api("/api/salon/card", { cache: "no-store" })',
    'if (opts.cache) init.cache = opts.cache;',
    'generateCardPng(data)',
    'const footerReserve = salon.whatsapp ? 230 : 165;',
    'H - footerReserve - qrY',
    'Não foi possível gerar o QR Code do cartão agora.',
    'salon.coverDataUrl',
    'themeOf(salon.theme)',
    'logoImg',
  ]) assert.ok(app.includes(text), `frontend cartão sem: ${text}`);
});

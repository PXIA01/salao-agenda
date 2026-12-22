'use strict';
// Link da agenda em formato de cartão para todos os salões: botão de
// envio no painel (Web Share com PNG + fallback manual) e prévia
// OG/Twitter dinâmica com imagem cartão por slug.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, registerSalon, client } = require('./helpers');
const { renderSalonCardPng, decodePng } = require('../lib/card-image');

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const JPEG_MIN = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

function assertPng1200x630(buf) {
  assert.ok(Buffer.isBuffer(buf), 'imagem deve ser Buffer PNG');
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 1200);
  assert.equal(buf.readUInt32BE(20), 630);
  const decoded = decodePng(buf);
  assert.equal(decoded.width, 1200);
  assert.equal(decoded.height, 630);
}

test('prévia OG/Twitter dinâmica por salão + cartão PNG + isolamento', async () => {
  const { app } = makeApp();
  const a = await registerSalon(app, {
    salonName: 'STUDIO LÁ BELLE', slug: 'studio-la-belle', email: 'a@salao.test',
    address: 'Rua das Flores, 10, Manaus',
  });
  const b = await registerSalon(app, {
    salonName: 'Salão Verde & Cia', slug: 'salao-verde', email: 'b@salao.test',
  });
  await a.c.post('/api/salon/logo', { logoDataUrl: PNG_1PX });
  await a.c.put('/api/salon', { coverDataUrl: PNG_1PX, theme: { paletteId: 'verde' } });
  const anon = client(app);

  const htmlA = await anon.get('/agendar/studio-la-belle', { noCookie: true });
  assert.equal(htmlA.status, 200);
  assert.match(htmlA.headers['content-type'], /text\/html/);
  assert.equal(htmlA.headers['cache-control'], 'no-store');
  for (const text of [
    '<meta property="og:title" content="STUDIO LÁ BELLE — agende seu horário">',
    'Agende seu horário online no STUDIO LÁ BELLE',
    'Rua das Flores, 10, Manaus',
    '<meta property="og:url" content="https://salao.test/agendar/studio-la-belle">',
    'property="og:image" content="https://salao.test/agendar/studio-la-belle/cartao.png?v=',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image" content="https://salao.test/agendar/studio-la-belle/cartao.png?v=',
    '<script src="/app.js" defer></script>',
    '<link rel="stylesheet" href="/styles.css">',
  ]) assert.ok(htmlA.body.includes(text), `HTML sem: ${text}`);
  assert.ok(!htmlA.body.includes('Salão Verde'), 'prévia vazou outro salão');

  const htmlB = await anon.get('/agendar/salao-verde', { noCookie: true });
  assert.equal(htmlB.status, 200);
  assert.ok(htmlB.body.includes('Salão Verde &amp; Cia — agende seu horário'));
  assert.ok(!htmlB.body.includes('STUDIO LÁ BELLE'));

  const imgA = await anon.get('/agendar/studio-la-belle/cartao.png', { noCookie: true });
  assert.equal(imgA.status, 200);
  assert.equal(imgA.headers['content-type'], 'image/png');
  assert.equal(imgA.headers['cache-control'], 'no-store');
  assert.equal(Number(imgA.headers['content-length']), imgA.body.length);
  assertPng1200x630(imgA.body);

  const imgB = await anon.get('/agendar/salao-verde/cartao.png', { noCookie: true });
  assertPng1200x630(imgB.body);
  assert.notDeepEqual(imgA.body, imgB.body, 'cartões de salões diferentes devem diferir');

  // SPA continua: API pública do mesmo slug responde normal.
  const pub = await anon.get('/api/public/studio-la-belle', { noCookie: true });
  assert.equal(pub.status, 200);
  assert.equal(pub.body.salon.name, 'STUDIO LÁ BELLE');

  // HEAD sem corpo, com os mesmos cabeçalhos.
  const head = await anon.call('HEAD', '/agendar/studio-la-belle/cartao.png', undefined, { noCookie: true });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.ok(Number(head.headers['content-length']) > 1000);
});

test('slug inválido, sem capa/logo, capa JPEG e cartão padrão', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app, {
    salonName: 'Sem Foto', slug: 'sem-foto', email: 'sem@salao.test',
  });
  const anon = client(app);

  const missing = await anon.get('/agendar/nao-existe', { noCookie: true });
  assert.equal(missing.status, 404);
  assert.ok(missing.body.includes('https://salao.test/cartao-padrao.png'));
  assert.ok(missing.body.includes('<script src="/app.js" defer></script>'));
  const missingImg = await anon.get('/agendar/nao-existe/cartao.png', { noCookie: true });
  assert.equal(missingImg.status, 404);

  // Sem capa/logo: cartão gerado só com cores/nome/QR.
  const img = await anon.get('/agendar/sem-foto/cartao.png', { noCookie: true });
  assert.equal(img.status, 200);
  assertPng1200x630(img.body);

  // Capa JPEG (formato real do upload): cartão continua válido.
  assert.equal((await c.put('/api/salon', { coverDataUrl: JPEG_MIN })).status, 200);
  const imgJpeg = await anon.get('/agendar/sem-foto/cartao.png', { noCookie: true });
  assert.equal(imgJpeg.status, 200);
  assertPng1200x630(imgJpeg.body);

  const padrao = await anon.get('/cartao-padrao.png', { noCookie: true });
  assert.equal(padrao.status, 200);
  assertPng1200x630(padrao.body);
});

test('versão da imagem muda ao editar identidade (WhatsApp busca cartão novo)', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app, {
    salonName: 'Antes', slug: 'antes', email: 'antes@salao.test',
  });
  const card1 = await c.get('/api/salon/card');
  assert.equal(card1.status, 200);
  assert.match(card1.body.cardImageUrl, /^https:\/\/salao\.test\/agendar\/antes\/cartao\.png\?v=[0-9a-f]{16}$/);
  assert.deepEqual(card1.body.share, {
    title: 'Antes — agende seu horário',
    text: 'Agende seu horário no Antes pelo link: https://salao.test/agendar/antes',
    url: 'https://salao.test/agendar/antes',
    fileName: 'cartao-antes.png',
    fileType: 'image/png',
    cardImageUrl: card1.body.cardImageUrl,
  });
  await c.put('/api/salon', { name: 'Depois', theme: { paletteId: 'rosa' } });
  const card2 = await c.get('/api/salon/card');
  assert.notEqual(card2.body.cardImageUrl, card1.body.cardImageUrl);
  assert.equal(card2.body.share.title, 'Depois — agende seu horário');
});

test('renderSalonCardPng: PNG válido com/sem foto e tema', () => {
  assertPng1200x630(renderSalonCardPng({
    salon: { name: 'STUDIO LÁ BELLE', coverDataUrl: PNG_1PX, logoDataUrl: PNG_1PX },
    publicUrl: 'https://salao.test/agendar/studio-la-belle',
    theme: { primary: '#173f32', accent: '#2e7d5b', background: '#f4f8f4', onPrimary: '#ffffff' },
  }));
  assertPng1200x630(renderSalonCardPng({ salon: {}, publicUrl: '', theme: {} }));
});

test('frontend: botão principal envia cartão, fallback baixa+copia+explica', () => {
  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  const adapter = fs.readFileSync(path.join(root, 'netlify/functions/api.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  for (const text of [
    'id="card-share">Enviar cartão da agenda</button>',
    'navigator.canShare({ files: [file] })',
    'const payload = { files: [file], title:',
    'await navigator.share(payload)',
    'downloadCardBlob(blob, fileName)',
    'await copyText(data.shareText, "Cartão baixado e texto copiado!")',
    'Seu aparelho não compartilha imagem direto daqui.',
    'anexe o PNG baixado e cole o texto',
    'a prévia aparece em formato de cartão',
    'Nada é enviado automaticamente',
    'id="card-copy-text">Copiar texto do convite</button>',
    'WhatsApp (só texto)',
    'cardSectionHtml() +',
  ]) assert.ok(app.includes(text), `frontend sem: ${text}`);
  // Botão principal vem antes de baixar/copiar na seção do cartão.
  assert.ok(app.indexOf('Enviar cartão da agenda') < app.indexOf('Baixar cartão PNG'));
  for (const text of ['from = "/agendar/*"', 'to = "/.netlify/functions/api/agendar/:splat"',
    'from = "/cartao-padrao.png"']) assert.ok(toml.includes(text), `netlify.toml sem: ${text}`);
  assert.ok(adapter.includes('isBase64Encoded: true'));
  assert.ok(server.includes("url.pathname.startsWith('/agendar/')"));
});

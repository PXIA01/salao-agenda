'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, client, registerSalon } = require('./helpers');
const { validateTheme, contrastRatio, THEME_PALETTES } = require('../lib/app');

// PNG 1x1 válido (magic bytes reais).
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('tema: paletas prontas têm contraste acessível e hex curto expande', () => {
  assert.ok(THEME_PALETTES.length >= 5);
  for (const pal of THEME_PALETTES) {
    const t = validateTheme({ paletteId: pal.id });
    assert.equal(t.paletteId, pal.id);
    assert.ok(t.contrast.textOnBackground >= 4.5, pal.id);
    assert.ok(t.contrast.primaryOnBackground >= 3, pal.id);
    assert.ok(t.contrast.accentOnBackground >= 3, pal.id);
    assert.ok(['#ffffff', '#1a1216'].includes(t.onPrimary));
  }
  const custom = validateTheme({ primary: '#123', accent: '#a33', background: '#fff', text: '#111' });
  assert.equal(custom.primary, '#112233');
  assert.equal(custom.paletteId, 'custom');
  assert.ok(contrastRatio('#000000', '#ffffff') > 20);
});

test('tema: cor inválida, paleta desconhecida e contraste baixo são recusados', () => {
  assert.throws(() => validateTheme({ primary: 'vermelho' }), /cor principal/);
  assert.throws(() => validateTheme({ paletteId: 'neon' }), /Paleta/);
  assert.throws(() => validateTheme({ text: '#ffffff', background: '#ffffff' }), /contraste 1:1/);
  assert.throws(() => validateTheme({ primary: '#faf6f1' }), /apagada/);
  assert.equal(validateTheme({ reset: true }).paletteId, 'ameixa');
});

test('cadastro com capa e cores persiste e aparece no público, catálogo e cartão', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app, {
    coverDataUrl: PNG_1PX,
    theme: { paletteId: 'verde' },
  });
  assert.equal(salon.coverDataUrl, PNG_1PX);
  assert.equal(salon.hasCover, true);
  assert.equal(salon.theme.paletteId, 'verde');
  assert.equal(salon.theme.primary, '#173f32');
  assert.ok(salon.themePalettes.length >= 5);

  const pub = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.salon.coverDataUrl, PNG_1PX);
  assert.equal(pub.body.salon.theme.accent, '#2e7d5b');

  const catalog = await client(app).get(`/api/public/${salon.slug}/catalog`);
  assert.equal(catalog.body.salon.coverDataUrl, PNG_1PX);
  assert.equal(catalog.body.salon.theme.paletteId, 'verde');

  const card = await c.get('/api/salon/card');
  assert.equal(card.body.salon.coverDataUrl, PNG_1PX);
  assert.equal(card.body.salon.theme.primary, '#173f32');
});

test('capa inválida no cadastro não cria conta; troca e remoção funcionam', async () => {
  const { app } = makeApp();
  const bad = await client(app).post('/api/auth/register', {
    salonName: 'Capa Ruim', name: 'X', email: 'capa@salao.test',
    password: 'senha-forte-1', coverDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /Foto de capa inválida/);

  const { c, salon } = await registerSalon(app);
  let res = await c.post('/api/salon/cover', {
    coverDataUrl: `data:image/png;base64,${Buffer.from('nao-e-imagem').toString('base64')}`,
  });
  assert.equal(res.status, 400);
  const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(700 * 1024)]);
  res = await c.post('/api/salon/cover', { coverDataUrl: `data:image/png;base64,${big.toString('base64')}` });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /600 KB/);

  res = await c.post('/api/salon/cover', { coverDataUrl: PNG_1PX });
  assert.equal(res.status, 200);
  assert.equal(res.body.salon.hasCover, true);
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.salon.coverDataUrl, PNG_1PX);
  res = await c.del('/api/salon/cover');
  assert.equal(res.body.salon.coverDataUrl, '');
  assert.equal(res.body.salon.hasCover, false);
});

test('cores personalizadas via PUT /api/salon/theme e PUT /api/salon, com isolamento', async () => {
  const { app } = makeApp();
  const a = await registerSalon(app);
  const b = await registerSalon(app, {
    salonName: 'Outro Salão', email: 'outro@salao.test', slug: 'outro-salao',
  });
  let res = await a.c.put('/api/salon/theme', { theme: { primary: '#1d3557', accent: '#3a7ca5' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.theme.paletteId, 'custom');
  assert.equal(res.body.theme.primary, '#1d3557');
  // fundo/texto anteriores preservados na mescla
  assert.equal(res.body.theme.background, '#faf6f1');

  res = await a.c.put('/api/salon/theme', { theme: { text: '#ffffff' } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'low_contrast');
  // tema anterior continua valendo após a recusa
  assert.equal((await a.c.get('/api/salon')).body.salon.theme.text, '#2b1d24');

  res = await a.c.put('/api/salon', { coverDataUrl: PNG_1PX, theme: { paletteId: 'terracota' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.salon.theme.paletteId, 'terracota');
  assert.equal(res.body.salon.hasCover, true);

  // isolamento: o outro salão não vê capa nem cores do primeiro
  const pubB = await client(app).get(`/api/public/${b.salon.slug}`);
  assert.equal(pubB.body.salon.coverDataUrl, '');
  assert.equal(pubB.body.salon.theme.paletteId, 'ameixa');
  const pubA = await client(app).get(`/api/public/${a.salon.slug}`);
  assert.equal(pubA.body.salon.theme.primary, '#5c2e1e');
});

test('permissões: recepção não muda capa/cores; pendente completa identidade', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app, { planId: 'empresarial' });
  const invite = await c.post('/api/invites', { role: 'recepcao', email: 'rec@salao.test' });
  assert.equal(invite.status, 201);
  const rec = client(app);
  const joined = await rec.post('/api/auth/accept-invite', {
    code: invite.body.code, name: 'Recepção', email: 'rec@salao.test', password: 'senha-forte-2',
  });
  assert.equal(joined.status, 201);
  assert.equal((await rec.post('/api/salon/cover', { coverDataUrl: PNG_1PX })).status, 403);
  assert.equal((await rec.del('/api/salon/cover')).status, 403);
  assert.equal((await rec.put('/api/salon/theme', { theme: { paletteId: 'azul' } })).status, 403);
  assert.equal((await rec.put('/api/salon', { theme: { paletteId: 'azul' } })).status, 403);
  assert.ok(salon.id);

  // Salão pendente (sem pagar) já pode deixar capa e cores prontas.
  const pending = client(app);
  const reg = await pending.post('/api/auth/register', {
    salonName: 'Pendente Visual', name: 'Dona', email: 'pend@salao.test', password: 'senha-forte-3',
  });
  assert.equal(reg.status, 201);
  assert.equal((await pending.post('/api/salon/cover', { coverDataUrl: PNG_1PX })).status, 200);
  const themed = await pending.put('/api/salon/theme', { theme: { paletteId: 'rosa' } });
  assert.equal(themed.status, 200);
  assert.equal(themed.body.theme.paletteId, 'rosa');
});

test('frontend: editor de capa/cores no cadastro e Ajustes, hero e cartão temáticos', () => {
  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
  for (const text of [
    'Foto de capa do salão', 'Cores do salão', 'Restaurar cores padrão',
    'Prévia do seu link', 'Salvar capa e cores', 'Identidade visual',
    'identityEditorHtml("sales"', 'identityEditorHtml("pending"', 'identityEditorHtml("settings"',
    'coverDataUrl: salesDraft.coverDataUrl', 'theme: validateThemeClient(salesDraft.theme)',
    'processCoverFile', 'themeStyle(p.salon.theme)', 'publicHeroHtml',
    'Foto de capa e suas cores',
  ]) assert.ok(app.includes(text), `frontend sem: ${text}`);
  for (const text of ['.palette-grid', '.color-row', '.identity-preview', '.public-hero.has-cover', '.card-cover']) {
    assert.ok(css.includes(text), `css sem: ${text}`);
  }
});

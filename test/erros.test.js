'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, client, registerSalon } = require('./helpers');

const EMAIL_TAKEN_MSG = 'Este e-mail já tem um salão cadastrado. Entre com sua conta ou use outro e-mail para criar um novo salão.';
const SLUG_TAKEN_MSG = 'Este endereço do link já está sendo usado por outro salão. Escolha outro endereço para o seu link.';

test('cadastro com e-mail repetido retorna mensagem amigável, sem código técnico na mensagem', async () => {
  const { app } = makeApp();
  await registerSalon(app);
  const c2 = client(app);
  const dup = await c2.post('/api/auth/register', {
    salonName: 'Outro Salão', name: 'Outra', email: 'maria@salao.test', password: 'senha-forte-1',
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'email_taken');
  assert.equal(dup.body.message, EMAIL_TAKEN_MSG);
});

test('cadastro com endereço do link repetido retorna mensagem amigável', async () => {
  const { app } = makeApp();
  await registerSalon(app);
  const c2 = client(app);
  const dup = await c2.post('/api/auth/register', {
    salonName: 'Outro', slug: 'salao-beleza-pura', name: 'X', email: 'x@test.dev', password: 'senha-forte-1',
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'slug_taken');
  assert.equal(dup.body.message, SLUG_TAKEN_MSG);
});

test('login errado, validação e rota inexistente têm mensagens em pt-BR', async () => {
  const { app } = makeApp();
  await registerSalon(app);
  const c = client(app);
  const wrong = await c.post('/api/auth/login', { email: 'maria@salao.test', password: 'errada-123' });
  assert.equal(wrong.body.error, 'invalid_credentials');
  assert.equal(wrong.body.message, 'E-mail ou senha incorretos.');
  const badEmail = await c.post('/api/auth/register', {
    salonName: 'X', name: 'X', email: 'nao-e-email', password: 'senha-forte-1',
  });
  assert.equal(badEmail.body.message, 'Informe um e-mail válido.');
  const notFound = await c.get('/api/nao-existe');
  assert.ok([401, 404].includes(notFound.status));
  assert.ok(!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(notFound.body.message));
});

test('frontend traduz códigos conhecidos e oferece Entrar com este e-mail', () => {
  const front = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  // A interface nunca exibe o código técnico: nada de preferir data.error.
  assert.ok(!front.includes('data.error || data.message'));
  assert.ok(front.includes('friendlyErrorMessage(data, res.status)'));
  for (const code of ['email_taken', 'slug_taken', 'payment_required', 'invalid_credentials', 'rate_limited', 'validation']) {
    assert.ok(front.includes(code + ':'), `mapa de erros sem ${code}`);
  }
  assert.ok(front.includes(EMAIL_TAKEN_MSG));
  assert.ok(front.includes('Entrar com este e-mail'));
  assert.ok(front.includes('login-with-email'));
  // Login recebe o e-mail pré-preenchido.
  assert.ok(front.includes('prefillEmail'));
});

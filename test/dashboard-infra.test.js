'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, client, setupSalon, registerSalon, TODAY } = require('./helpers');
const { MemoryStore, PostgresStore, sanitizeConnectionString } = require('../lib/store');
const { createApp } = require('../lib/app');

test('mensagens geram prévia + waLink sem enviar, e registram log', async () => {
  const { app, store } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const appt = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  })).body.appointment;
  for (const type of ['confirmacao', 'lembrete', 'remarcacao']) {
    const res = await c.post('/api/messages/generate', { type, appointmentId: appt.id });
    assert.equal(res.status, 200);
    assert.match(res.body.text, /Cliente/);
    assert.match(res.body.waLink, /^https:\/\/wa\.me\/5592988880001\?text=/);
    assert.equal(res.body.whatsapp, '92988880001');
  }
  const bday = await c.post('/api/messages/generate', { type: 'aniversario', clientId: cli.id });
  assert.match(bday.body.text, /Parabéns/);
  const ret = await c.post('/api/messages/generate', { type: 'retorno', clientId: cli.id });
  assert.match(ret.body.text, /falta/);
  assert.equal((await c.post('/api/messages/generate', { type: 'spam', clientId: cli.id })).status, 400);
  assert.equal(store.state.messages.length, 5);
});

test('dashboard: contagens, faturamento, ocupação, aniversário e retorno', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  await c.put(`/api/clients/${cli.id}`, { birthday: '1990-12-21' });
  // visita antiga (60 dias atrás) de outra cliente -> retorno
  const old = (await c.post('/api/clients', { name: 'Sumida', whatsapp: '92988880005' })).body.client;
  const oldAppt = (await c.post('/api/appointments', {
    clientId: old.id, professionalId: prof.id, serviceId: svc.id, date: '2026-10-22', startMin: 600,
  })).body.appointment;
  await c.post(`/api/appointments/${oldAppt.id}/status`, { status: 'concluido' });
  // hoje: 1 concluído pago, 1 confirmado, 1 falta
  const a1 = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  })).body.appointment;
  await c.post(`/api/appointments/${a1.id}/status`, { status: 'concluido' });
  await c.post('/api/payments', { appointmentId: a1.id, amountCents: 10000, method: 'pix' });
  await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 840,
  });
  const a3 = (await c.post('/api/appointments', {
    clientId: old.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 960,
  })).body.appointment;
  await c.post(`/api/appointments/${a3.id}/status`, { status: 'faltou' });

  const dash = await c.get(`/api/dashboard?date=${TODAY}`);
  assert.equal(dash.status, 200);
  assert.equal(dash.body.today.total, 3);
  assert.equal(dash.body.today.counts.concluido, 1);
  assert.equal(dash.body.noShows, 1);
  assert.equal(dash.body.revenueDayCents, 10000);
  assert.equal(dash.body.revenueMonthCents, 10000);
  assert.ok(dash.body.occupancyPct > 0 && dash.body.occupancyPct <= 100);
  assert.equal(dash.body.topServices[0].serviceName, 'Corte');
  assert.equal(dash.body.birthdays.length, 1);
  assert.equal(dash.body.returnClients.length, 1);
  assert.equal(dash.body.returnClients[0].name, 'Sumida');
  assert.ok(dash.body.returnClients[0].daysSinceLastVisit >= 45);
  assert.ok(dash.body.upcoming.some((a) => a.startMin === 840));
});

test('seed é idempotente e marca demo', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app);
  const first = await c.post('/api/seed', {});
  assert.equal(first.body.seeded, true);
  assert.equal(first.body.counts.services, 4);
  assert.equal(first.body.counts.professionals, 3);
  assert.equal(first.body.counts.clients, 4);
  assert.ok(first.body.counts.appointments >= 3);
  const second = await c.post('/api/seed', {});
  assert.equal(second.body.seeded, false);
  assert.equal((await c.get('/api/services')).body.services.length, 4);
  assert.ok((await c.get('/api/services')).body.services.every((s) => s.demo));
  const appts = await c.get('/api/appointments');
  assert.ok(appts.body.appointments.every((a) => a.demo));
  // gerente não roda seed
  const inv = await c.post('/api/invites', { role: 'gerente' });
  const g = client(app);
  await g.post('/api/auth/accept-invite', {
    code: inv.body.code, name: 'G', email: 'g@test.dev', password: 'senha-forte-1',
  });
  assert.equal((await g.post('/api/seed', {})).status, 403);
});

test('health: ping real, 503 database_unavailable quando o banco cai', async () => {
  const { app } = makeApp();
  const ok = await client(app).get('/api/health');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.database, 'ok');
  const broken = { kind: 'broken', ping: async () => { throw new Error('down'); }, transact: async () => { throw new Error('down'); } };
  const app2 = createApp({ store: broken, env: {} });
  const res = await app2.handle({ method: 'GET', path: '/api/health', query: {}, headers: {}, body: '', ip: 'x' });
  assert.equal(res.status, 503);
  assert.equal(res.body.error, 'database_unavailable');
});

test('Postgres fake: transação JSONB com SELECT FOR UPDATE na tabela certa', async () => {
  const queries = [];
  let doc = null;
  const fakeClient = {
    async query(sql, params) {
      queries.push(sql);
      if (sql.startsWith('SELECT 1')) return { rows: [{ ok: 1 }] };
      if (sql.includes('CREATE TABLE')) {
        assert.match(sql, /salao_agenda_state/);
        return { rows: [] };
      }
      if (sql.startsWith('INSERT')) { if (!doc) doc = JSON.parse(params[1]); return { rows: [] }; }
      if (sql.includes('FOR UPDATE')) return { rows: [{ doc }] };
      if (sql.startsWith('UPDATE')) { doc = JSON.parse(params[1]); return { rows: [] }; }
      return { rows: [] };
    },
  };
  const store = new PostgresStore({ client: fakeClient });
  const { app } = makeApp({ store });
  const { c, salon } = await registerSalon(app);
  assert.equal((await c.get('/api/me')).body.salon.id, salon.id);
  assert.ok(queries.some((q) => q.includes('FOR UPDATE')));
  assert.ok(doc.salons.length === 1 && doc.users.length === 1);
  const health = await client(app).get('/api/health');
  assert.equal(health.status, 200);
  // sanitização da DATABASE_URL colada com prefixo/aspas/channel_binding
  const clean = sanitizeConnectionString("DATABASE_URL='postgresql://u:p@host.neon.tech/db?sslmode=require&channel_binding=require'");
  assert.match(clean, /^postgresql:\/\//);
  assert.ok(!clean.includes('channel_binding'));
  assert.ok(!clean.includes('sslmode'));
});

test('Netlify Function adapta evento e devolve CSV como texto', async () => {
  process.env.DATA_FILE = require('node:path').join(require('node:os').tmpdir(), `salao-test-${process.pid}.json`);
  delete process.env.DATABASE_URL;
  const { handler } = require('../netlify/functions/api');
  const health = await handler({
    httpMethod: 'GET', path: '/.netlify/functions/api/health',
    queryStringParameters: {}, headers: {}, body: '',
  });
  assert.equal(health.statusCode, 200);
  assert.equal(JSON.parse(health.body).ok, true);
  const reg = await handler({
    httpMethod: 'POST', path: '/api/auth/register', queryStringParameters: {},
    headers: { 'content-type': 'application/json', host: 'x.netlify.app' },
    body: JSON.stringify({
      salonName: 'Salão Netlify', name: 'N', email: 'n@test.dev', password: 'senha-forte-1',
    }),
  });
  assert.equal(reg.statusCode, 201);
  assert.match(reg.headers['set-cookie'], /HttpOnly/);
  const cookie = reg.headers['set-cookie'].split(';')[0];
  // Salão novo nasce aguardando pagamento: financeiro fica bloqueado (402)
  // até o checkout InfinitePay confirmar os R$ 100,00.
  const csv = await handler({
    httpMethod: 'GET', path: '/api/finance/export.csv', queryStringParameters: {},
    headers: { cookie, host: 'x.netlify.app' }, body: '',
  });
  assert.equal(csv.statusCode, 402);
  assert.equal(JSON.parse(csv.body).error, 'payment_required');
  require('node:fs').rmSync(process.env.DATA_FILE, { force: true });
});

test('MemoryStore isola transações concorrentes sem perder escrita', async () => {
  const store = new MemoryStore();
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.transact((s) => { s.clients.push({ id: `c${i}` }); })));
  assert.equal(store.state.clients.length, 20);
});

'use strict';
const { createApp } = require('../lib/app');
const { MemoryStore } = require('../lib/store');

// Segunda-feira 2026-12-21, 08:00 em America/Boa_Vista (UTC-4).
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21'; // segunda
const TOMORROW = '2026-12-22';

function makeApp(extra = {}) {
  const store = extra.store || new MemoryStore();
  const app = createApp({ store, now: () => new Date(NOW), env: {}, ...extra });
  return { app, store };
}

function client(app) {
  let cookie = '';
  async function call(method, path, body, opts = {}) {
    const [p, qs] = path.split('?');
    const query = Object.fromEntries(new URLSearchParams(qs || ''));
    const headers = { 'content-type': 'application/json', host: 'localhost', ...(opts.headers || {}) };
    if (cookie && !opts.noCookie) headers.cookie = cookie;
    const res = await app.handle({
      method, path: p, query, headers,
      body: body === undefined ? '' : body,
      ip: opts.ip || '1.2.3.4',
    });
    const setCookie = res.headers['set-cookie'];
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      cookie = pair.endsWith('=') ? '' : pair;
    }
    return res;
  }
  return {
    call,
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b, o) => call('POST', p, b, o),
    put: (p, b, o) => call('PUT', p, b, o),
    del: (p, o) => call('DELETE', p, undefined, o),
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
  };
}

async function registerSalon(app, overrides = {}) {
  const c = client(app);
  const res = await c.post('/api/auth/register', {
    salonName: 'Salão Beleza Pura', name: 'Dona Maria',
    email: 'maria@salao.test', password: 'senha-forte-1', ...overrides,
  });
  if (res.status !== 201) throw new Error(`register falhou: ${JSON.stringify(res.body)}`);
  return { c, ...res.body };
}

// Salão com 1 serviço (60min, R$100) + 1 profissional (40% comissão) vinculados.
async function setupSalon(app, overrides = {}) {
  const base = await registerSalon(app, overrides);
  const svc = (await base.c.post('/api/services', {
    name: 'Corte', category: 'Cabelo', durationMin: 60, priceCents: 10000,
  })).body.service;
  const prof = (await base.c.post('/api/professionals', {
    name: 'Ana', specialties: 'Cabelo', commissionPct: 40, serviceIds: [svc.id], color: '#db2777',
  })).body.professional;
  await base.c.put(`/api/services/${svc.id}`, { professionalIds: [prof.id] });
  const cli = (await base.c.post('/api/clients', { name: 'Cliente Um', whatsapp: '92988880001' })).body.client;
  return { ...base, svc, prof, cli };
}

module.exports = { makeApp, client, registerSalon, setupSalon, NOW, TODAY, TOMORROW };

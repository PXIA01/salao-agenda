'use strict';
const { createApp } = require('../lib/app');
const { MemoryStore } = require('../lib/store');

// Segunda-feira 2026-12-21, 08:00 em America/Boa_Vista (UTC-4).
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21'; // segunda
const TOMORROW = '2026-12-22';

// Mock InfinitePay: cria link e confirma pagamento no valor EXATO do pedido
// (ativação 10000/30000/60000, manutenção 9900/19700, upgrade = diferença).
// Testes de cenário próprio sobrescrevem fetchImpl.
function mockInfinitePayPaid(calls) {
  const prices = new Map();
  return async (url, init) => {
    const payload = JSON.parse(init.body);
    if (calls) calls.push({ url, payload });
    const reply = (data) => ({
      ok: true, status: 200,
      text: async () => JSON.stringify(data),
    });
    if (url.endsWith('/links')) {
      prices.set(payload.order_nsu, payload.items[0].price);
      return reply({ url: `https://checkout.infinitepay.io/${payload.order_nsu}`, slug: `slug-${payload.order_nsu}` });
    }
    if (url.endsWith('/payment_check')) {
      const amount = prices.get(payload.order_nsu) || 10000;
      return reply({ success: true, paid: true, amount, paid_amount: amount, capture_method: 'pix' });
    }
    return reply({});
  };
}

function makeApp(extra = {}) {
  const store = extra.store || new MemoryStore();
  const app = createApp({
    store, now: () => new Date(NOW),
    env: { PUBLIC_URL: 'https://salao.test', INFINITEPAY_HANDLE: 'arantedev' },
    fetchImpl: mockInfinitePayPaid(),
    ...extra,
  });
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
  // Salão novo nasce aguardando pagamento: ativa pelo checkout mock (plano
  // escolhido no cadastro, padrão Básico) para os testes rodarem ativos.
  const { checkout, confirm } = await checkoutAndPay(c, {});
  const me = await c.get('/api/me');
  return {
    c, ...res.body, checkout, confirm,
    user: me.body.user, salon: me.body.salon, subscription: me.body.subscription,
  };
}

// Cria checkout e confirma com o mock pago (valor exato do pedido).
async function checkoutAndPay(c, body = {}, txn = 'txn-teste') {
  const checkout = await c.post('/api/checkout', body);
  if (checkout.status !== 201) throw new Error(`checkout falhou: ${JSON.stringify(checkout.body)}`);
  const confirm = await c.post('/api/checkout/confirm', {
    order_nsu: checkout.body.order.order_nsu,
    transaction_nsu: txn, slug: `slug-${checkout.body.order.order_nsu}`,
  });
  if (!confirm.body.paid) throw new Error(`confirm falhou: ${JSON.stringify(confirm.body)}`);
  return { checkout: checkout.body, confirm: confirm.body };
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

module.exports = {
  makeApp, client, registerSalon, setupSalon, checkoutAndPay, mockInfinitePayPaid, NOW, TODAY, TOMORROW,
};

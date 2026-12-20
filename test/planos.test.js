'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  makeApp, client, registerSalon, setupSalon, checkoutAndPay, NOW, TODAY, TOMORROW,
} = require('./helpers');
const { MemoryStore, normalizeState } = require('../lib/store');

const DAY = 86400000;
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

// Mock InfinitePay com payment_check controlável; o padrão paga o valor
// exato do pedido criado no /links.
function mockInfinitePay(checkFn) {
  const calls = [];
  const prices = new Map();
  const fetchImpl = async (url, init) => {
    const payload = JSON.parse(init.body);
    calls.push({ url, payload });
    const reply = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
    if (url.endsWith('/links')) {
      prices.set(payload.order_nsu, payload.items[0].price);
      return reply({ url: `https://checkout.infinitepay.io/${payload.order_nsu}`, slug: `slug-${payload.order_nsu}` });
    }
    if (url.endsWith('/payment_check')) {
      const exact = prices.get(payload.order_nsu);
      const data = checkFn ? checkFn(payload, exact) : null;
      return reply(data || {
        success: true, paid: true, amount: exact, paid_amount: exact, capture_method: 'pix',
      });
    }
    return reply({});
  };
  return { calls, fetchImpl };
}

function makeClockApp(extra = {}) {
  let currentMs = NOW.getTime();
  const made = makeApp({ now: () => new Date(currentMs), ...extra });
  return {
    ...made,
    advanceDays: (d) => { currentMs += d * DAY; },
    nowMs: () => currentMs,
  };
}

async function registerPending(app, overrides = {}) {
  const c = client(app);
  const res = await c.post('/api/auth/register', {
    salonName: 'Studio Planos', name: 'Dona Ana', email: 'ana@planos.test',
    password: 'senha-forte-1', whatsapp: '92988887777',
    address: 'Rua A, 100, Centro, Manaus', instagram: '@studioplanos',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { c, ...res.body };
}

async function relogin(app, email = 'ana@planos.test') {
  const c = client(app);
  const res = await c.post('/api/auth/login', { email, password: 'senha-forte-1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return c;
}

const confirmOrder = (c, order, txn = 'txn-x') => c.post('/api/checkout/confirm', {
  order_nsu: order.order_nsu, transaction_nsu: txn, slug: `slug-${order.order_nsu}`,
});
const refundOrder = (app, order, event = 'refunded') => client(app)
  .post('/api/webhooks/infinitepay', { order_nsu: order.order_nsu, event });

test('/api/plan: plans[] completo, valores exatos e compatibilidade', async () => {
  const { app } = makeApp();
  const res = await client(app).get('/api/plan');
  assert.equal(res.status, 200);
  assert.equal(res.body.plans.length, 3);
  const [basico, empresarial, enterprise] = res.body.plans;
  assert.deepEqual(
    res.body.plans.map((p) => [p.id, p.activationCents, p.maintenanceCents]),
    [['basico', 10000, 0], ['empresarial', 30000, 9900], ['enterprise', 60000, 19700]],
  );
  assert.equal(basico.features.catalogoCompleto, true);
  assert.equal(basico.features.automacaoWhatsapp, true);
  assert.equal(basico.features.dominio, false);
  assert.equal(basico.features.agente24h, false);
  assert.equal(basico.expires, false);
  assert.equal(empresarial.features.dominio, true);
  assert.equal(empresarial.features.agente24h, true);
  assert.equal(empresarial.features.siteOficial, false);
  assert.equal(empresarial.maintenanceDays, 30);
  assert.equal(empresarial.maintenanceIncludedDays, 30);
  assert.equal(enterprise.features.siteOficial, true);
  assert.equal(enterprise.features.seo, true);
  // compatibilidade com o frontend antigo
  assert.equal(res.body.plan.id, 'basico');
  assert.equal(res.body.priceCents, 10000);
  assert.equal(res.body.priceLabel, 'R$ 100,00');
  assert.match(res.body.message, /sem mensalidade e sem expiração/);
  assert.match(res.body.message, /Sem renovação automática/);
  assert.match(res.body.upgradeRule, /diferença de ativação/);
  assert.match(res.body.maintenanceRule, /primeiros 30 dias/);
});

test('cadastro escolhe Empresarial: pendente, ativação R$300 exata, manutenção incluída', async () => {
  let check = null;
  const mock = mockInfinitePay((payload, exact) => check && check(exact));
  const { app } = makeApp({ fetchImpl: mock.fetchImpl });
  const { c, salon, subscription, plan } = await registerPending(app, {
    planId: 'empresarial', desiredDomain: 'https://www.studioplanos.com.br/agendar',
  });
  assert.equal(subscription.status, 'pending');
  assert.equal(subscription.planId, 'empresarial');
  assert.equal(plan.activationCents, 30000);
  assert.equal(salon.implementation.domain.desiredDomain, 'studioplanos.com.br');
  assert.equal(salon.implementation.domain.status, 'pending_activation');
  // pendente não usa agenda/catálogo, mas pode ajustar implantação
  const blocked = await c.post('/api/products', { name: 'Shampoo', priceCents: 4500 });
  assert.equal(blocked.status, 402);
  assert.match(blocked.body.message, /Empresarial por R\$ 300,00/);
  assert.equal((await c.put('/api/implementation/domain', { desiredDomain: 'studioplanos.com.br' })).status, 200);
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.paused, true);
  // agente antes de ativar: gating claro
  const gate = await client(app).post(`/api/public/${salon.slug}/agent/chat`, { message: 'oi' });
  assert.equal(gate.status, 402);
  assert.equal(gate.body.error, 'activation_pending');

  const co = await c.post('/api/checkout', {});
  assert.equal(co.status, 201, JSON.stringify(co.body));
  assert.equal(co.body.order.type, 'activation');
  assert.equal(co.body.order.amountCents, 30000);
  const links = mock.calls.find((x) => x.url.endsWith('/links'));
  assert.equal(links.payload.items[0].price, 30000);
  assert.match(links.payload.items[0].description, /ativação do plano Empresarial/);

  // valor divergente em qualquer campo não ativa; campo ausente também não
  check = (exact) => ({ success: true, paid: true, amount: exact, paid_amount: exact - 1 });
  assert.equal((await confirmOrder(c, co.body.order)).body.paid, false);
  check = (exact) => ({ success: true, paid: true, amount: exact });
  assert.equal((await confirmOrder(c, co.body.order)).body.paid, false);
  check = () => ({ success: true, paid: false, amount: 30000, paid_amount: 0 });
  assert.equal((await confirmOrder(c, co.body.order)).body.paid, false);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');

  check = null; // pago exato
  const confirm = await confirmOrder(c, co.body.order);
  assert.equal(confirm.body.paid, true);
  const sub = confirm.body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'empresarial');
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.maintenanceStatus, 'active');
  assert.equal(Date.parse(sub.maintenanceEndsAt) - NOW.getTime(), 30 * DAY);
  assert.equal(sub.features.agente24h, true);
  assert.equal(sub.features.dominio, true);
  assert.equal(sub.features.siteOficial, false);
  assert.equal(sub.implementation.domain.status, 'pending_setup');
  assert.equal(sub.implementation.site.status, 'not_included');
  // idempotência: confirmar de novo não estende manutenção
  const again = await confirmOrder(c, co.body.order);
  assert.equal(again.body.already, true);
  assert.equal(again.body.subscription.maintenanceEndsAt, sub.maintenanceEndsAt);
  // ativação não é cobrada de novo no mesmo plano
  const dup = await c.post('/api/checkout', { planId: 'empresarial' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'already_active');
});

test('Básico: R$100 único sem mensalidade nem expiração (400 dias depois ativo)', async () => {
  const clock = makeClockApp();
  const { c, salon } = await registerPending(clock.app);
  const { confirm } = await checkoutAndPay(c, {});
  assert.equal(confirm.subscription.planId, 'basico');
  assert.equal(confirm.subscription.maintenanceStatus, 'not_applicable');
  assert.equal(confirm.subscription.planEndsAt, null);
  // nada mais a pagar: checkout vazio, mesmo plano e manutenção são recusados
  assert.equal((await c.post('/api/checkout', {})).status, 409);
  assert.equal((await c.post('/api/checkout', { planId: 'basico' })).body.error, 'already_active');
  const maint = await c.post('/api/checkout', { type: 'maintenance' });
  assert.equal(maint.status, 409);
  assert.equal(maint.body.error, 'maintenance_not_applicable');
  // agente é gating de upgrade, não erro genérico
  const gate = await client(clock.app).post(`/api/public/${salon.slug}/agent/chat`, { message: 'oi' });
  assert.equal(gate.status, 403);
  assert.equal(gate.body.error, 'plan_upgrade_required');
  assert.deepEqual(gate.body.agent.requiredPlans, ['empresarial', 'enterprise']);

  clock.advanceDays(400);
  const c2 = await relogin(clock.app);
  const sub = (await c2.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.alerts.length, 0);
  assert.equal((await c2.post('/api/services', { name: 'Corte', durationMin: 60, priceCents: 8000 })).status, 201);
  const pub = await client(clock.app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.body.paused, false);
  assert.equal(pub.body.services.length, 1);
});

test('migração: legado sem subscription, vencido antigo e pedido antigo R$100 viram Básico ativo', async () => {
  const { app, store } = makeApp();
  const legacy = await setupSalon(app);
  delete store.state.salons.find((s) => s.id === legacy.salon.id).subscription;
  let sub = (await legacy.c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.legacy, true);
  assert.equal(sub.planEndsAt, null);
  assert.equal((await client(app).get(`/api/public/${legacy.salon.slug}`)).body.paused, false);

  const old = await registerSalon(app, { salonName: 'Antigo', email: 'antigo@planos.test' });
  const row = store.state.salons.find((s) => s.id === old.salon.id);
  row.subscription = {
    status: 'expired', planEndsAt: new Date(NOW.getTime() - DAY).toISOString(),
    activatedAt: NOW.toISOString(), history: [],
  };
  sub = (await old.c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.planEndsAt, null);
  assert.equal((await old.c.post('/api/products', { name: 'Pomada', priceCents: 3000 })).status, 201);

  // pedido antigo (plan agenda-30, sem type) ainda pendente confirma e ativa
  const pending = await registerPending(app, { salonName: 'Pedido Antigo', email: 'pedido@planos.test' });
  store.state.orders.push({
    id: 'ord_old', order_nsu: 'SA-antigo-1', salonId: pending.salon.id,
    plan: 'agenda-30', amountCents: 10000, status: 'pending',
    slug: 'slug-antigo', transaction_nsu: 'txn-antigo', createdAt: NOW.toISOString(),
  });
  const confirm = await pending.c.post('/api/checkout/confirm', {
    order_nsu: 'SA-antigo-1', transaction_nsu: 'txn-antigo', slug: 'slug-antigo',
  });
  assert.equal(confirm.body.paid, true, JSON.stringify(confirm.body));
  assert.equal(confirm.body.subscription.planId, 'basico');
  assert.equal(confirm.body.subscription.status, 'active');
  assert.equal(confirm.body.order.type, 'activation');
  // documento antigo sem arrays novas ganha defaults no store
  const normalized = normalizeState({ salons: [{ id: 'sal_x', slug: 'x' }] });
  assert.deepEqual(normalized.products, []);
  assert.deepEqual(normalized.agentConversations, []);
  assert.deepEqual(normalized.whatsappTemplates, []);
  assert.ok(new MemoryStore({ salons: [] }).state.products);
});

test('manutenção soma 30 dias; vencida pausa extras sem bloquear agenda/catálogo', async () => {
  const clock = makeClockApp();
  const base = await registerSalon(clock.app, { planId: 'empresarial' });
  const { c, salon } = base;
  const svc = (await c.post('/api/services', { name: 'Corte', durationMin: 60, priceCents: 8000 })).body.service;
  const prof = (await c.post('/api/professionals', {
    name: 'Ana', specialties: 'Cabelo', commissionPct: 40, serviceIds: [svc.id],
  })).body.professional;
  await c.put(`/api/services/${svc.id}`, { professionalIds: [prof.id] });
  await c.post('/api/products', { name: 'Shampoo', priceCents: 4500, stockQty: 3 });
  const ends1 = base.subscription.maintenanceEndsAt;
  assert.equal(Date.parse(ends1) - NOW.getTime(), 30 * DAY);

  // manutenção antecipada soma ao vencimento (60 dias no total), tipo certo
  const maint = await checkoutAndPay(c, { type: 'maintenance' }, 'txn-maint-1');
  assert.equal(maint.checkout.order.type, 'maintenance');
  assert.equal(maint.checkout.order.amountCents, 9900);
  assert.equal(Date.parse(maint.confirm.subscription.maintenanceEndsAt) - NOW.getTime(), 60 * DAY);
  // alerta de vencimento próximo aparece no status
  clock.advanceDays(55);
  let c2 = await relogin(clock.app, 'maria@salao.test');
  let sub = (await c2.get('/api/subscription')).body.subscription;
  assert.equal(sub.maintenanceStatus, 'active');
  assert.equal(sub.maintenanceDaysLeft, 5);
  assert.ok(sub.alerts.some((a) => a.code === 'maintenance_expiring'));

  clock.advanceDays(6); // 61 dias: manutenção vencida
  c2 = await relogin(clock.app, 'maria@salao.test');
  sub = (await c2.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active'); // agenda básica continua
  assert.equal(sub.maintenanceStatus, 'expired');
  assert.equal(sub.features.agenda, true);
  assert.equal(sub.features.catalogoCompleto, true);
  assert.equal(sub.features.automacaoWhatsapp, true);
  assert.equal(sub.features.agente24h, false);
  assert.equal(sub.features.dominio, false);
  assert.ok(sub.pausedFeatures.includes('agente24h'));
  assert.ok(sub.alerts.some((a) => a.code === 'maintenance_expired' && a.action.amountCents === 9900));
  assert.equal(sub.implementation.domain.status, 'paused_maintenance_expired');
  assert.equal(sub.nextAction.type, 'maintenance');
  // painel e catálogo continuam mutáveis; link público agenda normalmente
  assert.equal((await c2.post('/api/products', { name: 'Máscara', priceCents: 6000 })).status, 201);
  const pub = await client(clock.app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.body.paused, false);
  assert.equal(pub.body.products.length, 2);
  assert.equal(pub.body.agent.enabled, false);
  assert.equal(pub.body.agent.reason, 'maintenance_expired');
  const tomorrow = new Date(clock.nowMs() + 3 * DAY).toISOString().slice(0, 10); // dia útil, fora do domingo
  const book = await client(clock.app).post(`/api/public/${salon.slug}/book`, {
    name: 'Cliente', whatsapp: '92999990000', serviceId: svc.id, date: tomorrow, startMin: 600,
  });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  // agente pausado com gating de manutenção
  const gate = await client(clock.app).post(`/api/public/${salon.slug}/agent/chat`, { message: 'oi' });
  assert.equal(gate.status, 402);
  assert.equal(gate.body.error, 'maintenance_expired');
  // checkout vazio em plano com manutenção = manutenção; reativa por 30 dias
  const renew = await checkoutAndPay(c2, {}, 'txn-maint-2');
  assert.equal(renew.checkout.order.type, 'maintenance');
  assert.equal(renew.confirm.subscription.maintenanceStatus, 'active');
  assert.equal(Date.parse(renew.confirm.subscription.maintenanceEndsAt) - clock.nowMs(), 30 * DAY);
  const chat = await client(clock.app).post(`/api/public/${salon.slug}/agent/chat`, { message: 'quais serviços?' });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.match(chat.body.answer, /Corte/);
});

test('upgrade paga só a diferença e manutenção não encurta nem duplica', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app); // Básico ativo
  const up1 = await checkoutAndPay(c, { type: 'upgrade', planId: 'empresarial' }, 'txn-up-1');
  assert.equal(up1.checkout.order.type, 'upgrade');
  assert.equal(up1.checkout.order.amountCents, 20000); // 30000 - 10000
  assert.equal(up1.checkout.order.fromPlanId, 'basico');
  assert.equal(up1.confirm.subscription.planId, 'empresarial');
  assert.equal(Date.parse(up1.confirm.subscription.maintenanceEndsAt) - NOW.getTime(), 30 * DAY);
  const endsEmp = up1.confirm.subscription.maintenanceEndsAt;

  const up2 = await checkoutAndPay(c, { planId: 'enterprise' }, 'txn-up-2');
  assert.equal(up2.checkout.order.amountCents, 30000); // 60000 - 30000
  assert.equal(up2.confirm.subscription.planId, 'enterprise');
  // manutenção incluída do upgrade não encurta nem estende além do já vigente
  assert.equal(up2.confirm.subscription.maintenanceEndsAt, endsEmp);
  assert.equal(up2.confirm.subscription.features.siteOficial, true);
  assert.equal(up2.confirm.subscription.features.seo, true);
  // próxima manutenção já é a do Enterprise e soma 30 dias
  const maint = await checkoutAndPay(c, { type: 'maintenance' }, 'txn-maint-ent');
  assert.equal(maint.checkout.order.amountCents, 19700);
  assert.equal(Date.parse(maint.confirm.subscription.maintenanceEndsAt) - NOW.getTime(), 60 * DAY);
  // downgrade e mesmo plano não são vendidos
  assert.equal((await c.post('/api/checkout', { planId: 'basico' })).body.error, 'downgrade_not_available');
  assert.equal((await c.post('/api/checkout', { planId: 'enterprise' })).body.error, 'already_active');
  assert.equal((await c.post('/api/checkout', { planId: 'premium' })).status, 400);
  assert.equal((await c.post('/api/checkout', { type: 'renovacao' })).status, 400);
  const orders = (await c.get('/api/orders')).body.orders;
  assert.deepEqual(
    orders.map((o) => [o.type, o.amountCents]).sort(),
    [['activation', 10000], ['maintenance', 19700], ['upgrade', 20000], ['upgrade', 30000]].sort(),
  );

  // Básico -> Enterprise direto: diferença cheia de R$ 500
  const direct = await registerSalon(app, { salonName: 'Direto', email: 'direto@planos.test' });
  const upDirect = await checkoutAndPay(direct.c, { planId: 'enterprise' }, 'txn-up-direct');
  assert.equal(upDirect.checkout.order.amountCents, 50000);
  assert.equal(upDirect.confirm.subscription.planId, 'enterprise');
});

test('upgrade preserva manutenção pré-paga longa; estorno do upgrade volta ao plano anterior', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app, { planId: 'empresarial' });
  await checkoutAndPay(c, { type: 'maintenance' }, 'txn-maint-pre'); // ends = +60d
  const up = await checkoutAndPay(c, { planId: 'enterprise' }, 'txn-up-ent');
  assert.equal(Date.parse(up.confirm.subscription.maintenanceEndsAt) - NOW.getTime(), 60 * DAY);
  const refund = await refundOrder(app, up.checkout.order, 'chargeback');
  assert.equal(refund.body.refunded, true);
  const sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.planId, 'empresarial');
  assert.equal(sub.status, 'active');
  assert.equal(Date.parse(sub.maintenanceEndsAt) - NOW.getTime(), 60 * DAY); // pré-paga intacta
  assert.equal(sub.features.agente24h, true);
  assert.equal(sub.features.siteOficial, false);
  assert.ok(salon.slug);
});

test('estornos: manutenção retira 30 dias, upgrade volta, ativação volta a pendente', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app, { planId: 'empresarial' });
  const maint = await checkoutAndPay(c, { type: 'maintenance' }, 'txn-m1');
  assert.equal(Date.parse(maint.confirm.subscription.maintenanceEndsAt) - NOW.getTime(), 60 * DAY);
  await refundOrder(app, maint.checkout.order);
  let sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(Date.parse(sub.maintenanceEndsAt) - NOW.getTime(), 30 * DAY);
  assert.equal(sub.maintenanceStatus, 'active');
  await refundOrder(app, maint.checkout.order); // duplicado: inofensivo
  sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(Date.parse(sub.maintenanceEndsAt) - NOW.getTime(), 30 * DAY);

  // estorno da ativação Empresarial: pendente de novo, link pausado
  const orders = (await c.get('/api/orders')).body.orders;
  const activation = orders.find((o) => o.type === 'activation');
  await refundOrder(app, activation);
  sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'pending');
  assert.equal(sub.planId, 'empresarial');
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.paused, true);

  // Básico: upgrade estornado volta ao Básico ativo; ativação estornada pendente
  const basic = await registerSalon(app, { salonName: 'Volta', email: 'volta@planos.test' });
  const up = await checkoutAndPay(basic.c, { planId: 'empresarial' }, 'txn-up-volta');
  await refundOrder(app, up.checkout.order);
  sub = (await basic.c.get('/api/subscription')).body.subscription;
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.status, 'active');
  assert.equal(sub.maintenanceStatus, 'not_applicable');
  const basicActivation = (await basic.c.get('/api/orders')).body.orders
    .find((o) => o.type === 'activation' && o.status === 'paid');
  await refundOrder(app, basicActivation);
  sub = (await basic.c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'pending');
  assert.equal(sub.planId, 'basico');
});

test('catálogo completo: produtos CRUD/estoque/foto, público e isolamento', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app);
  const created = await c.post('/api/products', {
    name: 'Shampoo Hidratante', description: '300ml', category: 'Cabelo',
    priceCents: 4500, stockQty: 3, photoDataUrl: PNG_1PX,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const product = created.body.product;
  assert.equal(product.inStock, true);
  assert.equal(product.photoDataUrl, PNG_1PX);
  await c.post('/api/products', { name: 'Pomada', priceCents: 3000 }); // sem controle de estoque
  const list = await c.get('/api/products?q=shampoo');
  assert.equal(list.body.products.length, 1);
  const adjusted = await c.post(`/api/products/${product.id}/stock`, { delta: -3 });
  assert.equal(adjusted.body.product.stockQty, 0);
  assert.equal(adjusted.body.product.inStock, false);
  const restock = await c.post(`/api/products/${product.id}/stock`, { stockQty: 5 });
  assert.equal(restock.body.product.stockQty, 5);
  assert.equal((await c.post('/api/products', { name: 'X', priceCents: -1 })).status, 400);
  assert.equal((await c.post('/api/products', {
    name: 'X', priceCents: 100, photoDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  })).status, 400);
  // serviço com descrição/foto também entra no catálogo público
  const svc = (await c.post('/api/services', {
    name: 'Corte', durationMin: 60, priceCents: 8000,
    description: 'Corte + finalização', photoDataUrl: PNG_1PX,
  })).body.service;
  const pub = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.body.products.length, 2);
  assert.equal(pub.body.catalog.products[0].name, 'Pomada');
  assert.equal(pub.body.services[0].description, 'Corte + finalização');
  assert.equal(pub.body.services[0].photoDataUrl, PNG_1PX);
  const catalog = await client(app).get(`/api/public/${salon.slug}/catalog`);
  assert.equal(catalog.body.products.length, 2);
  const panelCatalog = await c.get('/api/catalog');
  assert.equal(panelCatalog.body.products.length, 2);
  assert.equal(panelCatalog.body.services.length, 1);
  // isolamento e soft-delete
  const other = await registerSalon(app, { salonName: 'Vizinho', email: 'viz@planos.test' });
  assert.equal((await other.c.get(`/api/products/${product.id}`)).status, 404);
  assert.equal((await other.c.put(`/api/products/${product.id}`, { priceCents: 1 })).status, 404);
  await c.del(`/api/products/${product.id}`);
  const pub2 = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub2.body.products.length, 1);
  assert.ok(svc.id);
});

test('automação WhatsApp: fluxos, filas, templates e envio sempre manual', async () => {
  const { app, store } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const appt = (await c.post('/api/appointments', {
    clientId: cli.id, serviceId: svc.id, professionalId: prof.id, date: TOMORROW, startMin: 600,
  })).body.appointment;
  await c.post('/api/clients', { name: 'Aniversariante', whatsapp: '92988880002', birthday: '1990-12-21' });
  const messagesBefore = store.state.messages.length;
  const auto = await c.get('/api/whatsapp/automation');
  assert.equal(auto.status, 200, JSON.stringify(auto.body));
  assert.equal(auto.body.autoSend, false);
  assert.equal(auto.body.manualSendRequired, true);
  assert.deepEqual(auto.body.flows.map((f) => f.type),
    ['confirmacao', 'lembrete', 'remarcacao', 'aniversario', 'retorno']);
  assert.equal(auto.body.summary.confirmacao, 1);
  assert.equal(auto.body.summary.lembrete, 1);
  assert.equal(auto.body.summary.aniversario, 1);
  const reminder = auto.body.reminders[0];
  assert.equal(reminder.appointmentId, appt.id);
  assert.match(reminder.text, /Cliente/);
  assert.match(reminder.waLink, /^https:\/\/wa\.me\/55/);
  assert.equal(reminder.autoSend, false);
  assert.equal(store.state.messages.length, messagesBefore); // GET não registra nem envia

  // template personalizado com placeholders vira o texto do fluxo
  const tpl = await c.post('/api/whatsapp/templates', {
    type: 'lembrete', name: 'Lembrete da casa',
    text: 'Oi {cliente}, amanhã tem {servico} no {salao} às {hora}. Link: {link}',
  });
  assert.equal(tpl.status, 201, JSON.stringify(tpl.body));
  const generated = await c.post('/api/messages/generate', {
    templateId: tpl.body.template.id, appointmentId: appt.id,
  });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  assert.match(generated.body.text, /Oi Cliente, amanhã tem Corte/);
  assert.match(generated.body.text, /salao\.test\/agendar\//);
  assert.equal(generated.body.autoSend, false);
  const auto2 = await c.get('/api/whatsapp/automation');
  assert.equal(auto2.body.flows.find((f) => f.type === 'lembrete').template.id, tpl.body.template.id);
  // padrão não edita; personalizado edita e apaga
  assert.equal((await c.put('/api/whatsapp/templates/padrao-lembrete', { text: 'x' })).status, 400);
  assert.equal((await c.put(`/api/whatsapp/templates/${tpl.body.template.id}`, { name: 'Novo nome' })).status, 200);
  assert.equal((await c.del(`/api/whatsapp/templates/${tpl.body.template.id}`)).status, 200);
  const templates = await c.get('/api/whatsapp/templates');
  assert.equal(templates.body.templates.filter((t) => t.system).length, 5);
  assert.ok(templates.body.placeholders.includes('{cliente}'));
});

test('agente 24h responde com dados reais, registra conversa e sem-resposta', async () => {
  const { app } = makeApp();
  const base = await registerSalon(app, {
    planId: 'empresarial', address: 'Rua A, 100, Centro, Manaus', whatsapp: '92988887777',
  });
  const { c, salon } = base;
  const svc = (await c.post('/api/services', {
    name: 'Corte', category: 'Cabelo', durationMin: 60, priceCents: 8000,
  })).body.service;
  const prof = (await c.post('/api/professionals', {
    name: 'Ana', specialties: 'Cabelo', commissionPct: 40, serviceIds: [svc.id],
  })).body.professional;
  await c.put(`/api/services/${svc.id}`, { professionalIds: [prof.id] });
  await c.post('/api/products', { name: 'Shampoo Hidratante', priceCents: 4500, stockQty: 3 });
  const chat = (message, extra = {}) => client(app)
    .post(`/api/public/${salon.slug}/agent/chat`, { message, ...extra });

  let res = await chat('quais serviços vocês têm?');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.intent, 'servicos');
  assert.match(res.body.answer, /Corte: R\$ 80,00/);
  const conversationId = res.body.conversationId;
  res = await chat('quanto custa o corte?', { conversationId });
  assert.equal(res.body.conversationId, conversationId); // mesma conversa no painel
  assert.equal(res.body.intent, 'servico');
  assert.match(res.body.answer, /R\$ 80,00/);
  assert.match(res.body.answer, /Ana/);
  res = await chat('vocês vendem shampoo? quanto custa?');
  assert.equal(res.body.intent, 'produto');
  assert.match(res.body.answer, /R\$ 45,00/);
  assert.match(res.body.answer, /3 em estoque/);
  res = await chat('qual o horário de funcionamento?');
  assert.equal(res.body.intent, 'horarios');
  assert.match(res.body.answer, /segunda-feira: 09:00–18:00/);
  assert.match(res.body.answer, /domingo: fechado/);
  res = await chat('onde fica o salão?');
  assert.match(res.body.answer, /Rua A, 100/);
  res = await chat('quem trabalha aí?');
  assert.match(res.body.answer, /Ana/);
  res = await chat('tem horário amanhã para corte?');
  assert.equal(res.body.intent, 'agendamento');
  assert.equal(res.body.data.date, TOMORROW);
  assert.ok(res.body.data.slots.length > 0);
  assert.match(res.body.answer, /Horários livres para Corte/);
  res = await chat('tem estacionamento próprio e aceita vale-refeição?');
  assert.equal(res.body.answered, false);
  assert.match(res.body.answer, /não vou inventar/);

  // agendamento estruturado cria de verdade e não duplica o horário
  res = await chat('quero agendar', {
    booking: {
      name: 'Maria Cliente', whatsapp: '92999991111',
      serviceId: svc.id, date: TOMORROW, startMin: 600,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.intent, 'agendamento_criado');
  assert.equal(res.body.data.appointment.serviceName, 'Corte');
  const dup = await chat('quero agendar', {
    booking: {
      name: 'Outra Cliente', whatsapp: '92999992222',
      serviceId: svc.id, date: TOMORROW, startMin: 600,
    },
  });
  assert.equal(dup.status, 409);

  // painel: conversas e perguntas sem resposta consultáveis
  const status = await c.get('/api/agent/status');
  assert.equal(status.body.agent.enabled, true);
  assert.ok(status.body.summary.total >= 8);
  assert.equal(status.body.summary.unanswered, 1);
  const conversations = await c.get('/api/agent/conversations');
  assert.ok(conversations.body.conversations.some((x) => x.intent === 'agendamento_criado'));
  const threaded = conversations.body.conversations.find((x) => x.id === conversationId);
  assert.equal(threaded.messages.length, 4); // 2 perguntas + 2 respostas agrupadas
  const unanswered = await c.get('/api/agent/unanswered');
  assert.equal(unanswered.body.conversations.length, 1);
  assert.match(unanswered.body.conversations[0].question, /estacionamento/);
  assert.equal(TODAY, '2026-12-21');
});

test('implantação domínio/site/SEO por plano, sem comprar nada', async () => {
  const { app } = makeApp();
  const basic = await registerSalon(app);
  let impl = (await basic.c.get('/api/implementation')).body.implementation;
  assert.equal(impl.domain.status, 'not_included');
  assert.equal(impl.site.status, 'not_included');
  assert.equal(impl.seo.status, 'not_included');
  assert.equal(impl.agent.status, 'not_included');
  // domínio desejado pode ser guardado mesmo no Básico (para um upgrade)
  let res = await basic.c.put('/api/implementation', { domain: { desiredDomain: 'meusalao.com.br' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.purchasePerformed, false);
  assert.equal(res.body.implementation.domain.desiredDomain, 'meusalao.com.br');
  assert.equal(res.body.implementation.domain.status, 'not_included');

  const ent = await registerSalon(app, {
    salonName: 'Enterprise', email: 'ent@planos.test', planId: 'enterprise',
  });
  res = await ent.c.put('/api/implementation', {
    domain: { desiredDomain: 'enterprise.com.br', domain: 'enterprise.com.br', status: 'active' },
    site: { url: 'https://enterprise.com.br', status: 'in_progress' },
    seo: { status: 'awaiting_client', notes: 'Falta foto da fachada' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  impl = res.body.implementation;
  assert.equal(impl.domain.status, 'active');
  assert.equal(impl.domain.enabled, true);
  assert.equal(impl.site.status, 'in_progress');
  assert.equal(impl.site.url, 'https://enterprise.com.br/');
  assert.equal(impl.seo.status, 'awaiting_client');
  assert.equal(impl.agent.enabled, true);
  assert.match(res.body.message, /Nenhum domínio/);
  // validações
  assert.equal((await ent.c.put('/api/implementation/domain', { desiredDomain: 'não é domínio' })).status, 400);
  assert.equal((await ent.c.put('/api/implementation/site', { status: 'pronto' })).status, 400);
  assert.equal((await ent.c.put('/api/implementation/site', { url: 'ftp://x.com' })).status, 400);
  // Empresarial: domínio sim, site/SEO não
  const emp = await registerSalon(app, {
    salonName: 'Emp', email: 'emp@planos.test', planId: 'empresarial',
  });
  impl = (await emp.c.get('/api/implementation')).body.implementation;
  assert.equal(impl.domain.included, true);
  assert.equal(impl.site.status, 'not_included');
  assert.equal(impl.seo.status, 'not_included');
});

test('checkout: validações de plano/tipo e troca de plano antes de pagar', async () => {
  const { app } = makeApp();
  const { c } = await registerPending(app, { planId: 'basico' });
  assert.equal((await c.post('/api/checkout', { type: 'maintenance' })).body.error, 'activation_required');
  assert.equal((await c.post('/api/checkout', { planId: 'ouro' })).status, 400);
  // pendente trocando para Enterprise paga ativação cheia (60000), não diferença
  const co = await c.post('/api/checkout', { type: 'upgrade', planId: 'enterprise' });
  assert.equal(co.status, 201, JSON.stringify(co.body));
  assert.equal(co.body.order.type, 'activation');
  assert.equal(co.body.order.amountCents, 60000);
  const confirm = await confirmOrder(c, co.body.order, 'txn-ent');
  assert.equal(confirm.body.subscription.planId, 'enterprise');
  assert.equal(confirm.body.subscription.maintenanceStatus, 'active');
  // cadastro com plano inválido não cria conta
  const bad = await client(app).post('/api/auth/register', {
    salonName: 'Ruim', name: 'X', email: 'ruim@planos.test',
    password: 'senha-forte-1', planId: 'premium',
  });
  assert.equal(bad.status, 400);
});

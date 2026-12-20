'use strict';
// Semântica atual (ver lib/app.js e test/planos.test.js): o Básico é
// R$ 100,00 ÚNICO, sem mensalidade, sem manutenção e sem expiração
// (planEndsAt/daysLeft sempre null). Não há "renovação" do Básico: um novo
// checkout só existe como upgrade (diferença de ativação) para
// Empresarial/Enterprise, que incluem os primeiros 30 dias de manutenção.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, client, registerSalon, setupSalon, NOW } = require('./helpers');
const { MemoryStore, PostgresStore } = require('../lib/store');

// PNG 1x1 válido (magic bytes reais) para testar a logo.
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function mockInfinitePay({ check } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const payload = JSON.parse(init.body);
    calls.push({ url, payload });
    const reply = (data, ok = true, status = 200) => ({
      ok, status, text: async () => JSON.stringify(data),
    });
    if (url.endsWith('/links')) {
      return reply({ url: `https://checkout.infinitepay.io/${payload.order_nsu}`, slug: `slug-${payload.order_nsu}` });
    }
    if (url.endsWith('/payment_check')) {
      return reply(typeof check === 'function' ? check(payload) : check);
    }
    return reply({});
  };
  return { calls, fetchImpl };
}
const PAID = { success: true, paid: true, amount: 10000, paid_amount: 10000, capture_method: 'pix' };

async function registerPending(app, overrides = {}) {
  const c = client(app);
  const res = await c.post('/api/auth/register', {
    salonName: 'Studio Pago', name: 'Dona Ana', email: 'ana@pago.test',
    password: 'senha-forte-1', whatsapp: '92988887777',
    address: 'Rua A, 100, Centro, Manaus', instagram: '@studiopago',
    logoDataUrl: PNG_1PX, ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { c, ...res.body };
}

test('plano público: Básico R$ 100,00 único, sem mensalidade nem expiração', async () => {
  const { app } = makeApp();
  const res = await client(app).get('/api/plan');
  assert.equal(res.status, 200);
  assert.equal(res.body.priceCents, 10000);
  assert.equal(res.body.days, null); // nenhum plano expira
  assert.equal(res.body.priceLabel, 'R$ 100,00');
  assert.equal(res.body.plan.id, 'basico');
  assert.equal(res.body.plan.activationCents, 10000);
  assert.equal(res.body.plan.maintenanceCents, 0);
  assert.equal(res.body.plan.maintenanceDays, null);
  assert.equal(res.body.plan.maintenanceIncludedDays, 0);
  assert.equal(res.body.plan.expires, false);
  assert.equal(res.body.plan.billing.type, 'one_time');
  assert.equal(res.body.plan.billing.autoRenew, false);
  assert.match(res.body.message, /R\$ 100,00 único, sem mensalidade e sem expiração/);
  assert.match(res.body.message, /Sem renovação automática/);
  assert.match(res.body.upgradeRule, /diferença de ativação/);
  assert.match(res.body.maintenanceRule, /primeiros 30 dias/);
});

test('cadastro nasce pendente: sem acesso completo e link público pausado', async () => {
  const { app } = makeApp();
  const { c, salon, subscription } = await registerPending(app);
  assert.equal(subscription.status, 'pending');
  assert.equal(subscription.planId, 'basico');
  assert.equal(subscription.planEndsAt, null);
  assert.equal(subscription.maintenanceStatus, 'pending_activation');
  assert.equal(salon.logoDataUrl, PNG_1PX);
  assert.equal(salon.whatsapp, '92988887777');
  // completa dados/logo pode; agenda/serviços/financeiro não
  assert.equal((await c.get('/api/me')).status, 200);
  assert.equal((await c.put('/api/salon', { address: 'Rua B, 200' })).status, 200);
  const blocked = await c.post('/api/services', { name: 'Corte', durationMin: 60, priceCents: 8000 });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.error, 'payment_required');
  assert.equal(blocked.body.plan.priceCents, 10000);
  assert.equal((await c.get('/api/dashboard')).status, 402);
  // público: pausado elegante, sem serviços, com logo e WhatsApp
  const pub = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.paused, true);
  assert.match(pub.body.pausedMessage, /pausado/);
  assert.equal(pub.body.services.length, 0);
  assert.equal(pub.body.salon.logoDataUrl, PNG_1PX);
  const book = await client(app).post(`/api/public/${salon.slug}/book`, {
    name: 'Cliente', whatsapp: '92999990000', serviceId: 'x', date: '2026-12-22', startMin: 600,
  });
  assert.equal(book.status, 402);
  // e-mail/slug duplicados não perdem o cadastro pendente
  const dup = await client(app).post('/api/auth/register', {
    salonName: 'Outro', slug: salon.slug, name: 'X', email: 'outra@pago.test', password: 'senha-forte-1',
  });
  assert.equal(dup.status, 409);
  const dupEmail = await client(app).post('/api/auth/register', {
    salonName: 'Outro', name: 'X', email: 'ana@pago.test', password: 'senha-forte-1',
  });
  assert.equal(dupEmail.status, 409);
  assert.match(dupEmail.body.message, /já tem um salão cadastrado/);
});

test('checkout cria pedido persistido e link InfinitePay de 10000 centavos', async () => {
  const mock = mockInfinitePay({ check: PAID });
  const { app, store } = makeApp({ fetchImpl: mock.fetchImpl });
  const { c } = await registerPending(app);
  const res = await c.post('/api/checkout', {});
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.match(res.body.checkoutUrl, /^https:\/\/checkout\.infinitepay\.io\//);
  assert.equal(res.body.order.amountCents, 10000);
  assert.equal(res.body.order.status, 'pending');
  assert.equal(res.body.order.type, 'activation');
  assert.equal(res.body.order.planId, 'basico');
  const links = mock.calls.find((x) => x.url.endsWith('/links'));
  assert.equal(links.payload.handle, 'arantedev');
  assert.equal(links.payload.items[0].price, 10000);
  assert.match(links.payload.items[0].description, /ativação do plano Básico/);
  assert.equal(links.payload.order_nsu, res.body.order.order_nsu);
  assert.match(links.payload.redirect_url, /^https:\/\/salao\.test\/pagamento\/retorno\?order_nsu=/);
  assert.equal(links.payload.webhook_url, 'https://salao.test/api/webhooks/infinitepay');
  assert.equal(store.state.orders.length, 1);
  assert.equal(store.state.orders[0].checkoutUrl, res.body.checkoutUrl);
});

test('webhook falso e valor errado não ativam; pago exato ativa o Básico sem expiração, uma vez', async () => {
  let check = { success: true, paid: false, amount: 10000, paid_amount: 0 };
  const mock = mockInfinitePay({ check: () => check });
  const { app } = makeApp({ fetchImpl: mock.fetchImpl });
  const { c, salon } = await registerPending(app);
  const checkout = await c.post('/api/checkout', {});
  const nsu = checkout.body.order.order_nsu;
  const hook = (extra = {}) => client(app).post('/api/webhooks/infinitepay', {
    order_nsu: nsu, transaction_nsu: 'txn-1', invoice_slug: `slug-${nsu}`, ...extra,
  });
  // aviso sem pagamento confirmado
  let res = await hook();
  assert.equal(res.status, 200);
  assert.equal(res.body.paid, false);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
  // pago, mas valor errado nos dois campos
  check = { success: true, paid: true, amount: 9999, paid_amount: 9999 };
  res = await hook();
  assert.equal(res.body.paid, false);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
  // amount exato mas paid_amount divergente também não ativa
  check = { success: true, paid: true, amount: 10000, paid_amount: 9999 };
  res = await hook();
  assert.equal(res.body.paid, false);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
  // paid_amount ausente também não ativa (exige os dois campos exatos)
  check = { success: true, paid: true, amount: 10000 };
  res = await hook();
  assert.equal(res.body.paid, false);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
  // pago exato: ativa o Básico sem vencimento e sem manutenção
  check = PAID;
  res = await hook();
  assert.equal(res.body.paid, true);
  const sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.daysLeft, null);
  assert.equal(sub.expires, false);
  assert.equal(sub.maintenanceStatus, 'not_applicable');
  assert.equal(sub.maintenanceEndsAt, null);
  assert.ok(sub.activatedAt);
  // webhook duplicado + retorno não reativam nem mudam a assinatura
  res = await hook();
  assert.equal(res.body.paid, true);
  const confirm = await c.post('/api/checkout/confirm', {
    order_nsu: nsu, transaction_nsu: 'txn-1', slug: `slug-${nsu}`,
  });
  assert.equal(confirm.body.paid, true);
  assert.equal(confirm.body.already, true);
  const sub2 = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub2.planEndsAt, null);
  assert.equal(sub2.activatedAt, sub.activatedAt);
  assert.equal(sub2.maintenanceEndsAt, null);
  // Básico ativo não tem renovação nem manutenção a cobrar de novo
  const again = await c.post('/api/checkout', {});
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'already_active');
  const samePlan = await c.post('/api/checkout', { planId: 'basico' });
  assert.equal(samePlan.status, 409);
  assert.equal(samePlan.body.error, 'already_active');
  const maint = await c.post('/api/checkout', { type: 'maintenance' });
  assert.equal(maint.status, 409);
  assert.equal(maint.body.error, 'maintenance_not_applicable');
  assert.equal((await c.get('/api/orders')).body.orders.length, 1);
  // acesso completo e link público liberados
  assert.equal((await c.post('/api/services', { name: 'Corte', durationMin: 60, priceCents: 8000 })).status, 201);
  const pub = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.body.paused, false);
  assert.equal(pub.body.services.length, 1);
  // pedido desconhecido no webhook -> 400 (InfinitePay reenvia)
  const unknown = await client(app).post('/api/webhooks/infinitepay', { order_nsu: 'SA-nao-existe' });
  assert.equal(unknown.status, 400);
});

test('retorno/status confirma sem sessão; Básico não renova, upgrade paga só a diferença', async () => {
  const { app } = makeApp(); // mock padrão pago no valor exato do pedido
  const { c } = await registerPending(app);
  const first = await c.post('/api/checkout', {});
  assert.equal(first.body.order.type, 'activation');
  assert.equal(first.body.order.amountCents, 10000);
  const nsu1 = first.body.order.order_nsu;
  const status = await client(app).get(
    `/api/checkout/status?order_nsu=${nsu1}&transaction_nsu=txn-9&slug=slug-${nsu1}`,
  );
  assert.equal(status.body.paid, true);
  assert.equal(status.body.subscription.status, 'active');
  assert.equal(status.body.subscription.planId, 'basico');
  assert.equal(status.body.subscription.planEndsAt, null);
  assert.equal(status.body.subscription.maintenanceStatus, 'not_applicable');
  // status repetido é idempotente (retorno recarregado não cobra nem muda nada)
  const status2 = await client(app).get(
    `/api/checkout/status?order_nsu=${nsu1}&transaction_nsu=txn-9&slug=slug-${nsu1}`,
  );
  assert.equal(status2.body.paid, true);
  assert.equal(status2.body.already, true);
  // não existe renovação do Básico: checkout vazio/mesmo plano/manutenção = 409
  assert.equal((await c.post('/api/checkout', {})).body.error, 'already_active');
  assert.equal((await c.post('/api/checkout', { planId: 'basico' })).body.error, 'already_active');
  assert.equal((await c.post('/api/checkout', { type: 'maintenance' })).body.error, 'maintenance_not_applicable');
  // o próximo pagamento possível é o upgrade: só a diferença de ativação
  // (Empresarial R$ 300,00 - Básico R$ 100,00 = R$ 200,00), com os primeiros
  // 30 dias de manutenção incluídos e ainda sem expiração do plano.
  const second = await c.post('/api/checkout', { type: 'upgrade', planId: 'empresarial' });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(second.body.order.type, 'upgrade');
  assert.equal(second.body.order.fromPlanId, 'basico');
  assert.equal(second.body.order.planId, 'empresarial');
  assert.equal(second.body.order.amountCents, 20000);
  const nsu2 = second.body.order.order_nsu;
  const confirm2 = await c.post('/api/checkout/confirm', {
    order_nsu: nsu2, transaction_nsu: 'txn-10', slug: `slug-${nsu2}`,
  });
  assert.equal(confirm2.body.paid, true);
  assert.equal(confirm2.body.subscription.planId, 'empresarial');
  assert.equal(confirm2.body.subscription.planEndsAt, null);
  assert.equal(confirm2.body.subscription.maintenanceStatus, 'active');
  assert.equal(Date.parse(confirm2.body.subscription.maintenanceEndsAt) - NOW.getTime(), 30 * 86400000);
  const orders = await c.get('/api/orders');
  assert.equal(orders.body.orders.length, 2);
  assert.deepEqual(
    orders.body.orders.map((o) => [o.type, o.amountCents, o.status]).sort(),
    [['activation', 10000, 'paid'], ['upgrade', 20000, 'paid']].sort(),
  );
});

test('estorno revoga só o efeito daquele pedido (upgrade volta ao Básico; ativação volta a pendente)', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerPending(app);
  const pay = async (body, txn) => {
    const co = await c.post('/api/checkout', body);
    assert.equal(co.status, 201, JSON.stringify(co.body));
    const nsu = co.body.order.order_nsu;
    const confirm = await c.post('/api/checkout/confirm', {
      order_nsu: nsu, transaction_nsu: txn, slug: `slug-${nsu}`,
    });
    assert.equal(confirm.body.paid, true, JSON.stringify(confirm.body));
    return nsu;
  };
  const nsu1 = await pay({}, 'txn-a'); // ativação Básico R$ 100,00
  const nsu2 = await pay({ type: 'upgrade', planId: 'empresarial' }, 'txn-b'); // diferença R$ 200,00
  let sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.planId, 'empresarial');
  assert.equal(sub.planEndsAt, null);
  assert.equal(Date.parse(sub.maintenanceEndsAt) - NOW.getTime(), 30 * 86400000);
  // estorna o upgrade: volta ao Básico ativo, sem manutenção e sem expiração
  let res = await client(app).post('/api/webhooks/infinitepay', { order_nsu: nsu2, event: 'refunded' });
  assert.equal(res.body.refunded, true);
  sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.maintenanceStatus, 'not_applicable');
  assert.equal(sub.features.agente24h, false);
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.paused, false);
  // pedido estornado nunca reativa, nem confirmando de novo
  const reconfirm = await c.post('/api/checkout/confirm', {
    order_nsu: nsu2, transaction_nsu: 'txn-b', slug: `slug-${nsu2}`,
  });
  assert.equal(reconfirm.body.paid, false);
  assert.equal(reconfirm.body.refunded, true);
  assert.equal((await c.get('/api/subscription')).body.subscription.planId, 'basico');
  // estorna a ativação: volta a aguardando pagamento e o link público pausa
  res = await client(app).post('/api/webhooks/infinitepay', { order_nsu: nsu1, event: 'chargeback' });
  assert.equal(res.body.refunded, true);
  sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'pending');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.planEndsAt, null);
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.paused, true);
  // estorno duplicado é inofensivo e não muda o estado
  res = await client(app).post('/api/webhooks/infinitepay', { order_nsu: nsu1, event: 'refunded' });
  assert.equal(res.status, 200);
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
});

test('vencimento antigo não expira o Básico: dados, mutações e link público seguem ativos', async () => {
  const { app, store } = makeApp();
  const { c, salon, svc } = await setupSalon(app);
  // simula o modelo antigo (R$ 100/30 dias): status expirado e vencimento no
  // passado gravados no documento. Na semântica atual isso migra para Básico
  // ativo sem expiração — nada pausa, nada entra em modo leitura.
  const row = store.state.salons.find((s) => s.id === salon.id);
  row.subscription.status = 'expired';
  row.subscription.planEndsAt = new Date(NOW.getTime() - 86400000).toISOString();
  const sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.daysLeft, null);
  assert.equal(sub.maintenanceStatus, 'not_applicable');
  // consulta, exportação e dashboard liberados (dados preservados)
  assert.equal((await c.get('/api/appointments?from=2026-12-21&to=2026-12-21')).status, 200);
  assert.equal((await c.get('/api/finance/export.csv')).status, 200);
  assert.equal((await c.get('/api/dashboard')).status, 200);
  // mutação continua liberada: não há modo leitura por vencimento no Básico
  assert.equal((await c.post('/api/services', { name: 'Novo', durationMin: 30, priceCents: 1000 })).status, 201);
  // link público no ar, com serviços e disponibilidade
  const pub = await client(app).get(`/api/public/${salon.slug}`);
  assert.equal(pub.body.paused, false);
  assert.ok(pub.body.services.length >= 1);
  const avail = await client(app).get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&date=2026-12-22`);
  assert.equal(avail.status, 200);
  // e não há o que renovar nem manutenção a pagar
  const co = await c.post('/api/checkout', {});
  assert.equal(co.status, 409);
  assert.equal(co.body.error, 'already_active');
  const maint = await c.post('/api/checkout', { type: 'maintenance' });
  assert.equal(maint.status, 409);
  assert.equal(maint.body.error, 'maintenance_not_applicable');
});

test('legado: salão anterior à versão paga continua ativo sem vencimento', async () => {
  const { app, store } = makeApp();
  const { c, salon } = await setupSalon(app);
  const row = store.state.salons.find((s) => s.id === salon.id);
  delete row.subscription; // como está a conta de teste já publicada
  const sub = (await c.get('/api/subscription')).body.subscription;
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, 'basico');
  assert.equal(sub.legacy, true);
  assert.equal(sub.planEndsAt, null);
  assert.equal(sub.maintenanceStatus, 'not_applicable');
  // legado ativo também não é cobrado de novo pelo Básico
  assert.equal((await c.post('/api/checkout', {})).body.error, 'already_active');
  assert.equal((await c.post('/api/services', { name: 'Extra', durationMin: 30, priceCents: 1000 })).status, 201);
  assert.equal((await client(app).get(`/api/public/${salon.slug}`)).body.paused, false);
});

test('logo: valida tipo/magic/tamanho, troca e remove', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app);
  // SVG recusado
  let res = await c.post('/api/salon/logo', { logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
  assert.equal(res.status, 400);
  // PNG declarado mas conteúdo falso
  res = await c.post('/api/salon/logo', {
    logoDataUrl: `data:image/png;base64,${Buffer.from('nao-e-imagem').toString('base64')}`,
  });
  assert.equal(res.status, 400);
  // grande demais (>300 KB)
  const big = Buffer.alloc(301 * 1024, 1);
  big[0] = 0x89; big[1] = 0x50; big[2] = 0x4e; big[3] = 0x47;
  res = await c.post('/api/salon/logo', { logoDataUrl: `data:image/png;base64,${big.toString('base64')}` });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /300 KB/);
  // válida entra, aparece no salão e no público; remover limpa
  res = await c.post('/api/salon/logo', { logoDataUrl: PNG_1PX });
  assert.equal(res.status, 200);
  assert.equal(res.body.salon.hasLogo, true);
  const slug = res.body.salon.slug;
  assert.equal((await client(app).get(`/api/public/${slug}`)).body.salon.logoDataUrl, PNG_1PX);
  res = await c.del('/api/salon/logo');
  assert.equal(res.status, 200);
  assert.equal(res.body.salon.hasLogo, false);
  // logo inválida no cadastro não cria conta
  const badReg = await client(app).post('/api/auth/register', {
    salonName: 'Logo Ruim', name: 'X', email: 'logo@pago.test',
    password: 'senha-forte-1', logoDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  });
  assert.equal(badReg.status, 400);
});

test('cartão: dados, QR local, link e texto de compartilhamento', async () => {
  const { app } = makeApp();
  const { c, salon } = await registerSalon(app);
  await c.post('/api/salon/logo', { logoDataUrl: PNG_1PX });
  const res = await c.get('/api/salon/card');
  assert.equal(res.status, 200);
  assert.equal(res.body.publicUrl, `https://salao.test/agendar/${salon.slug}`);
  assert.match(res.body.qrSvg, /<svg/);
  assert.equal(res.body.salon.logoDataUrl, PNG_1PX);
  assert.match(res.body.shareText, /Agende seu horário/);
  assert.match(res.body.whatsappShareUrl, /^https:\/\/api\.whatsapp\.com\/send\?text=/);
  // sem login não acessa
  assert.equal((await client(app).get('/api/salon/card')).status, 401);
});

test('isolamento: pedido de outro salão não confirma nem aparece', async () => {
  const { app } = makeApp();
  const a = await registerPending(app);
  const b = await registerSalon(app, { salonName: 'Vizinho', email: 'viz@pago.test' });
  const co = await a.c.post('/api/checkout', {});
  const nsu = co.body.order.order_nsu;
  const confirm = await b.c.post('/api/checkout/confirm', {
    order_nsu: nsu, transaction_nsu: 'txn-x', slug: `slug-${nsu}`,
  });
  assert.equal(confirm.status, 404);
  const ordersB = await b.c.get('/api/orders');
  assert.ok(!ordersB.body.orders.some((o) => o.order_nsu === nsu));
  // A continua pendente (B não ativou nada)
  assert.equal((await a.c.get('/api/subscription')).body.subscription.status, 'pending');
});

test('checkout com InfinitePay fora do ar: 502 e pedido marcado, sem ativar', async () => {
  const fetchImpl = async () => { throw new Error('rede caiu'); };
  const { app, store } = makeApp({ fetchImpl });
  const { c } = await registerPending(app);
  const res = await c.post('/api/checkout', {});
  assert.equal(res.status, 502);
  assert.equal(store.state.orders[0].status, 'checkout_error');
  assert.equal((await c.get('/api/subscription')).body.subscription.status, 'pending');
});

test('Postgres fake: pedido e ativação persistem no documento JSONB', async () => {
  let doc = null;
  const fakeClient = {
    async query(sql, params) {
      if (sql.startsWith('SELECT 1')) return { rows: [{ ok: 1 }] };
      if (sql.includes('CREATE TABLE')) return { rows: [] };
      if (sql.startsWith('INSERT')) { if (!doc) doc = JSON.parse(params[1]); return { rows: [] }; }
      if (sql.includes('FOR UPDATE')) return { rows: [{ doc }] };
      if (sql.startsWith('UPDATE')) { doc = JSON.parse(params[1]); return { rows: [] }; }
      return { rows: [] };
    },
  };
  const store = new PostgresStore({ client: fakeClient });
  const { app } = makeApp({ store });
  const { c } = await registerPending(app);
  const co = await c.post('/api/checkout', {});
  const nsu = co.body.order.order_nsu;
  const confirm = await c.post('/api/checkout/confirm', {
    order_nsu: nsu, transaction_nsu: 'txn-pg', slug: `slug-${nsu}`,
  });
  assert.equal(confirm.body.paid, true);
  assert.equal(doc.orders.length, 1);
  assert.equal(doc.orders[0].status, 'paid');
  assert.equal(doc.orders[0].type, 'activation');
  assert.equal(doc.orders[0].amountCents, 10000);
  assert.equal(doc.salons[0].subscription.status, 'active');
  assert.equal(doc.salons[0].subscription.planId, 'basico');
  assert.equal(doc.salons[0].subscription.planEndsAt, null);
  assert.equal(doc.salons[0].subscription.maintenanceEndsAt, null);
  assert.equal(doc.salons[0].logoDataUrl, PNG_1PX);
});

test('MemoryStore continua sendo o padrão dos testes', async () => {
  const store = new MemoryStore();
  assert.deepEqual(store.state.orders, []);
});

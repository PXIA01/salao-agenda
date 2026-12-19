'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, client, setupSalon, TODAY, TOMORROW } = require('./helpers');

test('página pública não vaza dados internos', async () => {
  const { app } = makeApp();
  const { salon, svc, prof } = await setupSalon(app);
  const anon = client(app);
  const res = await anon.get(`/api/public/${salon.slug}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.salon.name, 'Salão Beleza Pura');
  assert.equal(res.body.services[0].id, svc.id);
  assert.equal(res.body.professionals[0].id, prof.id);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('commissionPct'));
  assert.ok(!raw.includes('passwordHash'));
  assert.ok(!raw.includes('92988880001')); // whatsapp de cliente não vaza
  assert.equal((await anon.get('/api/public/nao-existe')).status, 404);
});

test('agendamento público: antecedência, reusa cliente, resumo', async () => {
  const { app } = makeApp();
  const { c, salon, svc, prof, cli } = await setupSalon(app);
  const anon = client(app);
  // agora 08:00, minAdvance 2h -> hoje 09:00 é cedo demais
  const tooSoon = await anon.post(`/api/public/${salon.slug}/book`, {
    serviceId: svc.id, professionalId: prof.id, date: TODAY, startMin: 540,
    name: 'Cliente Um', whatsapp: '92988880001',
  });
  assert.equal(tooSoon.status, 409);
  assert.equal(tooSoon.body.error, 'too_soon');
  // além de maxAdvanceDays (60)
  const tooFar = await anon.post(`/api/public/${salon.slug}/book`, {
    serviceId: svc.id, professionalId: prof.id, date: '2027-06-01', startMin: 600,
    name: 'Cliente Um', whatsapp: '92988880001',
  });
  assert.equal(tooFar.body.error, 'too_far');
  // amanhã 10:00 ok, reusa o cliente pelo WhatsApp
  const ok = await anon.post(`/api/public/${salon.slug}/book`, {
    serviceId: svc.id, professionalId: 'any', date: TOMORROW, startMin: 600,
    name: 'Cliente Um', whatsapp: '(92) 98888-0001', notes: 'Prefere a Ana',
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.appointment.clientId, cli.id);
  assert.equal(ok.body.appointment.source, 'publico');
  assert.match(ok.body.message, /Corte/);
  assert.equal((await c.get('/api/clients')).body.clients.length, 1);
  // disponibilidade pública esconde horários dentro da antecedência mínima
  const avail = await anon.get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&date=${TODAY}`);
  assert.ok(avail.body.slots.every((s) => s.startMin >= 600));
});

test('público: honeypot não cria e rate limit barra spam', async () => {
  const { app } = makeApp({ publicRateLimit: { max: 3, windowMs: 60 * 60 * 1000 } });
  const { c, salon, svc, prof } = await setupSalon(app);
  const anon = client(app);
  const bot = await anon.post(`/api/public/${salon.slug}/book`, {
    serviceId: svc.id, professionalId: prof.id, date: TOMORROW, startMin: 600,
    name: 'Bot', whatsapp: '92977770000', website: 'http://spam.example',
  });
  assert.equal(bot.status, 201);
  assert.equal(bot.body.appointment, null);
  assert.equal((await c.get('/api/appointments')).body.appointments.length, 0);
  // 3 reservas ok (horários distintos), 4ª do mesmo IP/telefone -> 429
  let last;
  for (const startMin of [600, 660, 780, 840]) {
    last = await anon.post(`/api/public/${salon.slug}/book`, {
      serviceId: svc.id, professionalId: prof.id, date: TOMORROW, startMin,
      name: 'Spam', whatsapp: '92977770001',
    }, { ip: '9.9.9.9' });
  }
  assert.equal(last.status, 429);
  assert.equal((await c.get('/api/appointments')).body.appointments.length, 3);
});

test('pagamento calcula comissão; resumo, a receber e CSV', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const a1 = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  })).body.appointment;
  await c.post(`/api/appointments/${a1.id}/status`, { status: 'concluido' });
  // sinal + restante, com desconto e gorjeta
  const p1 = await c.post('/api/payments', {
    appointmentId: a1.id, amountCents: 3000, method: 'pix', kind: 'sinal',
  });
  assert.equal(p1.body.payment.commissionCents, 1200); // 40% de 3000
  const p2 = await c.post('/api/payments', {
    appointmentId: a1.id, amountCents: 7000, method: 'cartao', kind: 'pagamento',
    discountCents: 500, tipCents: 1000,
  });
  assert.equal(p2.body.payment.commissionCents, 2800);
  assert.equal((await c.post('/api/payments', {
    appointmentId: a1.id, amountCents: 100, method: 'cheque',
  })).status, 400);
  // segundo atendimento concluído sem pagamento -> a receber
  const a2 = (await c.post('/api/appointments', {
    clientName: 'Devedora', clientWhatsapp: '92988880007',
    professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 780,
  })).body.appointment;
  await c.post(`/api/appointments/${a2.id}/status`, { status: 'concluido' });

  const summary = await c.get(`/api/finance/summary?from=${TODAY}&to=${TODAY}`);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.totals.grossCents, 10000);
  assert.equal(summary.body.totals.commissionCents, 4000);
  assert.equal(summary.body.totals.netCents, 10500);
  assert.equal(summary.body.byMethod.find((m) => m.method === 'pix').totalCents, 3000);
  assert.equal(summary.body.byProfessional[0].commissionCents, 4000);
  assert.equal(summary.body.byService[0].totalCents, 10000);
  assert.equal(summary.body.receivable.totalCents, 10000);
  assert.equal(summary.body.receivable.items[0].clientName, 'Devedora');
  assert.equal(summary.body.dayClosing.totalCents, 10000);

  const csv = await c.get(`/api/finance/export.csv?from=${TODAY}&to=${TODAY}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.equal(typeof csv.body, 'string');
  assert.match(csv.body, /data;cliente;profissional/);
  assert.match(csv.body, /Cliente Um;Ana;Corte;sinal;pix;3000/);
});

test('profissional vê só a própria comissão; recepção sem financeiro', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const prof2 = (await c.post('/api/professionals', { name: 'Bia', commissionPct: 50, serviceIds: [svc.id] })).body.professional;
  for (const [p, startMin] of [[prof, 600], [prof2, 600]]) {
    const a = (await c.post('/api/appointments', {
      clientId: cli.id, professionalId: p.id, serviceId: svc.id, date: TODAY, startMin,
    })).body.appointment;
    await c.post(`/api/appointments/${a.id}/status`, { status: 'concluido' });
    await c.post('/api/payments', { appointmentId: a.id, amountCents: 10000, method: 'dinheiro' });
  }
  const inv = await c.post('/api/invites', { role: 'profissional', professionalId: prof.id });
  const ana = client(app);
  await ana.post('/api/auth/accept-invite', {
    code: inv.body.code, name: 'Ana', email: 'ana@test.dev', password: 'senha-forte-1',
  });
  const mine = await ana.get('/api/payments');
  assert.equal(mine.body.payments.length, 1);
  assert.equal(mine.body.payments[0].professionalId, prof.id);
  const summary = await ana.get('/api/finance/summary');
  assert.equal(summary.body.byProfessional.length, 1);
  assert.equal(summary.body.totals.commissionCents, 4000);
  assert.equal((await ana.post('/api/payments', { appointmentId: 'x', amountCents: 1, method: 'pix' })).status, 403);
});

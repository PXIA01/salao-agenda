'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, setupSalon, TODAY, TOMORROW } = require('./helpers');

test('disponibilidade respeita horário do salão, intervalo e duração', async () => {
  const { app } = makeApp();
  const { c, svc, prof } = await setupSalon(app);
  // Segunda 09-18, intervalo 12-13, serviço 60min, passo 30
  const res = await c.get(`/api/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  assert.equal(res.status, 200);
  const starts = res.body.slots.map((s) => s.startMin);
  assert.equal(starts[0], 540); // 09:00
  assert.ok(!starts.includes(690)); // 11:30 terminaria 12:30, invade intervalo
  assert.ok(starts.includes(660)); // 11:00-12:00 ok
  assert.ok(!starts.includes(720)); // 12:00 intervalo
  assert.ok(starts.includes(780)); // 13:00 volta
  assert.equal(starts[starts.length - 1], 1020); // 17:00-18:00
  assert.equal(res.body.slots[0].label, '09:00');
  assert.equal(res.body.slots[0].endMin, 600);
  // Domingo fechado (2026-12-27)
  const sun = await c.get(`/api/availability?serviceId=${svc.id}&date=2026-12-27`);
  assert.equal(sun.body.slots.length, 0);
  // professionalId vazio/any = todos que executam
  const prof2 = (await c.post('/api/professionals', { name: 'Bia', serviceIds: [svc.id] })).body.professional;
  const any = await c.get(`/api/availability?serviceId=${svc.id}&professionalId=any&date=${TODAY}`);
  const profIds = new Set(any.body.slots.map((s) => s.professionalId));
  assert.ok(profIds.has(prof.id) && profIds.has(prof2.id));
});

test('horário próprio do profissional estreita a janela', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  await c.put(`/api/professionals/${prof.id}`, {
    hours: { 1: { closed: false, open: '10:00', close: '16:00', breakStart: '', breakEnd: '' } },
  });
  const res = await c.get(`/api/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  const starts = res.body.slots.map((s) => s.startMin);
  assert.equal(starts[0], 600);
  assert.equal(starts[starts.length - 1], 900); // 15:00-16:00
  const early = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 540,
  });
  assert.equal(early.status, 409);
  assert.equal(early.body.error, 'closed');
});

test('conflito por duração, encaixe (fitIn) e horário fechado', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const a1 = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  });
  assert.equal(a1.status, 201);
  assert.equal(a1.body.appointment.endMin, 660);
  assert.equal(a1.body.appointment.clientName, 'Cliente Um');
  assert.equal(a1.body.appointment.professionalColor, '#db2777');
  assert.equal(a1.body.appointment.priceCents, 10000);
  // sobreposição parcial (10:30) conflita
  const clash = await c.post('/api/appointments', {
    clientName: 'Outra', clientWhatsapp: '92988880002',
    professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 630,
  });
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error, 'slot_taken');
  // encaixe ignora conflito de agenda...
  const fit = await c.post('/api/appointments', {
    clientName: 'Encaixe', clientWhatsapp: '92988880003',
    professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 630, fitIn: true,
  });
  assert.equal(fit.status, 201);
  assert.equal(fit.body.appointment.fitIn, true);
  // ...mas não horário fechado (domingo / antes de abrir)
  const sunday = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: '2026-12-27', startMin: 600, fitIn: true,
  });
  assert.equal(sunday.status, 409);
  const beforeOpen = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 480, fitIn: true,
  });
  assert.equal(beforeOpen.status, 409);
  // intervalo também barra
  const lunch = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 720,
  });
  assert.equal(lunch.body.error, 'break');
});

test('bloqueios: profissional e salão inteiro', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const block = await c.post('/api/blocks', {
    professionalId: prof.id, date: TODAY, startMin: 840, endMin: 960, reason: 'Consulta médica',
  });
  assert.equal(block.status, 201);
  const during = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 900,
  });
  assert.equal(during.status, 409);
  assert.equal(during.body.error, 'blocked');
  const avail = await c.get(`/api/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  assert.ok(!avail.body.slots.some((s) => s.startMin >= 840 && s.startMin < 960));
  await c.del(`/api/blocks/${block.body.block.id}`);
  const after = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 900,
  });
  assert.equal(after.status, 201);
  // bloqueio do salão (professionalId null) vale para todos
  await c.post('/api/blocks', { professionalId: null, date: TOMORROW, startMin: 540, endMin: 1080, reason: 'Feriado' });
  const closed = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TOMORROW, startMin: 600,
  });
  assert.equal(closed.body.error, 'blocked');
});

test('remarcação, status e cancelamento liberam o horário', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const a = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  })).body.appointment;
  const b = (await c.post('/api/appointments', {
    clientName: 'B', clientWhatsapp: '92988880009',
    professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 780,
  })).body.appointment;
  // remarcar para cima do outro conflita
  assert.equal((await c.post(`/api/appointments/${a.id}/reschedule`, { date: TODAY, startMin: 780 })).status, 409);
  const moved = await c.post(`/api/appointments/${a.id}/reschedule`, { date: TOMORROW, startMin: 600 });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.appointment.date, TOMORROW);
  // status inválido / fluxo
  assert.equal((await c.post(`/api/appointments/${b.id}/status`, { status: 'voando' })).status, 400);
  for (const s of ['confirmado', 'chegou', 'em_atendimento', 'concluido']) {
    assert.equal((await c.post(`/api/appointments/${b.id}/status`, { status: s })).body.appointment.status, s);
  }
  // DELETE cancela e libera
  const d = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 900,
  })).body.appointment;
  const cancelled = await c.del(`/api/appointments/${d.id}`);
  assert.equal(cancelled.body.appointment.status, 'cancelado');
  const rebook = await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 900,
  });
  assert.equal(rebook.status, 201);
  // filtros da listagem
  const filtered = await c.get(`/api/appointments?from=${TODAY}&to=${TODAY}&status=cancelado`);
  assert.equal(filtered.body.appointments.length, 1);
});

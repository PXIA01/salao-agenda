'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, client, registerSalon, setupSalon, TODAY } = require('./helpers');

test('register cria salão+dono, slug normalizado, cookie HttpOnly e 8 códigos', async () => {
  const { app } = makeApp();
  const c = client(app);
  const res = await c.post('/api/auth/register', {
    salonName: 'Salão Beleza Pura & Cia', name: 'Maria', email: 'Maria@Salao.Test', password: 'senha-forte-1',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.salon.slug, 'salao-beleza-pura-cia');
  assert.equal(res.body.user.role, 'dono');
  assert.equal(res.body.user.email, 'maria@salao.test');
  assert.equal(res.body.recoveryCodes.length, 8);
  assert.match(res.headers['set-cookie'], /HttpOnly/);
  const me = await c.get('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.salon.name, 'Salão Beleza Pura & Cia');
  // slug repetido com slug explícito -> 409; e-mail repetido -> 409
  const c2 = client(app);
  const dupSlug = await c2.post('/api/auth/register', {
    salonName: 'Outro', slug: 'salao-beleza-pura-cia', name: 'X', email: 'x@test.dev', password: 'senha-forte-1',
  });
  assert.equal(dupSlug.status, 409);
  const dupEmail = await c2.post('/api/auth/register', {
    salonName: 'Outro', name: 'X', email: 'maria@salao.test', password: 'senha-forte-1',
  });
  assert.equal(dupEmail.status, 409);
  // mesmo nome sem slug explícito gera slug-2
  const auto = await c2.post('/api/auth/register', {
    salonName: 'Salão Beleza Pura & Cia', name: 'Y', email: 'y@test.dev', password: 'senha-forte-1',
  });
  assert.equal(auto.body.salon.slug, 'salao-beleza-pura-cia-2');
});

test('login/logout e sessão inválida', async () => {
  const { app } = makeApp();
  await registerSalon(app);
  const c = client(app);
  assert.equal((await c.get('/api/me')).status, 401);
  const wrong = await c.post('/api/auth/login', { email: 'maria@salao.test', password: 'errada-123' });
  assert.equal(wrong.status, 401);
  const ok = await c.post('/api/auth/login', { email: 'maria@salao.test', password: 'senha-forte-1' });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/me')).status, 200);
  await c.post('/api/auth/logout', {});
  assert.equal((await c.get('/api/me')).status, 401);
});

test('CSRF: mutação autenticada com Origin estranha é barrada; sem JSON idem', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app);
  const evil = await c.post('/api/services', { name: 'X' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal(evil.body.error, 'csrf');
  const same = await c.post('/api/services', { name: 'Corte', durationMin: 30, priceCents: 100 },
    { headers: { origin: 'http://localhost' } });
  assert.equal(same.status, 201);
  const notJson = await app.handle({
    method: 'POST', path: '/api/services', query: {},
    headers: { 'content-type': 'text/plain', cookie: c.cookie, host: 'localhost' },
    body: 'name=X', ip: '1.2.3.4',
  });
  assert.equal(notJson.status, 415);
});

test('recovery: reset com código derruba sessões; regenerar invalida antigos', async () => {
  const { app } = makeApp();
  const { c, recoveryCodes } = await registerSalon(app);
  const anon = client(app);
  const badCode = await anon.post('/api/auth/recovery/reset', {
    email: 'maria@salao.test', code: 'XXXX-XXXX-XXXX', newPassword: 'nova-senha-1',
  });
  assert.equal(badCode.status, 400);
  const ok = await anon.post('/api/auth/recovery/reset', {
    email: 'maria@salao.test', code: recoveryCodes[0], newPassword: 'nova-senha-1',
  });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/me')).status, 401); // sessão antiga derrubada
  // código usado não serve de novo
  const reuse = await anon.post('/api/auth/recovery/reset', {
    email: 'maria@salao.test', code: recoveryCodes[0], newPassword: 'outra-senha-1',
  });
  assert.equal(reuse.status, 400);
  const c2 = client(app);
  assert.equal((await c2.post('/api/auth/login', { email: 'maria@salao.test', password: 'nova-senha-1' })).status, 200);
  // regenerar exige senha e invalida os códigos restantes antigos
  assert.equal((await c2.post('/api/auth/recovery/regenerate', { password: 'errada' })).status, 401);
  const regen = await c2.post('/api/auth/recovery/regenerate', { password: 'nova-senha-1' });
  assert.equal(regen.body.recoveryCodes.length, 8);
  const oldCode = await anon.post('/api/auth/recovery/reset', {
    email: 'maria@salao.test', code: recoveryCodes[1], newPassword: 'terceira-1',
  });
  assert.equal(oldCode.status, 400);
});

test('convites e perfis: gerente não convida dono; profissional só própria agenda', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  // convida gerente
  const invG = await c.post('/api/invites', { role: 'gerente', email: 'gerente@test.dev' });
  assert.equal(invG.status, 201);
  assert.ok(invG.body.code && invG.body.expiresAt);
  const gerente = client(app);
  const accG = await gerente.post('/api/auth/accept-invite', {
    code: invG.body.code, name: 'Gerente', email: 'gerente@test.dev', password: 'senha-forte-1',
  });
  assert.equal(accG.status, 201);
  assert.equal(accG.body.user.role, 'gerente');
  // gerente não convida dono, mas convida recepção
  assert.equal((await gerente.post('/api/invites', { role: 'dono' })).status, 403);
  const invR = await gerente.post('/api/invites', { role: 'recepcao' });
  assert.equal(invR.status, 201);
  const recepcao = client(app);
  await recepcao.post('/api/auth/accept-invite', {
    code: invR.body.code, name: 'Recepção', email: 'rec@test.dev', password: 'senha-forte-1',
  });
  // recepção: agenda e clientes sim; config/financeiro/usuários não
  assert.equal((await recepcao.put('/api/salon', { name: 'Hack' })).status, 403);
  assert.equal((await recepcao.get('/api/finance/summary')).status, 403);
  assert.equal((await recepcao.post('/api/invites', { role: 'recepcao' })).status, 403);
  assert.equal((await recepcao.post('/api/services', { name: 'X' })).status, 403);
  const apptRec = await recepcao.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  });
  assert.equal(apptRec.status, 201);
  // profissional vinculado à Ana
  const invP = await c.post('/api/invites', { role: 'profissional', professionalId: prof.id });
  const ana = client(app);
  const accP = await ana.post('/api/auth/accept-invite', {
    code: invP.body.code, name: 'Ana', email: 'ana@test.dev', password: 'senha-forte-1',
  });
  assert.equal(accP.body.user.professionalId, prof.id);
  const profs = await c.get('/api/professionals');
  assert.equal(profs.body.professionals[0].userId, accP.body.user.id);
  // outra profissional + agendamento dela: Ana não vê nem altera
  const prof2 = (await c.post('/api/professionals', { name: 'Bia', serviceIds: [svc.id] })).body.professional;
  await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof2.id, serviceId: svc.id, date: TODAY, startMin: 600,
  });
  const anaList = await ana.get(`/api/appointments?from=${TODAY}&to=${TODAY}`);
  assert.equal(anaList.body.appointments.length, 1);
  assert.equal(anaList.body.appointments[0].professionalId, prof.id);
  const biaAppt = (await c.get(`/api/appointments?professionalId=${prof2.id}`)).body.appointments[0];
  assert.equal((await ana.post(`/api/appointments/${biaAppt.id}/status`, { status: 'confirmado' })).status, 403);
  assert.equal((await ana.post('/api/appointments', {
    clientId: cli.id, professionalId: prof2.id, serviceId: svc.id, date: TODAY, startMin: 780,
  })).status, 403);
  // convite usado/expirado não aceita de novo
  const reuse = await client(app).post('/api/auth/accept-invite', {
    code: invP.body.code, name: 'Clone', email: 'clone@test.dev', password: 'senha-forte-1',
  });
  assert.equal(reuse.status, 400);
});

test('isolamento total entre salões', async () => {
  const { app } = makeApp();
  const a = await setupSalon(app);
  const b = await setupSalon(app, { salonName: 'Outro Salão', email: 'outro@salao.test' });
  assert.equal((await b.c.get('/api/services')).body.services.length, 1);
  assert.notEqual((await b.c.get('/api/services')).body.services[0].id, a.svc.id);
  assert.equal((await b.c.put(`/api/services/${a.svc.id}`, { name: 'Invadido' })).status, 404);
  assert.equal((await b.c.del(`/api/clients/${a.cli.id}`)).status, 404);
  const appt = await a.c.post('/api/appointments', {
    clientId: a.cli.id, professionalId: a.prof.id, serviceId: a.svc.id, date: TODAY, startMin: 600,
  });
  assert.equal((await b.c.get(`/api/appointments/${appt.body.appointment.id}`)).status, 404);
  assert.equal((await b.c.post('/api/payments', {
    appointmentId: appt.body.appointment.id, amountCents: 100, method: 'pix',
  })).status, 404);
  // agendar usando cliente/profissional do outro salão falha
  assert.equal((await b.c.post('/api/appointments', {
    clientId: a.cli.id, professionalId: b.prof.id, serviceId: b.svc.id, date: TODAY, startMin: 600,
  })).status, 404);
});

test('CRUD soft-delete e stats do cliente', async () => {
  const { app } = makeApp();
  const { c, svc, prof, cli } = await setupSalon(app);
  const appt = (await c.post('/api/appointments', {
    clientId: cli.id, professionalId: prof.id, serviceId: svc.id, date: TODAY, startMin: 600,
  })).body.appointment;
  await c.post(`/api/appointments/${appt.id}/status`, { status: 'concluido' });
  await c.post('/api/payments', { appointmentId: appt.id, amountCents: 10000, method: 'pix' });
  const got = await c.get(`/api/clients/${cli.id}`);
  assert.deepEqual(got.body.client.stats, {
    visits: 1, noShows: 0, totalSpentCents: 10000, lastVisit: TODAY,
  });
  await c.del(`/api/services/${svc.id}`);
  const svcs = await c.get('/api/services');
  assert.equal(svcs.body.services[0].active, false);
  await c.del(`/api/clients/${cli.id}`);
  assert.equal((await c.get('/api/clients')).body.clients.length, 0);
  assert.equal((await c.get('/api/clients?includeArchived=1')).body.clients.length, 1);
});

test('salon PUT valida horários e slug único', async () => {
  const { app } = makeApp();
  const { c } = await registerSalon(app);
  await registerSalon(app, { salonName: 'Vizinho', email: 'viz@test.dev' });
  assert.equal((await c.put('/api/salon', { slug: 'vizinho' })).status, 409);
  const ok = await c.put('/api/salon', {
    slug: 'Beleza Pura', whatsapp: '(92) 98888-0000', minAdvanceHours: 1, slotStepMin: 15,
    hours: { 1: { closed: false, open: '08:00', close: '20:00', breakStart: '12:00', breakEnd: '13:00' } },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.salon.slug, 'beleza-pura');
  assert.equal(ok.body.salon.whatsapp, '92988880000');
  assert.equal(ok.body.salon.hours[1].open, '08:00');
  assert.equal(ok.body.salon.hours[2].open, '09:00'); // demais dias preservados
  assert.equal((await c.put('/api/salon', { hours: { 1: { open: '25:00' } } })).status, 400);
});

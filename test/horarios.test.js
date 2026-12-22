'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeApp, setupSalon, registerSalon, client, TODAY } = require('./helpers');

const openDay = (open = '08:00', close = '19:00', breakStart = '12:00', breakEnd = '13:00') =>
  ({ closed: false, open, close, breakStart, breakEnd });
const closedDay = { closed: true, open: '09:00', close: '18:00', breakStart: '12:00', breakEnd: '13:00' };

test('toggle de cada dia salva, relê e alterna aberto/fechado sem inverter', async () => {
  const { app } = makeApp();
  const { c } = await setupSalon(app);
  for (let day = 0; day <= 6; day++) {
    const closed = await c.put('/api/salon', { hours: { [day]: closedDay } });
    assert.equal(closed.status, 200);
    assert.equal(closed.body.salon.hours[day].closed, true);
    assert.equal((await c.get('/api/salon')).body.salon.hours[day].closed, true);

    const opened = await c.put('/api/salon', { hours: { [day]: { ...openDay(), isOpen: true, closed: undefined } } });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.salon.hours[day].closed, false);
    assert.equal((await c.get('/api/salon')).body.salon.hours[day].open, '08:00');
  }
  // legado: string "false" não pode virar fechado por truthiness
  const legacy = await c.put('/api/salon', { hours: { 1: { closed: 'false', open: '07:30', close: '20:00', breakStart: '', breakEnd: '' } } });
  assert.equal(legacy.body.salon.hours[1].closed, false);
  assert.equal(legacy.body.salon.openingStatus.todayWeekday, 1);
  assert.equal(legacy.body.salon.openingStatus.isOpenNow, true);
  assert.match(legacy.body.salon.openingStatus.label, /Aberto agora · fecha às 20:00/);
});

test('horários salvos alimentam link público, status de hoje e slots', async () => {
  const { app } = makeApp();
  const { c, salon, svc, prof } = await setupSalon(app);
  await c.put('/api/salon', {
    minAdvanceHours: 0,
    hours: {
      0: closedDay,
      1: openDay('08:00', '12:00', '', ''),
      2: openDay('10:00', '16:00', '12:00', '13:00'),
      3: closedDay, 4: openDay(), 5: openDay(), 6: openDay('09:00', '14:00', '', ''),
    },
  });
  const pub = await c.get(`/api/public/${salon.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.salon.hours[1].open, '08:00');
  assert.equal(pub.body.salon.openingStatus.todayLabel, '08:00 às 12:00 · sem intervalo');
  assert.equal(pub.body.salon.openingStatus.weekly.find((d) => d.weekday === 0).label, 'Fechado');

  const monday = await c.get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  assert.deepEqual(monday.body.slots.map((s) => s.startMin), [480, 510, 540, 570, 600, 630, 660]);
  assert.equal(monday.body.dayHours.closed, false);

  const wednesday = await c.get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=2026-12-23`);
  assert.equal(wednesday.body.slots.length, 0);
  assert.equal(wednesday.body.dayHours.closed, true);
  assert.equal(wednesday.body.dayHours.label, 'Fechado');
});

test('validação de horários é clara em pt-BR e não apaga o anterior', async () => {
  const { app } = makeApp();
  const { c } = await setupSalon(app);
  await c.put('/api/salon', { hours: { 1: openDay('08:00', '18:00') } });
  const cases = [
    [{ 1: openDay('18:00', '08:00') }, /segunda-feira.*fechamento.*depois da abertura/],
    [{ 2: { closed: false, open: '09:00', close: '18:00', breakStart: '12:00', breakEnd: '' } }, /terça-feira.*início e o fim do intervalo/],
    [{ 3: openDay('09:00', '18:00', '13:00', '12:00') }, /quarta-feira.*fim do intervalo/],
    [{ 4: openDay('09:00', '18:00', '07:00', '08:00') }, /quinta-feira.*intervalo.*entre a abertura e o fechamento/],
    [{ 5: openDay('25:00', '18:00') }, /Horário inválido/],
  ];
  for (const [hours, pattern] of cases) {
    const res = await c.put('/api/salon', { hours });
    assert.equal(res.status, 400);
    assert.match(res.body.message, pattern);
  }
  assert.equal((await c.get('/api/salon')).body.salon.hours[1].open, '08:00');
});

test('profissional usa horário do salão ou próprio, com folga semanal e retorno ao padrão', async () => {
  const { app } = makeApp();
  const { c, salon, svc, prof } = await setupSalon(app);
  assert.equal(prof.hours, null);
  assert.equal(prof.usesSalonHours, true);

  const own = await c.put(`/api/professionals/${prof.id}`, {
    hours: { 1: closedDay, 2: openDay('10:00', '15:00', '', '') },
  });
  assert.equal(own.body.professional.usesSalonHours, false);
  assert.equal(own.body.professional.hours[1].closed, true);
  const monday = await c.get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  assert.equal(monday.body.slots.length, 0);

  const back = await c.put(`/api/professionals/${prof.id}`, { hours: null });
  assert.equal(back.body.professional.hours, null);
  assert.equal(back.body.professional.usesSalonHours, true);
  const mondayAgain = await c.get(`/api/public/${salon.slug}/availability?serviceId=${svc.id}&professionalId=${prof.id}&date=${TODAY}`);
  assert.ok(mondayAgain.body.slots.length > 0);
});

test('isolamento e permissão: recepção não altera horários e outro salão não é afetado', async () => {
  const { app } = makeApp();
  const a = await setupSalon(app);
  const b = await registerSalon(app, { salonName: 'Outro Salão', email: 'outro@salao.test' });
  await a.c.put('/api/salon', { hours: { 1: closedDay } });
  assert.equal((await b.c.get('/api/salon')).body.salon.hours[1].closed, false);

  const invite = await a.c.post('/api/invites', { role: 'recepcao', email: 'rec-horarios@salao.test' });
  const rec = client(app);
  await rec.post('/api/auth/accept-invite', {
    code: invite.body.code, name: 'Recepção', email: 'rec-horarios@salao.test', password: 'senha-forte-2',
  });
  assert.equal((await rec.put('/api/salon', { hours: { 1: openDay() } })).status, 403);
  assert.equal((await rec.put(`/api/professionals/${a.prof.id}`, { hours: { 1: openDay() } })).status, 403);
  assert.equal((await a.c.get('/api/salon')).body.salon.hours[1].closed, true);
});

test('frontend: interruptor Aberto, presets, cópia, resumo e status público', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(js, /role="switch" name="' \+ prefix \+ "-openDay-"/);
  assert.match(js, /closed: !\(openEl && openEl\.checked\)/);
  assert.doesNotMatch(js, /DAY_NAMES\[day\] \+ " fechado"/);
  assert.match(js, /Copiar p\/ seg–sex/);
  assert.match(js, /Copiar p\/ todos/);
  assert.match(js, /data-hours-preset="padrao"/);
  assert.match(js, /data-hours-preset="fechar-fds"/);
  assert.match(js, /data-hours-summary/);
  assert.match(js, /Usar os horários do salão/);
  assert.match(js, /Salvar horários/);
  assert.match(js, /publicHoursHtml\(p\.salon\)/);
  assert.match(js, /Aberto agora|openingStatus/);
  assert.match(css, /\.switch input:checked\+span/);
  assert.match(css, /@media\(max-width:420px\)/);
});

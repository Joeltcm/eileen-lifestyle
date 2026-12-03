import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let servidor;
let api;
let db;

// Fechas de NEGOCIO en horario de Panamá. La BD corre en America/Panama, así
// que "hoy"/"este mes" deben construirse en esa zona: hacerlo con toISOString()
// (UTC) o .getDate() (TZ de la máquina) desalinea las pruebas de current_date
// cerca de medianoche y las volvía dependientes de la hora del sistema. Los
// instantes de sesión (starts_at) sí pueden seguir en toISOString(): son un
// momento, no una fecha de calendario, y el servidor los convierte a Panamá.
const partesPanama = (d = new Date()) => {
  const [a, m, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).split('-');
  return { iso: `${a}-${m}-${dia}`, y: +a, m: +m, d: +dia, ym: `${a}-${m}` };
};
const hoyPa = () => partesPanama().iso;
const enDiasPa = n => partesPanama(new Date(Date.now() + n * 24 * 3600_000));
const desplazarDiasPa = (fecha, dias) => {
  const base = new Date(`${fecha}T12:00:00-05:00`);
  base.setUTCDate(base.getUTCDate() + dias);
  return partesPanama(base).iso;
};
const instantePa = (fecha, hora) => new Date(`${fecha}T${hora}:00-05:00`).toISOString();
// Día de corte (15) más reciente que quede a 20 días o más de hoy. Antes se usaba "hoy − 20" con el corte fijo en 15: un día de cada mes la clase caía justo en la frontera del ciclo y la prueba fallaba sola (06-10-2026).
const ultimoCorte15 = () => {
  const base = desplazarDiasPa(hoyPa(), -20);
  return base.slice(8, 10) >= '15' ? `${base.slice(0, 8)}15` : `${desplazarDiasPa(`${base.slice(0, 8)}01`, -1).slice(0, 8)}15`;
};
const mesActualPa = () => partesPanama().ym + '-01';
const mesDe = fecha => String(fecha).slice(0, 7);
const desplazarMesInicioPa = (fecha, meses) => {
  const base = new Date(`${String(fecha).slice(0, 7)}-01T12:00:00-05:00`);
  base.setUTCMonth(base.getUTCMonth() + meses);
  return partesPanama(base).iso;
};
const cicloCortePa = (referencia, cutoff) => {
  const [year, month, day] = referencia.split('-').map(Number);
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const corte = (y, m) => `${y}-${String(m).padStart(2, '0')}-${String(Math.min(cutoff, daysInMonth(y, m))).padStart(2, '0')}`;
  const currentCutoff = corte(year, month);
  let startYear = year; let startMonth = month;
  if (referencia < currentCutoff) {
    if (startMonth === 1) { startYear -= 1; startMonth = 12; } else startMonth -= 1;
  }
  const inicio = corte(startYear, startMonth);
  let endYear = startYear; let endMonth = startMonth + 1;
  if (endMonth === 13) { endYear += 1; endMonth = 1; }
  return { inicio, vence: corte(endYear, endMonth) };
};

before(async () => {
  servidor = await levantar();
  api = cliente(servidor.base);
  db = postgres(servidor.databaseUrl, { connection: { TimeZone: 'America/Panama' } });
}, { timeout: 90_000 });

after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

describe('migraciones y arranque', () => {
  test('la base vacía queda utilizable y el servicio responde', async () => {
    const { estado, datos } = await api.get('/health');
    assert.equal(estado, 200);
    assert.equal(datos.status, 'ok');
    assert.ok(datos.databaseTime, 'debe poder consultar la base');
  });
});

describe('autenticación', () => {
  test('sin token no se llega a los datos', async () => {
    assert.equal((await api.get('/api/clients')).estado, 401);
  });

  test('el setup exige el token de configuración', async () => {
    const { estado } = await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': 'equivocado' });
    assert.equal(estado, 403);
  });

  test('crea la cuenta administradora y devuelve sesión', async () => {
    const { estado, datos } = await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
    assert.equal(estado, 201);
    assert.equal(datos.user.role, 'admin');
    assert.ok(datos.token);
    api.usarToken(datos.token);
  });

  test('la cuenta administradora no se crea dos veces', async () => {
    const { estado } = await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
    assert.equal(estado, 409);
  });

  test('entra con la contraseña correcta', async () => {
    const { estado, datos } = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
    assert.equal(estado, 200);
    assert.ok(datos.token);
  });

  test('rechaza la contraseña equivocada sin decir si el correo existe', async () => {
    const malo = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: 'no-es' });
    const inexistente = await api.post('/api/auth/login', { email: 'nadie@prueba.test', password: 'no-es' });
    assert.equal(malo.estado, 401);
    assert.equal(inexistente.estado, 401);
    assert.equal(malo.datos.error, inexistente.datos.error, 'el mensaje no debe delatar la cuenta');
  });

  test('la bitácora es solo para superadmin: admin recibe 403', async () => {
    assert.equal((await api.get('/api/audit-log?limit=1')).estado, 403, 'admin no puede ver la bitácora');
  });

  test('promover a superadmin para las pruebas de auditoría y diagnósticos', async () => {
    await db`UPDATE users SET role = 'superadmin' WHERE email = ${CREDENCIALES.email}`;
    const { estado, datos } = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
    assert.equal(estado, 200);
    assert.equal(datos.user.role, 'superadmin');
    api.usarToken(datos.token);
    assert.equal((await api.get('/api/audit-log?limit=1')).estado, 200, 'superadmin sí puede ver la bitácora');
  });
});

describe('freno a la fuerza bruta', () => {
  test('bloquea tras varios fallos y lo dice con Retry-After', async () => {
    const correo = 'objetivo@prueba.test';
    let bloqueado = null;
    for (let intento = 1; intento <= 12; intento++) {
      const { estado, cabeceras } = await api.post('/api/auth/login', { email: correo, password: 'mal' });
      if (estado === 429) { bloqueado = { intento, retry: cabeceras.get('retry-after') }; break; }
      assert.equal(estado, 401);
    }
    assert.ok(bloqueado, 'debería haber bloqueado');
    assert.equal(bloqueado.intento, 9, 'bloquea al noveno intento');
    assert.ok(Number(bloqueado.retry) > 0, 'debe indicar cuánto esperar');
  });

  test('no salpica a otras cuentas', async () => {
    const { estado } = await api.post('/api/auth/login', { email: 'ajeno@prueba.test', password: 'mal' });
    assert.equal(estado, 401, 'otra cuenta debe poder seguir intentando');
  });

  test('entrar bien limpia el contador de esa cuenta', async () => {
    for (let i = 0; i < 5; i++) await api.post('/api/auth/login', { email: CREDENCIALES.email, password: 'mal' });
    const bien = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
    assert.equal(bien.estado, 200);
    const despues = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: 'mal' });
    assert.equal(despues.estado, 401, 'no debe arrastrar los fallos anteriores');
  });
});

describe('planes comerciales', () => {
  test('la mensualidad exige sesiones por mes', async () => {
    const { estado } = await api.post('/api/plans', { name: 'Sin sesiones', billingModel: 'monthly', price: 100 });
    assert.equal(estado, 400);
  });

  test('las sesiones individuales no las exigen', async () => {
    const { estado, datos } = await api.post('/api/plans', { name: 'Suelta', billingModel: 'single', price: 35 });
    assert.equal(estado, 201);
    assert.equal(datos.billing_model, 'single');
    assert.equal(datos.sessions_included, null, 'no hay bolsa de sesiones');
    assert.equal(datos.validity_days, null, 'no hay vigencia');
  });

  test('el paquete guarda sesiones y vigencia', async () => {
    const { estado, datos } = await api.post('/api/plans', { name: 'Paquete 8', billingModel: 'package', price: 240, sessionsIncluded: 8, validityDays: 60 });
    assert.equal(estado, 201);
    assert.equal(Number(datos.sessions_included), 8);
    assert.equal(Number(datos.validity_days), 60);
  });

  test('una tarifa guarda zona y acuerdo especial como referencia del catálogo', async () => {
    const creada = await api.post('/api/plans', { name: 'CDE especial de prueba', billingModel: 'monthly', price: 460, sessionsIncluded: 12, zone: 'Costa del Este', specialFor: 'Riccardo Francolini' });
    assert.equal(creada.estado, 201);
    assert.equal(creada.datos.zone, 'Costa del Este');
    assert.equal(creada.datos.special_for, 'Riccardo Francolini');
    const editada = await api.patch(`/api/plans/${creada.datos.id}`, { name: 'CDE especial de prueba', billingModel: 'monthly', price: 460, sessionsIncluded: 12, zone: 'Costa del Este', specialFor: '', active: true });
    assert.equal(editada.estado, 200);
    assert.equal(editada.datos.special_for, null, 'se puede convertir en tarifa estándar sin tocar clientes');
  });
});

describe('clientes y cumplimiento', () => {
  let planMensual;
  let cliente1;

  test('el plan mensual fija la meta de cumplimiento del cliente', async () => {
    const plan = await api.post('/api/plans', { name: 'Mensualidad 12', billingModel: 'monthly', price: 300, sessionsIncluded: 12 });
    assert.equal(plan.estado, 201);
    planMensual = plan.datos;

    const creado = await api.post('/api/clients', { fullName: 'Ana Prueba', planId: planMensual.id, cutoffDay: 1 });
    assert.equal(creado.estado, 201);
    cliente1 = creado.datos;

    const lista = await api.get('/api/clients');
    const guardado = lista.datos.find(c => c.id === cliente1.id);
    assert.equal(Number(guardado.monthly_session_target), 12,
      'las sesiones del plan y la meta de cumplimiento deben ser el mismo número');
  });

  test('la asistencia usa esa meta', async () => {
    const { estado, datos } = await api.get(`/api/clients/${cliente1.id}/attendance`);
    assert.equal(estado, 200);
    assert.equal(Number(datos.monthlySessionTarget), 12);
  });
});

describe('agenda por lotes', () => {
  let clienteId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Julio Prueba', billingModel: 'single', standardPrice: 35, cutoffDay: 1 });
    clienteId = c.datos.id;
  });

  test('crea una sesión por fecha', async () => {
    const fechas = [instantePa(desplazarDiasPa(hoyPa(), -7), '08:00'), instantePa(desplazarDiasPa(hoyPa(), -5), '08:00'), instantePa(desplazarDiasPa(hoyPa(), -3), '08:00')];
    const { estado, datos } = await api.post('/api/sessions/batch', { clientId: clienteId, startsAt: fechas, durationMinutes: 60, mode: 'Presencial' });
    assert.equal(estado, 201);
    assert.equal(datos.creadas, 3);
    assert.equal(datos.omitidas, 0);
  });

  test('repetir la misma petición no duplica el calendario', async () => {
    const fechas = [instantePa(desplazarDiasPa(hoyPa(), -7), '08:00'), instantePa(desplazarDiasPa(hoyPa(), -5), '08:00'), instantePa(desplazarDiasPa(hoyPa(), -3), '08:00')];
    const { datos } = await api.post('/api/sessions/batch', { clientId: clienteId, startsAt: fechas, durationMinutes: 60, mode: 'Presencial' });
    assert.equal(datos.creadas, 0);
    assert.equal(datos.omitidas, 3);
  });
});

describe('gastos y ámbito', () => {
  test('las categorías nacen personal y se pueden marcar como negocio', async () => {
    // Regla de Eileen: negocio = operativos; todo lo demás, personal. Así que una
    // categoría nueva nace personal y sólo se marca negocio la que sea operativa.
    const creada = await api.post('/api/expense-categories', { name: 'Gasolina' });
    assert.equal(creada.estado, 201);
    assert.equal(creada.datos.ambito, 'personal', 'lo que no es operativo es personal');

    const marcada = await api.patch(`/api/expense-categories/${creada.datos.id}`, { ambito: 'negocio' });
    assert.equal(marcada.datos.ambito, 'negocio');

    const devuelta = await api.patch(`/api/expense-categories/${creada.datos.id}`, { ambito: 'personal' });
    assert.equal(devuelta.datos.ambito, 'personal', 'debe poder volver a personal');
  });

  test('sólo lo operativo cuenta como negocio; lo demás es personal y el margen se calcula', async () => {
    // Hace falta un ingreso cobrado: sin ingresos el margen es nulo de todas
    // formas y la prueba pasaría sin comprobar nada.
    const pagador = await api.post('/api/clients', { fullName: 'Ingreso Prueba', billingModel: 'monthly', standardPrice: 200, cutoffDay: 1 });
    const fechaIngreso = desplazarDiasPa(hoyPa(), -30);
    const cobro = await api.post('/api/billing/payments', { payerClientId: pagador.datos.id, amount: 200, method: 'Efectivo', paidOn: fechaIngreso });
    assert.equal(cobro.estado, 201, JSON.stringify(cobro.datos));

    // Una categoría nueva (personal por defecto) con un gasto: no es operativo.
    const personal = await api.post('/api/expense-categories', { name: 'Compra personal' });
    await api.post('/api/expenses', { description: 'Compra', amount: 50, spentOn: desplazarDiasPa(hoyPa(), -25), categoryId: personal.datos.id });
    // Y un gasto operativo marcado como negocio.
    const operativo = await api.post('/api/expense-categories', { name: 'Operativo', ambito: 'negocio' });
    await api.post('/api/expenses', { description: 'Combustible', amount: 30, spentOn: desplazarDiasPa(hoyPa(), -24), categoryId: operativo.datos.id });

    const { datos } = await api.get('/api/finance/summary?rango=todo');
    assert.ok(datos.totales.ingresos > 0, 'debe haber ingresos para que el margen signifique algo');
    assert.equal(datos.totales.gastosSinClasificar, 0, 'ya no existe "sin clasificar": todo es negocio o personal');
    assert.ok(datos.totales.gastosPersonal >= 50, 'el gasto no operativo cuenta como personal');
    assert.ok(datos.totales.gastosNegocio >= 30, 'sólo lo operativo cuenta como negocio');
    assert.ok(typeof datos.totales.margenNegocio === 'number', 'sin "sin clasificar", el margen se calcula');
  });

  test('el rango "todo" no revienta con datos reales', async () => {
    const { estado, datos } = await api.get('/api/finance/summary?rango=todo');
    assert.equal(estado, 200);
    assert.ok(Array.isArray(datos.timeline));
  });
});

describe('informe de asistencia flexible', () => {
  test('comparativa + detalle por cliente, modos rango y ciclo, tope de 4', async () => {
    const c = await api.post('/api/clients', { fullName: 'Asistencia Flexible', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    // Las 3 clases caen el MISMO día (hace 2 días, a mediodía de Panamá) y se consulta el mes de ese día. Antes eran "hace 24-30 h"
    // contra el mes en curso: el día 1 caían en el mes anterior y la prueba fallaba (01-12-2026).
    const base = new Date(`${new Date(Date.now() - 2 * 24 * 3600_000).toISOString().slice(0, 10)}T17:00:00Z`);
    const ayer = base.toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [ayer], durationMinutes: 60, mode: 'Presencial' });
    await api.patch(`/api/sessions/${lote.datos.sesiones[0].id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    const movida = new Date(ayer); movida.setUTCMinutes(movida.getUTCMinutes() + 30);
    await api.patch(`/api/sessions/${lote.datos.sesiones[0].id}`, { startsAt: movida.toISOString(), durationMinutes: 60, mode: 'Presencial' });
    const otra = new Date(base.getTime() - 2 * 3600_000);
    const segunda = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [otra.toISOString()], durationMinutes: 60, mode: 'Presencial' });
    const segundaMovida = new Date(otra); segundaMovida.setUTCMinutes(segundaMovida.getUTCMinutes() + 45);
    await api.patch(`/api/sessions/${segunda.datos.sesiones[0].id}`, { startsAt: segundaMovida.toISOString(), durationMinutes: 60, mode: 'Presencial' });
    await api.delete(`/api/sessions/${segunda.datos.sesiones[0].id}?rescheduled=false&by=client`);
    const tercera = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [new Date(base.getTime() - 6 * 3600_000).toISOString()], durationMinutes: 60, mode: 'Presencial' });
    await api.delete(`/api/sessions/${tercera.datos.sesiones[0].id}?rescheduled=true&by=client`);

    const desde = new Date(Date.now() - 7 * 24 * 3600_000).toISOString().slice(0, 10);
    const hasta = new Date().toISOString().slice(0, 10);
    const rango = await api.get(`/api/compliance/report?mode=range&clientIds=${c.datos.id}&from=${desde}&to=${hasta}`);
    assert.equal(rango.estado, 200);
    assert.equal(rango.datos.clients.length, 1);
    assert.ok(rango.datos.clients[0].activities >= 1, 'cuenta la sesión completada en el rango');
    assert.ok(Array.isArray(rango.datos.clients[0].monthly), 'trae el detalle mes a mes');

    const mensual = await api.get(`/api/attendance/monthly?month=${ayer.slice(0, 7)}`);
    const fila = mensual.datos.clients.find(item => item.clientId === c.datos.id);
    assert.equal(fila.reprogramadas, 3, 'una sesión movida o cancelada para reprogramar se cuenta una sola vez');
    assert.equal(fila.completadas, 1, 'la reprogramada cumplida conserva su resultado');
    assert.equal(fila.canceladasCliente, 1, 'la reprogramada cancelada conserva la cancelación del cliente');
    assert.equal(fila.medibles, 2, 'los dos resultados finales entran una sola vez en la métrica');

    const ciclo = await api.get(`/api/compliance/report?mode=cycle&clientIds=${c.datos.id}`);
    assert.equal(ciclo.estado, 200, 'el modo por ciclo también responde');

    const cinco = await api.get('/api/compliance/report?mode=cycle&clientIds=a,b,c,d,e');
    assert.equal(cinco.estado, 400, 'no permite más de 4 clientes');
  });

  test('el filtro por corte excluye el día de inicio y conserva el día de vencimiento', async () => {
    const cutoff = 30;
    const c = await api.post('/api/clients', { fullName: 'Frontera asistencia', billingModel: 'single', standardPrice: 25, cutoffDay: cutoff });
    const vigente = cicloCortePa(hoyPa(), cutoff);
    const actual = cicloCortePa(desplazarDiasPa(vigente.inicio, -1), cutoff);
    const inicio = await api.post('/api/sessions/batch', {
      clientId: c.datos.id, startsAt: [instantePa(actual.inicio, '12:00')], durationMinutes: 60, mode: 'Presencial'
    });
    const fin = await api.post('/api/sessions/batch', {
      clientId: c.datos.id, startsAt: [instantePa(actual.vence, '12:00')], durationMinutes: 60, mode: 'Presencial'
    });
    await api.patch(`/api/sessions/${inicio.datos.sesiones[0].id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    await api.patch(`/api/sessions/${fin.datos.sesiones[0].id}/compliance`, { outcome: 'completed', completionPercent: 100 });

    const actualReport = await api.get(`/api/attendance/monthly?cutoffClientId=${c.datos.id}&cutoffOffset=1`);
    const actualFila = actualReport.datos.clients.find(row => row.clientId === c.datos.id);
    assert.equal(actualReport.datos.period.from, actual.inicio);
    assert.equal(actualReport.datos.period.to, actual.vence);
    assert.equal(actualFila.agendadas, 1, 'el día de inicio pertenece al ciclo anterior');

    const anteriorReport = await api.get(`/api/attendance/monthly?cutoffClientId=${c.datos.id}&cutoffOffset=2`);
    const anteriorFila = anteriorReport.datos.clients.find(row => row.clientId === c.datos.id);
    assert.equal(anteriorFila.agendadas, 1, 'el día de inicio aparece únicamente en el ciclo anterior');
  });
});

describe('modalidad de pago y cobros pendientes', () => {

  test('la modalidad se conserva al crear y cambiar el cliente', async () => {
    const c = await api.post('/api/clients', { fullName: 'Modalidad editable', billingModel: 'monthly', standardPrice: 180, cutoffDay: 15 });
    let row = (await api.get('/api/clients')).datos.find(item => item.id === c.datos.id);
    assert.equal(row.payment_mode, 'anticipado');
    await api.patch(`/api/clients/${c.datos.id}`, { fullName: 'Modalidad editable', paymentMode: 'no_anticipado' });
    row = (await api.get('/api/clients')).datos.find(item => item.id === c.datos.id);
    assert.equal(row.payment_mode, 'no_anticipado');
  });

  test('el monto mensual propio actualiza la membresía y deja auditoría sin tocar plan ni facturas', async () => {
    const plan = await api.post('/api/plans', { name: 'Catálogo para monto propio', billingModel: 'monthly', price: 460, sessionsIncluded: 12 });
    const creado = await api.post('/api/clients', { fullName: 'Monto propio auditable', planId: plan.datos.id, cutoffDay: 15 });
    assert.equal(creado.estado, 201);
    const clientId = creado.datos.id;
    const facturasAntes = (await api.get('/api/invoices')).datos.filter(item => item.client_id === clientId);

    const actualizado = await api.patch(`/api/clients/${clientId}`, {
      fullName: 'Monto propio auditable', standardPrice: 450
    });
    assert.equal(actualizado.estado, 200);

    const row = (await api.get('/api/clients')).datos.find(item => item.id === clientId);
    assert.equal(Number(row.standard_price), 450);
    assert.equal(row.plan_id, plan.datos.id, 'el plan comercial no cambia');
    const [membership] = await db`SELECT amount FROM memberships WHERE client_id = ${clientId} AND status = 'active'`;
    assert.equal(Number(membership.amount), 450, 'la membresía activa sigue el monto propio');
    assert.deepEqual((await api.get('/api/invoices')).datos.filter(item => item.client_id === clientId), facturasAntes,
      'editar el monto no toca facturas existentes');

    const [audit] = await db`
      SELECT action, target_id, detail
      FROM audit_log
      WHERE action = 'UPDATE_CLIENT_MONTHLY_AMOUNT' AND target_id = ${clientId}
      ORDER BY created_at DESC LIMIT 1
    `;
    assert.equal(audit.action, 'UPDATE_CLIENT_MONTHLY_AMOUNT');
    assert.equal(audit.target_id, clientId);
    assert.equal(Number(audit.detail.previousAmount), 460);
    assert.equal(Number(audit.detail.newAmount), 450);

    const reGuardado = await api.patch(`/api/clients/${clientId}`, { fullName: 'Monto propio auditable' });
    assert.equal(reGuardado.estado, 200);
    const conservado = (await api.get('/api/clients')).datos.find(item => item.id === clientId);
    assert.equal(Number(conservado.standard_price), 450, 'guardar sin el campo conserva el monto propio');
  });

  test('el monto mensual no se acepta para clientes de sesión suelta', async () => {
    const creado = await api.post('/api/clients', { fullName: 'Monto no mensual', billingModel: 'single', standardPrice: 35, cutoffDay: 1 });
    assert.equal(creado.estado, 201);
    const rechazado = await api.patch(`/api/clients/${creado.datos.id}`, { fullName: 'Monto no mensual', standardPrice: 50 });
    assert.equal(rechazado.estado, 409);
    const row = (await api.get('/api/clients')).datos.find(item => item.id === creado.datos.id);
    assert.equal(Number(row.standard_price), 35);
  });

  test('un mensual sin membresía puede guardar otros datos si el monto no cambia', async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual sin membresía', billingModel: 'monthly', price: 460, sessionsIncluded: 12 });
    const creado = await api.post('/api/clients', { fullName: 'Mensual sin membresía', planId: plan.datos.id, cutoffDay: 15 });
    assert.equal(creado.estado, 201);
    const clientId = creado.datos.id;
    await db`DELETE FROM memberships WHERE client_id = ${clientId}`;

    const guardado = await api.patch(`/api/clients/${clientId}`, {
      fullName: 'Mensual sin membresía', phone: '6000-0000', standardPrice: 460
    });
    assert.equal(guardado.estado, 200);
    assert.equal(guardado.datos.phone, '6000-0000');

    const rechazado = await api.patch(`/api/clients/${clientId}`, {
      fullName: 'Mensual sin membresía', standardPrice: 450
    });
    assert.equal(rechazado.estado, 409);
    assert.match(rechazado.datos.error, /membresía activa/i);
    const row = (await api.get('/api/clients')).datos.find(item => item.id === clientId);
    assert.equal(Number(row.standard_price), 460, 'un cambio sin membresía no altera el precio');
  });
});

describe('editar una sesión de un horario indefinido', () => {
  let clientId, otro, sesion;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Entrena fijo', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    const o = await api.post('/api/clients', { fullName: 'El otro fijo', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clientId = c.datos.id; otro = o.datos.id;
    // Todos los días de la semana, para que siempre haya una sesión cercana.
    await api.post('/api/session-recurrences', {
      clientId, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '05:30', durationMinutes: 60, mode: 'Presencial'
    });
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === clientId && new Date(x.starts_at) > new Date());
    sesion = suyas[0];
  });

  // Extender otra regla cualquiera vuelve a pasar por todas las del dueño, que
  // es lo que hace el proceso periódico cada seis horas.
  const volverAExtender = async () => {
    await api.post('/api/session-recurrences', {
      clientId: otro, weekdays: [3], timeOfDay: '19:15', durationMinutes: 60, mode: 'Presencial'
    });
  };

  test('mover la hora no hace reaparecer la vieja', async () => {
    const movida = new Date(sesion.starts_at); movida.setUTCMinutes(movida.getUTCMinutes() + 45);
    await api.patch(`/api/sessions/${sesion.id}`, { startsAt: movida.toISOString(), durationMinutes: 60, mode: 'Presencial' });

    await volverAExtender();

    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === clientId && x.status !== 'cancelled');
    const mismoDia = suyas.filter(x => String(x.starts_at).slice(0, 10) === String(movida.toISOString()).slice(0, 10));
    assert.equal(mismoDia.length, 1,
      'el hueco que deja la sesión movida no es una sesión que falte: recrearla deja dos');
  });

  test('cancelarla no la hace reaparecer', async () => {
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === clientId && x.status === 'scheduled' && new Date(x.starts_at) > new Date());
    const objetivo = suyas.at(-1);
    await api.delete(`/api/sessions/${objetivo.id}?rescheduled=false`);

    await volverAExtender();

    const despues = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === clientId && x.status === 'scheduled'
        && String(x.starts_at).slice(0, 10) === String(objetivo.starts_at).slice(0, 10));
    assert.equal(despues.length, 0,
      'una clase cancelada que vuelve sola es una clase que la entrenadora ya dijo que no daba');
  });
});

describe('el resultado de una sesión se dice, no se deduce', () => {
  let clientId, sesionFutura;
  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual para marcar', billingModel: 'monthly', price: 100, sessionsIncluded: 8 });
    const c = await api.post('/api/clients', { fullName: 'Se marcó por error', planId: plan.datos.id, cutoffDay: 1 });
    clientId = c.datos.id;
    // Mañana: todavía no ha ocurrido, así que no puede haberse cumplido ni incumplido.
    const manana = new Date(Date.now() + 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [manana], durationMinutes: 60, mode: 'Presencial' });
    sesionFutura = lote.datos.sesiones[0];
  });

  test('una sesión futura no se puede marcar como realizada', async () => {
    const respuesta = await api.patch(`/api/sessions/${sesionFutura.id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    assert.equal(respuesta.estado, 409);
    assert.match(respuesta.datos.error, /futura/i);
    const agenda = (await api.get('/api/sessions')).datos.find(s => s.id === sesionFutura.id);
    assert.equal(agenda.status, 'scheduled');
  });

  test('una sesión futura tampoco se puede marcar como no-show', async () => {
    const respuesta = await api.patch(`/api/sessions/${sesionFutura.id}/compliance`, { outcome: 'no_show', completionPercent: 0 });
    assert.equal(respuesta.estado, 409);
    assert.match(respuesta.datos.error, /futura/i);
  });

  test('el registro diario tampoco acepta una fecha futura', async () => {
    const c = await api.post('/api/clients', { fullName: 'Registro futuro inválido', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    const respuesta = await api.post('/api/trainings/daily', { date: enDiasPa(1).iso, clientIds: [c.datos.id] });
    assert.equal(respuesta.estado, 409);
    assert.match(respuesta.datos.error, /futura/i);
    const sesiones = (await api.get('/api/sessions')).datos.filter(s => s.client_id === c.datos.id);
    assert.equal(sesiones.length, 0, 'rechazar la fecha no debe crear una sesión completada');
  });

  test('una clase pasada sí se puede marcar y devolver a programada', async () => {
    const pasada = new Date(Date.now() - 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [pasada], durationMinutes: 60, mode: 'Presencial' });
    const sesion = lote.datos.sesiones[0];
    const marcada = await api.patch(`/api/sessions/${sesion.id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    assert.equal(marcada.datos.status, 'completed', 'una pasada sí se marca');
    assert.equal(marcada.datos.billing, undefined, 'marcar ya no habla de un saldo (D-14)');

    const { datos } = await api.patch(`/api/sessions/${sesion.id}/compliance`, { outcome: 'scheduled', completionPercent: 0 });
    assert.equal(datos.status, 'scheduled');
    assert.equal(datos.completed_by_user_id, null, 'al desmarcar se retira la marca');
  });

  test('el contrato viejo sigue funcionando', async () => {
    // El registro diario y el portal siguen mandando 'completed'.
    const pasada = new Date(Date.now() - 2 * 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [pasada], durationMinutes: 60, mode: 'Presencial' });
    const sesion = lote.datos.sesiones[0];
    const { datos } = await api.patch(`/api/sessions/${sesion.id}/compliance`, { completed: true, completionPercent: 100 });
    assert.equal(datos.status, 'completed');
  });
});

describe('transiciones de estado de sesiones', () => {
  test('una sesión cancelada no puede marcarse como realizada sin reactivarla', async () => {
    const c = await api.post('/api/clients', { fullName: 'Transición inválida', billingModel: 'monthly', standardPrice: 120, cutoffDay: 1 });
    const lote = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [new Date(Date.now() + 24 * 3600_000).toISOString()], durationMinutes: 60, mode: 'Presencial' });
    const id = lote.datos.sesiones[0].id;
    assert.equal((await api.delete(`/api/sessions/${id}?rescheduled=false`)).estado, 200);
    const respuesta = await api.patch(`/api/sessions/${id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    assert.equal(respuesta.estado, 409, 'la transición debe pasar por reactivar');
  });
});

describe('una clase cancelada por equivocación se puede reactivar', () => {
  let clientId;
  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual para reactivar', billingModel: 'monthly', price: 120, sessionsIncluded: 8 });
    const c = await api.post('/api/clients', { fullName: 'Cancelé sin querer', planId: plan.datos.id, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  const nuevaClase = async () => {
    const manana = new Date(Date.now() + 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [manana], durationMinutes: 60, mode: 'Presencial' });
    return lote.datos.sesiones[0];
  };

  test('reactivar la devuelve a programada', async () => {
    const sesion = await nuevaClase();
    // El cliente cancela sin reprogramar: la clase cuenta como perdida en su ciclo.
    const cancelada = await api.delete(`/api/sessions/${sesion.id}?rescheduled=false`);
    assert.equal(cancelada.datos.session.cancellation_resolution, 'debit');

    const { estado, datos } = await api.post(`/api/sessions/${sesion.id}/reactivate`);
    assert.equal(estado, 200);
    assert.equal(datos.session.status, 'scheduled', 'vuelve a estar programada');

    const enAgenda = (await api.get('/api/sessions')).datos.find(x => x.id === sesion.id);
    assert.equal(enAgenda.cancellation_resolution, null, 'no quedan rastros de la cancelación');
  });

  test('sólo se reactiva una sesión cancelada', async () => {
    const sesion = await nuevaClase();
    const { estado } = await api.post(`/api/sessions/${sesion.id}/reactivate`);
    assert.equal(estado, 409, 'una clase que sigue en pie no se reactiva');
  });

  test('una cancelación marcada como reprogramada no se reactiva de un clic', async () => {
    const sesion = await nuevaClase();
    await api.delete(`/api/sessions/${sesion.id}?rescheduled=true`);
    const { estado } = await api.post(`/api/sessions/${sesion.id}/reactivate`);
    assert.equal(estado, 409, 'reactivar una reprogramada podría dejar dos clases');
    const sigue = (await api.get('/api/sessions')).datos.find(x => x.id === sesion.id);
    assert.equal(sigue.status, 'cancelled', 'se queda cancelada hasta que se edite a mano');
  });
});

describe('rellenar los días que le falten a un horario fijo', () => {
  test('respeta el día recurrente que se eliminó explícitamente', async () => {
    const c = await api.post('/api/clients', { fullName: 'Horario con hueco', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    await api.post('/api/session-recurrences', {
      clientId: c.datos.id, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '06:15', durationMinutes: 60, mode: 'Presencial'
    });
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && new Date(x.starts_at) > new Date());
    const victima = suyas[2];
    await api.delete(`/api/sessions/${victima.id}?rescheduled=false`);
    await api.delete(`/api/sessions/${victima.id}/permanent`);

    const { estado, datos } = await api.post('/api/session-recurrences/extend', {});
    assert.equal(estado, 200);
    assert.equal(typeof datos.creadas, 'number', 'la extensión informa las sesiones creadas');

    const despues = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && String(x.starts_at).slice(0, 10) === String(victima.starts_at).slice(0, 10)
        && x.status === 'scheduled');
    assert.equal(despues.length, 0, 'el expansor no debe resucitar la sesión eliminada');
  });
});

describe('rellenar repone el día aunque la marca se haya quedado colgada', () => {
  // El caso de Beatris: el martes lleva semanas sin aparecer y el proceso
  // automático no lo repone porque la ocurrencia figura como atendida. El
  // botón lo pulsa una persona diciendo "rellena": ahí manda ella.
  test('el día vacío se crea, y el que tiene clase no se duplica', async () => {
    const c = await api.post('/api/clients', { fullName: 'Marca colgada', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    await api.post('/api/session-recurrences', {
      clientId: c.datos.id, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '06:20', durationMinutes: 60, mode: 'Presencial'
    });
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && new Date(x.starts_at) > new Date())
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    // Se mueve a OTRO día: el suyo queda del todo vacío y la marca, colgada
    // apuntando a un día en el que ya no hay nada. Es el caso de los martes.
    const movida = suyas[4];
    const diaVacio = String(movida.starts_at).slice(0, 10);
    const otroDia = new Date(movida.starts_at); otroDia.setUTCDate(otroDia.getUTCDate() + 14); otroDia.setUTCHours(otroDia.getUTCHours() + 6);
    await api.patch(`/api/sessions/${movida.id}`, { startsAt: otroDia.toISOString(), durationMinutes: 60, mode: 'Presencial' });

    const antes = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && x.status !== 'cancelled' && String(x.starts_at).slice(0, 10) === diaVacio);
    assert.equal(antes.length, 0, 'el día quedó vacío del todo');

    await api.post('/api/session-recurrences/extend', {});

    const despues = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && x.status !== 'cancelled');
    const enSuHora = despues.filter(x => String(x.starts_at).slice(0, 10) === diaVacio && String(x.starts_at).slice(11, 16) === '11:20');
    assert.equal(enSuHora.length, 1, 'el botón repone la clase del día vacío');

    // Y los días que sí tenían clase siguen con una sola.
    const diaIntacto = String(suyas[6].starts_at).slice(0, 10);
    const delOtro = despues.filter(x => String(x.starts_at).slice(0, 10) === diaIntacto);
    assert.equal(delOtro.length, 1, 'forzar no puede duplicar lo que ya estaba');
  });
});

describe('editar un horario fijo sin desmontarlo', () => {
  // El caso real: el horario se guardó sin el martes —la fila de días son
  // siete letras sueltas y en español martes y miércoles empiezan por M— y
  // para añadirlo había que tirar abajo el horario entero.
  let clientId, reglaId;
  const diasDe = async () => {
    const reglas = (await api.get('/api/session-recurrences')).datos;
    return reglas.find(r => r.id === reglaId).weekdays.map(Number).sort();
  };
  const suyasFuturas = async () => (await api.get('/api/sessions')).datos
    .filter(x => x.client_id === clientId && x.status === 'scheduled' && new Date(x.starts_at) > new Date());

  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Le faltó el martes', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clientId = c.datos.id;
    const r = await api.post('/api/session-recurrences', {
      clientId, weekdays: [1, 3, 4], timeOfDay: '07:00', durationMinutes: 60, mode: 'Presencial'
    });
    reglaId = r.datos.recurrence.id;
  });

  test('arranca sin martes, como se guardó', async () => {
    assert.deepEqual(await diasDe(), [1, 3, 4]);
    const martes = (await suyasFuturas()).filter(x => new Date(x.starts_at).getUTCDay() === 2);
    assert.equal(martes.length, 0);
  });

  test('añadir el martes lo agenda sin tocar los demás días', async () => {
    const lunesAntes = (await suyasFuturas()).filter(x => new Date(x.starts_at).getUTCDay() === 1).length;

    const { estado } = await api.patch(`/api/session-recurrences/${reglaId}`, {
      weekdays: [1, 2, 3, 4], timeOfDay: '07:00', durationMinutes: 60, mode: 'Presencial'
    });
    assert.equal(estado, 200);

    assert.deepEqual(await diasDe(), [1, 2, 3, 4]);
    const despues = await suyasFuturas();
    assert.ok(despues.filter(x => new Date(x.starts_at).getUTCDay() === 2).length >= 4, 'los martes ya están agendados');
    assert.equal(despues.filter(x => new Date(x.starts_at).getUTCDay() === 1).length, lunesAntes,
      'los lunes que ya estaban no se tocan');
  });

  test('quitar un día retira sus clases futuras', async () => {
    await api.patch(`/api/session-recurrences/${reglaId}`, {
      weekdays: [1, 2, 3], timeOfDay: '07:00', durationMinutes: 60, mode: 'Presencial'
    });
    const jueves = (await suyasFuturas()).filter(x => new Date(x.starts_at).getUTCDay() === 4);
    assert.equal(jueves.length, 0, 'quien quita el jueves no quiere seguir viendo jueves');
  });

  test('cambiar la hora mueve el horario entero', async () => {
    await api.patch(`/api/session-recurrences/${reglaId}`, {
      weekdays: [1, 2, 3], timeOfDay: '06:00', durationMinutes: 60, mode: 'Presencial'
    });
    const horas = new Set((await suyasFuturas()).map(x => String(x.starts_at).slice(11, 16)));
    assert.deepEqual([...horas], ['11:00'], 'las 06:00 de Panamá, y ninguna suelta a la hora vieja');
  });
});

describe('rellenar no resucita una clase que se movió dentro del mismo día', () => {
  test('si ese día ya entrena, el día está atendido', async () => {
    const c = await api.post('/api/clients', { fullName: 'Movida el mismo día', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    await api.post('/api/session-recurrences', {
      clientId: c.datos.id, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '13:40', durationMinutes: 60, mode: 'Presencial'
    });
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && new Date(x.starts_at) > new Date())
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    const movida = suyas[3];
    const dia = String(movida.starts_at).slice(0, 10);
    // Misma fecha, dos horas más tarde: la entrenadora la corrió a propósito.
    const masTarde = new Date(movida.starts_at); masTarde.setUTCHours(masTarde.getUTCHours() + 2);
    await api.patch(`/api/sessions/${movida.id}`, { startsAt: masTarde.toISOString(), durationMinutes: 60, mode: 'Presencial' });

    await api.post('/api/session-recurrences/extend', {});

    const eseDia = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && x.status !== 'cancelled' && String(x.starts_at).slice(0, 10) === dia);
    assert.equal(eseDia.length, 1,
      'correr una clase de hora no es dejar el día libre: rellenar no puede ponerle otra');
  });
});

describe('por qué un día del horario fijo sigue vacío', () => {
  test('después de forzar no queda ningún día sin explicar', async () => {
    // Tras rellenar, un día vacío sólo puede seguir vacío por algo que la
    // aplicación no sabe nombrar, y eso es justo lo que hay que ver.
    const c = await api.post('/api/clients', { fullName: 'Nada sin explicar', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    await api.post('/api/session-recurrences', {
      clientId: c.datos.id, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '21:35', durationMinutes: 60, mode: 'Presencial'
    });
    const suyas = (await api.get('/api/sessions')).datos
      .filter(x => x.client_id === c.datos.id && new Date(x.starts_at) > new Date())
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    const movida = suyas[2];
    const otraHora = new Date(movida.starts_at); otraHora.setUTCHours(otraHora.getUTCHours() + 3);
    await api.patch(`/api/sessions/${movida.id}`, { startsAt: otraHora.toISOString(), durationMinutes: 60, mode: 'Presencial' });

    const { datos } = await api.post('/api/session-recurrences/extend', {});
    const suyos = (datos.saltados || []).filter(f => f.full_name === 'Nada sin explicar');
    assert.equal(suyos.length, 0, 'forzar repuso el día, así que no queda nada que explicar');
  });

  test('y no inventa motivos donde no los hay', async () => {
    const c = await api.post('/api/clients', { fullName: 'Sin huecos', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    await api.post('/api/session-recurrences', {
      clientId: c.datos.id, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '20:45', durationMinutes: 60, mode: 'Presencial'
    });
    const { datos } = await api.post('/api/session-recurrences/extend', {});
    const suyos = (datos.saltados || []).filter(f => f.full_name === 'Sin huecos');
    assert.equal(suyos.length, 0, 'un horario completo no tiene nada que explicar');
  });
});

describe('avisar de las clases que se quedaron sin marcar', () => {
  let clientId, pasada, futura;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Entrenó y nadie marcó', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clientId = c.datos.id;
    const haceDosHoras = new Date(Date.now() - 2 * 3600_000).toISOString();
    const enDosHoras = new Date(Date.now() + 2 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [haceDosHoras, enDosHoras], durationMinutes: 60, mode: 'Presencial' });
    [pasada, futura] = lote.datos.sesiones.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  });

  test('avisa de la que ya terminó, no de la que viene', async () => {
    // Otras pruebas dejan sesiones sueltas del mismo dueño, así que se mira
    // sólo a este cliente.
    const avisos = (await api.get('/api/notifications')).datos
      .filter(n => n.type === 'pending' && /Entrenó y nadie marcó/.test(n.title));
    assert.equal(avisos.length, 1, 'sólo la que ya pasó necesita decisión');
    assert.equal(String(avisos[0].sessionId), String(pasada.id));
    assert.ok(!avisos.some(a => String(a.sessionId) === String(futura.id)), 'la que viene no se pregunta');
  });

  test('no avisa de una clase en curso', async () => {
    // Empezó hace diez minutos y dura una hora: todavía está pasando.
    const enCurso = new Date(Date.now() - 10 * 60_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [enCurso], durationMinutes: 60, mode: 'Presencial' });
    const avisos = (await api.get('/api/notifications')).datos.filter(n => n.type === 'pending');
    assert.ok(!avisos.some(a => String(a.sessionId) === String(lote.datos.sesiones[0].id)),
      'avisar antes de que acabe la clase es avisar de nada');
  });

  test('al marcarla, el aviso desaparece', async () => {
    await api.patch(`/api/sessions/${pasada.id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    const avisos = (await api.get('/api/notifications')).datos.filter(n => n.type === 'pending');
    assert.ok(!avisos.some(a => String(a.sessionId) === String(pasada.id)));
  });

  test('y cancelarla también lo quita', async () => {
    const ayer = new Date(Date.now() - 26 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [ayer], durationMinutes: 60, mode: 'Presencial' });
    const suelta = lote.datos.sesiones[0];
    const antes = (await api.get('/api/notifications')).datos.filter(n => n.type === 'pending');
    assert.ok(antes.some(a => String(a.sessionId) === String(suelta.id)), 'la de ayer sí pide decisión');

    await api.delete(`/api/sessions/${suelta.id}?rescheduled=false`);

    const despues = (await api.get('/api/notifications')).datos.filter(n => n.type === 'pending');
    assert.ok(!despues.some(a => String(a.sessionId) === String(suelta.id)),
      'cancelarla es decidir: ya no hay nada que preguntar');
  });
});

describe('reporte mensual de agenda y cumplimiento', () => {
  test('filtra el corte vigente de un cliente y recalcula su cumplimiento', async () => {
    // El corte se ancla 10 días DESPUÉS de hoy (nunca el propio día de corte): con un 15 fijo la prueba fallaba cada día 15 (la sesión "del ciclo actual" cae mañana y no se puede completar).
    const cutoffDay = ((Number(hoyPa().slice(8, 10)) + 9) % 28) + 1;
    const c = await api.post('/api/clients', { fullName: 'Filtro corte vigente', billingModel: 'single', standardPrice: 30, cutoffDay });
    const actual = cicloCortePa(hoyPa(), cutoffDay);
    const anterior = cicloCortePa(desplazarDiasPa(actual.inicio, -1), cutoffDay);
    const at13 = fecha => new Date(`${fecha}T13:00:00-05:00`).toISOString();
    const lote = await api.post('/api/sessions/batch', {
      clientId: c.datos.id,
      startsAt: [at13(desplazarDiasPa(actual.inicio, 1)), at13(actual.vence), at13(desplazarDiasPa(anterior.inicio, 1))],
      durationMinutes: 60,
      mode: 'Presencial'
    });
    const fechaActual = desplazarDiasPa(actual.inicio, 1);
    const fechaAnterior = desplazarDiasPa(anterior.inicio, 1);
    const sesionActual = lote.datos.sesiones.find(s => String(s.starts_at).slice(0, 10) === fechaActual);
    const sesionAnterior = lote.datos.sesiones.find(s => String(s.starts_at).slice(0, 10) === fechaAnterior);
    assert.ok(sesionActual && sesionAnterior, 'crea sesiones en ambos ciclos');
    await api.patch(`/api/sessions/${sesionActual.id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    await api.patch(`/api/sessions/${sesionAnterior.id}/compliance`, { outcome: 'completed', completionPercent: 100 });

    const { estado, datos } = await api.get(`/api/attendance/monthly?cutoffClientId=${c.datos.id}`);
    assert.equal(estado, 200);
    assert.deepEqual(datos.cutoff, { clientId: c.datos.id, day: cutoffDay, offset: 0 });
    assert.deepEqual(datos.period, { from: actual.inicio, to: actual.vence });
    assert.equal(datos.periodKey, `cutoff:${c.datos.id}:0`);
    const fila = datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({ agendadas: fila.agendadas, completadas: fila.completadas, medibles: fila.medibles, compliancePercent: fila.compliancePercent }, {
      agendadas: 2, completadas: 1, medibles: 1, compliancePercent: 100
    });

    const anteriorReport = await api.get(`/api/attendance/monthly?cutoffClientId=${c.datos.id}&cutoffOffset=1`);
    assert.equal(anteriorReport.estado, 200);
    assert.deepEqual(anteriorReport.datos.cutoff, { clientId: c.datos.id, day: cutoffDay, offset: 1 });
    assert.deepEqual(anteriorReport.datos.period, { from: anterior.inicio, to: anterior.vence });
    assert.equal(anteriorReport.datos.periodKey, `cutoff:${c.datos.id}:1`);
    const filaAnterior = anteriorReport.datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({
      agendadas: filaAnterior.agendadas,
      completadas: filaAnterior.completadas,
      medibles: filaAnterior.medibles,
      compliancePercent: filaAnterior.compliancePercent
    }, { agendadas: 1, completadas: 1, medibles: 1, compliancePercent: 100 });
  });
});

describe('cumplimiento canónico contra el calendario completo', () => {
  test('todas las pantallas cuentan sólo las sesiones medibles y usan el mismo porcentaje', async () => {
    const c = await api.post('/api/clients', {
      fullName: 'Métrica canónica', billingModel: 'single', standardPrice: 25,
      cutoffDay: 15, email: 'metrica-canonica@prueba.test'
    });
    assert.equal(c.estado, 201);
    const hace = horas => new Date(Date.now() - horas * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', {
      clientId: c.datos.id,
      startsAt: [hace(1), hace(2), hace(3), hace(4), hace(5), hace(6), hace(7), hace(8)],
      durationMinutes: 30,
      mode: 'Presencial'
    });
    const sesiones = lote.datos.sesiones.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    await api.patch(`/api/sessions/${sesiones[0].id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    await api.patch(`/api/sessions/${sesiones[1].id}/compliance`, { outcome: 'no_show', completionPercent: 0 });
    await api.delete(`/api/sessions/${sesiones[2].id}?rescheduled=false&by=client`);
    await api.delete(`/api/sessions/${sesiones[3].id}?rescheduled=true&by=client`);
    await api.delete(`/api/sessions/${sesiones[4].id}?rescheduled=false&by=trainer`);
    // Las tres restantes quedan programadas: una pasada sin marcar y dos que
    // todavía no se resuelven. Ninguna debe convertirse en falta automática.

    const mes = mesActualPa().slice(0, 7);
    const asistencia = await api.get(`/api/attendance/monthly?month=${mes}`);
    const fila = asistencia.datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({ medibles: fila.medibles, completadas: fila.completadas, noShow: fila.noShow, canceladasCliente: fila.canceladasCliente, compliancePercent: fila.compliancePercent },
      { medibles: 3, completadas: 1, noShow: 1, canceladasCliente: 1, compliancePercent: 33 });

    const byMonth = await api.get(`/api/compliance/by-month?month=${mes}`);
    const mensual = byMonth.datos.clients.find(item => item.client_id === c.datos.id);
    assert.deepEqual({ total: Number(mensual.total), completadas: Number(mensual.completadas), percent: Number(mensual.percent) }, { total: 3, completadas: 1, percent: 33 });

    const resumen = await api.get('/api/compliance/summary?period=week');
    const resumenCliente = resumen.datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({ activities: resumenCliente.activities, compliancePercent: resumenCliente.compliancePercent }, { activities: 3, compliancePercent: 33 });

    const desde = desplazarDiasPa(hoyPa(), -2);
    const reporte = await api.get(`/api/compliance/report?clientIds=${c.datos.id}&mode=range&from=${desde}&to=${hoyPa()}`);
    const reporteCliente = reporte.datos.clients[0];
    assert.deepEqual({ activities: reporteCliente.activities, compliancePercent: reporteCliente.compliancePercent }, { activities: 3, compliancePercent: 33 });

    const csv = await api.get(`/api/compliance/report.csv?period=month&clientId=${c.datos.id}`);
    assert.equal(csv.estado, 200);
    assert.equal(String(csv.datos).trim().split('\n').length - 1, 3, 'el CSV sólo exporta las tres medibles');

    const enlace = await api.post(`/api/clients/${c.datos.id}/access-link`, {});
    const acceso = await api.post(`/api/auth/access-link/${String(enlace.datos.url).split('acceso=')[1]}`, { password: 'clave-del-portal-larga' });
    const portal = cliente(servidor.base); portal.usarToken(acceso.datos.token);
    const portalSummary = await portal.get('/api/portal/summary');
    assert.equal(portalSummary.estado, 200);
    assert.equal(portalSummary.datos.complianceSessions.length, 3, 'el portal reutiliza las mismas medibles');
  });

  test('una pausa se informa, pero no se convierte en cumplimiento ni en falta', async () => {
    const c = await api.post('/api/clients', { fullName: 'Métrica en pausa', billingModel: 'package', standardPrice: 50, cutoffDay: 15 });
    const futura = await api.post('/api/sessions', { clientId: c.datos.id, startsAt: instantePa(desplazarDiasPa(hoyPa(), 1), '10:00'), durationMinutes: 60, mode: 'Presencial' });
    const pausada = await api.post(`/api/clients/${c.datos.id}/package-pause`, { reason: 'Prueba de pausa' });
    assert.equal(pausada.estado, 201);
    const reporte = await api.get(`/api/attendance/monthly?month=${mesDe(desplazarDiasPa(hoyPa(), 1))}`);
    const fila = reporte.datos.clients.find(item => item.clientId === c.datos.id);
    assert.equal(fila.pausadas, 1);
    assert.equal(fila.medibles, 0);
    assert.equal(fila.pendientes, 0);
    assert.equal(fila.futuras, 0);
    assert.equal(futura.datos.id != null, true);
  });

  test('una cumplida que después se cancela deja de puntuar en todas las métricas', async () => {
    const c = await api.post('/api/clients', { fullName: 'Cumplida luego cancelada', billingModel: 'single', standardPrice: 25, cutoffDay: 15 });
    const sesion = await api.post('/api/sessions', {
      clientId: c.datos.id, startsAt: new Date(Date.now() - 2 * 3600_000).toISOString(), durationMinutes: 60, mode: 'Presencial'
    });
    await api.patch(`/api/sessions/${sesion.datos.id}/compliance`, { outcome: 'completed', completionPercent: 100 });
    await api.delete(`/api/sessions/${sesion.datos.id}?rescheduled=false&by=client`);

    const mes = mesActualPa().slice(0, 7);
    const asistencia = await api.get(`/api/attendance/monthly?month=${mes}`);
    const fila = asistencia.datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({ medibles: fila.medibles, completadas: fila.completadas, canceladasCliente: fila.canceladasCliente, compliancePercent: fila.compliancePercent },
      { medibles: 1, completadas: 0, canceladasCliente: 1, compliancePercent: 0 });

    const byMonth = await api.get(`/api/compliance/by-month?month=${mes}`);
    const mensual = byMonth.datos.clients.find(item => item.client_id === c.datos.id);
    assert.deepEqual({ total: Number(mensual.total), percent: Number(mensual.percent) }, { total: 1, percent: 0 });

    const resumen = await api.get('/api/compliance/summary?period=week');
    const resumenCliente = resumen.datos.clients.find(item => item.clientId === c.datos.id);
    assert.deepEqual({ activities: resumenCliente.activities, compliancePercent: resumenCliente.compliancePercent }, { activities: 1, compliancePercent: 0 });
  });
});

describe('cancelar y reprogramar se cuentan por separado', () => {
  let clientId;
  const conteo = async () => {
    const c = (await api.get('/api/clients')).datos.find(x => x.id === clientId);
    return { reprogramaciones: Number(c.reprogramaciones_ciclo), canceladas: Number(c.canceladas_ciclo) };
  };
  const agendar = async desplazamientoDias => {
    // A media mañana de Panamá, no "ahora + N días": corriendo de noche,
    // sumarle 90 minutos cruzaría la medianoche y sí cambiaría de día.
    const dia = new Date(Date.now() + desplazamientoDias * 24 * 3600_000).toISOString().slice(0, 10);
    // Hora distinta por llamada: si dos caen en el mismo instante, la segunda
    // se omite por duplicada y la prueba se queda sin sesión.
    const hora = String(10 + desplazamientoDias).padStart(2, '0');
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [`${dia}T${hora}:00:00.000Z`], durationMinutes: 60, mode: 'Presencial' });
    return lote.datos.sesiones[0];
  };

  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Mueve y cancela', billingModel: 'monthly', standardPrice: 280, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  test('arranca en cero', async () => {
    assert.deepEqual(await conteo(), { reprogramaciones: 0, canceladas: 0 });
  });

  test('cancelar sin reponer no cuenta como reprogramación', async () => {
    const s = await agendar(2);
    await api.delete(`/api/sessions/${s.id}?rescheduled=false`);
    assert.deepEqual(await conteo(), { reprogramaciones: 0, canceladas: 1 },
      'perder una clase mide el cumplimiento del cliente, no el desgaste de la agenda');
  });

  test('cancelar pidiendo otro día sí', async () => {
    const s = await agendar(3);
    await api.delete(`/api/sessions/${s.id}?rescheduled=true`);
    assert.deepEqual(await conteo(), { reprogramaciones: 1, canceladas: 1 });
  });

  test('correrla a otro día cuenta, aunque nadie cancele nada', async () => {
    // Es lo que hace la entrenadora al arrastrar la cita en Google.
    const s = await agendar(4);
    const otroDia = new Date(s.starts_at); otroDia.setUTCDate(otroDia.getUTCDate() + 2);
    await api.patch(`/api/sessions/${s.id}`, { startsAt: otroDia.toISOString(), durationMinutes: 60, mode: 'Presencial' });
    assert.deepEqual(await conteo(), { reprogramaciones: 2, canceladas: 1 });
  });

  test('correrla de hora dentro del mismo día también cuenta', async () => {
    const s = await agendar(6);
    const masTarde = new Date(s.starts_at); masTarde.setUTCMinutes(masTarde.getUTCMinutes() + 90);
    await api.patch(`/api/sessions/${s.id}`, { startsAt: masTarde.toISOString(), durationMinutes: 60, mode: 'Presencial' });
    const despues = await conteo();
    assert.equal(despues.reprogramaciones, 3, 'cualquier cambio de horario es una reprogramación');
  });
});

describe('huecos libres de la entrenadora', () => {
  let clientId;
  // El día se cuenta en Panamá, no en UTC: de madrugada en UTC allí es todavía
  // la tarde anterior, y "hoy" señalaría al día equivocado.
  const enPanama = fecha => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);
  const dia = n => { const d = new Date(); d.setDate(d.getDate() + n); return enPanama(d); };

  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Ocupa la mañana', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clientId = c.datos.id;
    // Dentro de 70 días: la base es compartida con las demás pruebas y los
    // días cercanos ya tienen clases de otros clientes que también ocupan.
    await api.post('/api/sessions', { clientId, startsAt: `${dia(70)}T17:00:00.000Z`, durationMinutes: 60, mode: 'Presencial' });
    await api.post('/api/sessions', { clientId, startsAt: `${dia(70)}T19:00:00.000Z`, durationMinutes: 60, mode: 'Presencial' });
  });

  test('no ofrece las horas que ya están ocupadas', async () => {
    const { estado, datos } = await api.get(`/api/availability?from=${dia(70)}&to=${dia(70)}&durationMinutes=60`);
    assert.equal(estado, 200);
    const suyo = datos.dias.find(d => d.date === dia(70));
    assert.ok(suyo, 'el día pedido tiene que venir');
    assert.ok(!suyo.libres.includes('12:00'), 'las 12:00 están dadas');
    assert.ok(!suyo.libres.includes('14:00'), 'las 14:00 también');
    assert.ok(!suyo.libres.includes('11:30'), 'ni el hueco que se solaparía con las 12:00');
    // Propiedad, no un hueco concreto: la base es compartida y cualquier otra
    // prueba puede tener una clase justo ahí. Lo que debe cumplirse siempre es
    // que ningún hueco ofrecido se solape con nada ocupado.
    const aMin = h => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
    const solapa = suyo.libres.find(libre => suyo.ocupadas.some(ocupada =>
      aMin(ocupada.hora) < aMin(libre) + 60 && aMin(ocupada.hora) + 60 > aMin(libre)));
    assert.equal(solapa, undefined, `ofrece ${solapa} y ahí ya hay alguien`);
    assert.ok(suyo.libres.length, 'y algún hueco tiene que quedar');
  });

  test('la duración cambia lo que cabe', async () => {
    // Entre las 13:00 y las 14:00 hay una hora justa: 60 min entra, 90 no.
    const largo = await api.get(`/api/availability?from=${dia(70)}&to=${dia(70)}&durationMinutes=90`);
    const suyo = largo.datos.dias.find(d => d.date === dia(70));
    assert.ok(!suyo.libres.includes('13:00'), 'una clase de 90 no cabe en un hueco de 60');
  });

  test('no ofrece horas que ya pasaron hoy', async () => {
    const { datos } = await api.get(`/api/availability?from=${dia(0)}&to=${dia(0)}&durationMinutes=60`);
    const hoy = datos.dias[0];
    const ahora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Panama', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    assert.ok(hoy.libres.every(h => h > ahora), 'un hueco de esta mañana no es un hueco');
  });

  test('cubre todos los días del rango', async () => {
    const { datos } = await api.get(`/api/availability?from=${dia(1)}&to=${dia(7)}&durationMinutes=60`);
    assert.equal(datos.dias.length, 7, 'la semana de la reposición, entera');
  });
});

describe('horario de trabajo con turnos', () => {
  const enPanama = fecha => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);
  const dia = n => { const d = new Date(); d.setDate(d.getDate() + n); return enPanama(d); };

  after(async () => {
    // Se deja como estaba: el resto de las pruebas cuenta con la franja
    // deducida, no con estos turnos.
    await api.put('/api/working-hours', { tramos: [] });
  });

  test('guarda dos turnos el mismo día', async () => {
    const tramos = [];
    for (let d = 0; d <= 6; d += 1) {
      tramos.push({ weekday: d, startsAt: '05:00', endsAt: '11:00' });
      tramos.push({ weekday: d, startsAt: '16:00', endsAt: '20:00' });
    }
    const { estado, datos } = await api.put('/api/working-hours', { tramos });
    assert.equal(estado, 200);
    assert.equal(datos.tramos.length, 14, 'siete días con turno de mañana y de tarde');
  });

  test('el corte del mediodía deja de ofrecerse', async () => {
    const { datos } = await api.get(`/api/availability?from=${dia(3)}&to=${dia(3)}&durationMinutes=60`);
    assert.equal(datos.configurado, true, 'manda lo configurado, no lo deducido');
    const horas = datos.dias[0].libres;
    // Propiedad y no horas concretas: la base es compartida y cualquier hueco
    // suelto puede estar ocupado por otra prueba. Lo que debe cumplirse
    // siempre es que ninguno caiga fuera de los turnos.
    const fuera = horas.filter(h => !((h >= '05:00' && h <= '10:00') || (h >= '16:00' && h <= '19:00')));
    assert.deepEqual(fuera, [], 'entre turno y turno no trabaja, y después de las 20:00 tampoco');
    assert.ok(horas.length, 'y algún hueco tiene que quedar dentro de los turnos');
  });

  test('rechaza dos turnos que se pisan', async () => {
    const { estado } = await api.put('/api/working-hours', {
      tramos: [{ weekday: 1, startsAt: '05:00', endsAt: '11:00' }, { weekday: 1, startsAt: '10:00', endsAt: '14:00' }]
    });
    assert.equal(estado, 400, 'un hueco saldría dos veces');
  });

  test('sin turnos vuelve a deducir la franja', async () => {
    await api.put('/api/working-hours', { tramos: [] });
    const { datos } = await api.get(`/api/availability?from=${dia(3)}&to=${dia(3)}&durationMinutes=60`);
    assert.equal(datos.configurado, false, 'quien no lo ha configurado no se queda sin huecos');
  });
});

describe('cuando cancela la entrenadora', () => {
  let clientId, planId;
  const agendarPasada = async () => {
    const cuando = new Date(Date.now() - 2 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [cuando], durationMinutes: 60, mode: 'Presencial' });
    return lote.datos.sesiones[0];
  };

  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual 8 por 280', billingModel: 'monthly', price: 280, sessionsIncluded: 8 });
    planId = plan.datos.id;
    const c = await api.post('/api/clients', { fullName: 'No fue culpa suya', planId, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  test('no le baja el cumplimiento al cliente', async () => {
    const s = await agendarPasada();
    await api.delete(`/api/sessions/${s.id}?rescheduled=false&by=trainer`);
    const fila = (await api.get('/api/compliance/summary?period=month')).datos.clients.find(x => x.clientId === clientId);
    const cuenta = fila ? fila.activities : 0;
    assert.equal(cuenta, 0, 'no puede apuntarse como incumplida una clase que canceló ella');
  });

  test('y la del cliente sí', async () => {
    const s = await agendarPasada();
    await api.delete(`/api/sessions/${s.id}?rescheduled=false&by=client`);
    const fila = (await api.get('/api/compliance/summary?period=month')).datos.clients.find(x => x.clientId === clientId);
    assert.equal(fila.activities, 1, 'la que perdió el cliente sí cuenta');
    assert.equal(fila.missed, 1);
  });

  test('ni en sus clases perdidas, que van aparte', async () => {
    const c = (await api.get('/api/clients')).datos.find(x => x.id === clientId);
    assert.equal(Number(c.canceladas_ciclo), 1, 'sólo la que perdió él');
    assert.equal(Number(c.canceladas_por_ella_ciclo), 1, 'la suya se cuenta aparte, no se esconde');
  });

  test('tampoco cuenta en sus reprogramaciones del mes', async () => {
    const antes = (await api.get('/api/clients')).datos.find(c => c.id === clientId).reprogramaciones_ciclo;
    const s = await agendarPasada();
    await api.delete(`/api/sessions/${s.id}?rescheduled=true&by=trainer`);
    const despues = (await api.get('/api/clients')).datos.find(c => c.id === clientId).reprogramaciones_ciclo;
    assert.equal(Number(despues), Number(antes), 'ese contador mide al cliente, no a ella');
  });

  test('puede cancelar sin compensar, y tampoco le afecta al cliente', async () => {
    const otro = await api.post('/api/clients', { fullName: 'Sin compensacion', planId, cutoffDay: 1 });
    const cuando = new Date(Date.now() - 2 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId: otro.datos.id, startsAt: [cuando], durationMinutes: 60, mode: 'Presencial' });
    const { datos } = await api.delete(`/api/sessions/${lote.datos.sesiones[0].id}?rescheduled=false&by=trainer&resolution=none`);
    assert.equal(datos.compensacion, null, 'ni saldo a favor ni crédito: se decidirá luego o no hay nada que compensar');

    const [{ creditos }] = await db`SELECT count(*)::int AS creditos FROM billing_credits WHERE client_id = ${otro.datos.id}`;
    assert.equal(creditos, 0, 'no se le inventa un descuento');

    const fila = (await api.get('/api/compliance/summary?period=month')).datos.clients.find(x => x.clientId === otro.datos.id);
    assert.equal(fila, undefined, 'y su cumplimiento sigue intacto: la canceló ella');
  });

  test('cancelada por el cliente sin reponer cuenta igual que no cumplió', async () => {
    // Es la equivalencia que importa: el rótulo dice "Cancelada", pero en el
    // cumplimiento pesa lo mismo que una clase a la que no se presentó.
    const a = await api.post('/api/clients', { fullName: 'Canceló y no repuso', planId, cutoffDay: 1 });
    const b = await api.post('/api/clients', { fullName: 'No se presentó', planId, cutoffDay: 1 });
    const cuando = new Date(Date.now() - 2 * 3600_000).toISOString();
    const uno = await api.post('/api/sessions/batch', { clientId: a.datos.id, startsAt: [cuando], durationMinutes: 60, mode: 'Presencial' });
    const dos = await api.post('/api/sessions/batch', { clientId: b.datos.id, startsAt: [cuando], durationMinutes: 60, mode: 'Presencial' });
    await api.delete(`/api/sessions/${uno.datos.sesiones[0].id}?rescheduled=false&by=client`);
    await api.patch(`/api/sessions/${dos.datos.sesiones[0].id}/compliance`, { outcome: 'no_show', completionPercent: 0 });

    const resumen = (await api.get('/api/compliance/summary?period=month')).datos.clients;
    const cancelada = resumen.find(x => x.clientId === a.datos.id);
    const noPresentada = resumen.find(x => x.clientId === b.datos.id);
    assert.deepEqual(
      { act: cancelada.activities, miss: cancelada.missed, pct: cancelada.compliancePercent },
      { act: noPresentada.activities, miss: noPresentada.missed, pct: noPresentada.compliancePercent },
      'cancelar sin reponer y no presentarse pesan lo mismo');
    assert.equal(cancelada.compliancePercent, 0);
  });
});

describe('la clase suelta se registra ya dada', () => {
  test('nace realizada con el porcentaje que le pone la entrenadora', async () => {
    const c = await api.post('/api/clients', { fullName: 'Sólo clases sueltas', billingModel: 'single', standardPrice: 45, cutoffDay: 1 });
    const cuando = new Date(Date.now() - 3600_000).toISOString();
    const { estado, datos } = await api.post('/api/sessions', {
      clientId: c.datos.id, startsAt: cuando, durationMinutes: 60, mode: 'Presencial', completionPercent: 70
    });
    assert.equal(estado, 201);
    assert.equal(datos.status, 'completed', 'se cobró y se dio en el mismo momento');
    assert.equal(Number(datos.completion_percent), 70, 'el porcentaje es el observado, no un 100 por defecto');
  });

  test('y cuenta en su cumplimiento con ese porcentaje', async () => {
    const fila = (await api.get('/api/compliance/summary?period=month')).datos.clients
      .find(x => x.name === 'Sólo clases sueltas');
    assert.ok(fila, 'entrenó, así que aparece');
    assert.equal(fila.compliancePercent, 70);
  });

  test('sin porcentaje sigue naciendo programada', async () => {
    const c = await api.post('/api/clients', { fullName: 'Agendada normal', billingModel: 'single', standardPrice: 45, cutoffDay: 1 });
    const manana = new Date(Date.now() + 24 * 3600_000).toISOString();
    const { datos } = await api.post('/api/sessions', { clientId: c.datos.id, startsAt: manana, durationMinutes: 60, mode: 'Presencial' });
    assert.equal(datos.status, 'scheduled', 'agendar para mañana no es marcar nada');
  });
});

describe('lo que el portal dice que se debe', () => {

  test('el portal muestra ocupación sin identidad de otros clientes', async () => {
    const clientePortal = await api.post('/api/clients', {
      fullName: 'Portal disponibilidad', billingModel: 'single', standardPrice: 45,
      cutoffDay: 1, email: 'portal-disponibilidad@prueba.test'
    });
    const tercero = await api.post('/api/clients', {
      fullName: 'Cliente cuya identidad no se filtra', billingModel: 'single',
      standardPrice: 45, cutoffDay: 1
    });
    const mañana = enDiasPa(1).iso;
    const ocupada = new Date(`${mañana}T10:00:00-05:00`).toISOString();
    await api.post('/api/sessions', { clientId: tercero.datos.id, startsAt: ocupada, durationMinutes: 60, mode: 'Presencial' });

    const enlace = await api.post(`/api/clients/${clientePortal.datos.id}/access-link`, {});
    const token = String(enlace.datos.url).split('acceso=')[1];
    const acceso = await api.post(`/api/auth/access-link/${token}`, { password: 'clave-del-portal-larga' });
    assert.equal(acceso.estado, 200);

    const portal = cliente(servidor.base);
    portal.usarToken(acceso.datos.token);
    const resumen = await portal.get('/api/portal/summary');
    const ocupacionesDeTerceros = resumen.datos.busySlots.filter(slot => !slot.is_mine);
    assert.ok(ocupacionesDeTerceros.some(slot => String(slot.starts_at).includes(mañana)));
    for (const slot of ocupacionesDeTerceros) {
      assert.deepEqual(Object.keys(slot).sort(), ['duration_minutes', 'is_mine', 'starts_at']);
      assert.equal(slot.client_id, undefined);
      assert.equal(slot.full_name, undefined);
      assert.equal(slot.id, undefined);
    }
  });

  test('el portal marca ejercicios por separado y cierra la ronda al completar todos o al confirmarla', async () => {
    const c = await api.post('/api/clients', {
      fullName: 'Rutina por ejercicios', billingModel: 'single', standardPrice: 25,
      cutoffDay: 1, email: 'rutina-ejercicios@prueba.test'
    });
    const rutina = await api.post('/api/routines', {
      title: 'Ronda de prueba', sessionsPerWeek: 3, clientId: c.datos.id,
      exercises: [
        { name: 'Sentadilla', sets: 3, reps: '10' },
        { name: 'Press', sets: 3, reps: '10' },
        { name: 'Plancha', sets: 3, reps: '30 s' }
      ]
    });
    assert.equal(rutina.estado, 201);

    const enlace = await api.post(`/api/clients/${c.datos.id}/access-link`, {});
    const token = String(enlace.datos.url).split('acceso=')[1];
    const acceso = await api.post(`/api/auth/access-link/${token}`, { password: 'clave-del-portal-larga' });
    assert.equal(acceso.estado, 200);
    const portal = cliente(servidor.base); portal.usarToken(acceso.datos.token);
    const completedOn = hoyPa();

    const iniciado = await portal.post('/api/portal/routine-activity', {
      routineId: rutina.datos.id, completedOn, kind: 'started'
    });
    assert.equal(iniciado.estado, 201);
    const avisoInicio = (await api.get('/api/notifications')).datos.find(item => item.notificationId && item.title.includes('Rutina por ejercicios'));
    assert.match(avisoInicio?.body || '', /inició/);

    const uno = await portal.post('/api/portal/routine-exercise-completions', {
      routineId: rutina.datos.id, completedOn, exerciseIndex: 0, completed: true, elapsedSeconds: 12
    });
    assert.equal(uno.estado, 201);
    assert.deepEqual({ completedCount: uno.datos.completedCount, total: uno.datos.totalExercises, finished: uno.datos.routineCompleted }, { completedCount: 1, total: 3, finished: false });
    assert.equal(Number(uno.datos.completion.completion_percent), 33);

    const dos = await portal.post('/api/portal/routine-exercise-completions', {
      routineId: rutina.datos.id, completedOn, exerciseIndex: 1, completed: true, elapsedSeconds: 24
    });
    assert.equal(Number(dos.datos.completion.completion_percent), 67);
    assert.equal(dos.datos.routineCompleted, false);

    const tres = await portal.post('/api/portal/routine-exercise-completions', {
      routineId: rutina.datos.id, completedOn, exerciseIndex: 2, completed: true, elapsedSeconds: 36
    });
    assert.equal(tres.datos.routineCompleted, true, 'el último ejercicio completa automáticamente la ronda');
    assert.equal(Number(tres.datos.completion.completion_percent), 100);
    assert.equal(Number(tres.datos.completion.elapsed_seconds), 36);

    const desmarcado = await portal.post('/api/portal/routine-exercise-completions', {
      routineId: rutina.datos.id, completedOn, exerciseIndex: 1, completed: false, elapsedSeconds: 40
    });
    assert.equal(Number(desmarcado.datos.completion.completion_percent), 67);
    assert.equal(desmarcado.datos.routineCompleted, false);

    const confirmada = await portal.post('/api/portal/routine-exercise-completions', {
      routineId: rutina.datos.id, completedOn, completeAll: true, completed: true, elapsedSeconds: 48
    });
    assert.equal(confirmada.datos.routineCompleted, true, 'el botón permite completar la ronda completa');
    assert.equal(Number(confirmada.datos.completion.completion_percent), 100);
    assert.equal(Number(confirmada.datos.completion.elapsed_seconds), 48);

    const feedback = await portal.post('/api/portal/routine-feedback', {
      routineId: rutina.datos.id, completedOn, feeling: 'excelente', difficulty: 'bien', feedback: 'Me sentí con mucha energía'
    });
    assert.equal(feedback.estado, 200);
    const avisos = (await api.get('/api/notifications')).datos.filter(item => item.notificationId && item.body.includes('Ronda de prueba'));
    assert.equal(avisos.filter(item => item.title.includes('Rutina completada')).length, 1, 'una rutina debe generar una sola notificación de finalización');
    assert.ok(avisos.some(item => item.title.includes('Rutina completada')));
    assert.ok(avisos.some(item => item.title.includes('Feedback recibido') && item.body.includes('mucha energía')));

    const resumen = await portal.get('/api/portal/summary');
    const detalles = resumen.datos.routineExerciseCompletions.filter(item => String(item.routine_id) === String(rutina.datos.id) && String(item.completed_on).slice(0, 10) === completedOn);
    assert.equal(detalles.length, 3);
    assert.ok(detalles.every(item => item.completed));

    const historial = await api.get(`/api/clients/${c.datos.id}/routine-history?month=${completedOn.slice(0, 7)}`);
    assert.equal(historial.estado, 200);
    assert.equal(historial.datos.history[0].completion_percent, 100);
    assert.equal(historial.datos.history[0].exercises.filter(item => item.completed).length, 3);
    const corregida = await api.patch(`/api/clients/${c.datos.id}/routine-history/${historial.datos.history[0].id}`, { elapsedSeconds: 2700 });
    assert.equal(corregida.estado, 200);
    assert.equal(Number(corregida.datos.elapsed_seconds), 2700);
    const auditoriaRutina = (await api.get('/api/audit-log?limit=30')).datos.find(item => item.action === 'CORRECT_ROUTINE_DURATION' && item.target_id === historial.datos.history[0].id);
    assert.ok(auditoriaRutina, 'la corrección de duración debe dejar bitácora');
  });
});

describe('pausar la mensualidad', () => {
  let clientId;
  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual pausable', billingModel: 'monthly', price: 175, sessionsIncluded: 8 });
    const c = await api.post('/api/clients', { fullName: 'Se va de viaje', planId: plan.datos.id, cutoffDay: 28 });
    clientId = c.datos.id;
    // Una sesión futura, que la pausa debe congelar.
    const enTresDias = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
    await api.post('/api/sessions', { clientId, startsAt: enTresDias, durationMinutes: 60, mode: 'Presencial' });
  });

  test('pausar sin fecha usa hoy y no falla por huso horario', async () => {
    // El valor por defecto se calculaba en UTC; de madrugada eso marcaba
    // mañana y la comparación contra el hoy de Panamá devolvía 400.
    const { estado } = await api.post(`/api/clients/${clientId}/package-pause`, { reason: 'Viaje' });
    assert.equal(estado, 201, 'pausar hoy no puede leerse como fecha futura');
  });

  test('deja al cliente en pausa y congela sus sesiones futuras', async () => {
    const c = (await api.get('/api/clients')).datos.find(x => x.id === clientId);
    assert.equal(c.status, 'paused');
    const congeladas = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clientId && s.paused_hold);
    assert.equal(congeladas.length, 1, 'la sesión futura queda reservada en pausa');
  });

  test('el reporte mensual muestra la pausa pero la excluye del cumplimiento', async () => {
    const sesiones = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clientId && s.paused_hold);
    const mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit' }).format(new Date(sesiones[0].starts_at));
    const reporte = await api.get(`/api/attendance/monthly?month=${mes}`);
    const fila = reporte.datos.clients.find(x => x.clientId === clientId);
    assert.equal(fila.pausadas, 1, 'la sesión congelada queda visible como pausada');
    assert.equal(fila.medibles, 0, 'una sesión en pausa no baja el cumplimiento');
  });
});

describe('editar una tarifa de referencia NO propaga el precio a los clientes (E1, J-092)', () => {
  test('cambiar el precio de la tarifa deja intacto el expediente de quien ya la tiene; los clientes nuevos sí toman el precio nuevo', async () => {
    const plan = await api.post('/api/plans', { name: 'Tarifa de referencia', billingModel: 'monthly', price: 30, sessionsIncluded: 8 });
    const c = await api.post('/api/clients', { fullName: 'Conserva su precio', planId: plan.datos.id, cutoffDay: 1 });
    const antes = (await api.get('/api/clients')).datos.find(x => x.id === c.datos.id);
    assert.equal(Number(antes.standard_price), 30, 'nace con el precio de asignación');
    const editar = await api.patch(`/api/plans/${plan.datos.id}`, { name: 'Tarifa de referencia', billingModel: 'monthly', price: 35, sessionsIncluded: 8, active: true });
    assert.equal(editar.estado, 200); assert.equal(Number(editar.datos.price), 35, 'la tarifa sí cambia');
    const despues = (await api.get('/api/clients')).datos.find(x => x.id === c.datos.id);
    assert.equal(Number(despues.standard_price), 30, 'el cliente ya asignado conserva su precio');
    const nuevo = await api.post('/api/clients', { fullName: 'Nace con la tarifa nueva', planId: plan.datos.id, cutoffDay: 1 });
    const nace = (await api.get('/api/clients')).datos.find(x => x.id === nuevo.datos.id);
    assert.equal(Number(nace.standard_price), 35, 'un cliente nuevo toma el precio vigente de la tarifa');
  });
});

describe('pasar a clase suelta desde el editor de plan', () => {
  test('model single sin plan deja al cliente en clase suelta, sin bolsa', async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual a suelta', billingModel: 'monthly', price: 175, sessionsIncluded: 12 });
    const c = await api.post('/api/clients', { fullName: 'Pasa a suelta', planId: plan.datos.id, cutoffDay: 1 });
    const { estado, datos } = await api.patch(`/api/clients/${c.datos.id}/plan`, { model: 'single', cutoffDay: 1, referencePrice: 22.5 });
    assert.equal(estado, 200);
    assert.equal(datos.billing_model, 'single', 'queda en clase suelta');
    assert.equal(datos.plan_id, null, 'sin plan');
    assert.equal(datos.monthly_session_target, null, 'sin meta mensual');
    assert.equal(Number(datos.standard_price), 22.5, 'toma el precio de referencia');
    // No se le abre ninguna mensualidad nueva al pasar a suelta.
    const cliente = (await api.get('/api/clients')).datos.find(x => x.id === c.datos.id);
    assert.equal(cliente.billing_model, 'single');
  });
});

describe('cumplimiento contra la agenda (clase suelta con horario fijo)', () => {
  test('la meta mensual sale de los horarios fijos cuando no hay mensualidad ni paquete', async () => {
    const c = await api.post('/api/clients', { fullName: 'Suelta con horario fijo', billingModel: 'single', standardPrice: 25, cutoffDay: 1 });
    // Horario fijo de 3 días por semana (lun, mié, vie).
    await api.post('/api/session-recurrences', { clientId: c.datos.id, weekdays: [1, 3, 5], timeOfDay: '08:00' });
    const { estado, datos } = await api.get(`/api/clients/${c.datos.id}/attendance?months=1`);
    assert.equal(estado, 200);
    assert.equal(datos.agendaSessionsPerWeek, 3, '3 clases por semana según la agenda');
    const mes = datos.timeline.at(-1);
    assert.equal(mes.basis, 'agenda', 'la meta se mide contra la agenda, no queda "sin referencia"');
    assert.ok(mes.expected >= 12 && mes.expected <= 14, '~3 por semana escalado al mes');
  });
});

describe('cancelar afecta o no el cumplimiento', () => {
  let clientId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Cancela Prueba', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  const agendarAyer = async () => {
    const ayer = new Date(Date.now() - 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId, startsAt: [ayer], durationMinutes: 60, mode: 'Presencial' });
    return lote.datos.sesiones[0].id;
  };

  test('cancelar sin reprogramar cuenta como incumplida', async () => {
    const id = await agendarAyer();
    const antes = await api.get('/api/compliance/summary?period=month');
    const previo = antes.datos.clients.find(c => c.clientId === clientId);

    await api.delete(`/api/sessions/${id}?rescheduled=false`);

    const despues = await api.get('/api/compliance/summary?period=month');
    const ahora = despues.datos.clients.find(c => c.clientId === clientId);
    assert.ok(ahora, 'el cliente debe seguir apareciendo en el cumplimiento');
    assert.equal(ahora.activities, (previo?.activities ?? 0) + 1, 'la sesión resuelta cuenta ahora como incumplida');
    assert.ok(ahora.missed >= 1, 'debe figurar como incumplida');
    assert.equal(ahora.compliancePercent, 0, 'una sesión perdida no puntúa');
  });

  test('cancelar para reprogramar no penaliza', async () => {
    const id = await agendarAyer();
    const antes = await api.get('/api/compliance/summary?period=month');
    const previo = antes.datos.clients.find(c => c.clientId === clientId);

    await api.delete(`/api/sessions/${id}?rescheduled=true`);

    const despues = await api.get('/api/compliance/summary?period=month');
    const ahora = despues.datos.clients.find(c => c.clientId === clientId);
    assert.equal(ahora.activities, previo?.activities ?? 0,
      'la reprogramada sale del cálculo: contará la sesión nueva');
    assert.equal(ahora.missed, previo.missed, 'no suma incumplimientos');
  });
});

describe('horarios fijos indefinidos', () => {
  let clientId;
  let reglaId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Fijo Prueba', billingModel: 'monthly', standardPrice: 200, cutoffDay: 1, planId: undefined });
    clientId = c.datos.id;
  });

  test('guarda la regla y llena el horizonte de una vez', async () => {
    const { estado, datos } = await api.post('/api/session-recurrences', {
      clientId, weekdays: [1, 3], timeOfDay: '05:30', durationMinutes: 60, mode: 'Presencial'
    });
    assert.equal(estado, 201);
    assert.equal(datos.recurrence.ends_on, null, 'indefinido es el caso normal');
    reglaId = datos.recurrence.id;
    // Ocho semanas con dos días por semana: unas dieciséis sesiones.
    assert.ok(datos.creadas >= 14 && datos.creadas <= 18, `esperaba ~16 sesiones, hubo ${datos.creadas}`);
  });

  test('las agenda en los días correctos y a la hora de Panamá', async () => {
    const sesiones = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clientId);
    assert.ok(sesiones.length > 0);
    for (const sesion of sesiones.slice(0, 6)) {
      const cuando = new Date(sesion.starts_at);
      // Panamá es UTC-5 todo el año: las 05:30 locales son las 10:30 UTC.
      assert.equal(cuando.getUTCHours(), 10, 'la hora local debe conservarse');
      assert.equal(cuando.getUTCMinutes(), 30);
      const diaPanama = new Date(cuando.getTime() - 5 * 3600_000).getUTCDay();
      assert.ok([1, 3].includes(diaPanama), `día inesperado: ${diaPanama}`);
    }
  });

  test('volver a extender no duplica nada', async () => {
    const antes = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clientId).length;
    await api.post('/api/session-recurrences', { clientId, weekdays: [1, 3], timeOfDay: '05:30' });
    const despues = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clientId).length;
    assert.equal(despues, antes, 'una segunda regla igual no debe duplicar las sesiones');
  });

  test('detenerlo retira las futuras y conserva el historial', async () => {
    const { estado, datos } = await api.delete(`/api/session-recurrences/${reglaId}`);
    assert.equal(estado, 200);
    assert.ok(datos.sesionesRetiradas > 0, 'debe limpiar la agenda por delante');

    const activas = await api.get('/api/session-recurrences');
    assert.ok(!activas.datos.find(r => r.id === reglaId), 'ya no figura entre los activos');
  });

  test('no se detiene dos veces', async () => {
    const { estado } = await api.delete(`/api/session-recurrences/${reglaId}`);
    assert.equal(estado, 404);
  });
});

describe('quitar sesiones canceladas de la agenda', () => {
  let clienteId;
  let sesionId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Agenda Prueba', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    clienteId = c.datos.id;
    const lote = await api.post('/api/sessions/batch', { clientId: clienteId, startsAt: [instantePa(desplazarDiasPa(hoyPa(), 5), '08:00')], durationMinutes: 60, mode: 'Presencial' });
    sesionId = lote.datos.sesiones[0].id;
  });

  test('una cancelada se puede quitar del todo', async () => {
    await api.delete(`/api/sessions/${sesionId}?rescheduled=false`);
    const borrada = await api.delete(`/api/sessions/${sesionId}/permanent`);
    assert.equal(borrada.estado, 200);

    const sesiones = await api.get('/api/sessions');
    assert.ok(!sesiones.datos.find(s => s.id === sesionId), 'no debe quedar en la agenda');
  });

  test('una realizada no se borra: cuenta en el cumplimiento', async () => {
    const lote = await api.post('/api/sessions/batch', { clientId: clienteId, startsAt: [new Date(Date.now() - 24 * 3600_000).toISOString()], durationMinutes: 60, mode: 'Presencial' });
    const id = lote.datos.sesiones[0].id;
    await api.patch(`/api/sessions/${id}/compliance`, { completed: true, completionPercent: 100 });
    const { estado } = await api.delete(`/api/sessions/${id}/permanent`);
    assert.equal(estado, 409, 'borrarla descuadraría el cumplimiento');
  });
});

describe('corregir una sesión ya guardada', () => {
  let clientA, clientB, sesionId, fechaPrimera;
  before(async () => {
    const a = await api.post('/api/clients', { fullName: 'Destino A', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    const b = await api.post('/api/clients', { fullName: 'Destino B', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    clientA = a.datos.id; clientB = b.datos.id;
    fechaPrimera = instantePa(desplazarDiasPa(hoyPa(), 12), '08:00');
    const lote = await api.post('/api/sessions/batch', { clientId: clientA, startsAt: [fechaPrimera], durationMinutes: 60, mode: 'Presencial' });
    sesionId = lote.datos.sesiones[0].id;
  });

  test('se puede cambiar el cliente agendado', async () => {
    const { estado, datos } = await api.patch(`/api/sessions/${sesionId}`, {
      startsAt: fechaPrimera, durationMinutes: 60, mode: 'Presencial', clientId: clientB
    });
    assert.equal(estado, 200);
    assert.equal(datos.client_id, clientB, 'la sesión debe quedar a nombre del cliente nuevo');
  });

  test('una sesión creada por error se borra sin pasar por cancelada', async () => {
    const fechaSegunda = instantePa(desplazarDiasPa(hoyPa(), 19), '08:00');
    const lote = await api.post('/api/sessions/batch', { clientId: clientA, startsAt: [fechaSegunda], durationMinutes: 60, mode: 'Presencial' });
    const id = lote.datos.sesiones[0].id;
    const { estado } = await api.delete(`/api/sessions/${id}/permanent`);
    assert.equal(estado, 200, 'programada se borra directamente: cancelarla la contaría como incumplida');
    const quedan = await api.get('/api/sessions');
    assert.ok(!quedan.datos.find(s => s.id === id));
  });

  test('borrarla no deja incumplimiento en el cumplimiento del cliente', async () => {
    const ayer = new Date(Date.now() - 24 * 3600_000).toISOString();
    const lote = await api.post('/api/sessions/batch', { clientId: clientA, startsAt: [ayer], durationMinutes: 60, mode: 'Presencial' });
    const id = lote.datos.sesiones[0].id;
    await api.delete(`/api/sessions/${id}/permanent`);
    const resumen = await api.get('/api/compliance/summary?period=month');
    const suyo = resumen.datos.clients.find(c => c.clientId === clientA);
    assert.ok(!suyo || suyo.missed === 0, 'una sesión borrada no debe figurar como incumplida');
  });
});

describe('un pagador que cubre a varias personas', () => {
  let pagador, esposa, yerno, plan;
  before(async () => {
    const p = await api.post('/api/plans', { name: 'Mensualidad familiar', billingModel: 'monthly', price: 120, sessionsIncluded: 8 });
    plan = p.datos.id;
    const corte = partesPanama().d;
    const a = await api.post('/api/clients', { fullName: 'El que paga', planId: plan, cutoffDay: corte });
    const b = await api.post('/api/clients', { fullName: 'La esposa', planId: plan, cutoffDay: corte });
    const c = await api.post('/api/clients', { fullName: 'El yerno', planId: plan, cutoffDay: corte });
    pagador = a.datos.id; esposa = b.datos.id; yerno = c.datos.id;
    await api.patch(`/api/clients/${esposa}`, { fullName: 'La esposa', billingResponsibleClientId: pagador });
    await api.patch(`/api/clients/${yerno}`, { fullName: 'El yerno', billingResponsibleClientId: pagador });
  });

  test('un pagador puede cubrir a más de una persona', async () => {
    const lista = await api.get('/api/clients');
    const dependientes = lista.datos.filter(c => c.billing_responsible_client_id === pagador);
    assert.equal(dependientes.length, 2, 'esposa y yerno deben depender del mismo pagador');
  });
});

describe('no se agenda a quien ya no entrena', () => {
  let clientId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'De baja', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    clientId = c.datos.id;
    await api.patch(`/api/clients/${clientId}`, { fullName: 'De baja', status: 'inactive' });
  });

  test('ni una sesión suelta', async () => {
    const fechaUno = instantePa(desplazarDiasPa(hoyPa(), 60), '08:00');
    const { estado, datos } = await api.post('/api/sessions', { clientId, startsAt: fechaUno, durationMinutes: 60 });
    assert.equal(estado, 409);
    assert.match(datos.error, /inactivo/i);
  });

  test('ni por lotes', async () => {
    const { estado } = await api.post('/api/sessions/batch', { clientId, startsAt: [instantePa(desplazarDiasPa(hoyPa(), 61), '08:00')], durationMinutes: 60, mode: 'Presencial' });
    assert.equal(estado, 409);
  });

  test('ni un horario fijo', async () => {
    const { estado } = await api.post('/api/session-recurrences', { clientId, weekdays: [2], timeOfDay: '06:00' });
    assert.equal(estado, 409);
  });

  test('ni moviéndole la sesión de otra persona', async () => {
    const otro = await api.post('/api/clients', { fullName: 'Sigue activo', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    const fechaTres = instantePa(desplazarDiasPa(hoyPa(), 62), '08:00');
    const lote = await api.post('/api/sessions/batch', { clientId: otro.datos.id, startsAt: [fechaTres], durationMinutes: 60, mode: 'Presencial' });
    const { estado } = await api.patch(`/api/sessions/${lote.datos.sesiones[0].id}`, {
      startsAt: fechaTres, durationMinutes: 60, mode: 'Presencial', clientId
    });
    assert.equal(estado, 409, 'la puerta de atrás también debe estar cerrada');
  });

  test('al reactivarlo vuelve a poderse', async () => {
    await api.patch(`/api/clients/${clientId}`, { fullName: 'De baja', status: 'active' });
    const { estado } = await api.post('/api/sessions/batch', { clientId, startsAt: [instantePa(desplazarDiasPa(hoyPa(), 63), '08:00')], durationMinutes: 60, mode: 'Presencial' });
    assert.equal(estado, 201);
  });
});

describe('desactivar clientes', () => {
  let clienteId;
  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Se va de viaje', billingModel: 'monthly', standardPrice: 100, cutoffDay: 1 });
    clienteId = c.datos.id;
  });

  test('se puede desactivar y volver a activar', async () => {
    const baja = await api.patch(`/api/clients/${clienteId}`, { fullName: 'Se va de viaje', status: 'inactive' });
    assert.equal(baja.estado, 200);
    assert.equal(baja.datos.status, 'inactive');

    const alta = await api.patch(`/api/clients/${clienteId}`, { fullName: 'Se va de viaje', status: 'active' });
    assert.equal(alta.datos.status, 'active');
  });

  test('desactivar no borra el expediente', async () => {
    await api.patch(`/api/clients/${clienteId}`, { fullName: 'Se va de viaje', status: 'inactive' });
    const lista = await api.get('/api/clients');
    assert.ok(lista.datos.find(c => c.id === clienteId), 'el cliente sigue existiendo, sólo inactivo');
  });

  test('editar sin tocar el estado lo respeta', async () => {
    const { datos } = await api.patch(`/api/clients/${clienteId}`, { fullName: 'Nombre nuevo' });
    assert.equal(datos.status, 'inactive', 'no debe reactivarse por editar el nombre');
  });
});

describe('desactivar libera el horario futuro', () => {
  let clienteId;
  let sesionPasada;
  let sesionFutura;
  let reglaId;

  before(async () => {
    const c = await api.post('/api/clients', { fullName: 'Contrato terminado', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    clienteId = c.datos.id;
    const lote = await api.post('/api/sessions/batch', {
      clientId: clienteId,
      startsAt: [
        new Date(Date.now() - 24 * 3600_000).toISOString(),
        new Date(Date.now() + 3 * 24 * 3600_000).toISOString()
      ],
      durationMinutes: 60,
      mode: 'Presencial'
    });
    sesionPasada = lote.datos.sesiones[0];
    sesionFutura = lote.datos.sesiones[1];
    const horario = await api.post('/api/session-recurrences', {
      clientId: clienteId, weekdays: [0, 1, 2, 3, 4, 5, 6], timeOfDay: '23:59', durationMinutes: 60, mode: 'Presencial'
    });
    reglaId = horario.datos.recurrence.id;
    assert.ok(horario.datos.creadas > 0, 'el cliente debe tener un horario futuro antes de darse de baja');
  });

  test('conserva el historial y libera sesiones y recurrencia por delante', async () => {
    const antes = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clienteId && new Date(s.starts_at) > new Date());
    assert.ok(antes.some(s => s.id === sesionFutura.id));

    const baja = await api.patch(`/api/clients/${clienteId}`, { fullName: 'Contrato terminado', status: 'inactive' });
    assert.equal(baja.estado, 200);
    assert.equal(baja.datos.status, 'inactive');

    const sesiones = (await api.get('/api/sessions')).datos.filter(s => s.client_id === clienteId);
    assert.ok(sesiones.some(s => s.id === sesionPasada.id), 'el historial pasado no se borra');
    assert.equal(sesiones.filter(s => new Date(s.starts_at) > new Date()).length, 0, 'el horario futuro queda libre');
    const reglas = (await api.get('/api/session-recurrences')).datos;
    assert.ok(!reglas.some(r => r.id === reglaId), 'la recurrencia inactiva no sigue reservando agenda');
  });

  test('una baja no deja una puerta para volver a agendar', async () => {
    const respuesta = await api.post('/api/sessions', {
      clientId: clienteId,
      startsAt: new Date(Date.now() + 5 * 24 * 3600_000).toISOString(),
      durationMinutes: 60,
      mode: 'Presencial'
    });
    assert.equal(respuesta.estado, 409);
  });
});

describe('borrado definitivo de planes', () => {
  test('un plan sin usar se borra del todo', async () => {
    const plan = await api.post('/api/plans', { name: 'Plan efímero', billingModel: 'single', price: 20 });
    const borrado = await api.delete(`/api/plans/${plan.datos.id}/permanent`);
    assert.equal(borrado.estado, 200);
    const quedan = await api.get('/api/plans');
    assert.ok(!quedan.datos.find(p => p.id === plan.datos.id), 'no debe quedar rastro');
  });

  test('un plan asignado a alguien no se borra', async () => {
    const plan = await api.post('/api/plans', { name: 'Plan en uso', billingModel: 'monthly', price: 150, sessionsIncluded: 8 });
    await api.post('/api/clients', { fullName: 'Con plan', planId: plan.datos.id, cutoffDay: 1 });

    const { estado, datos } = await api.delete(`/api/plans/${plan.datos.id}/permanent`);
    assert.equal(estado, 409, 'borrarlo dejaría al cliente sin plan y sin saber cuál tenía');
    assert.match(datos.error, /asignado a 1 cliente/);
  });
});

describe('cambiar el plan de un cliente ya creado', () => {
  let clientId, planBarato, planCaro;
  before(async () => {
    const a = await api.post('/api/plans', { name: 'Plan de entrada', billingModel: 'monthly', price: 80, sessionsIncluded: 4 });
    const b = await api.post('/api/plans', { name: 'Plan completo', billingModel: 'monthly', price: 200, sessionsIncluded: 12 });
    planBarato = a.datos.id; planCaro = b.datos.id;
    const c = await api.post('/api/clients', { fullName: 'Sube de plan', planId: planBarato, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  test('arrastra el precio y la meta de cumplimiento', async () => {
    const antes = (await api.get('/api/clients')).datos.find(c => c.id === clientId);
    assert.equal(Number(antes.standard_price), 80);
    assert.equal(Number(antes.monthly_session_target), 4);

    const { estado } = await api.patch(`/api/clients/${clientId}/plan`, { planId: planCaro, cutoffDay: 1 });
    assert.equal(estado, 200);

    const despues = (await api.get('/api/clients')).datos.find(c => c.id === clientId);
    assert.equal(Number(despues.standard_price), 200, 'el precio sigue al plan');
    assert.equal(Number(despues.monthly_session_target), 12, 'y la meta contra la que se mide su cumplimiento');
    assert.equal(despues.plan_id, planCaro);
  });

  test('un cliente sin plan puede recibir uno', async () => {
    const suelto = await api.post('/api/clients', { fullName: 'Nacio sin plan', billingModel: 'monthly', standardPrice: 0, cutoffDay: 1 });
    assert.equal(Number(suelto.datos.standard_price), 0, 'sin plan se queda en cero, que es lo que Joel veía');

    await api.patch(`/api/clients/${suelto.datos.id}/plan`, { planId: planCaro, cutoffDay: 5 });
    const ahora = (await api.get('/api/clients')).datos.find(c => c.id === suelto.datos.id);
    assert.equal(Number(ahora.standard_price), 200, 'deja de estar en cero');
    assert.equal(Number(ahora.billing_cutoff_day), 5);
  });

  test('un plan inactivo no se puede asignar', async () => {
    await api.delete(`/api/plans/${planBarato}`);
    const { estado } = await api.patch(`/api/clients/${clientId}/plan`, { planId: planBarato, cutoffDay: 1 });
    assert.equal(estado, 404, 'desactivar un plan es para dejar de usarlo');
  });
});

describe('cambiar el día de corte', () => {
  let clientId;
  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Mensual corte', billingModel: 'monthly', price: 90, sessionsIncluded: 8 });
    const c = await api.post('/api/clients', { fullName: 'Cambia corte', planId: plan.datos.id, cutoffDay: 1 });
    clientId = c.datos.id;
  });

  test('se puede mover después de creado', async () => {
    const { estado, datos } = await api.patch(`/api/clients/${clientId}`, { fullName: 'Cambia corte', cutoffDay: 15 });
    assert.equal(estado, 200);
    assert.equal(Number(datos.billing_cutoff_day), 15);
  });

  test('editar otra cosa no lo mueve', async () => {
    const { datos } = await api.patch(`/api/clients/${clientId}`, { fullName: 'Cambia corte', goal: 'Otra meta' });
    assert.equal(Number(datos.billing_cutoff_day), 15, 'sin cutoffDay en el cuerpo, el día se respeta');
  });
});

describe('borrar un expediente duplicado', () => {
  test('se lleva al cliente y deja de aparecer', async () => {
    const c = await api.post('/api/clients', { fullName: 'Duplicado por error', billingModel: 'single', standardPrice: 30, cutoffDay: 1 });
    const id = c.datos.id;
    const borrado = await api.delete(`/api/clients/${id}`);
    assert.equal(borrado.estado, 200);
    const lista = await api.get('/api/clients');
    assert.ok(!lista.datos.find(x => x.id === id), 'no debe quedar en la lista');
  });

  test('queda registrado en la bitácora', async () => {
    const filas = await api.get('/api/audit-log?limit=30');
    const entrada = filas.datos.find(f => f.route === '/api/clients/:id');
    assert.ok(entrada, 'borrar un expediente es de lo más grave que se puede hacer: debe quedar constancia');
  });
});

describe('bitácora', () => {
  test('deja constancia de lo borrado, con quién y qué era', async () => {
    const cat = await api.post('/api/expense-categories', { name: 'Categoría efímera' });
    await api.delete(`/api/expense-categories/${cat.datos.id}`);

    const { estado, datos } = await api.get('/api/audit-log?limit=20');
    assert.equal(estado, 200);
    const entrada = datos.find(f => f.route === '/api/expense-categories/:id');
    assert.ok(entrada, 'el borrado debe quedar registrado');
    assert.equal(entrada.user_email, CREDENCIALES.email);
    assert.equal(typeof entrada.detail, 'object', 'el detalle debe ser un objeto, no una cadena escapada');
    assert.equal(entrada.detail.categoria.name, 'Categoría efímera');
  });
});

describe('cobro declarativo del expediente · etapa 1A', () => {
  let mensual;
  let riccardo;
  let ernesto;
  let sara;
  let ownLine;

  before(async () => {
    const plan = await api.post('/api/plans', { name: 'Cobro declarativo mensual', billingModel: 'monthly', price: 150, sessionsIncluded: 8 });
    mensual = plan.datos;
    riccardo = (await api.post('/api/clients', { fullName: 'Riccardo declarativo', planId: mensual.id, cutoffDay: 15 })).datos;
    ernesto = (await api.post('/api/clients', { fullName: 'Ernesto declarativo', billingModel: 'monthly', standardPrice: 120, cutoffDay: 15 })).datos;
    sara = (await api.post('/api/clients', { fullName: 'Sara paquete declarativo', billingModel: 'package', standardPrice: 420, cutoffDay: 15 })).datos;
  });

  test('permite dos líneas simultáneas para Ernesto: familiar y propia', async () => {
    const familiar = await api.post(`/api/clients/${ernesto.id}/billing-subscriptions`, {
      beneficiaryClientId: ernesto.id, payerClientId: riccardo.id, kind: 'monthly', price: 150,
      startsOn: '2026-09-15', sessionsReference: 8
    });
    assert.equal(familiar.estado, 201);
    ownLine = await api.post(`/api/clients/${ernesto.id}/billing-subscriptions`, {
      beneficiaryClientId: ernesto.id, payerClientId: ernesto.id, kind: 'monthly', price: 120,
      startsOn: '2026-09-15', sessionsReference: 4
    });
    assert.equal(ownLine.estado, 201);
    const expediente = await api.get(`/api/clients/${riccardo.id}/billing-subscriptions`);
    assert.equal(expediente.estado, 200);
    assert.equal(expediente.datos.summary.totalForPayer, 150);
    assert.equal(expediente.datos.lines.length, 1);
    const propuestaPropia = expediente.datos.proposal.find(line => line.beneficiaryClientId === riccardo.id);
    assert.equal(propuestaPropia.startsOn, cicloCortePa(hoyPa(), 15).inicio, 'la propuesta parte del último corte');
    assert.equal(propuestaPropia.autoGenerate, true, 'la propuesta nace con facturación automática activa');
    const ernestoDossier = await api.get(`/api/clients/${ernesto.id}/billing-subscriptions`);
    assert.equal(ernestoDossier.datos.lines.length, 2);
  });

  test('registra un paquete con ciclo de 35 días desde el corte', async () => {
    const creado = await api.post(`/api/clients/${sara.id}/billing-subscriptions`, {
      kind: 'package', price: 420, cycleDays: 35, sessionsReference: 12, startsOn: '2026-09-15'
    });
    assert.equal(creado.estado, 201);
    assert.equal(creado.datos.kind, 'package');
    assert.equal(creado.datos.cycleDays, 35);
    assert.equal(creado.datos.startsOn, '2026-09-15');
    assert.equal(creado.datos.autoGenerate, true);

    const manual = await api.post(`/api/clients/${sara.id}/billing-subscriptions`, {
      kind: 'monthly', price: 430, sessionsReference: 12, startsOn: '2027-01-15', autoGenerate: false
    });
    assert.equal(manual.estado, 201);
    assert.equal(manual.datos.autoGenerate, false);
  });

  test('un cambio de monto cierra la línea y abre otra sin reescribir la historia', async () => {
    const cambiado = await api.patch(`/api/billing-subscriptions/${ownLine.datos.id}`, { price: 125, startsOn: '2026-10-15' });
    assert.equal(cambiado.estado, 200);
    const expediente = await api.get(`/api/clients/${ernesto.id}/billing-subscriptions`);
    const history = expediente.datos.lines.filter(line => line.payerClientId === ernesto.id);
    assert.equal(history.length, 2);
    const anterior = history.find(line => line.price === 120);
    const actual = history.find(line => line.price === 125);
    assert.equal(anterior.endsOn, '2026-10-14');
    assert.equal(actual.startsOn, '2026-10-15');
    const audit = (await api.get('/api/audit-log?limit=40')).datos.find(row => row.action === 'REPLACE_BILLING_SUBSCRIPTION' && row.target_id === ownLine.datos.id);
    assert.ok(audit, 'el reemplazo debe registrar quién y qué cambió');
    assert.equal(audit.detail.previous.price, 120);
    assert.equal(audit.detail.next.price, 125);
  });

  test('rechaza solapamientos del mismo beneficiario, pagador y tipo', async () => {
    const repetido = await api.post(`/api/clients/${ernesto.id}/billing-subscriptions`, {
      beneficiaryClientId: ernesto.id, payerClientId: ernesto.id, kind: 'monthly', price: 130,
      startsOn: '2026-10-01'
    });
    assert.equal(repetido.estado, 409);
  });

  test('guardar contacto no altera la línea declarativa', async () => {
    const antes = (await api.get(`/api/clients/${ernesto.id}/billing-subscriptions`)).datos.lines.find(line => line.price === 125);
    await api.patch(`/api/clients/${ernesto.id}`, { fullName: 'Ernesto declarativo', phone: '6000-0000' });
    const despues = (await api.get(`/api/clients/${ernesto.id}/billing-subscriptions`)).datos.lines.find(line => line.price === 125);
    assert.deepEqual({ price: despues.price, startsOn: despues.startsOn, endsOn: despues.endsOn }, { price: antes.price, startsOn: antes.startsOn, endsOn: antes.endsOn });
  });

  test('una factura manual no altera la línea declarativa', async () => {
    const manual = await api.post('/api/billing/invoices', { payerClientId: ernesto.id, kind: 'manual', issuedOn: hoyPa(), lines: [{ beneficiaryClientId: ernesto.id, unitAmount: 999, description: 'Mensualidad manual histórica' }] });
    assert.equal(manual.estado, 201, JSON.stringify(manual.datos));
    const line = (await api.get(`/api/clients/${ernesto.id}/billing-subscriptions`)).datos.lines.find(item => item.price === 125);
    assert.equal(line.price, 125);
  });
});

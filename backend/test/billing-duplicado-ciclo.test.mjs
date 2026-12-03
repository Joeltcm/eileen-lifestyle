// Aviso de periodo duplicado al crear una factura a mano (v368).
//
// El índice único solo frenaba el MISMO inicio de ciclo: a Michelle se le facturó dos veces el paquete con un día de
// diferencia (FAC-0067 30-11 y FAC-0081 01-12-2026). Ahora, si alguna persona de la factura ya tiene un plan vigente
// que se traslapa, se responde 409 duplicate_cycle y solo se crea si Eileen lo confirma. Fechas literales: no dependen del reloj.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor, api, token;
const ok = (r, estado = 201) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
const nuevoCliente = async nombre => ok(await api.post('/api/clients', { fullName: nombre, cutoffDay: 15 })).id;
const paquete = (persona, cycleStart, extra = {}) => api.post('/api/billing/invoices', {
  payerClientId: persona, kind: 'paquete', cycleStart, cycleDays: 35, issuedOn: cycleStart,
  lines: [{ beneficiaryClientId: persona, description: 'Paquete 8 sesiones · 35 días', unitAmount: 280 }], ...extra
});

before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).token;
  api.usarToken(token);
}, { timeout: 90_000 });
after(async () => { await servidor?.parar(); });

describe('periodo duplicado', () => {
  test('DC1) un paquete que empieza un día después del vigente avisa con la factura que choca', async () => {
    const michelle = await nuevoCliente('Michelle Uno');
    const a = ok(await paquete(michelle, '2026-11-30'));
    const b = await paquete(michelle, '2026-12-01');
    assert.equal(b.estado, 409, JSON.stringify(b.datos));
    assert.equal(b.datos.code, 'duplicate_cycle');
    assert.deepEqual(b.datos.conflicts.map(c => c.code), [a.code]);
    assert.equal(b.datos.conflicts[0].cycleStart, '2026-11-30');
    assert.equal(b.datos.conflicts[0].cycleEnd, '2027-01-04');
    assert.equal(b.datos.conflicts[0].beneficiaryName, 'Michelle Uno');
    assert.equal(b.datos.conflicts[0].status, 'pendiente');
  });

  test('DC2) con la confirmación se crea y la auditoría lo deja anotado', async () => {
    const persona = await nuevoCliente('Michelle Dos');
    ok(await paquete(persona, '2026-11-30'));
    const b = ok(await paquete(persona, '2026-12-01', { confirmDuplicate: true }));
    const detalle = ok(await api.get(`/api/billing/invoices/${b.id}`), 200);
    assert.equal(detalle.audit[0].detail.duplicateConfirmed, true);
  });

  test('DC3) el ciclo contiguo (empieza donde termina el anterior) no avisa', async () => {
    const persona = await nuevoCliente('Contigua');
    ok(await paquete(persona, '2026-11-30'));
    ok(await paquete(persona, '2027-01-04'));
  });

  test('DC4) una factura anulada no cuenta', async () => {
    const persona = await nuevoCliente('Con anulada');
    const a = ok(await paquete(persona, '2026-11-30'));
    ok(await api.post(`/api/billing/invoices/${a.id}/void`, { reason: 'Capturada mal' }), 200);
    ok(await paquete(persona, '2026-12-01'));
  });

  test('DC5) otra persona con las mismas fechas no avisa', async () => {
    const una = await nuevoCliente('Persona A');
    const otra = await nuevoCliente('Persona B');
    ok(await paquete(una, '2026-11-30'));
    ok(await paquete(otra, '2026-11-30'));
  });

  test('DC6) una clase suelta dentro del periodo no avisa', async () => {
    const persona = await nuevoCliente('Con clase suelta');
    ok(await paquete(persona, '2026-11-30'));
    ok(await api.post('/api/billing/invoices', {
      payerClientId: persona, kind: 'clase_suelta', cycleStart: '2026-12-05', issuedOn: '2026-12-05',
      lines: [{ beneficiaryClientId: persona, description: 'Clase extra', unitAmount: 35 }]
    }));
  });

  test('DC7) una mensualidad que se traslapa con un paquete de la misma persona avisa, aunque la pague otro', async () => {
    const persona = await nuevoCliente('Mensual y paquete');
    const familia = await nuevoCliente('Pagador familiar');
    const a = ok(await paquete(persona, '2026-11-30'));
    const b = await api.post('/api/billing/invoices', {
      payerClientId: familia, kind: 'mensual', cycleStart: '2026-12-15', issuedOn: '2026-12-15',
      lines: [{ beneficiaryClientId: familia, unitAmount: 300 }, { beneficiaryClientId: persona, unitAmount: 200 }]
    });
    assert.equal(b.estado, 409, JSON.stringify(b.datos));
    assert.deepEqual(b.datos.conflicts.map(c => c.code), [a.code]);
    assert.equal(b.datos.conflicts[0].payerName, 'Mensual y paquete');
  });
});

test('DC8) en pantalla: avisa con la factura que choca; cancelar no crea nada y aceptar la crea', async () => {
  const persona = await nuevoCliente('Michelle Pantalla');
  const a = ok(await paquete(persona, '2026-11-30'));
  const contar = async () => ok(await api.get(`/api/billing/invoices?clientId=${persona}`), 200).invoices.length;
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('Array.isArray(data.clients) && data.clients.some(c => c.name === "Michelle Pantalla")'), { mensaje: 'datos cargados' });
    const llenarYEnviar = () => {
      p.evaluar('newBillingInvoiceDialog()');
      const form = p.q('#new-billing-form');
      p.cambiar(form.elements.payerClientId, persona);
      p.cambiar(form.elements.kind, 'paquete');
      p.cambiar(form.elements.cycleStart, '2026-12-01');
      p.cambiar(form.elements.cycleDays, '35');
      p.cambiar(p.q('[name=unitAmount]', form), '280');
      p.clic(p.q('button.primary', form));
      return form;
    };
    const avisos = [];
    p.window.confirm = mensaje => { avisos.push(mensaje); return false; };
    const form = llenarYEnviar();
    await esperar(() => avisos.length === 1 && !form.classList.contains('loading-state'), { mensaje: 'aviso y formulario libre' });
    assert.match(avisos[0], new RegExp(`${a.code} · Michelle Pantalla · Paquete · 30-11-2026 → 04-01-2027`));
    assert.equal(await contar(), 1, 'al cancelar no se crea nada');

    p.window.confirm = mensaje => { avisos.push(mensaje); return true; };
    p.clic(p.q('button.primary', form));
    await esperar(async () => (await contar()) === 2, { mensaje: 'factura creada tras confirmar' });
    assert.equal(avisos.length, 2);
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});

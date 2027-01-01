const APP_VERSION = '398';
const markPwaVersion = () => document.querySelectorAll('.topbar-actions').forEach(actions => {
  if (actions.querySelector('[data-pwa-version]')) return;
  const indicator = document.createElement('span');
  indicator.className = 'pwa-version';
  indicator.dataset.pwaVersion = '';
  indicator.setAttribute('aria-label', 'Versión de la aplicación');
  indicator.textContent = `PWA v${APP_VERSION}`;
  indicator.title = `Versión de la PWA: ${APP_VERSION}`;
  actions.prepend(indicator);
});
function exerciseIdentitiesForVersion(exercises = []) {
  return exercises.map(exercise => {
    const catalogId = String(exercise?.catalogId ?? '').trim();
    if (catalogId) return `catalog:${catalogId}`;
    return `name:${String(exercise?.name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()}`;
  });
}
function exerciseSetKeyForVersion(exercises = []) { return [...exerciseIdentitiesForVersion(exercises)].sort(); }
function sameExerciseSetForVersion(left = [], right = []) {
  const a = exerciseSetKeyForVersion(left); const b = exerciseSetKeyForVersion(right);
  return a.length === b.length && a.every((identity, index) => identity === b[index]);
}
window.exerciseIdentitiesForVersion = exerciseIdentitiesForVersion;
window.exerciseSetKeyForVersion = exerciseSetKeyForVersion;
window.sameExerciseSetForVersion = sameExerciseSetForVersion;
markPwaVersion();
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const today = new Date();
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const hoyPanama = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Panama' }).format(new Date());
const panamaDateTimeIso = (date, time) => new Date(`${date}T${time}:00-05:00`).toISOString();
const panamaDateTimeParts = value => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(value)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};
const API_BASE = 'https://api-production-b417f.up.railway.app';
const authKey = 'eileen-lifestyle-session';
const legacyAuthKey = 'eleen-lifestyle-session';
// El catálogo vive en la base de datos y se carga con el resto de los datos.
// exercise-catalog.js queda como respaldo para que el constructor de rutinas
// siga sirviendo de algo si la API no responde.
let exerciseCatalog = [];
const legacySectionBySlug = { 'Tren inferior': 'tren_inferior', 'Empuje': 'tren_superior', 'Tirón': 'tren_superior', 'Core': 'core', 'Acondicionamiento': 'hit' };
const fallbackCatalog = (window.EXERCISE_CATALOG || []).map(exercise => ({
  ...exercise, section: legacySectionBySlug[exercise.category] || 'hit', pattern: exercise.category, hasVideo: false
}));
// "Total body" no es una sección del catálogo: es la ausencia de filtro, y por
// eso muestra todos los ejercicios.
const exerciseSectionLabels = { total_body: 'Total body', tren_superior: 'Tren superior', tren_inferior: 'Tren inferior', core: 'Core', cardio: 'Cardio', hit: 'HIT' };
const exerciseSectionOrder = ['total_body', 'tren_superior', 'tren_inferior', 'core', 'cardio', 'hit'];
let authToken = localStorage.getItem(authKey) || localStorage.getItem(legacyAuthKey);
if (authToken && !localStorage.getItem(authKey)) {
  localStorage.setItem(authKey, authToken);
  localStorage.removeItem(legacyAuthKey);
}
let currentUser = null;
let data = { travel: [], clients: [], invoices: [], sessions: [], routines: [], plans: [], compliance: { compliancePercent: 0, activities: 0, clients: [] }, demoSummary: null, contractSummary: { contracts: [] }, notifications: [], googleCalendar: { configured: false, connected: false, sessions: { synced: 0, pending: 0, failed: 0 } } };
let portalData = null;
let portalPeriodMode = 'month';
let portalPeriodMonth = dateKey(today).slice(0, 7);
let portalCutOffset = 0;
const portalRoutineTimers = new Map();
const portalRoutineCountdowns = new Map();
const routineRunKey = (routineId, runNumber = 1) => `${routineId}:run:${Number(runNumber) || 1}`;
const portalRoutineTimerStorage = (routineId, runNumber = 1) => `eileen-routine-timer:${routineRunKey(routineId, runNumber)}:${dateKey(today)}`;
const formatRoutineElapsed = seconds => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
function routineTimerState(routineId, runNumber = 1, elapsedSeconds = 0) {
  const key = routineRunKey(routineId, runNumber);
  if (portalRoutineTimers.has(key)) return portalRoutineTimers.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(portalRoutineTimerStorage(routineId, runNumber)) || 'null');
    if (saved && (saved.startedAt === null || Number.isFinite(Number(saved.startedAt)))) {
      const state = { startedAt: saved.startedAt === null ? null : Number(saved.startedAt), elapsedBefore: Number(saved.elapsedBefore || elapsedSeconds), paused: Boolean(saved.paused) };
      portalRoutineTimers.set(key, state);
      if (!state.paused && state.startedAt) state.interval = window.setInterval(() => paintRoutineTimer(routineId, runNumber, elapsedSeconds), 1000);
      paintRoutineTimer(routineId, runNumber, elapsedSeconds);
      return state;
    }
  } catch {}
  return null;
}
function routineElapsed(routineId, runNumber = 1, elapsedSeconds = 0) {
  const state = routineTimerState(routineId, runNumber, elapsedSeconds);
  return state ? state.elapsedBefore + (state.paused || !state.startedAt ? 0 : Math.floor((Date.now() - state.startedAt) / 1000)) : Number(elapsedSeconds || 0);
}
function paintRoutineTimer(routineId, runNumber = 1, elapsedSeconds = 0) {
  const clock = document.querySelector(`[data-portal-routine-card="${routineId}"][data-routine-run="${runNumber}"] .routine-timer-clock`);
  if (clock) clock.textContent = formatRoutineElapsed(routineElapsed(routineId, runNumber, elapsedSeconds));
}
function startRoutineTimer(routineId, runNumber = 1, elapsedSeconds = 0) {
  const key = routineRunKey(routineId, runNumber); const existing = routineTimerState(routineId, runNumber, elapsedSeconds);
  if (existing && !existing.paused) return;
  if (existing?.paused) return resumeRoutineTimer(routineId, runNumber, elapsedSeconds);
  const state = { startedAt: Date.now(), elapsedBefore: Number(elapsedSeconds || 0) };
  portalRoutineTimers.set(key, state);
  localStorage.setItem(portalRoutineTimerStorage(routineId, runNumber), JSON.stringify(state));
  state.interval = window.setInterval(() => paintRoutineTimer(routineId, runNumber, elapsedSeconds), 1000);
  paintRoutineTimer(routineId, runNumber, elapsedSeconds);
}
function persistRoutineTimer(routineId, runNumber, state) {
  localStorage.setItem(portalRoutineTimerStorage(routineId, runNumber), JSON.stringify({ startedAt: state.startedAt, elapsedBefore: state.elapsedBefore, paused: Boolean(state.paused) }));
}
function pauseRoutineTimer(routineId, runNumber = 1, elapsedSeconds = 0) {
  const state = routineTimerState(routineId, runNumber, elapsedSeconds); if (!state || state.paused) return routineElapsed(routineId, runNumber, elapsedSeconds);
  const elapsed = routineElapsed(routineId, runNumber, elapsedSeconds);
  if (state.interval) window.clearInterval(state.interval);
  state.startedAt = null; state.elapsedBefore = elapsed; state.paused = true; delete state.interval; persistRoutineTimer(routineId, runNumber, state);
  void api('/api/portal/routine-activity', { method: 'POST', body: { routineId, runNumber, completedOn: dateKey(today), kind: 'paused', elapsedSeconds: elapsed } }).catch(() => {});
  paintRoutineTimer(routineId, runNumber, elapsedSeconds); return elapsed;
}
function resumeRoutineTimer(routineId, runNumber = 1, elapsedSeconds = 0) {
  const state = routineTimerState(routineId, runNumber, elapsedSeconds); if (!state) return startRoutineTimer(routineId, runNumber, elapsedSeconds);
  if (!state.paused) return;
  state.startedAt = Date.now(); state.paused = false; persistRoutineTimer(routineId, runNumber, state);
  state.interval = window.setInterval(() => paintRoutineTimer(routineId, runNumber, elapsedSeconds), 1000); paintRoutineTimer(routineId, runNumber, elapsedSeconds);
  void api('/api/portal/routine-activity', { method: 'POST', body: { routineId, runNumber, completedOn: dateKey(today), kind: 'resumed', elapsedSeconds: state.elapsedBefore } }).catch(() => {});
}
function stopRoutineTimer(routineId, runNumber = 1, elapsedSeconds = 0) {
  const key = routineRunKey(routineId, runNumber); const state = routineTimerState(routineId, runNumber, elapsedSeconds);
  const elapsed = routineElapsed(routineId, runNumber, elapsedSeconds);
  if (state?.interval) window.clearInterval(state.interval);
  portalRoutineTimers.delete(key);
  localStorage.removeItem(portalRoutineTimerStorage(routineId, runNumber));
  return elapsed;
}
// Iniciar gasta un uso: el servidor lo registra ANTES de mostrar nada. Reanudar un cronómetro en pausa no pasa por aquí.
async function registrarInicio(routine, runNumber) {
  if (!await confirmarInicio(routine.uses)) return null;
  try { return (await api('/api/portal/routine-activity', { method: 'POST', body: { routineId: routine.id, runNumber, completedOn: dateKey(today), kind: 'started' } })).runNumber; }
  catch (error) {
    // Sin límite no hay nada que contar: un fallo de red no le impide entrenar.
    if (routine.uses.max == null) return runNumber;
    toast(error.message, true); void loadPortalData(); return null;
  }
}
// Cuenta regresiva 3-2-1 antes de arrancar el cronómetro de la tarjeta; devuelve false si ya había una en marcha.
async function runRoutineCountdown(card, routineId, runNumber = 1, elapsedSeconds = 0) {
  const key = routineRunKey(routineId, runNumber);
  if (portalRoutineCountdowns.has(key)) return false;
  portalRoutineCountdowns.set(key, true);
  const cuenta = card.querySelector('.routine-countdown');
  const cuentaNumero = card.querySelector('.routine-countdown strong');
  if (cuenta) cuenta.hidden = false;
  try {
    for (let n = 3; n >= 1; n -= 1) {
      if (cuentaNumero) cuentaNumero.textContent = String(n);
      await new Promise(resolver => setTimeout(resolver, 1000));
    }
    if (cuentaNumero) {
      cuentaNumero.textContent = '¡Vamos!';
      await new Promise(resolver => setTimeout(resolver, 350));
    }
    startRoutineTimer(routineId, runNumber, elapsedSeconds);
    return true;
  } finally {
    portalRoutineCountdowns.delete(key);
    if (cuenta) cuenta.hidden = true;
    paintRoutineTimer(routineId, runNumber, elapsedSeconds);
  }
}
// Aviso al terminar todos los ejercicios de la rutina.
function showRoutineCelebration(titulo, completados, total, segundos) {
  document.querySelector('.routine-celebration')?.remove();
  const overlay = document.createElement('div'); overlay.className = 'routine-celebration';
  overlay.innerHTML = '<div class="routine-celebration-card" role="dialog" aria-live="polite"><div class="routine-celebration-emoji">🎉 💪 ✨</div><h2>¡Excelente trabajo!</h2><p></p><strong></strong><button type="button" class="primary">Continuar</button></div>';
  const card = overlay.querySelector('.routine-celebration-card');
  card.querySelector('p').textContent = titulo;
  card.querySelector('strong').textContent = `${completados} de ${total} ejercicios · ${formatRoutineElapsed(segundos)}`;
  const cerrar = () => overlay.remove();
  overlay.querySelector('button').addEventListener('click', cerrar);
  overlay.addEventListener('click', event => { if (event.target === overlay) cerrar(); });
  document.body.append(overlay);
  window.setTimeout(cerrar, 9000);
}
let compliancePeriod = 'week';
let attendanceMonth = dateKey(today).slice(0, 7);
let attendanceFrom = '';
let attendanceTo = '';
let attendanceClientFilter = '';
let attendanceReport = null;
let attendanceReportLoading = false;
let attendanceReportRequest = 0;
let attendanceStatusFilters = { active: true, paused: true, inactive: false };
let attendanceCurrentCutOnly = false;
let attendanceCutOffset = 0;
let calendarMode = 'week';
let calendarCursor = new Date(today);
calendarCursor.setHours(12, 0, 0, 0);
let calendarSyncTimer = null;
let calendarSyncRunning = false;
const save = () => {};
const toast = (message, error = false) => {
  const element = document.createElement('div'); element.className = `toast${error ? ' error' : ''}`; element.textContent = message;
  document.body.append(element);
  // Encima de cualquier ventana abierta: un <dialog> modal tapa todo lo que no esté en la capa superior, sin importar el z-index.
  if (element.showPopover) { element.popover = 'manual'; element.showPopover(); }
  setTimeout(() => element.remove(), error ? 7000 : 3200);
};
// Aviso sonoro dentro de la app (J-102): un acorde corto de tres notas. Los navegadores solo dejan sonar audio después de un toque del usuario, por eso el contexto se
// desbloquea con la primera interacción. Fuera de la app (pantalla bloqueada o app cerrada) suena el tono propio de la notificación push del teléfono.
let audioAviso = null;
const desbloquearAudio = () => {
  try {
    audioAviso = audioAviso || new (window.AudioContext || window.webkitAudioContext)();
    if (audioAviso.state === 'suspended') audioAviso.resume();
  } catch { /* sin audio disponible */ }
};
['pointerdown', 'touchstart', 'keydown'].forEach(evento => window.addEventListener(evento, desbloquearAudio, { passive: true }));
function sonarAviso() {
  desbloquearAudio();
  if (!audioAviso || audioAviso.state !== 'running') return false;
  const t0 = audioAviso.currentTime;
  [[880, 0], [1174.66, 0.2], [1567.98, 0.4]].forEach(([frecuencia, retraso]) => {
    const oscilador = audioAviso.createOscillator(); const volumen = audioAviso.createGain();
    oscilador.type = 'sine'; oscilador.frequency.value = frecuencia;
    volumen.gain.setValueAtTime(0.0001, t0 + retraso);
    volumen.gain.exponentialRampToValueAtTime(0.4, t0 + retraso + 0.03);
    volumen.gain.exponentialRampToValueAtTime(0.0001, t0 + retraso + 0.5);
    oscilador.connect(volumen); volumen.connect(audioAviso.destination);
    oscilador.start(t0 + retraso); oscilador.stop(t0 + retraso + 0.55);
  });
  return true;
}
// Rutinas cumplidas por los clientes mientras la app está abierta: cada una se avisa una sola vez (toast + sonido). La primera lectura solo memoriza lo que ya había.
const rutinasAvisadasClave = 'eileen-rutinas-avisadas';
let rutinasAvisadasIniciado = false;
async function vigilarRutinasCumplidas() {
  if (!authToken || currentUser?.role === 'client' || document.hidden) return;
  try {
    const avisos = (await api('/api/notifications')).filter(item => item.type === 'routine');
    const clave = item => `${item.title}|${item.scheduledFor}`;
    let vistos = []; try { vistos = JSON.parse(localStorage.getItem(rutinasAvisadasClave) || '[]'); } catch { vistos = []; }
    const nuevos = avisos.filter(item => !vistos.includes(clave(item)));
    if (nuevos.length && rutinasAvisadasIniciado) {
      sonarAviso();
      nuevos.forEach(item => toast(`${item.title} · ${item.body}`));
      loadData().then(renderAll).catch(() => {});
    }
    rutinasAvisadasIniciado = true;
    localStorage.setItem(rutinasAvisadasClave, JSON.stringify(avisos.map(clave).slice(0, 60)));
  } catch { /* se reintenta en el siguiente ciclo */ }
}
setInterval(vigilarRutinasCumplidas, 45_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) vigilarRutinasCumplidas(); });
async function showPendingBrowserNotification(notifications) {
  if (!notifications.length || !('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
  try {
    const preferences = await api('/api/notification-preferences'); if (!preferences.browser_enabled) return;
    const reminder = notifications[0]; const reminderKey = `${reminder.type}:${reminder.title}:${reminder.scheduledFor}`;
    if (localStorage.getItem('eileen-last-reminder') === reminderKey) return;
    const registration = await navigator.serviceWorker.ready; await registration.showNotification(reminder.title, { body: reminder.body, icon: './icon-192.png', badge: './favicon-32.png', data: { url: window.location.href } });
    localStorage.setItem('eileen-last-reminder', reminderKey);
  } catch {}
}
const urlBase64ToUint8Array = value => {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
};
async function ensurePushSubscription() {
  if (!('serviceWorker' in navigator)) throw new Error('Este navegador no admite notificaciones en segundo plano');
  const registration = await navigator.serviceWorker.ready;
  if (!registration.pushManager) throw new Error('En iPhone, instala la PWA en la pantalla de inicio para activar notificaciones');
  const pushConfig = await api('/api/push/config');
  if (!pushConfig.configured || !pushConfig.publicKey) throw new Error('Las notificaciones push todavía no están disponibles');
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(pushConfig.publicKey)
    });
  }
  const serialized = subscription.toJSON();
  if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) throw new Error('No se pudo registrar este dispositivo');
  await api('/api/push/subscriptions', { method: 'POST', body: { endpoint: serialized.endpoint, keys: serialized.keys } });
  return registration;
}
// Peticiones que cambian datos y están en vuelo, por si llega otra idéntica.
//
// Tocar dos veces un botón creaba dos cosas. Se puede tapar deshabilitando cada
// botón, pero eso hay que acordarse de hacerlo en cada sitio y basta olvidarlo
// una vez. Aquí se ataja en el único punto por el que pasan todas: si ya hay
// una petición idéntica esperando respuesta, se devuelve esa misma en vez de
// mandar otra. El segundo toque recibe el resultado del primero.
//
// Sólo mientras dura la petición: guardar dos gastos iguales a propósito, uno
// después de otro, sigue funcionando.
// Confirmar antes de guardar, sólo donde el error cuesta caro: dinero y
// expedientes. El aviso resume lo que va a quedar registrado, porque un
// "¿Seguro?" sin contenido no evita ningún error: se acepta sin leerlo.
//
// PENDIENTE: extenderlo al resto de formularios. Joel lo pidió para todo y de
// momento está sólo en cobros y expedientes.
function confirmarGuardado(resumen) {
  return window.confirm(`${resumen}\n\n¿Lo guardo así?`);
}

const peticionesEnVuelo = new Map();

// La sesión dejó de valer (venció, o la contraseña cambió en otro aparato): se vuelve a la entrada en vez de dejar una pantalla que ya no guarda nada.
function sesionCerrada(motivo) {
  if (!authToken) return;
  localStorage.removeItem(authKey); authToken = null;
  modal.close(); showAuth(false);
  document.getElementById('login-error').textContent = /contraseña/.test(motivo || '') ? motivo : 'La sesión venció. Inicia sesión nuevamente.';
}
async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const isPassThroughBody = options.body instanceof FormData || (typeof Blob !== 'undefined' && options.body instanceof Blob);
  if (authToken && options.auth !== false) headers.Authorization = `Bearer ${authToken}`;
  if (options.body !== undefined && !isPassThroughBody) headers['Content-Type'] = 'application/json';

  const metodo = options.method || 'GET';
  // Las subidas de archivo quedan fuera: su cuerpo no se puede comparar y cada
  // una es distinta de todas formas.
  const clave = metodo !== 'GET' && !isPassThroughBody
    ? `${metodo} ${path} ${JSON.stringify(options.body ?? null)}`
    : null;
  if (clave && peticionesEnVuelo.has(clave)) return peticionesEnVuelo.get(clave);

  const enCurso = (async () => {
    const response = await fetch(`${API_BASE}${path}`, { method: metodo, headers, cache: options.auth === false ? 'no-store' : undefined, body: options.body === undefined || isPassThroughBody ? options.body : JSON.stringify(options.body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && options.auth !== false) sesionCerrada(payload.error);
      const error = new Error(payload.error || payload.message || 'No fue posible completar la solicitud');
      error.status = response.status;
      error.code = payload.code;
      error.repeats = payload.repeats;
      error.clientCount = payload.clientCount;
      error.quota = payload.quota;
      error.assigned = payload.assigned;
      error.cycleStart = payload.cycleStart;
      error.cycleEnd = payload.cycleEnd;
      error.conflicts = payload.conflicts;
      throw error;
    }
    return payload;
  })();

  if (clave) {
    peticionesEnVuelo.set(clave, enCurso);
    enCurso.catch(() => {}).finally(() => peticionesEnVuelo.delete(clave));
  }
  return enCurso;
}

const repeatKindLabel = { assignment: 'asignación', link: 'enlace', offer: 'rutina ofrecida en lugar de una clase', travel_link: 'enlace de viaje', new_version: 'nueva versión' };
function detalleEnvioRepetido(error) {
  const repeats = Array.isArray(error?.repeats) ? error.repeats : [];
  return repeats.slice(0, 3).map(item => {
    const fecha = item.sentAt ? fechaHoraPanama(item.sentAt) : 'recientemente';
    const tipo = item.sameRoutine ? 'la misma rutina' : 'otra rutina con los mismos ejercicios';
    const dias = Number(item.daysAgo) === 0 ? 'hoy' : `hace ${item.daysAgo} día${item.daysAgo === 1 ? '' : 's'}`;
    return `<li><b>${tipo}</b><small>${fecha} · ${escapeHtml(repeatKindLabel[item.kind] || 'envío')} · ${dias}</small></li>`;
  }).join('') + (repeats.length > 3 ? `<li><small>y ${repeats.length - 3} envío${repeats.length - 3 === 1 ? '' : 's'} más</small></li>` : '');
}
function confirmarEnvioRepetido(error) {
  return new Promise(resolve => {
    // Tiene que ser un <dialog> abierto con showModal(): el aviso sale mientras el editor de la rutina (otro <dialog> modal) está abierto, y un <div> añadido al body queda DETRÁS
    // de ese diálogo en la capa superior del navegador (los clics los recibe el editor, no el aviso, aunque el z-index sea enorme). Un segundo showModal() se apila encima.
    const dialogo = document.createElement('dialog');
    dialogo.className = 'routine-repeat-host';
    dialogo.setAttribute('aria-labelledby', 'routine-repeat-title');
    dialogo.innerHTML = `<div class="routine-repeat-dialog">
      <p class="eyebrow">REVISAR ENVÍO</p><h2 id="routine-repeat-title">Rutina enviada recientemente</h2>
      <p>Esta clienta recibió recientemente una rutina igual o con los mismos ejercicios.</p>
      <ul class="routine-repeat-list">${detalleEnvioRepetido(error)}</ul>
      <p class="section-note">Puedes cancelar para revisar la rutina o enviarla de todos modos.</p>
      <div class="routine-repeat-actions"><button type="button" class="secondary" data-repeat-cancel autofocus>Cancelar</button><button type="button" class="primary" data-repeat-confirm>Enviar de todos modos</button></div>
    </div>`;
    document.body.append(dialogo);
    let respuesta = false;
    // Escape, el botón y cualquier otra forma de cerrar terminan en 'close': sin confirmar explícitamente la respuesta es siempre "no".
    dialogo.addEventListener('close', () => { dialogo.remove(); resolve(respuesta); });
    dialogo.querySelector('[data-repeat-cancel]').onclick = () => dialogo.close();
    dialogo.querySelector('[data-repeat-confirm]').onclick = () => { respuesta = true; dialogo.close(); };
    dialogo.showModal();
    dialogo.querySelector('[data-repeat-cancel]').focus();
  });
}
function confirmarCupoDeRutinas(error) {
  return new Promise(resolve => {
    const period = error.cycleStart && error.cycleEnd ? `${fechaCorta(error.cycleStart)} al ${fechaCorta(error.cycleEnd)}` : 'este ciclo';
    const dialogo = document.createElement('dialog'); dialogo.className = 'routine-repeat-host';
    dialogo.innerHTML = `<div class="routine-repeat-dialog"><p class="eyebrow">CUPO DEL CICLO</p><h2>Ya se alcanzó el cupo de rutinas</h2><p>Esta clienta tiene <b>${Number(error.assigned) || 0} de ${Number(error.quota) || 0}</b> rutinas asignadas para ${escapeHtml(period)}.</p><p class="section-note">Puedes cancelar para revisar el plan o asignarla de todos modos.</p><div class="routine-repeat-actions"><button type="button" class="secondary" data-quota-cancel autofocus>Cancelar</button><button type="button" class="primary" data-quota-confirm>Asignar de todos modos</button></div></div>`;
    document.body.append(dialogo); let confirmed = false;
    dialogo.addEventListener('close', () => { dialogo.remove(); resolve(confirmed); });
    dialogo.querySelector('[data-quota-cancel]').onclick = () => dialogo.close();
    dialogo.querySelector('[data-quota-confirm]').onclick = () => { confirmed = true; dialogo.close(); };
    dialogo.showModal(); dialogo.querySelector('[data-quota-cancel]').focus();
  });
}
function confirmarNuevaVersion(clientCount = 0) {
  return new Promise(resolve => {
    const dialogo = document.createElement('dialog'); dialogo.className = 'routine-version-host';
    dialogo.innerHTML = `<div class="routine-repeat-dialog"><p class="eyebrow">NUEVA VERSIÓN</p><h2>La rutina ya está en uso</h2><p>Esta rutina ya se envió a <b>${Math.max(1, Number(clientCount) || 0)} cliente${Number(clientCount) === 1 ? '' : 's'}</b>. Al guardar se creará una versión nueva que recibirán automáticamente; la anterior queda en el historial.</p><p class="section-note">Los cambios de ejercicios se aplicarán a la nueva versión. La fecha límite y el avance ya registrado se conservan.</p><div class="routine-repeat-actions"><button type="button" class="secondary" data-version-cancel autofocus>Cancelar</button><button type="button" class="primary" data-version-confirm>Crear versión y guardar</button></div></div>`;
    document.body.append(dialogo); let confirmada = false;
    dialogo.addEventListener('close', () => { dialogo.remove(); resolve(confirmada); });
    dialogo.querySelector('[data-version-cancel]').onclick = () => dialogo.close();
    dialogo.querySelector('[data-version-confirm]').onclick = () => { confirmada = true; dialogo.close(); };
    dialogo.addEventListener('cancel', event => { event.preventDefault(); dialogo.close(); });
    dialogo.showModal(); dialogo.querySelector('[data-version-cancel]').focus();
  });
}
async function apiConAvisoDeRepetido(path, options = {}) {
  try {
    return await api(path, options);
  } catch (error) {
    if (error.code === 'repeat_recent') {
      if (!await confirmarEnvioRepetido(error)) return null;
      return api(path, { ...options, body: { ...(options.body || {}), confirmRepeat: true } });
    }
    if (error.code === 'quota_reached') {
      if (!await confirmarCupoDeRutinas(error)) return null;
      return api(path, { ...options, body: { ...(options.body || {}), confirmQuota: true } });
    }
    throw error;
  }
}

// Cualquier formulario queda bloqueado mientras se guarda, sin depender de que
// cada manejador se acuerde de hacerlo. El botón dice qué está pasando, que es
// lo que evita el segundo toque en primer lugar.
document.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.classList.contains('loading-state')) return;
  const boton = form.querySelector('button:not([type="button"])');
  const textoOriginal = boton?.textContent;
  form.classList.add('loading-state');
  if (boton) boton.textContent = 'Guardando…';
  // Se libera pase lo que pase: si la petición falla, el formulario debe poder
  // reintentarse.
  setTimeout(() => {
    form.classList.remove('loading-state');
    if (boton && textoOriginal) boton.textContent = textoOriginal;
  }, 4000);
}, true);
const setsLabel = sets => `${sets} serie${Number(sets) === 1 ? '' : 's'}`;
// Equivalencia entre los dos sistemas. En Panamá se usan los dos: las
// mancuernas del gimnasio suelen venir en libras y los discos en kilos, así que
// quien anota "20 lb" y quien anota "9 kg" están hablando de lo mismo y
// conviene verlo sin hacer la cuenta a mano.
const LIBRAS_POR_KILO = 2.20462;
function equivalenciaPeso(texto) {
  const limpio = String(texto || '').trim();
  if (!limpio) return '';
  // Se acepta coma o punto decimal, y la unidad pegada o separada.
  const encontrado = limpio.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|k|lb|lbs|libras?)\b/i);
  if (!encontrado) return '';
  const cantidad = Number(encontrado[1].replace(',', '.'));
  if (!Number.isFinite(cantidad) || cantidad <= 0) return '';
  const unidad = encontrado[2].toLowerCase();
  const enKilos = /^k/.test(unidad);
  const convertido = enKilos ? cantidad * LIBRAS_POR_KILO : cantidad / LIBRAS_POR_KILO;
  // Un decimal basta: nadie ajusta la carga a la centésima de kilo.
  const redondeado = Math.round(convertido * 10) / 10;
  return `≈ ${redondeado} ${enKilos ? 'lb' : 'kg'}`;
}

const exerciseLabel = exercise => typeof exercise === 'string' ? exercise : [exercise.block && `B${exercise.block}`, exercise.name, !exercise.block && exercise.sets && setsLabel(exercise.sets), exercise.reps, exercise.weight].filter(Boolean).join(' · ');
const sessionFromApi = item => {
  const starts = panamaDateTimeParts(item.starts_at);
  return {
    id: item.id, clientId: item.client_id, client: item.full_name, dePrueba: Boolean(item.de_prueba), routineId: item.routine_id,
    date: starts.date, time: starts.time, durationMinutes: Number(item.duration_minutes || 60),
    routine: item.routine_title || 'Evaluación / seguimiento', mode: item.mode, status: item.status,
    completionPercent: Number(item.completion_percent || 0), notes: item.notes || '',
    cancelledBy: item.cancelled_by || '', cancellationKind: item.cancellation_kind || '', cancellationResolution: item.cancellation_resolution || '', creditCharge: Boolean(item.credit_charge), pausedHold: Boolean(item.paused_hold),
    googleSynced: Boolean(item.google_event_id), googleEventLink: item.google_event_link || '',
    googleSyncError: item.google_sync_error || '',
    routineOfferStatus: item.routine_offer_status || '', routineOfferExpired: Boolean(item.routine_offer_expired), routineOfferOrigin: item.routine_offer_origin || '', cancelledTravelId: item.cancelled_travel_id || '', cancellationReason: item.cancellation_reason || '', routineOfferDuration: item.routine_offer_duration_seconds ? Number(item.routine_offer_duration_seconds) : null
  };
};
// Tras crear, cobrar o anular algo se vuelve a leer todo: el Resumen y los expedientes muestran ese mismo dinero.
// La operación ya se guardó: si esta lectura falla no se presenta como un error de la operación.
async function refrescarDinero(repintar) {
  await loadData().then(renderAll).catch(() => {});
  await repintar?.();
}
async function refreshSessions() {
  data.sessions = (await api('/api/sessions')).map(sessionFromApi);
}
async function refreshGoogleCalendarState() {
  data.googleCalendar = await api('/api/integrations/google-calendar/status').catch(() => ({ configured: false, connected: false, sessions: { synced: 0, pending: 0, failed: 0 } }));
}
async function loadData() {
  const [clients, invoices, sessions, routines, plans, compliance, notifications, googleCalendar, catalog, allInbody, travel, demoSummary, contractSummary, collections] = await Promise.all([
    api('/api/clients'), api('/api/invoices'), api('/api/sessions'), api('/api/routines'),
    api('/api/plans'),
    api(`/api/compliance/summary?period=${compliancePeriod}`).catch(() => ({ compliancePercent: 0, activities: 0, clients: [] })),
    api('/api/notifications').catch(() => []),
    api('/api/integrations/google-calendar/status').catch(() => ({ configured: false, connected: false, sessions: { synced: 0, pending: 0, failed: 0 } })),
    // El catálogo iba en un segundo viaje, después de esperar a los otros
    // nueve: un viaje de ida y vuelta entero por nada.
    api('/api/exercises').catch(() => null),
    api('/api/inbody').catch(() => []),
    api('/api/travel').catch(() => []),
    api('/api/demo/summary').catch(() => null),
    api('/api/contracts/pending-summary').catch(() => ({ contracts: [] })),
    // Lo cobrado sale del mismo reporte que «Cobrado por mes y método»: pagos recibidos, no facturas emitidas.
    api('/api/billing/reports/collections').catch(() => null)
  ]);
  data.travel = Array.isArray(travel) ? travel : [];
  exerciseCatalog = catalog ? catalog.map(ejercicioDelCatalogoApi) : fallbackCatalog;
  const assessmentsByClient = new Map();
  (Array.isArray(allInbody) ? allInbody : []).forEach(item => {
    if (!assessmentsByClient.has(item.client_id)) assessmentsByClient.set(item.client_id, []);
    assessmentsByClient.get(item.client_id).push(item);
  });
  data.clients = clients.map((client, index) => {
    const clientAssessments = assessmentsByClient.get(client.id) || [];
    const readyAssessments = clientAssessments.filter(item => item.extraction_status === 'ready');
    const history = historialInbody(readyAssessments);
    const latest = history.at(-1);
    const inbodyReviews = clientAssessments.filter(item => item.extraction_status === 'review');
    const serviceMode = client.service_mode || 'standard';
    return { id: client.id, name: client.full_name, cicloClases: client.ciclo_clases || null, goal: client.goal || 'Sin meta definida', billingModel: client.billing_model, plan: Number(client.standard_price), catalogPlan: client.plan_catalog_price == null ? null : Number(client.plan_catalog_price), planId: client.plan_id, planName: client.plan_name, serviceType: client.service_type || 'presencial', routinesPerMonth: client.routines_per_month == null ? null : Number(client.routines_per_month), cutoffDay: Number(client.billing_cutoff_day || 1), sessionsIncluded: Number(client.sessions_included || 0), creditSessionPrice: client.payment_mode === 'no_anticipado' ? Number(client.credit_session_price || 25) : null, reprogramaciones: Number(client.reprogramaciones_ciclo || 0), canceladas: Number(client.canceladas_ciclo || 0), canceladasPorElla: Number(client.canceladas_por_ella_ciclo || 0), deudaPendiente: Number(client.deuda_pendiente || 0), validityDays: Number(client.validity_days || 0), email: client.email || '', phone: client.phone || '', idDocument: client.id_document || '', sex: client.sex || '', heightCm: client.height_cm == null ? '' : Number(client.height_cm), inbodyEveryWeeks: client.inbody_every_weeks || '', weightUnit: client.weight_unit || 'kg', birthDate: client.birth_date ? String(client.birth_date).slice(0, 10) : '', emergencyContactName: client.emergency_contact_name || '', emergencyContactPhone: client.emergency_contact_phone || '', address: client.address || '', notes: client.notes || '', monthlySessionTarget: client.monthly_session_target ?? null, paymentMode: client.payment_mode || 'anticipado', paysForMeId: client.billing_responsible_client_id || null, portalActive: Boolean(client.portal_user_id), pauseId: client.active_pause_id || null, reserva: client.schedule_reservation || null, pauseStartedOn: client.pause_started_on || null, pauseReason: client.pause_reason || '', serviceMode, demoStartedOn: client.demo_started_on || null, demoEndsOn: client.demo_ends_on || null, demoRoutineLimit: client.demo_routine_limit == null ? null : Number(client.demo_routine_limit), demoNote: client.demo_note || '', demoRoutinesUsed: Number(client.demo_routines_used || 0), status: serviceMode === 'demo' ? 'Demo' : ({ active: 'Activo', paused: 'En pausa', inactive: 'Inactivo' }[client.status] || 'Inactivo'), statusRaw: serviceMode === 'demo' ? 'demo' : client.status, inbodyReviews, inbody: latest ? { ...latest, history } : null };
  });
  data.invoices = invoices.map(item => ({ id: item.id, clientId: item.client_id, client: item.full_name, beneficiaryIds: item.beneficiary_ids || [], billedForSpecified: Boolean(item.auto_generated && item.billed_for_client_id != null), billedForClientId: item.billed_for_client_id || item.client_id, billedFor: item.billed_for_name || item.full_name, packageId: item.package_id || null, coverageApplied: Number(item.coverage_applied || 0), lineItems: Array.isArray(item.line_items) ? item.line_items : [], concept: item.concept, amount: Number(item.amount), paidAmount: Number(item.paid_amount || 0), balance: Number(item.balance_amount ?? (item.source_system ? item.balance : item.status === 'pending' ? item.amount : 0)), due: dateOnly(item.due_on), issued: dateOnly(item.issued_on || item.due_on), billingPeriod: item.billing_period ? dateOnly(item.billing_period) : dateOnly(item.due_on), paidOn: item.confirmed_at ? String(item.confirmed_at).slice(0, 10) : '', method: item.payment_method || 'pending', reference: item.payment_reference, status: item.status, source: item.source_system || 'eileen', invoiceNumber: item.invoice_number || '', externalStatus: item.external_status || '', autoGenerated: item.auto_generated || false, creditInvoice: Boolean(item.credit_invoice), coverageStart: item.coverage_start ? dateOnly(item.coverage_start) : '' }));
  data.sessions = sessions.map(sessionFromApi);
  data.routines = routines.map(item => ({ id: item.id, title: item.title, description: item.description || '', clients: (item.assigned_client_ids || []).length, assignedClientIds: item.assigned_client_ids || [], sessions: item.sessions_per_week, startsOn: item.starts_on || null, dueOn: item.due_on || null, exercises: item.exercises || [], version: Number(item.version || 1), rootRoutineId: item.root_routine_id || item.id, archivedAt: item.archived_at || null, deliveryCount: Number(item.deliveries_count || 0), deliveryClients: Number(item.delivery_clients_count || 0), lastSentAt: item.last_sent_at || null, lastCompletedAt: item.last_completed_at || null }));
  data.plans = plans.map(item => ({ id: item.id, name: item.name, description: item.description || '', billingModel: item.billing_model, serviceType: item.service_type || 'presencial', routinesPerMonth: item.routines_per_month == null ? null : Number(item.routines_per_month), price: Number(item.price), sessionsIncluded: Number(item.sessions_included || 0), validityDays: Number(item.validity_days || 0), zone: item.zone || '', specialFor: item.special_for || '', active: item.active }));
  data.compliance = compliance; data.demoSummary = demoSummary; data.contractSummary = contractSummary; data.collections = collections; data.notifications = notifications; data.googleCalendar = googleCalendar; showPendingBrowserNotification(notifications);
  api('/api/account-settings/hero-photo').then(result => applyHeroPhoto(result.url)).catch(() => {});
}
const initials = name => name.split(' ').slice(0, 2).map(word => word[0]).join('').toUpperCase();
const modalidadPlan = modelo => modelo === 'package' ? 'Paquete' : modelo === 'single' ? 'Sesión suelta' : 'Mensualidad';
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const viewTitles = { dashboard: 'Buenos días', clients: 'Clientes', calendar: 'Agenda', routines: 'Rutinas', attendance: 'Asistencia', billing: 'Facturación', quotes: 'Cotizaciones', help: 'Ayuda', audit: 'Auditoría', diagnostics: 'Diagnósticos' };
const viewIds = new Set(Object.keys(viewTitles));
const viewFromHash = () => {
  const id = window.location.hash.slice(1);
  return viewIds.has(id) ? id : 'dashboard';
};
const view = id => {
  document.querySelectorAll('.view').forEach(item => item.classList.toggle('active', item.id === id));
  document.querySelectorAll('.nav-link').forEach(item => item.classList.toggle('active', item.dataset.view === id));
  document.getElementById('page-title').textContent = viewTitles[id];
  window.scrollTo(0, 0);
};
const navigate = (id, { replace = false } = {}) => {
  const target = viewIds.has(id) ? id : 'dashboard';
  view(target);
  if (target === 'attendance') loadAttendanceReport();
  if (target === 'quotes') { if (quotesState.editor) renderQuoteEditor(); else loadQuotes(); }
  if (target === 'help') renderHelp();
  if (target === 'audit') renderAudit();
  if (target === 'diagnostics') renderDiagnostics();
  if (target === 'billing' && document.querySelector('#billing .subtab.active')?.dataset.subtab === 'facturas-nuevo') newBillingInvoices();
  const hash = `#${target}`;
  if (window.location.hash !== hash) window.history[replace ? 'replaceState' : 'pushState'](null, '', hash);
};
// Facturas que se deben de verdad: abiertas y con saldo (una de $0 no es un cobro pendiente).
const facturasPorCobrar = () => data.invoices.filter(invoice => invoice.status === 'pending' && invoice.balance > 0);
const facturaVencida = invoice => invoice.due < dateKey(new Date());
const sumaSaldos = facturas => facturas.reduce((sum, invoice) => sum + Math.round(invoice.balance * 100), 0) / 100;
// Movimientos del ciclo, en la ficha. Un cliente que mueve la clase cuatro
// veces al mes y otro que la pierde cuatro veces no son el mismo problema, y
// hasta ahora los dos se veían igual: como una agenda con huecos.
const movimientosDelCiclo = client => {
  const partes = [];
  if (client.reprogramaciones) partes.push(`${client.reprogramaciones} reprogramación${client.reprogramaciones === 1 ? '' : 'es'} pedida${client.reprogramaciones === 1 ? '' : 's'} en el ciclo`);
  if (client.canceladas) partes.push(`${client.canceladas} perdida${client.canceladas === 1 ? '' : 's'}`);
  if (client.canceladasPorElla) partes.push(`${client.canceladasPorElla} cancelada${client.canceladasPorElla === 1 ? '' : 's'} por ti`);
  return partes.length ? `<small class="ciclo-movimientos">Este mes: ${partes.join(' · ')}</small>` : '';
};

// Clases del ciclo vigente contadas del calendario: no hay bolsa de clases y las que pasan de la referencia también
// cuentan («5 de 8 clases dadas en este ciclo · 2 agendadas»). Sin factura que cubra hoy no se dice nada.
function textoClasesDelCiclo(ciclo) {
  if (!ciclo) return '';
  const dadas = Number(ciclo.dadas) || 0; const agendadas = Number(ciclo.agendadas) || 0; const referencia = Number(ciclo.referencia) || 0;
  const base = referencia ? `${dadas} de ${referencia} clases dadas en este ciclo` : `${dadas} ${dadas === 1 ? 'clase dada' : 'clases dadas'} en este ciclo`;
  return agendadas ? `${base} · ${agendadas} ${agendadas === 1 ? 'agendada' : 'agendadas'}` : base;
}
const formatoDiaCorto = fecha => new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short', timeZone: 'America/Panama' }).format(new Date(`${String(fecha).slice(0, 10)}T12:00:00-05:00`));
const mondayFor = date => { const monday = new Date(date); monday.setDate(date.getDate() - ((date.getDay() + 6) % 7)); monday.setHours(0, 0, 0, 0); return monday; };
const addDays = (date, amount) => { const next = new Date(date); next.setDate(next.getDate() + amount); return next; };
const sessionsBetween = (start, end) => data.sessions.filter(session => session.date >= dateKey(start) && session.date < dateKey(end)).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
const calendarRange = () => {
  let start;
  if (calendarMode === 'day') start = new Date(calendarCursor);
  else if (calendarMode === 'week') start = mondayFor(calendarCursor);
  else start = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth(), 1, 12);
  start.setHours(0, 0, 0, 0);
  const end = calendarMode === 'day' ? addDays(start, 1) : calendarMode === 'week' ? addDays(start, 7) : new Date(start.getFullYear(), start.getMonth() + 1, 1);
  return { start, end };
};
const capitalized = value => value.charAt(0).toUpperCase() + value.slice(1);
const calendarPeriodLabelSemana = lunes => {
  const domingo = addDays(lunes, 6);
  return lunes.getMonth() === domingo.getMonth()
    ? `${lunes.getDate()}–${domingo.getDate()} de ${new Intl.DateTimeFormat('es-PA', { month: 'long' }).format(domingo)}`
    : `${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short' }).format(lunes)} – ${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short' }).format(domingo)}`;
};
const calendarPeriodLabel = ({ start, end }) => {
  if (calendarMode === 'day') return capitalized(new Intl.DateTimeFormat('es-PA', { weekday: 'long', day: 'numeric', month: 'long' }).format(start));
  if (calendarMode === 'month') return capitalized(new Intl.DateTimeFormat('es-PA', { month: 'long', year: 'numeric' }).format(start));
  const last = addDays(end, -1);
  if (start.getMonth() === last.getMonth()) return `${start.getDate()}–${last.getDate()} de ${new Intl.DateTimeFormat('es-PA', { month: 'long', year: 'numeric' }).format(last)}`;
  return `${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short' }).format(start)} – ${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short', year: 'numeric' }).format(last)}`;
};
const sessionsThisWeek = () => { const start = mondayFor(today); const end = new Date(start); end.setDate(start.getDate() + 7); return data.sessions.filter(session => { const date = new Date(`${session.date}T12:00:00`); return !session.dePrueba && date >= start && date < end; }); };
// "En pausa" es del cliente, no de la sesión. La verdad la lleva el estado del
// cliente —lo mismo que muestra la vista de Clientes—, no la bandera por sesión
// paused_hold, que puede no haber alcanzado a una sesión suelta. Sólo aplica a
// sesiones aún por delante: una clase ya dada conserva su "Realizada".
const sesionEnPausa = session => session.status === 'scheduled'
  && (session.pausedHold || (data.clients || []).some(c => c.id === session.clientId && c.statusRaw === 'paused'));
// Cliente de viaje (J-107): el viaje no pausa el plan; sus clases de esos días salen en azul con ✈ y piden la rutina confirmada ese día.
const viajeDelCliente = (clientId, fecha) => (data.travel || []).find(item => item.client_id === clientId && item.starts_on <= fecha && (!item.ends_on || item.ends_on >= fecha));
const sesionDeViaje = session => session.status === 'scheduled' && !sesionEnPausa(session) && Boolean(viajeDelCliente(session.clientId, session.date));
const reservaDelCliente = clientId => (data.clients || []).find(client => client.id === clientId)?.reserva || null;
const sessionStateLabel = session => sesionEnPausa(session) ? (reservaDelCliente(session.clientId) ? 'Horario reservado' : 'Reservado (En Pausa)') : sesionDeViaje(session) ? '✈ De viaje' : session.status === 'cancelled' && session.cancelledTravelId ? '✈ Cancelada (viaje)' : session.status === 'completed' ? 'Realizada' : session.status === 'no_show' ? 'No asistió' : session.status === 'cancelled' ? 'Cancelada' : 'Programada';
// La clase visual: una sesión congelada por pausa manda sobre su status, para
// que no tome prestado el verde de "programada" en el calendario.
const estadoSesion = session => sesionEnPausa(session) ? 'pausa' : sesionDeViaje(session) ? 'viaje' : session.status;
// El resultado se elige, no se deduce de una casilla. Con la casilla, quitar
// una marca puesta por error dejaba la sesión como incumplida —y le bajaba el
// cumplimiento al cliente por una clase que ni siquiera había llegado—. Los
// tres estados son distintos y ninguno es el "no" del otro.
const sessionComplianceForm = session => {
  const cumplio = session.status === 'completed';
  // Tres decisiones y ninguna más (J-101): sin estado, cumplió o cancelar. el "no asistió" no se usa. Cancelar abre el diálogo de cancelación (quién cancela, si reprograma).
  return `<form class="session-compliance" data-session-compliance="${session.id}"><div class="outcome-group" role="radiogroup" aria-label="Estado de la clase"><label class="outcome-btn outcome-none"><input type="radio" name="outcome" value="scheduled" ${cumplio ? '' : 'checked'} /><span>Sin estado</span></label><label class="outcome-btn outcome-done"><input type="radio" name="outcome" value="completed" ${cumplio ? 'checked' : ''} /><span>Cumplió</span></label><button type="button" class="outcome-btn outcome-cancel" data-cancel-session="${session.id}">Cancelar</button></div><label class="completion-percent"><input name="completionPercent" type="number" min="0" max="100" ${cumplio ? '' : 'disabled'} value="${cumplio ? session.completionPercent || 100 : 0}" /><span>%</span></label><button class="secondary" title="Guardar cumplimiento">Guardar</button></form>`;
};
// Cumpleaños de los clientes: tarjeta del Resumen y botones de la campanita.
const birthdayWhen = days => (days <= 0 ? 'hoy' : days === 1 ? 'mañana' : days === 2 ? 'pasado mañana' : `en ${days} días`);
function birthdayGreeting(name, phone) {
  const digits = typeof quotePhoneDigits === 'function' ? quotePhoneDigits(phone) : String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(`¡Feliz cumpleaños${first ? `, ${first}` : ''}! 🎂 Te deseo un día lleno de energía y alegría. Un abrazo grande 💜`)}`;
}
function birthdayActions(item) {
  const link = birthdayGreeting(item.name, item.phone);
  return `<div class="notification-actions">${link ? `<a class="secondary outcome-btn outcome-done outcome-solid" target="_blank" rel="noopener" href="${link}">Felicitar por WhatsApp</a>` : ''}<button type="button" class="secondary outcome-btn" data-prep-cliente="${item.clientId}">Abrir expediente</button></div>`;
}
async function loadBirthdays() {
  const card = document.getElementById('birthday-card'); if (!card) return;
  let result; try { result = await api('/api/birthdays?days=30'); } catch { return; }
  data.birthdays = result.items || [];
  const list = document.getElementById('birthday-list');
  card.hidden = !data.birthdays.length;
  list.innerHTML = data.birthdays.slice(0, 8).map(item => `<div class="birthday-row${item.daysUntil <= result.noticeDays ? ' soon' : ''}">
    <span class="birthday-day"><b>${item.date.slice(8, 10)}</b><small>${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(item.date.slice(5, 7)) - 1]}</small></span>
    <span class="birthday-who"><b>${escapeHtml(item.name)}</b><small>${item.turns ? `Cumple ${item.turns} años · ` : ''}${birthdayWhen(item.daysUntil)}</small></span>
    ${birthdayGreeting(item.name, item.phone) ? `<a class="secondary birthday-wa" target="_blank" rel="noopener" href="${birthdayGreeting(item.name, item.phone)}" aria-label="Felicitar a ${escapeHtml(item.name)} por WhatsApp">Felicitar</a>` : `<button type="button" class="secondary birthday-wa" data-prep-cliente="${item.clientId}">Expediente</button>`}
  </div>`).join('');
  list.querySelectorAll('[data-prep-cliente]').forEach(boton => { boton.onclick = () => clientDetail(boton.dataset.prepCliente); });
  if (data.birthdays.length > 8) list.insertAdjacentHTML('beforeend', `<p class="birthday-more">y ${data.birthdays.length - 8} más en los próximos 30 días</p>`);
}

function applyHeroPhoto(url) {
  const imgs = [document.getElementById('hero-photo-img'), document.getElementById('portal-hero-photo-img')];
  imgs.forEach(img => { if (img) img.src = url; });
}

// El Resumen habla de personas reales: los perfiles de prueba no cuentan en ninguna cifra ni aviso.
function renderDashboard() {
  const reales = data.clients.filter(client => client.serviceMode !== 'test');
  loadBirthdays();
  const cobradoDelMes = data.collections?.months?.find(item => item.month === dateKey(today).slice(0, 7));
  const porCobrar = facturasPorCobrar(); const vencidas = porCobrar.filter(facturaVencida);
  const weekSessions = sessionsThisWeek();
  const completedThisWeek = weekSessions.filter(session => session.completionPercent > 0).length;
  document.getElementById('active-clients').textContent = reales.filter(client => client.status === 'Activo').length;
  document.getElementById('client-trend').textContent = `${reales.length} expedientes registrados`;
  document.getElementById('week-sessions').textContent = `${data.compliance.activities} actividades registradas`;
  document.getElementById('week-adherence').textContent = `${data.compliance.compliancePercent}%`;
  document.getElementById('hero-adherence').textContent = data.compliance.compliancePercent;
  document.getElementById('hero-session-count').textContent = weekSessions.length;
  document.getElementById('hero-completed-count').textContent = completedThisWeek;
  document.getElementById('month-collected').textContent = data.collections ? money.format(cobradoDelMes?.total || 0) : '—';
  document.getElementById('collection-trend').textContent = data.collections ? plural(cobradoDelMes?.count || 0, 'pago recibido', 'pagos recibidos') : 'no se pudo cargar';
  document.getElementById('pending-amount').textContent = money.format(sumaSaldos(porCobrar));
  document.getElementById('pending-count').textContent = plural(porCobrar.length, 'factura pendiente', 'facturas pendientes');
  const monitored = reales.filter(client => client.inbody);
  document.getElementById('progress-list').innerHTML = monitored.length ? monitored.map(client => {
    const history = client.inbody.history;
    const previous = anteriorInbody(history) || client.inbody;
    const fatDelta = Number((client.inbody.fat - previous.fat).toFixed(1));
    const cambio = delta => conUnidad(client.weightUnit, () => `${delta > 0 ? '+' : ''}${textoPeso(delta)}`);
    return `<div class="progress-item"><span class="initials">${escapeHtml(initials(client.name))}</span><div><b>${escapeHtml(client.name)}</b><small>${escapeHtml(client.goal)} · InBody ${client.inbody.date}</small></div><span class="delta ${fatDelta > 0 ? 'warn' : ''}">Músculo ${cambio(Number((client.inbody.smm - previous.smm).toFixed(1)))}<br>Grasa ${cambio(fatDelta)}</span></div>`;
  }).join('') : '<p class="empty">Aún no hay evaluaciones InBody.</p>';
  const todaySessions = data.sessions.filter(session => !session.dePrueba && session.date === dateKey(today)).sort((a, b) => a.time.localeCompare(b.time));
  document.getElementById('today-sessions').innerHTML = todaySessions.length ? todaySessions.map(session => `<div class="agenda-item"><span class="agenda-time">${session.time}</span><div><b>${escapeHtml(session.client)}</b><span>${escapeHtml(session.routine)} · ${escapeHtml(session.mode.toLowerCase())}</span></div><span class="session-state ${estadoSesion(session)}">${sessionStateLabel(session)}</span></div>`).join('') : '<p class="empty">No hay sesiones para hoy.</p>';
  const clientesActivos = new Set(reales.filter(client => client.statusRaw === 'active').map(client => client.id));
  const alertasInbody = avisosInbody(reales.filter(client => clientesActivos.has(client.id)));
  const cobrosAlerta = porCobrar.length
    ? `<div class="alert-item"><b>${plural(porCobrar.length, 'factura por cobrar', 'facturas por cobrar')} · ${money.format(sumaSaldos(porCobrar))}</b><span>${vencidas.length ? `${plural(vencidas.length, 'vencida', 'vencidas')} · ${money.format(sumaSaldos(vencidas))}` : 'Ninguna vencida.'}</span></div>`
    : '<div class="alert-item"><b>Sin cobros pendientes</b><span>Todas las facturas están pagadas.</span></div>';
  const huecosAlerta = data.notifications.filter(item => item.type === 'billing_gap').map(item => `<button type="button" class="alert-item alert-boton contract-overdue" data-hueco-cliente="${item.clientId}"><b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.body)}</span></button>`).join('');
  const contratoAlerta = (data.contractSummary?.contracts || []).map(contrato => { const dias = Math.floor((Date.now() - new Date(contrato.sent_at)) / 86400000); return `<button type="button" class="alert-item alert-boton${contrato.overdue ? ' contract-overdue' : ''}" data-contrato-cliente="${contrato.client_id}"><b>Contrato por firmar · ${escapeHtml(contrato.full_name)}</b><span>Enviado el ${fechaHoraPanama(contrato.sent_at, false)}${dias ? ` (hace ${plural(dias, 'día', 'días')})` : ''}. Toca para verlo.</span></button>`; }).join('');
  document.getElementById('alerts').innerHTML = `${huecosAlerta}${alertasInbody || (huecosAlerta ? '' : '<div class="alert-item"><b>Todo al día</b><span>No hay alertas de seguimiento.</span></div>')}${cobrosAlerta}${contratoAlerta}`;
  document.getElementById('compliance-list').innerHTML = data.compliance.clients.length ? data.compliance.clients.map(client => `<div class="compliance-row"><span class="initials">${escapeHtml(initials(client.name))}</span><div><b>${escapeHtml(client.name)}</b><small>${client.completed} de ${client.activities} clases${client.missed ? ` · ${client.missed} perdida${client.missed === 1 ? '' : 's'}` : ''}</small><span class="compliance-track"><i style="width:${client.compliancePercent}%"></i></span></div><strong>${client.compliancePercent}%</strong></div>`).join('') : '<p class="empty">Aún no hay clases vencidas en este período.</p>';
  renderDemoSummary();
  pintarContadorAvisos();
}
function pintarContadorAvisos() {
  const contador = document.getElementById('notification-count'); contador.textContent = data.notifications.length; contador.hidden = !data.notifications.length;
}
function renderDemoSummary(summary = data.demoSummary) {
  const root = document.getElementById('demo-summary-content');
  if (!root || !summary) { if (root) root.innerHTML = '<p class="empty">No se pudo cargar el resumen de demos.</p>'; return; }
  if (!summary.funnel?.started && !summary.expiring?.length && !summary.active && !summary.routinesSent) {
    root.innerHTML = '<div class="card-head"><div><h3>Demos</h3><p>Rutinas promocionales y conversión</p></div></div><div class="demo-empty"><strong>Aún no tienes clientes en demo.</strong><span>Marca «Cliente demo (gratis)» al crear uno para enviar rutinas promocionales.</span><button type="button" class="secondary" data-action="new-client">Crear cliente demo</button></div>';
    return;
  }
  const metric = (label, value, note = '') => `<article><span>${label}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ''}</article>`;
  const list = (summary.expiring || []).map(item => {
    const used = Number(item.routinesUsed || 0); const limit = item.demo_routine_limit == null ? used : Number(item.demo_routine_limit);
    const expired = Boolean(item.expired); const days = Math.abs(Number(item.days_remaining || 0));
    return `<button type="button" class="demo-expiring-row${expired ? ' expired' : ''}" data-demo-client="${escapeHtml(item.id)}"><span class="initials">${escapeHtml(initials(item.full_name))}</span><span><b>${escapeHtml(item.full_name)}</b><small>${expired ? `Venció el ${fechaCorta(item.demo_ends_on)} · vencida hace ${days} día${days === 1 ? '' : 's'}` : `Termina el ${fechaCorta(item.demo_ends_on)} · quedan ${days} día${days === 1 ? '' : 's'}`}</small><small>${used} de ${limit} rutinas</small></span><span aria-hidden="true">›</span></button>`;
  }).join('');
  const funnel = summary.funnel || {};
  root.innerHTML = `<div class="card-head"><div><h3>Demos</h3><p>Rutinas promocionales y conversión</p></div><button type="button" class="text-button" data-action="demo-filter">Ver todas →</button></div><div class="demo-metrics">${metric('Demos activas', summary.active)}${metric('Vencen en 7 días', summary.endingSoon)}${metric('Vencidas sin decidir', summary.expiredUndecided)}${metric('Rutinas enviadas', summary.routinesSent, `${summary.routinesCompleted} completadas`)}</div><div class="demo-funnel"><b>Embudo de conversión</b><span>Convertidas ${funnel.converted || 0} de ${funnel.started || 0} demos iniciadas · ${funnel.conversionPercent || 0}%</span><small>Este mes: ${funnel.newThisMonth || 0} demos nuevas</small></div>${list ? `<div class="demo-expiring"><b>Vencen antes</b>${list}</div>` : ''}`;
}
// Los inactivos aparte y al final. Mezclados alfabéticamente obligaban a leer
// la etiqueta de cada tarjeta para saber a quién se entrena hoy, y quien deja
// de entrenar no debería competir por la atención con quien sigue viniendo.
const ESTADOS_CLIENTE = [
  { clave: 'active', titulo: 'Activos' },
  { clave: 'demo', titulo: 'Demos' },
  { clave: 'paused', titulo: 'En pausa' },
  { clave: 'inactive', titulo: 'Inactivos' }
];
function renderClients(filter = '') {
  const buscado = filter.toLowerCase();
  const estadoElegido = document.getElementById('client-status-filter')?.value || '';
  const clients = data.clients.filter(client =>
    client.name.toLowerCase().includes(buscado)
    && (!estadoElegido || client.statusRaw === estadoElegido));

  const tarjeta = client => {
    // Modalidad "no anticipado": entrena a crédito. El saldo se abre igual, pero
    // mientras su cobro no esté pagado se avisa para no confundir clases dadas a
    // crédito con clases ya cobradas. Es la única diferencia frente a anticipado.
    const alertaCredito = client.paymentMode === 'no_anticipado' && client.deudaPendiente > 0
      ? `<p class="alerta-credito">Entrena a crédito · pago pendiente ${money.format(client.deudaPendiente)}</p>`
      : '';
    const commercial = client.serviceType === 'rutinas' && client.serviceMode !== 'demo'
      ? `<span class="commercial-label">Rutinas mensuales</span><b>${client.routinesPerMonth} rutinas al mes · ${money.format(client.plan)}</b><small>Corte día ${client.cutoffDay} · sin clases ni saldo de sesiones</small>`
      : client.serviceMode === 'test'
      ? '<span class="commercial-label prueba-label">PERFIL DE PRUEBA</span><b>Sin plan ni cobros</b><small>No cuenta en el Resumen ni en los reportes</small>'
      : client.serviceMode === 'demo'
      ? `<span class="commercial-label demo-label">DEMO · GRATIS</span><b>${client.demoRoutineLimit == null ? `${client.demoRoutinesUsed} rutinas usadas` : `${client.demoRoutinesUsed} de ${client.demoRoutineLimit} rutinas usadas`}</b><small>${client.demoEndsOn ? `Termina el ${fechaCorta(client.demoEndsOn)}` : 'Sin fecha de término'}</small>`
      : client.billingModel === 'package'
      ? `<span class="commercial-label package-label">Paquete</span><b>${textoClasesDelCiclo(client.cicloClases) || `Paquete de ${client.sessionsIncluded || 0} clases`}</b><small>${escapeHtml(client.planName || 'Plan por sesiones')} · ${money.format(client.plan)}</small>`
      : client.billingModel === 'single'
      ? `<span class="commercial-label single-label">Sesión suelta</span><b>${escapeHtml(client.planName || 'Sesiones individuales')} · ${money.format(client.plan)}</b><small>Por sesión, sin corte mensual</small>`
      : `<span class="commercial-label">Mensualidad</span><b>${escapeHtml(client.planName || 'Mensualidad')} · ${money.format(client.plan)}</b><small>${client.catalogPlan != null && Math.abs(client.plan - client.catalogPlan) > 0.009 ? `Precio propio · catálogo ${money.format(client.catalogPlan)} · ` : ''}${client.cicloClases ? `${textoClasesDelCiclo(client.cicloClases)} · ` : ''}Corte día ${client.cutoffDay}</small>`;
    return `<article class="client-card"><header><span class="initials">${escapeHtml(initials(client.name))}</span><div><h3>${escapeHtml(client.name)}</h3><small>${escapeHtml(client.goal)}</small></div><span class="status estado-${client.statusRaw}">${client.status}</span></header><p>${client.inbody ? `Último InBody: ${client.inbody.date}${client.inbodyEveryWeeks ? ` · ${proximoInbody(client).texto}` : ''}` : 'Aún no se ha cargado un InBody.'}${client.portalActive ? ' · Portal activo' : ''}</p>${etiquetaViaje(client.id)}${etiquetaReserva(client)}<div class="commercial-summary">${commercial}</div>${alertaCredito}${client.serviceMode !== 'demo' ? movimientosDelCiclo(client) : ''}${client.inbody ? `<button type="button" class="mini-data mini-data-boton" data-composicion="${client.id}" aria-label="Ver composición corporal de ${escapeHtml(client.name)}"><span><b>${conUnidad(client.weightUnit, () => textoMedida(client.inbody.values, 'weightKg'))}</b><span>Peso</span></span><span><b>${conUnidad(client.weightUnit, () => textoMedida(client.inbody.values, 'skeletalMuscleMassKg'))}</b><span>Músculo</span></span><span><b>${textoMedida(client.inbody.values, 'percentBodyFat')}</b><span>Grasa</span></span><em>Ver análisis ›</em></button>` : '<div class="mini-data"><div><b>—</b><span>Evaluación pendiente</span></div></div>'}<div class="client-actions"><button class="secondary" data-client="${client.id}">Ver expediente</button><button class="secondary" data-edit-client="${client.id}">Editar</button><button class="secondary" data-inbody="${client.id}">+ InBody</button></div></article>`;
  };

  const grupos = ESTADOS_CLIENTE
    .map(estado => ({ ...estado, gente: clients.filter(c => c.statusRaw === estado.clave) }))
    .filter(grupo => grupo.gente.length);
  // Con un solo grupo el encabezado sobra: no separa nada de nada.
  const conEncabezados = grupos.length > 1;
  document.getElementById('client-grid').innerHTML = grupos.length
    ? grupos.map(grupo => `${conEncabezados ? `<h3 class="grupo-clientes">${grupo.titulo} <span>${grupo.gente.length}</span></h3>` : ''}${grupo.gente.map(tarjeta).join('')}`).join('')
    : '<p class="empty">No se encontraron clientes.</p>';
}
function renderGoogleCalendar() {
  const integration = data.googleCalendar || {};
  const status = document.getElementById('google-calendar-status');
  const copy = document.getElementById('google-calendar-copy');
  const connect = document.getElementById('google-calendar-connect');
  const disconnect = document.getElementById('google-calendar-disconnect');
  const card = document.getElementById('google-calendar-card');
  const counts = integration.sessions || { synced: 0, pending: 0, failed: 0 };
  card.classList.toggle('connected', Boolean(integration.connected));
  card.classList.toggle('integration-error', integration.connection?.status === 'error');
  status.className = `integration-status ${integration.connected ? integration.connection?.status === 'error' ? 'error' : 'connected' : ''}`;
  if (!integration.configured) {
    status.textContent = 'Configuración pendiente';
    copy.textContent = 'Pulsa el botón para volver a comprobar las credenciales OAuth de Google.';
    connect.textContent = 'Comprobar conexión'; connect.disabled = false; disconnect.hidden = true;
  } else if (!integration.connected) {
    status.textContent = 'Sin conectar';
    copy.textContent = 'Autoriza el calendario principal para mantener los horarios sincronizados en ambas direcciones.';
    connect.textContent = 'Conectar calendario'; connect.disabled = false; disconnect.hidden = true;
  } else {
    status.textContent = integration.connection?.status === 'error' ? 'Requiere atención' : 'Conectado';
    const lastSync = integration.connection?.last_sync_at ? ` · última sincronización ${new Intl.DateTimeFormat('es-PA', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(integration.connection.last_sync_at))}` : '';
    copy.textContent = integration.connection?.last_error || `Sincronización bidireccional activa · ${counts.synced} sesión${counts.synced !== 1 ? 'es' : ''}${counts.pending ? ` · ${counts.pending} pendiente${counts.pending !== 1 ? 's' : ''}` : ''}${lastSync}`;
    connect.textContent = 'Sincronizar ahora'; connect.disabled = false; disconnect.hidden = false;
  }
}
// Mover una clase de día desde el propio calendario.
//
// En pantalla grande se arrastra, como en Google. En móvil se toca la clase y
// después el día: arrastrar en una rejilla de siete columnas, con el dedo
// tapando justo lo que se mueve, no acierta nunca. Los dos caminos terminan en
// el mismo sitio, proponiendo la hora.
function proponerHoraLibre(fecha, horaOriginal, duracion, ignorarId) {
  // Se propone la misma hora: es lo que espera quien mueve una clase de día.
  // Si ese hueco ya está ocupado, se busca el más cercano libre en pasos de
  // media hora, para no proponer de entrada algo que ya choca.
  if (!choquesEn(fecha, horaOriginal, duracion, ignorarId).length) return horaOriginal;
  const base = minutosDelDia(horaOriginal);
  for (let salto = 30; salto <= 240; salto += 30) {
    for (const candidato of [base + salto, base - salto]) {
      if (candidato < 5 * 60 || candidato + duracion > 22 * 60) continue;
      const hora = `${String(Math.floor(candidato / 60)).padStart(2, '0')}:${String(candidato % 60).padStart(2, '0')}`;
      if (!choquesEn(fecha, hora, duracion, ignorarId).length) return hora;
    }
  }
  return horaOriginal;
}

function moverSesionA(sesion, fechaDestino) {
  if (!sesion || !fechaDestino) return;
  const propuesta = proponerHoraLibre(fechaDestino, sesion.time, sesion.durationMinutes, sesion.id);
  const box = document.createElement('div');
  box.innerHTML = `
    <form id="mover-sesion-form">
      <p class="eyebrow">REPROGRAMAR</p>
      <h2>Mover la clase</h2>
      <p class="form-summary"><b>${escapeHtml(sesion.client)}</b><br>${sesion.date} · ${sesion.time} → <b>${fechaDestino}</b></p>
      <label>Hora<input name="time" type="time" required value="${propuesta}" /></label>
      <p class="section-note">${propuesta === sesion.time
        ? 'Se propone la misma hora. Cámbiala si acordaron otra.'
        : `A las ${sesion.time} ese día ya hay alguien, así que se propone el hueco libre más cercano.`}</p>
      <p class="conflict-warn" id="mover-choque" hidden></p>
      <p class="section-note">Cuenta como reprogramación del mes y se actualiza en Google Calendar.</p>
      <button class="primary wide-button">Mover la clase</button>
    </form>`;
  openModal(box);
  const form = document.getElementById('mover-sesion-form');
  const aviso = document.getElementById('mover-choque');
  const revisar = () => {
    const texto = textoDeChoques([fechaDestino], form.elements.time.value, sesion.durationMinutes, sesion.id);
    aviso.innerHTML = texto;
    aviso.hidden = !texto;
  };
  form.elements.time.addEventListener('input', revisar);
  form.elements.time.addEventListener('change', revisar);
  revisar();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const hora = form.elements.time.value;
    if (!confirmarGuardado(`Mover a ${escapeHtml(sesion.client)}\n${sesion.date} ${sesion.time} → ${fechaDestino} ${hora}`)) return;
    try {
      event.target.classList.add('loading-state');
      await api(`/api/sessions/${sesion.id}`, { method: 'PATCH', body: {
        startsAt: panamaDateTimeIso(fechaDestino, hora),
        durationMinutes: sesion.durationMinutes, mode: sesion.mode, notes: sesion.notes || undefined
      } });
      sesionAMover = null;
      await loadData(); renderAll(); modal.close();
      toast('Clase movida · cuenta como reprogramación');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

// La clase que la entrenadora tiene "en la mano" mientras elige el día nuevo.
// En móvil no se arrastra: se toca la clase, se toca el día, y listo. Arrastrar
// en una rejilla de siete columnas con el dedo encima de lo que mueves no
// acierta nunca.
let sesionAMover = null;

// Rutinas hechas por los clientes, marcadas en el calendario general (solo lectura; fecha y hora de Panamá).
// Cuenta toda ejecución cerrada con más de 0 %, completa o parcial. La hora solo se muestra si el servidor la registró.
const calendarRoutineRuns = { key: '', fetchedAt: 0, loading: false, runs: [] };
function ensureCalendarRoutineRuns() {
  const monthStart = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth(), 1, 12);
  const monthEnd = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 0, 12);
  const from = dateKey(mondayFor(monthStart)); const to = dateKey(addDays(mondayFor(monthEnd), 6)); const key = `${from}|${to}`;
  if (calendarRoutineRuns.loading || (calendarRoutineRuns.key === key && Date.now() - calendarRoutineRuns.fetchedAt < 60000)) return;
  calendarRoutineRuns.loading = true;
  api(`/api/routine-runs?from=${from}&to=${to}`)
    .then(rows => { Object.assign(calendarRoutineRuns, { key, fetchedAt: Date.now(), runs: Array.isArray(rows) ? rows : [] }); })
    .catch(() => { Object.assign(calendarRoutineRuns, { key, fetchedAt: Date.now(), runs: [] }); })
    .finally(() => { calendarRoutineRuns.loading = false; if (document.getElementById('week-calendar')) renderCalendar(); });
}
const routineRunsOn = key => calendarRoutineRuns.runs.filter(run => run.date === key);
const routineRunTime = run => (run.at ? horaPanama(run.at) : '');
const routineRunLabel = run => `${run.percent >= 100 ? 'completa' : `parcial (${run.percent} %)`}${run.runNumber > 1 ? ` · repetición n.º ${run.runNumber}` : ''}${run.seconds ? ` · ${routineSecondsText(run.seconds)}` : ''}`;
const routineRunLine = run => `<article class="day-session rutina-hecha"><time>${routineRunTime(run) || '✓'}</time><div><b>${escapeHtml(run.clientName)}${run.demo ? ' · demo' : ''}</b><span>${escapeHtml(run.routineTitle)}</span><small>Rutina hecha · ${routineRunLabel(run)}</small></div><span class="session-state rutina-hecha">Rutina</span></article>`;
function renderCalendar() {
  ensureCalendarRoutineRuns();
  const grid = document.getElementById('week-calendar');
  const range = calendarRange();
  const visibleSessions = sessionsBetween(range.start, range.end);
  document.getElementById('calendar-period').textContent = calendarPeriodLabel(range);
  const cartel = document.getElementById('calendar-mover-aviso');
  if (cartel) {
    const enMano = sesionAMover ? data.sessions.find(item => item.id === sesionAMover) : null;
    cartel.innerHTML = enMano
      ? `Moviendo la clase de <b>${escapeHtml(enMano.client)}</b> del ${enMano.date} · ${enMano.time}. Toca el día nuevo. <button type="button" class="secondary" id="calendar-mover-cancelar">Dejarlo</button>`
      : '';
    cartel.hidden = !enMano;
  }
  document.querySelectorAll('[data-calendar-mode]').forEach(button => {
    const active = button.dataset.calendarMode === calendarMode;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
  if (calendarMode === 'day') {
    const key = dateKey(range.start);
    const sessions = visibleSessions.filter(session => session.date === key);
    grid.className = 'calendar-grid calendar-day';
    grid.innerHTML = `<div class="day-focus"><span>${new Intl.DateTimeFormat('es-PA', { weekday: 'long' }).format(range.start)}</span><strong>${range.start.getDate()}</strong><small>${capitalized(new Intl.DateTimeFormat('es-PA', { month: 'long', year: 'numeric' }).format(range.start))}</small></div><div class="day-timeline">${sessions.length ? sessions.map(session => `<article class="day-session ${estadoSesion(session)}"><time>${session.time}</time><div><b>${escapeHtml(session.client)}</b><span>${escapeHtml(session.routine)}</span><small>${escapeHtml(session.mode)}</small></div><span class="session-state ${estadoSesion(session)}">${sessionStateLabel(session)}</span></article>`).join('') : '<div class="calendar-empty"><b>Día disponible</b><span>No hay sesiones programadas.</span><button class="secondary" data-action="new-session">+ Agendar sesión</button></div>'}${routineRunsOn(key).map(routineRunLine).join('')}</div>`;
  } else if (calendarMode === 'week') {
    const names = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    grid.className = 'calendar-grid calendar-week';
    grid.innerHTML = names.map((name, index) => {
      const date = addDays(range.start, index); const key = dateKey(date);
      const sessions = visibleSessions.filter(session => session.date === key);
      return `<button type="button" class="day-col ${key === dateKey(today) ? 'today' : ''} ${key === dateKey(calendarCursor) ? 'selected' : ''}" data-calendar-date="${key}"><span class="day-name">${name}</span><span class="day-num">${date.getDate()}</span>${sessions.map(session => `<span class="session-chip ${estadoSesion(session)} ${sesionAMover === session.id ? 'moviendo' : ''}" data-mover-sesion="${session.id}" draggable="${session.status === 'scheduled' && !sesionEnPausa(session)}"><b>${session.time}</b> ${sesionEnPausa(session) ? '⏸ ' : ''}${sesionDeViaje(session) ? '✈ ' : ''}${escapeHtml(session.client.split(' ')[0])}</span>`).join('')}${routineRunsOn(key).map(run => `<span class="session-chip rutina-hecha" title="${escapeHtml(`Rutina hecha: ${run.clientName} · ${run.routineTitle} · ${routineRunLabel(run)}`)}">${routineRunTime(run) ? `<b>${routineRunTime(run)}</b> ✓ ` : '<b>✓</b> '}${escapeHtml(run.clientName.split(' ')[0])}</span>`).join('')}</button>`;
    }).join('');
    requestAnimationFrame(() => {
      const selected = grid.querySelector('.selected');
      if (selected && grid.scrollWidth > grid.clientWidth) grid.scrollLeft = selected.offsetLeft - (grid.clientWidth - selected.clientWidth) / 2;
    });
  } else {
    const monthStart = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth(), 1, 12);
    const monthEnd = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 0, 12);
    const gridStart = mondayFor(monthStart); const gridEnd = addDays(mondayFor(monthEnd), 7);
    const cells = Math.round((gridEnd - gridStart) / 86400000);
    const names = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    grid.className = 'calendar-grid calendar-month';
    grid.innerHTML = `${names.map(name => `<span class="month-weekday">${name}</span>`).join('')}${Array.from({ length: cells }, (_, index) => {
      const date = addDays(gridStart, index); const key = dateKey(date);
      const sessions = data.sessions.filter(session => session.date === key).sort((a, b) => a.time.localeCompare(b.time));
      return `<button type="button" class="month-day ${date.getMonth() !== calendarCursor.getMonth() ? 'outside' : ''} ${key === dateKey(today) ? 'today' : ''}" data-calendar-date="${key}"><span class="month-day-number">${date.getDate()}</span><span class="month-events">${sessions.slice(0, 2).map(session => `<span class="month-event ${estadoSesion(session)}"><i></i><b>${session.time}</b> ${sesionEnPausa(session) ? '⏸ ' : ''}${sesionDeViaje(session) ? '✈ ' : ''}${escapeHtml(session.client.split(' ')[0])}</span>`).join('')}${sessions.length > 2 ? `<small>+${sessions.length - 2} más</small>` : ''}${routineRunsOn(key).length ? `<small class="month-routine" title="Rutinas hechas por los clientes">✓ ${routineRunsOn(key).length} rutina${routineRunsOn(key).length === 1 ? '' : 's'}</small>` : ''}</span></button>`;
    }).join('')}`;
  }
  // Después de las ramas: cada una reescribe grid.className entero, así que
  // marcarlo antes se perdía sin dejar rastro.
  grid.classList.toggle('eligiendo-dia', Boolean(sesionAMover));
  // La lista enseña un solo día. Toda la semana de golpe, aun plegada, sigue
  // siendo una pared: la entrenadora trabaja el día que tiene delante, y para
  // marcar asistencia no necesita ver el jueves. El día se elige en la tira de
  // arriba y es el mismo que señala el calendario, para que no haya dos ideas
  // distintas de "el día seleccionado".
  const diaElegido = dateKey(calendarCursor);
  const semanaDe = mondayFor(calendarCursor);
  const delDia = data.sessions.filter(session => session.date === diaElegido)
    .sort((a, b) => a.time.localeCompare(b.time));
  const titulo = new Intl.DateTimeFormat('es-PA', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${diaElegido}T12:00:00`));
  document.getElementById('session-control-title').textContent = capitalized(titulo);
  const enPausa = delDia.filter(sesionEnPausa).length;
  const sinMarcar = delDia.filter(session => session.status === 'scheduled').length - enPausa;
  document.getElementById('session-control-copy').textContent = delDia.length
    ? `${delDia.length} ${delDia.length === 1 ? 'clase' : 'clases'}${sinMarcar ? ` · ${sinMarcar} sin marcar` : enPausa ? '' : ' · todas marcadas'}${enPausa ? ` · ${enPausa} en pausa o reservada${enPausa === 1 ? '' : 's'}` : ''}`
    : 'Sin clases este día';

  const tira = document.getElementById('session-day-picker');
  if (tira) {
    const nombres = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    // Las flechas van en su propia línea: metidas junto a los siete días, cada
    // chip quedaba en 30 px y el pulgar no acierta. Así llegan a 44.
    tira.innerHTML = `
      <div class="tira-semana">
        <button type="button" class="secondary" data-session-week="-1" aria-label="Semana anterior">‹</button>
        <b>${escapeHtml(calendarPeriodLabelSemana(semanaDe))}</b>
        <button type="button" class="secondary" data-session-week="1" aria-label="Semana siguiente">›</button>
      </div>
      <div class="dia-tira">${nombres.map((nombre, indice) => {
        const fecha = addDays(semanaDe, indice);
        const clave = dateKey(fecha);
        const cuantas = data.sessions.filter(session => session.date === clave).length;
        return `<button type="button" class="dia-chip ${clave === diaElegido ? 'activo' : ''} ${clave === dateKey(today) ? 'hoy' : ''}" data-session-day="${clave}">
          <span>${nombre}</span><b>${fecha.getDate()}</b><small>${cuantas || '–'}</small>
        </button>`;
      }).join('')}</div>`;
  }

  document.getElementById('session-list').innerHTML = delDia.length
    ? delDia.map(session => `<details class="session-row">
        <summary>
          <b class="sesion-hora">${session.time}</b>
          <span class="sesion-quien">${escapeHtml(session.client)}<small>${escapeHtml(session.routine)} · ${session.durationMinutes} min</small></span>
          <span class="session-state ${estadoSesion(session)}">${sessionStateLabel(session)}</span>
        </summary>
        ${data.googleCalendar.connected ? `<small class="google-session-state ${session.googleSyncError ? 'error' : session.googleSynced ? 'synced' : ''}">${session.googleSyncError ? 'Google pendiente' : session.googleSynced ? 'Google Calendar ✓' : 'Por sincronizar'}</small>` : ''}
        ${session.cancellationReason ? `<small class="session-charge session-viaje-razon">${session.cancelledTravelId ? '✈ ' : ''}${escapeHtml(session.cancellationReason)}</small>` : ''}
        ${session.routineOfferStatus === 'expired' ? `<small class="session-charge session-routine-offer">Rutina ofrecida por su cancelación y no cumplida el día de la clase · la clase se dio por perdida</small>` : session.routineOfferStatus === 'offered' && session.routineOfferExpired ? `<small class="session-charge session-routine-offer">La rutina ofrecida venció (solo valía este día) sin cumplirse · cierra la clase como corresponda</small>` : session.routineOfferStatus === 'offered' ? `<small class="session-charge session-routine-offer">Rutina ofrecida en lugar de la clase · vale solo este día${session.routineOfferOrigin === 'client' ? ' · si no la cumple, la clase se da por perdida' : ''} · esperando que ${escapeHtml(session.client.split(' ')[0])} la cumpla</small>` : session.routineOfferStatus === 'completed' ? `<small class="session-charge session-routine-done">Cumplió la rutina en lugar de la clase${session.routineOfferDuration ? ` · ${Math.max(1, Math.round(session.routineOfferDuration / 60))} min` : ''}</small>` : ''}
        ${session.creditCharge ? '<small class="session-charge">Cancelación cobrable · crédito por sesión</small>' : session.status === 'cancelled' && session.cancellationKind === 'not_rescheduled' && session.cancelledBy === 'client' && data.clients.find(c => c.id === session.clientId)?.paymentMode === 'no_anticipado' ? '<small class="session-charge">Cancelación del cliente · sin cobro</small>' : ''}
        ${session.status === 'cancelled'
          ? `<div class="session-management"><button type="button" class="secondary" data-reactivar-sesion="${session.id}">Reactivar</button><button type="button" class="secondary" data-edit-cancellation="${session.id}">Editar cancelación</button><button type="button" class="secondary" data-purge-session="${session.id}">Quitar de la agenda</button></div>`
          : `<div class="session-management"><button type="button" class="secondary edit-session" data-edit-session="${session.id}">Editar horario</button><button type="button" class="secondary" data-purge-session="${session.id}">Eliminar</button>${session.status === 'scheduled' && !session.routineOfferStatus && !sesionEnPausa(session) ? `<button type="button" class="secondary proponer-rutina-fila" data-proponer-rutina="${session.id}">Proponer rutina</button>` : ''}${session.routineOfferStatus === 'offered' && !session.routineOfferExpired ? `<button type="button" class="secondary" data-retirar-rutina="${session.id}">Retirar la rutina ofrecida</button>` : ''}${sessionComplianceForm(session)}</div>`}
      </details>`).join('')
    : '<p class="empty">No hay clases este día.</p>';
  const rutinasDelDia = routineRunsOn(diaElegido);
  if (rutinasDelDia.length) document.getElementById('session-list').insertAdjacentHTML('beforeend', `<div class="routine-runs-day"><p class="eyebrow">RUTINAS HECHAS ESTE DÍA</p>${rutinasDelDia.map(routineRunLine).join('')}</div>`);
  if (rutinasDelDia.length) document.getElementById('session-control-copy').textContent += ` · ${rutinasDelDia.length} rutina${rutinasDelDia.length === 1 ? '' : 's'} hecha${rutinasDelDia.length === 1 ? '' : 's'}`;
}
const routineVideoCount = routine => (routine.exercises || []).filter(exercise => {
  const entry = exerciseCatalog.find(item => item.id === exercise.catalogId || item.slug === exercise.catalogId);
  return entry?.hasVideo;
}).length;

function renderRoutines() {
  document.getElementById('routine-grid').innerHTML = data.routines.map(routine => {
    const asignados = (routine.assignedClientIds || []).map(id => data.clients.find(client => client.id === id)?.name).filter(Boolean);
    const uso = routine.deliveryCount ? `Enviada a ${routine.deliveryClients} cliente${routine.deliveryClients === 1 ? '' : 's'} · última ${fechaHoraPanama(routine.lastSentAt, false)}` : 'Aún no se ha enviado';
    return `<article class="routine-card"><span class="routine-icon">⌁</span><h3>${escapeHtml(routine.title)}</h3><p class="routine-descripcion">${escapeHtml(routine.description)}</p>${routine.exercises.length ? `<div class="exercise-preview">${routine.exercises.map((exercise, index) => `<span${index >= 4 ? ' class="exercise-extra"' : ''}>${escapeHtml(exerciseLabel(exercise))}</span>`).join('')}${routine.exercises.length > 4 ? `<button type="button" class="exercise-more" data-toggle-exercises="${routine.exercises.length - 4}" aria-expanded="false">+${routine.exercises.length - 4} más</button>` : ''}</div>` : ''}<footer><span class="routine-usage">${uso}</span><br>${routine.clients} cliente${routine.clients !== 1 ? 's' : ''} asignado${routine.clients !== 1 ? 's' : ''}${asignados.length ? `<br><span>Para: ${escapeHtml(asignados.join(', '))}</span>` : ''} · ${routine.sessions} ${routine.sessions === 1 ? 'sesión' : 'sesiones'} / semana · ${routine.exercises.length} ejercicio${routine.exercises.length !== 1 ? 's' : ''} · ${routineVideoCount(routine)} con video${routine.dueOn ? `<br><span class="routine-due${dateOnly(routine.dueOn) < hoyPanama() ?' overdue' : ''}">Fecha límite: ${fechaCorta(routine.dueOn)}</span>` : ''}</footer><div class="client-actions">${routine.assignedClientIds?.[0] ? `<button class="secondary" data-share-routine="${routine.id}">Enviar enlace</button>` : ''}<button class="secondary" data-open-routine="${routine.id}">Ver rutina</button><button class="secondary" data-edit-routine="${routine.id}">Editar</button><button class="secondary" data-duplicate-routine="${routine.id}">Reutilizar</button><button class="secondary" data-delete-routine="${routine.id}">Eliminar</button></div></article>`;
  }).join('');
}
function renderPlans() {
  const planZoneFilter = document.getElementById('plan-zone-filter');
  const planSessionsFilter = document.getElementById('plan-sessions-filter');
  const planZones = ['Costa del Este', 'Paitilla', 'San Francisco', 'La Cresta'];
  if (planZoneFilter) {
    const current = planZoneFilter.value;
    planZoneFilter.replaceChildren(new Option('Todas las zonas', ''), ...planZones.map(zone => new Option(zone, zone)), ...data.plans.filter(plan => plan.zone && !planZones.includes(plan.zone)).map(plan => new Option(plan.zone, plan.zone)));
    planZoneFilter.value = [...planZoneFilter.options].some(option => option.value === current) ? current : '';
  }
  if (planSessionsFilter) {
    const current = planSessionsFilter.value;
    const sessions = [...new Set(data.plans.map(plan => plan.sessionsIncluded).filter(Number))].sort((a, b) => a - b);
    planSessionsFilter.replaceChildren(new Option('Todas las cantidades', ''), ...sessions.map(count => new Option(`${count} sesiones`, String(count))));
    planSessionsFilter.value = sessions.some(count => String(count) === current) ? current : '';
  }
  if (planZoneFilter) planZoneFilter.onchange = renderPlans;
  if (planSessionsFilter) planSessionsFilter.onchange = renderPlans;
  const visiblePlans = data.plans.filter(plan => (!planZoneFilter?.value || plan.zone === planZoneFilter.value) && (!planSessionsFilter?.value || String(plan.sessionsIncluded) === planSessionsFilter.value));
  document.getElementById('plan-grid').innerHTML = visiblePlans.length ? visiblePlans.map(plan => `<article class="plan-card ${plan.active ? '' : 'inactive'}"><div><span class="commercial-label ${plan.billingModel === 'package' ? 'package-label' : ''}${plan.billingModel === 'single' ? ' single-label' : ''}">${modalidadPlan(plan.billingModel)}</span>${plan.zone ? `<span class="plan-zone">${escapeHtml(plan.zone)}</span>` : ''}${plan.specialFor ? `<span class="plan-special">Tarifa especial · ${escapeHtml(plan.specialFor)}</span>` : ''}<h4>${escapeHtml(plan.name)}</h4><p>${escapeHtml(plan.description || (plan.serviceType === 'rutinas' ? `${plan.routinesPerMonth} rutinas / mes` : plan.billingModel === 'package' ? `${plan.sessionsIncluded} sesiones · ${plan.validityDays} días` : plan.billingModel === 'single' ? 'Se cobra por sesión' : `${plan.sessionsIncluded} sesiones / mes`))}</p></div><div class="plan-price"><strong>${money.format(plan.price)}</strong><small>${plan.active ? 'Disponible' : 'Inactivo'}</small></div><button class="text-button" data-edit-plan="${plan.id}">Editar</button></article>`).join('') : '<p class="empty">No hay tarifas con estos filtros.</p>';
}
function attendanceClientMatches() {
  const needle = attendanceClientFilter.trim().toLocaleLowerCase('es');
  return data.clients.filter(client => !needle || String(client.name || '').toLocaleLowerCase('es').includes(needle));
}
function attendanceCutClient() {
  const matches = attendanceClientMatches();
  return matches.length === 1 ? matches[0] : null;
}
function attendancePeriodKey() {
  const cutoffClient = attendanceCurrentCutOnly ? attendanceCutClient() : null;
  if (cutoffClient) return `cutoff:${cutoffClient.id}:${attendanceCutOffset}`;
  return attendanceFrom && attendanceTo
    ? `range:${attendanceFrom}:${attendanceTo}`
    : `month:${attendanceMonth}`;
}
function attendanceCutPosition() {
  return attendanceCutOffset ? `Corte anterior · ${attendanceCutOffset}` : 'Corte vigente';
}
function renderAttendanceReport() {
  const monthInput = document.getElementById('attendance-month');
  const fromInput = document.getElementById('attendance-from');
  const toInput = document.getElementById('attendance-to');
  const clientFilterInput = document.getElementById('attendance-client-filter');
  const currentCutInput = document.getElementById('attendance-current-cut');
  const target = document.getElementById('attendance-table');
  const totals = document.getElementById('attendance-totals');
  const summary = document.getElementById('attendance-summary');
  const periodHighlight = document.getElementById('attendance-period-highlight');
  const periodKind = document.getElementById('attendance-period-kind');
  const periodDates = document.getElementById('attendance-period-dates');
  const periodDetail = document.getElementById('attendance-period-detail');
  const cutNav = document.getElementById('attendance-cut-nav');
  const cutPosition = document.getElementById('attendance-cut-position');
  const cutNext = document.getElementById('attendance-cut-next');
  if (!monthInput || !fromInput || !toInput || !clientFilterInput || !currentCutInput || !target || !totals || !summary) return;
  monthInput.value = attendanceMonth;
  fromInput.value = attendanceFrom;
  toInput.value = attendanceTo;
  if (clientFilterInput.value !== attendanceClientFilter) clientFilterInput.value = attendanceClientFilter;
  const cutClient = attendanceCutClient();
  currentCutInput.checked = attendanceCurrentCutOnly;
  currentCutInput.disabled = !cutClient;
  document.querySelectorAll('[data-attendance-status]').forEach(input => {
    input.checked = Boolean(attendanceStatusFilters[input.value]);
  });
  const requestedPeriodKey = attendancePeriodKey();
  if (!attendanceReport || attendanceReport.periodKey !== requestedPeriodKey) {
    if (periodHighlight) periodHighlight.hidden = true;
    if (cutNav) cutNav.hidden = true;
    summary.textContent = attendanceReportLoading ? 'Calculando…' : 'Selecciona un mes o aplica un rango para consultar la agenda.';
    totals.innerHTML = '';
    target.innerHTML = `<tr><td colspan="9" class="empty">${attendanceReportLoading ? 'Cargando agenda y cumplimiento…' : 'No hay datos cargados para este período.'}</td></tr>`;
    return;
  }
  const clientNeedle = attendanceClientFilter.trim().toLocaleLowerCase('es');
  const clients = attendanceReport.clients.filter(client => Boolean(attendanceStatusFilters[client.status])
    && (!clientNeedle || String(client.name || '').toLocaleLowerCase('es').includes(clientNeedle)));
  const sum = key => clients.reduce((total, client) => total + Number(client[key] || 0), 0);
  const medibles = sum('medibles');
  const t = {
    agendadas: sum('agendadas'),
    futuras: sum('futuras'),
    completadas: sum('completadas'),
    noShow: sum('noShow'),
    canceladasCliente: sum('canceladasCliente'),
    pausadas: sum('pausadas'),
    medibles,
    compliancePercent: medibles ? Math.round(sum('puntosCumplimiento') / medibles) : null
  };
  const pausedHidden = attendanceStatusFilters.paused ? 0 : attendanceReport.clients.filter(client => client.status === 'paused').length;
  const pausedNote = pausedHidden
    ? ` · ${pausedHidden} ${pausedHidden === 1 ? 'cliente en pausa oculto' : 'clientes en pausa ocultos'}; activa "En pausa" para verlo${pausedHidden === 1 ? '' : 's'}`
    : '';
  const periodLabel = attendanceReport.period?.from === attendanceReport.period?.to
    ? fechaCorta(attendanceReport.period.from)
    : `${fechaCorta(attendanceReport.period?.from)} al ${fechaCorta(attendanceReport.period?.to)}`;
  const clientNote = clientNeedle ? ` · Cliente: ${attendanceClientFilter.trim()}` : '';
  const cutNote = attendanceCurrentCutOnly && cutClient ? ` · ${attendanceCutPosition()} (día ${cutClient.cutoffDay})` : '';
  summary.textContent = `${periodLabel} · ${clients.length} clientes · ${t.agendadas} clases en el calendario · ${t.medibles} sesiones medidas${clientNote}${cutNote}${pausedNote}`;
  if (periodHighlight) {
    periodHighlight.hidden = false;
    if (periodKind) periodKind.textContent = attendanceCurrentCutOnly ? attendanceCutPosition() : attendanceFrom && attendanceTo ? 'Rango personalizado' : 'Mes consultado';
    if (periodDates) periodDates.textContent = periodLabel;
    if (periodDetail) periodDetail.textContent = attendanceCurrentCutOnly && cutClient
      ? `${cutClient.name} · día de corte ${cutClient.cutoffDay} · datos del expediente`
      : 'Las métricas se calculan con las sesiones del período seleccionado';
    if (cutNav) cutNav.hidden = !attendanceCurrentCutOnly || !cutClient;
    if (cutPosition) cutPosition.textContent = attendanceCutPosition();
    if (cutNext) cutNext.disabled = attendanceCutOffset === 0;
  }
  const tile = (label, value, note = '') => `<article><span>${label}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ''}</article>`;
  totals.innerHTML = [
    tile('Clases agendadas', t.agendadas),
    tile('Cumplidas', t.completadas),
    tile('Cancelaciones cliente', t.canceladasCliente, t.noShow ? `${t.noShow} no asistió` : ''),
    tile('Cumplimiento', t.compliancePercent === null ? '—' : `${t.compliancePercent}%`, `${t.medibles} sesiones medidas`),
    tile('Pausadas', t.pausadas, 'fuera de la métrica')
  ].join('');
  const estado = client => {
    if (client.status === 'active') return { label: 'Activo', className: 'active' };
    if (client.status === 'paused') return { label: 'En pausa', className: 'paused' };
    return { label: 'Inactivo', className: 'inactive' };
  };
  target.innerHTML = clients.map(client => {
    const compliance = client.compliancePercent === null ? '—' : `${client.compliancePercent}%`;
    const estadoCliente = estado(client);
    return `<tr><td data-label="Cliente"><b>${escapeHtml(client.name)}</b><br><small class="attendance-client-status attendance-status-${estadoCliente.className}">${estadoCliente.label}</small></td>
      <td data-label="Agendadas"><b>${client.agendadas}</b></td>
      <td data-label="Cumplió">${client.completadas}</td>
      <td data-label="Canceló cliente">${client.canceladasCliente}</td>
      <td data-label="Reprogramadas">${client.reprogramadas}</td>
      <td data-label="Pausa">${client.pausadas}</td>
      <td data-label="Canceló Eileen">${client.canceladasEntrenadora}</td>
      <td data-label="Medibles">${client.medibles}</td>
      <td data-label="Cumplimiento"><strong class="attendance-percent">${compliance}</strong></td></tr>`;
  }).join('') || '<tr><td colspan="9" class="empty">No hay clientes en el expediente.</td></tr>';
}
async function loadAttendanceReport() {
  const cutoffClient = attendanceCurrentCutOnly ? attendanceCutClient() : null;
  if (attendanceCurrentCutOnly && !cutoffClient) {
    attendanceCurrentCutOnly = false;
    attendanceCutOffset = 0;
  }
  const periodKey = attendancePeriodKey();
  const query = cutoffClient
    ? `cutoffClientId=${encodeURIComponent(cutoffClient.id)}&cutoffOffset=${attendanceCutOffset}`
    : attendanceFrom && attendanceTo
      ? `from=${encodeURIComponent(attendanceFrom)}&to=${encodeURIComponent(attendanceTo)}`
      : `month=${encodeURIComponent(attendanceMonth)}`;
  const requestId = ++attendanceReportRequest;
  attendanceReportLoading = true;
  renderAttendanceReport();
  try {
    const report = await api(`/api/attendance/monthly?${query}`);
    if (requestId !== attendanceReportRequest) return;
    const currentPeriodKey = attendancePeriodKey();
    if (currentPeriodKey !== periodKey) return;
    attendanceReport = report;
    renderAttendanceReport();
  } catch (error) {
    if (requestId !== attendanceReportRequest) return;
    const target = document.getElementById('attendance-table');
    if (target) target.innerHTML = `<tr><td colspan="10" class="empty">${escapeHtml(error.message)}</td></tr>`;
  } finally {
    if (requestId === attendanceReportRequest) { attendanceReportLoading = false; renderAttendanceReport(); }
  }
}
function renderAll() { renderDashboard(); renderClients(); renderGoogleCalendar(); renderCalendar(); renderRoutines(); renderPlans(); renderAttendanceReport(); if (document.getElementById('billing')?.classList.contains('active') && document.querySelector('#billing .subtab.active')?.dataset.subtab === 'facturas-nuevo') newBillingInvoices(); }
const modal = document.getElementById('modal');
// Protección del trabajo a medias: una ventana puede declarar { hayCambios, guardar, descartar } y entonces la × y Escape (el gesto «atrás» en Android) preguntan antes de cerrar.
let protegidoDelModal = null;
function openModal(content, wide = false) { protegidoDelModal = null; modal.classList.toggle('modal-wide', wide); document.getElementById('modal-content').replaceChildren(content); if (!modal.open) modal.showModal(); }

function preguntar({ etiqueta, titulo, texto, si, no, principal = 'no' }) {
  return new Promise(resolve => {
    const dialogo = document.createElement('dialog'); dialogo.className = 'routine-repeat-host'; let respuesta = false;
    dialogo.innerHTML = `<div class="routine-repeat-dialog"><p class="eyebrow">${escapeHtml(etiqueta)}</p><h2>${escapeHtml(titulo)}</h2><p>${escapeHtml(texto)}</p><div class="routine-repeat-actions"><button type="button" class="${principal === 'si' ? 'primary' : 'secondary'}" data-pregunta-si>${escapeHtml(si)}</button><button type="button" class="${principal === 'si' ? 'secondary' : 'primary'}" data-pregunta-no autofocus>${escapeHtml(no)}</button></div></div>`;
    document.body.append(dialogo);
    // Cerrarla de cualquier otra forma equivale a la opción que no borra nada.
    dialogo.addEventListener('close', () => { dialogo.remove(); resolve(respuesta); });
    dialogo.querySelector('[data-pregunta-no]').onclick = () => dialogo.close();
    dialogo.querySelector('[data-pregunta-si]').onclick = () => { respuesta = true; dialogo.close(); };
    dialogo.showModal();
  });
}
let preguntandoCierre = false;
async function cerrarModalConCuidado() {
  const protegido = protegidoDelModal;
  if (!protegido?.hayCambios()) { modal.close(); return; }
  if (preguntandoCierre) return;
  preguntandoCierre = true;
  const descartar = await preguntar({ etiqueta: 'CAMBIOS SIN GUARDAR', titulo: '¿Cerrar sin guardar la rutina?', texto: 'Todavía no la has guardado. Si la descartas, se pierde lo que armaste.', si: 'Descartar y cerrar', no: 'Seguir editando' });
  preguntandoCierre = false;
  if (descartar && protegidoDelModal === protegido) { protegido.descartar(); modal.close(); }
}
modal.addEventListener('cancel', event => {
  if (event.target !== modal || !event.cancelable || !protegidoDelModal?.hayCambios()) return;
  event.preventDefault(); void cerrarModalConCuidado();
});
// Chrome a veces fuerza el cierre sin dejar cancelarlo (Escape o «atrás» repetidos): la ventana se reabre con su contenido y pregunta. 'close' llega tarde, cuando otra ventana puede estar ya abierta.
modal.addEventListener('close', event => {
  if (event.target !== modal || modal.open) return;
  if (!protegidoDelModal?.hayCambios()) { protegidoDelModal = null; return; }
  protegidoDelModal.guardar(); modal.showModal(); void cerrarModalConCuidado();
});

// Borradores de rutina en este dispositivo: sobreviven a que se recargue la página o a que el teléfono cierre la app. Uno por usuaria y por rutina, clase o viaje.
const prefijoBorrador = 'eileen-borrador-rutina:';
const borradoresDeRutina = {
  leer(clave) {
    try { const guardado = JSON.parse(localStorage.getItem(prefijoBorrador + clave) || 'null'); return guardado && Date.now() - guardado.guardadoEn < 7 * 86_400_000 && Array.isArray(guardado.ejercicios) ? guardado : null; } catch { return null; }
  },
  guardar(clave, estado) { try { localStorage.setItem(prefijoBorrador + clave, JSON.stringify({ ...estado, guardadoEn: Date.now() })); } catch { /* sin espacio: se sigue sin borrador */ } },
  borrar(clave) { try { localStorage.removeItem(prefijoBorrador + clave); } catch { /* sin almacenamiento */ } },
  borrarTodos() { try { Object.keys(localStorage).filter(clave => clave.startsWith(prefijoBorrador)).forEach(clave => localStorage.removeItem(clave)); } catch { /* sin almacenamiento */ } }
};

function signatureCanvasPng(canvas) {
  const source = canvas.getContext('2d'); const width = canvas.width; const height = canvas.height;
  const pixels = source.getImageData(0, 0, width, height); let minX = width; let minY = height; let maxX = -1; let maxY = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const alpha = pixels.data[(y * width + x) * 4 + 3];
    if (alpha > 10) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  }
  if (maxX < 0) throw new Error('Dibuja la firma antes de continuar');
  const pad = Math.max(10, Math.round(width * .025)); const sx = Math.max(0, minX - pad); const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2); const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);
  const output = document.createElement('canvas'); output.width = Math.min(1200, Math.max(160, sw)); output.height = Math.min(600, Math.max(80, sh));
  output.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, output.width, output.height);
  const imageData = output.toDataURL('image/png');
  if (Math.ceil((imageData.length - imageData.indexOf(',') - 1) * .75) > 300 * 1024) throw new Error('La firma supera 300 KB; intenta de nuevo con un trazo más simple');
  return imageData;
}

function openSignatureCapture({ title = 'Firma manuscrita', allowUpload = false, previewName = '', previewLegalId = '' } = {}) {
  return new Promise(resolve => {
    const host = document.createElement('dialog'); host.className = 'signature-dialog-host';
    host.innerHTML = `<form method="dialog" class="signature-dialog"><p class="eyebrow">FIRMA MANUSCRITA</p><h2>${escapeHtml(title)}</h2>
      <p class="section-note">Firma dentro del recuadro con Apple Pencil, dedo o ratón. La firma queda privada y solo se usa como evidencia del contrato.</p>
      <div class="signature-pad"><canvas aria-label="Área para dibujar la firma"></canvas><span>Firma aquí</span></div>
      <div class="signature-tools"><button type="button" class="secondary" data-signature-undo>Deshacer</button><button type="button" class="secondary" data-signature-clear>Limpiar</button>${allowUpload ? '<label class="secondary signature-upload">Subir imagen<input type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg,.heic,.heif" hidden /></label><button type="button" class="secondary" data-signature-retry>Volver a intentar</button>' : ''}</div>
      ${allowUpload ? `<label class="signature-cleanup">Limpieza de fondo <input type="range" min="0" max="100" value="55" /></label><small class="signature-upload-note">PNG o JPG. Si la foto está en HEIC, guárdala como JPG o PNG antes de subirla.</small>
      <section class="signature-contract-example"><b>EILEEN</b><div><img data-signature-preview-image alt="Vista previa de la firma" hidden /><span data-signature-preview-empty>La firma aparecerá aquí.</span></div><strong>${escapeHtml(previewName || 'Nombre legal de Eileen')}</strong><small>Cédula: ${escapeHtml(previewLegalId || 'pendiente')}</small></section>` : ''}
      <div class="signature-actions"><button type="button" class="secondary" data-signature-cancel>Cancelar</button><button type="button" class="primary" data-signature-use>Usar esta firma</button></div><p class="contract-missing" data-signature-error hidden></p></form>`;
    document.body.append(host); const canvas = host.querySelector('canvas'); const pad = host.querySelector('.signature-pad');
    const context = canvas.getContext('2d'); const strokes = []; let active = null; let penActive = false; let uploaded = false; let uploadImage = null;
    const errorBox = host.querySelector('[data-signature-error]');
    const showError = message => { errorBox.textContent = message; errorBox.hidden = false; };
    const syncPreview = () => {
      const image = host.querySelector('[data-signature-preview-image]'); const empty = host.querySelector('[data-signature-preview-empty]'); if (!image) return;
      try { image.src = signatureCanvasPng(canvas); image.hidden = false; empty.hidden = true; }
      catch { image.removeAttribute('src'); image.hidden = true; empty.hidden = false; }
    };
    const resize = () => {
      const rect = pad.getBoundingClientRect(); const ratio = Math.max(1, window.devicePixelRatio || 1); const old = strokes.map(stroke => stroke.slice());
      canvas.width = Math.max(320, Math.round((rect.width || 520) * ratio)); canvas.height = Math.max(150, Math.round(190 * ratio)); canvas.style.width = '100%'; canvas.style.height = '190px';
      context.setTransform(1, 0, 0, 1, 0, 0); context.scale(ratio, ratio); context.lineCap = 'round'; context.lineJoin = 'round'; context.strokeStyle = '#493740';
      if (uploaded && uploadImage) drawUploaded(); else { strokes.splice(0, strokes.length, ...old); redraw(); }
    };
    const point = event => { const rect = canvas.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)), time: Date.now(), pressure: Number.isFinite(event.pressure) && event.pressure > 0 ? event.pressure : .5 }; };
    const line = (a, b) => { const rect = canvas.getBoundingClientRect(); context.lineWidth = 1.6 + b.pressure * 3.4; context.beginPath(); context.moveTo(a.x * rect.width, a.y * rect.height); context.lineTo(b.x * rect.width, b.y * rect.height); context.stroke(); };
    const redraw = () => { const rect = canvas.getBoundingClientRect(); context.clearRect(0, 0, rect.width, rect.height); for (const stroke of strokes) for (let i = 1; i < stroke.length; i += 1) line(stroke[i - 1], stroke[i]); };
    const drawUploaded = () => {
      const rect = canvas.getBoundingClientRect(); context.clearRect(0, 0, rect.width, rect.height); if (!uploadImage) return;
      const scale = Math.min(rect.width / uploadImage.width, rect.height / uploadImage.height); const width = uploadImage.width * scale; const height = uploadImage.height * scale;
      context.drawImage(uploadImage, (rect.width - width) / 2, (rect.height - height) / 2, width, height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height); const cleanup = Number(host.querySelector('.signature-cleanup input')?.value || 55); const threshold = 248 - cleanup * .7;
      for (let i = 0; i < image.data.length; i += 4) { const light = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3; const alpha = image.data[i + 3]; if (alpha < 10 || light >= threshold) image.data[i + 3] = 0; else { image.data[i] = 55; image.data[i + 1] = 38; image.data[i + 2] = 47; image.data[i + 3] = Math.max(90, Math.min(255, (threshold - light) * 5)); } }
      context.putImageData(image, 0, 0);
      syncPreview();
    };
    // Rechazo de palma: en cuanto aparece el Apple Pencil, los toques del dedo/palma se ignoran durante TODA la firma (no solo mientras el lápiz toca la
    // pantalla: entre trazo y trazo la mano sigue apoyada). Y un solo puntero dibuja a la vez: otro dedo no corta ni mezcla el trazo en curso.
    let activePointer = null;
    canvas.addEventListener('pointerdown', event => {
      if (uploaded || active || (penActive && event.pointerType === 'touch')) return;
      if (event.pointerType === 'pen') penActive = true;
      event.preventDefault(); canvas.setPointerCapture?.(event.pointerId); activePointer = event.pointerId; active = [point(event)]; strokes.push(active);
    });
    canvas.addEventListener('pointermove', event => {
      if (!active || uploaded || event.pointerId !== activePointer) return;
      event.preventDefault(); const coalesced = event.getCoalescedEvents?.(); const events = coalesced?.length ? coalesced : [event];
      for (const sample of events) { const next = point(sample); line(active[active.length - 1], next); active.push(next); }
    });
    const finish = event => { if (!active || event.pointerId !== activePointer) return; event.preventDefault(); active = null; activePointer = null; syncPreview(); };
    canvas.addEventListener('pointerup', finish); canvas.addEventListener('pointercancel', finish);
    host.querySelector('[data-signature-undo]').onclick = () => { uploaded = false; uploadImage = null; strokes.pop(); redraw(); syncPreview(); };
    const clearSignature = () => { uploaded = false; uploadImage = null; strokes.length = 0; redraw(); syncPreview(); errorBox.hidden = true; };
    host.querySelector('[data-signature-clear]').onclick = clearSignature;
    host.querySelector('[data-signature-retry]')?.addEventListener('click', clearSignature);
    const fileInput = host.querySelector('input[type="file"]');
    if (fileInput) fileInput.onchange = () => {
      const file = fileInput.files[0]; if (!file) return; const extension = file.name.split('.').pop().toLowerCase();
      if (['heic', 'heif'].includes(extension) || /hei[cf]/i.test(file.type)) { showError('HEIC no es compatible aquí. Guárdala como JPG o PNG y vuelve a intentarlo.'); return; }
      if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 6 * 1024 * 1024) { showError('Usa una imagen PNG o JPG de hasta 6 MB.'); return; }
      const reader = new FileReader(); reader.onload = () => { const image = new Image(); image.onload = () => { uploadImage = image; uploaded = true; strokes.length = 0; drawUploaded(); errorBox.hidden = true; }; image.onerror = () => showError('No fue posible leer esa imagen.'); image.src = reader.result; }; reader.readAsDataURL(file);
    };
    host.querySelector('.signature-cleanup input')?.addEventListener('input', drawUploaded);
    let settled = false; const close = value => { if (settled) return; settled = true; resolve(value); host.close(); host.remove(); };
    host.querySelector('[data-signature-cancel]').onclick = () => close(null);
    host.querySelector('[data-signature-use]').onclick = () => {
      try {
        if (!uploaded) { const points = strokes.reduce((sum, stroke) => sum + stroke.length, 0); let length = 0; for (const stroke of strokes) for (let i = 1; i < stroke.length; i += 1) length += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y); if (points < 5 || length < .08) throw new Error('La firma está vacía o es solo un punto'); }
        close({ imageData: signatureCanvasPng(canvas), strokes: uploaded ? [] : strokes, source: uploaded ? 'upload' : 'draw' });
      } catch (error) { showError(error.message); }
    };
    host.addEventListener('cancel', event => { event.preventDefault(); close(null); }); host.addEventListener('close', () => close(null));
    host.showModal(); requestAnimationFrame(resize);
  });
}
window.openSignatureCapture = openSignatureCapture;
function formFromTemplate(id) { return document.getElementById(id).content.cloneNode(true); }
// Descargas con la sesión: un solo sitio que manda el token, trata el 401 como la API (cierra la sesión vencida)
// y explica el error. downloadBlob guarda el archivo y libera el enlace DESPUÉS del clic (Safari lo necesita vivo).
async function protectedBlob(path, mensajeSiFalla = 'No fue posible generar el documento') {
  const response = await fetch(`${API_BASE}${path}`, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) sesionCerrada(payload.error);
    throw new Error(payload.error || mensajeSiFalla);
  }
  return response.blob();
}
function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
async function previewProtectedPdf(path, title, fileName) {
  const loading = document.createElement('div'); loading.className = 'pdf-loading'; loading.innerHTML = `<p class="eyebrow">DOCUMENTO PDF</p><h2>${escapeHtml(title)}</h2><p>Preparando una vista privada…</p>`; openModal(loading, true);
  try {
    // La URL lleva el NOMBRE del archivo (p. ej. factura-FAC-0031.pdf): así el visor del navegador, "Abrir PDF" y "Descargar" lo guardan con ese nombre y no con un código.
    const { id: ticket } = await api('/api/pdf-tickets', { method: 'POST', body: { path } });
    const url = `${API_BASE}/api/pdf-ticket/${ticket}/${encodeURIComponent(fileName)}`; const content = document.createElement('div'); content.className = 'pdf-preview';
    content.innerHTML = `<div class="pdf-preview-head"><div><p class="eyebrow">DOCUMENTO PDF</p><h2>${escapeHtml(title)}</h2></div><div class="pdf-actions"><a class="secondary" href="${url}" target="_blank" rel="noopener">Abrir PDF</a><a class="primary" href="${url}?download=1" download="${escapeHtml(fileName)}">Descargar</a></div></div><iframe src="${url}" title="${escapeHtml(title)}"></iframe><p class="pdf-mobile-note">Si la vista no aparece en iPhone o iPad, toca "Abrir PDF".</p>`;
    openModal(content, true);
  } catch (error) { modal.close(); toast(error.message, true); }
}
// Informe mensual: cobros, gastos y resumen de un mes, filtrable por categoría
// de gasto, para ver en pantalla y descargar en CSV (Excel) o PDF (imprimir).
function renderInforme(d) {
  const r = d.resumen;
  const metric = (label, val) => `<article><span>${label}</span><strong>${money.format(Number(val) || 0)}</strong></article>`;
  const filaCobro = c => `<tr><td>${fechaCorta(dateOnly(c.fecha))}</td><td>${escapeHtml(c.cliente || '')}</td><td>${escapeHtml(c.concepto || '')}</td><td>${escapeHtml(c.metodo || '')}</td><td>${money.format(Number(c.monto))}</td></tr>`;
  const filaGasto = g => `<tr><td>${fechaCorta(dateOnly(g.fecha))}</td><td>${escapeHtml(g.descripcion || '')}</td><td>${escapeHtml(g.categoria || '')}</td><td>${g.ambito === 'negocio' ? 'Negocio' : 'Personal'}</td><td>${money.format(Number(g.monto))}</td></tr>`;
  const cobros = d.cobros.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Fecha</th><th>Cliente</th><th>Concepto</th><th>Método</th><th>Monto</th></tr></thead><tbody>${d.cobros.map(filaCobro).join('')}</tbody></table></div>` : '<p class="empty">Sin cobros este mes.</p>';
  const gastos = d.gastos.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Fecha</th><th>Descripción</th><th>Categoría</th><th>Ámbito</th><th>Monto</th></tr></thead><tbody>${d.gastos.map(filaGasto).join('')}</tbody></table></div>` : '<p class="empty">Sin gastos este mes.</p>';
  return `<div class="metrics" style="grid-template-columns:repeat(3,1fr)">${metric('Ingresos', r.ingresos)}${metric('Gastos', r.gastos)}${metric('Margen', r.margen)}</div>
    <p class="eyebrow" style="margin-top:18px">COBROS RECIBIDOS · ${d.cobros.length}</p>${cobros}
    <p class="eyebrow" style="margin-top:18px">GASTOS · ${d.gastos.length} · Negocio ${money.format(Number(r.negocio) || 0)} · Personal ${money.format(Number(r.personal) || 0)}</p>${gastos}`;
}

function newClient() {
  const availablePlans = data.plans.filter(plan => plan.active);
  const content = formFromTemplate('new-client-template'); openModal(content);
  document.querySelector('#client-form [name="inbodyEveryWeeks"]').innerHTML = opcionesFrecuenciaInbody('');
  const planSelect = document.getElementById('client-plan'); availablePlans.forEach(plan => planSelect.add(new Option(`${plan.name} · ${money.format(plan.price)}${plan.billingModel === 'package' ? ` · ${plan.sessionsIncluded} sesiones` : plan.billingModel === 'single' ? ' por sesión' : '/mes'}`, plan.id)));
  document.getElementById('client-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target); const selectedPlan = data.plans.find(plan => plan.id === form.get('planId')); const isDemo = form.get('demo') === 'on'; const isTest = form.get('test') === 'on';
    if (!confirmarGuardado(`Nuevo expediente: ${form.get('name')}\n${isTest ? 'Perfil de prueba · sin plan ni cobros' : isDemo ? `Cliente demo · termina ${form.get('demoEndsOn') || 'en 14 días'}` : `Plan ${selectedPlan?.name || 'sin plan'} · corte día ${form.get('cutoffDay')}`}`)) return;
    const payload = { fullName: form.get('name'), goal: form.get('goal'), planId: isDemo || isTest ? undefined : form.get('planId'), cutoffDay: Number(form.get('cutoffDay')), billingModel: selectedPlan?.billingModel || 'monthly', standardPrice: selectedPlan?.price || 0, email: form.get('email'), phone: form.get('phone'), sex: form.get('sex') || undefined, heightCm: form.get('heightCm') || undefined, inbodyEveryWeeks: form.get('inbodyEveryWeeks') || undefined, birthDate: form.get('birthDate') || undefined, demo: isDemo, test: isTest, demoEndsOn: form.get('demoEndsOn') || undefined, demoRoutineLimit: form.get('demoRoutineLimit') || null, demoNote: form.get('demoNote') || undefined };
    const crear = confirmDuplicate => api('/api/clients', { method: 'POST', body: confirmDuplicate ? { ...payload, confirmDuplicate: true } : payload });
    try {
      event.target.classList.add('loading-state');
      try { await crear(false); }
      catch (error) {
        if (error.code !== 'client_duplicate') throw error;
        const matches = (error.matches || []).map(item => `${item.full_name || item.name}${item.email ? ` · ${item.email}` : ''}`).join('\n');
        if (!window.confirm(`Ya existe un expediente con este correo o teléfono:\n\n${matches || 'Cliente coincidente'}\n\n¿Crear de todos modos?`)) { event.target.classList.remove('loading-state'); return; }
        await crear(true);
      }
      await loadData(); renderAll(); modal.close(); navigate('clients'); toast('Cliente creado y sincronizado');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
  const demoToggle = document.querySelector('#client-form [name="demo"]');
  const demoFields = document.getElementById('demo-client-fields');
  const planField = document.getElementById('client-plan')?.closest('label');
  const testToggle = document.querySelector('#client-form [name="test"]');
  const refreshDemoFields = () => { const active = demoToggle.checked; const sinPlan = active || testToggle.checked; demoFields.hidden = !active; planField.hidden = sinPlan; document.getElementById('client-plan').required = !sinPlan; if (active && !document.querySelector('#client-form [name="demoEndsOn"]').value) document.querySelector('#client-form [name="demoEndsOn"]').value = demoDateDefault(14); };
  demoToggle.addEventListener('change', () => { if (demoToggle.checked) testToggle.checked = false; refreshDemoFields(); });
  testToggle.addEventListener('change', () => { if (testToggle.checked) demoToggle.checked = false; refreshDemoFields(); }); refreshDemoFields();
}
function editClient(client, alGuardar = null) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="edit-client-form"><p class="eyebrow">CONTACTO Y EXPEDIENTE</p><h2>Editar cliente</h2><label>Nombre completo<input name="fullName" required value="${escapeHtml(client.name)}" /></label><label>Correo electrónico<input name="email" type="email" value="${escapeHtml(client.email)}" /></label><label>Teléfono<input name="phone" value="${escapeHtml(client.phone)}" /></label><label>Meta principal<input name="goal" value="${escapeHtml(client.goal)}" /></label><label>${client.serviceType === 'rutinas' ? 'Rutinas esperadas por ciclo' : 'Sesiones esperadas al mes'}<input name="monthlySessionTarget" type="number" min="1" max="31" value="${client.monthlySessionTarget ?? ''}" placeholder="${client.serviceType === 'rutinas' ? 'Usa las del plan' : 'Sin meta pactada'}" /><small>${client.serviceType === 'rutinas' ? 'Cuántas rutinas debes enviarle en cada ciclo de corte. Si lo dejas vacío, se usan las rutinas por mes de su plan. Es el cupo contra el que se mide su cumplimiento.' : 'Cambiarlo aplica desde el próximo corte; el saldo del ciclo en curso no se modifica.'}</small></label><label>Quién paga<select name="billingResponsibleClientId" id="client-payer"><option value="">Paga por sí mismo</option></select><small>Plan familiar: el saldo de sesiones y los cobros van a nombre de quien paga. El progreso y la asistencia siguen siendo de cada uno.</small></label><p class="section-note">Meta contra la cual se mide el cumplimiento mensual. Déjala vacía para derivarla del paquete o de la rutina activa.</p><label>Notas privadas<textarea name="notes" rows="3">${escapeHtml(client.notes)}</textarea></label>${client.billingModel === 'monthly' ? `<label>Monto mensual de este cliente<input name="standardPrice" type="number" min="0.01" max="100000" step="0.01" value="${client.plan > 0 ? client.plan.toFixed(2) : ''}" placeholder="Sin monto propio" /><small>Precio del expediente para contratos, cotizaciones y sugerencias. No cambia las líneas del plan de facturación; para cambiar lo que se factura, usa «Cambiar monto» o «Corregir monto» en la línea.</small></label>` : ''}<label>Plan comercial<select name="planId" id="edit-client-plan"></select><small>Cambiarlo actualiza su precio, su membresía y su meta de sesiones.</small></label><label>Día de corte<input name="cutoffDay" type="number" min="1" max="31" required value="${client.cutoffDay}" /><small>El día del mes en que se le cobra la mensualidad.</small></label><label>Modalidad de pago<select name="paymentMode"><option value="anticipado"${client.paymentMode !== 'no_anticipado' ? ' selected' : ''}>Anticipado (paga por adelantado)</option><option value="no_anticipado"${client.paymentMode === 'no_anticipado' ? ' selected' : ''}>No anticipado (entrena y paga al final)</option></select><small>No anticipado: cobra sólo las sesiones impartidas a la tarifa pactada. El cliente puede entrenar aunque la factura esté pendiente.</small></label>${client.paymentMode === 'no_anticipado' ? `<label>Tarifa por sesión a crédito<input name="creditSessionPrice" type="number" min="0.01" step="0.01" value="${client.creditSessionPrice || 25}" /><small>Se usa para clientes no anticipados, como Julio. Las cancelaciones cobrables aparecen detalladas en la factura.</small></label>` : ''}<label>Estado<select name="status">${[['active', 'Activo'], ['paused', 'En pausa'], ['inactive', 'Inactivo']].map(([valor, texto]) => `<option value="${valor}"${client.statusRaw === valor ? ' selected' : ''}>${texto}</option>`).join('')}</select><small>Un cliente inactivo conserva su expediente, su historial y sus cobros, pero desaparece de la agenda y de los listados del día a día.</small></label><section class="declarative-billing"><p class="eyebrow">PLAN DE FACTURACIÓN</p><p class="section-note">La factura automática se calcula con los conceptos de este plan de facturación, no con el monto mensual del perfil.</p><div id="client-billing-subscriptions-editor"><p class="empty">Cargando conceptos a facturar…</p></div><button type="button" class="secondary wide-button" id="add-billing-subscription">Agregar concepto a facturar</button></section><button class="primary wide-button">Guardar cambios</button>
    <button type="button" class="secondary wide-button" id="borrar-expediente">Eliminar expediente</button>
    <p class="section-note">Para expedientes duplicados o creados por error. Se lleva su historial, mediciones, documentos y cobros. Si simplemente dejó de entrenar, ponlo Inactivo.</p></form>`;
  box.innerHTML = box.innerHTML.replace('<label>Meta principal', `<div class="form-row"><label>Documento de identidad<input name="idDocument" value="${escapeHtml(client.idDocument)}" /></label><label>Fecha de nacimiento<input name="birthDate" type="date" value="${escapeHtml(client.birthDate)}" /></label></div><label>Sexo<select name="sex"><option value="">Sin registrar</option>${Object.entries(sexoLabels).map(([valor, texto]) => `<option value="${valor}"${client.sex === valor ? ' selected' : ''}>${texto}</option>`).join('')}</select><small>Se usa para los rangos de grasa corporal y cintura-cadera del análisis.</small></label><label>Estatura en cm<input name="heightCm" type="number" inputmode="decimal" min="80" max="230" step="0.1" placeholder="Ej. 165" value="${client.heightCm}" /><small>Es la que se configura en la balanza InBody.</small></label><label>Frecuencia de InBody<select name="inbodyEveryWeeks">${opcionesFrecuenciaInbody(client.inbodyEveryWeeks)}</select><small>Se cuenta desde su última medición. Te avisamos en Resumen una semana antes.</small></label><label>Dirección<textarea name="address" rows="2">${escapeHtml(client.address)}</textarea></label><div class="form-row"><label>Contacto de emergencia<input name="emergencyContactName" value="${escapeHtml(client.emergencyContactName)}" /></label><label>Teléfono de emergencia<input name="emergencyContactPhone" value="${escapeHtml(client.emergencyContactPhone)}" /></label></div><label>Meta principal`);
  openModal(box);
  // Sólo pueden ser pagadores quienes no dependen de otro: encadenar dejaría el
  // saldo en un tercero imposible de rastrear.
  const planSel = document.getElementById('edit-client-plan');
  planSel.add(new Option('Sin plan asignado', ''));
  data.plans
    .filter(p => p.active || p.id === client.planId)
    .forEach(p => planSel.add(new Option(
      `${p.name} · ${money.format(p.price)}${p.billingModel === 'package' ? ` · ${p.sessionsIncluded} sesiones` : p.billingModel === 'single' ? ' por sesión' : '/mes'}${p.active ? '' : ' · inactivo'}`,
      p.id)));
  planSel.value = client.planId || '';
  if (client.serviceMode !== 'test') loadBillingSubscriptionsEditor(client);
  document.getElementById('add-billing-subscription').onclick = () => billingSubscriptionDialog(client);

  document.getElementById('borrar-expediente').onclick = async () => {
    // Doble confirmación y escribiendo el nombre: borra InBody, documentos,
    // fotos y cobros de una persona, y no hay papelera donde recuperarlo.
    const escrito = prompt(`Se eliminará el expediente de ${client.name} con todo su historial: mediciones de InBody, documentos, fotos, sesiones y cobros. No se puede deshacer.\n\nEscribe el nombre completo para confirmar:`);
    if (escrito === null) return;
    if (escrito.trim().toLowerCase() !== client.name.trim().toLowerCase()) return toast('El nombre no coincide. No se borró nada.', true);
    try {
      await api(`/api/clients/${client.id}`, { method: 'DELETE' });
      await loadData(); renderAll(); modal.close(); toast('Expediente eliminado');
    } catch (error) { toast(error.message, true); }
  };
  const pagadores = document.getElementById('client-payer');
  data.clients.filter(item => item.id !== client.id && !item.paysForMeId && item.serviceMode !== 'test')
    .forEach(item => pagadores.add(new Option(item.name, item.id)));
  if (client.paysForMeId) pagadores.value = client.paysForMeId;
  if (client.serviceMode === 'test') box.querySelectorAll('[name="planId"], [name="billingResponsibleClientId"], [name="paymentMode"], [name="creditSessionPrice"], .declarative-billing').forEach(campo => (campo.closest('label') || campo).remove());
  document.getElementById('edit-client-form').addEventListener('submit', async event => {
    event.preventDefault(); const values = new FormData(event.target);
    const planElegido = values.get('planId') || '';
    // Se llama a /plan únicamente cuando cambia el plan comercial. Guardar de
    // nuevo el expediente no debe recrear saldos ni resetear un precio propio.
    const cambiaDePlan = planElegido && planElegido !== (client.planId || '');
    const datos = Object.fromEntries(values);
    // Un mensual con precio actual 0 muestra el campo vacío. Omitirlo significa
    // "no cambiar el monto", no un valor inválido ni un intento de membresía.
    if (datos.standardPrice === '') delete datos.standardPrice;
    // El plan no va en el PATCH general: tiene su propio endpoint porque
    // cambiarlo arrastra precio, membresía, saldo de sesiones y meta de
    // cumplimiento. Aquí sólo se decide si hay que llamarlo.
    delete datos.planId;
    // El precio propio se edita por separado del plan. Si además se cambia el
    // plan, deja que /plan aplique el precio inicial del nuevo catálogo; no
    // arrastres silenciosamente el monto del plan anterior.
    if (cambiaDePlan) delete datos.standardPrice;
    try {
      event.target.classList.add('loading-state');
      await api(`/api/clients/${client.id}`, { method: 'PATCH', body: datos });
      if (cambiaDePlan) {
        await api(`/api/clients/${client.id}/plan`, { method: 'PATCH', body: {
          planId: planElegido, cutoffDay: Number(values.get('cutoffDay')) || client.cutoffDay
        } });
      }
      await loadData(); renderAll(); modal.close();
      toast(cambiaDePlan ? 'Cliente actualizado y plan cambiado' : 'Cliente actualizado');
      alGuardar?.();
    }
    catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
async function deleteResource(path, label, success) {
  if (!window.confirm(`${label}\n\nEsta acción no se puede deshacer.`)) return;
  try { await api(path, { method: 'DELETE' }); await loadData(); renderAll(); modal.close(); toast(success); }
  catch (error) { toast(error.message, true); }
}
function planEditor(plan = null) {
  const content = formFromTemplate('plan-template'); openModal(content);
  const form = document.getElementById('plan-form'); const model = document.getElementById('plan-billing-model'); const packageFields = document.getElementById('plan-package-fields');
  const serviceWrap = document.createElement('label'); serviceWrap.innerHTML = 'Servicio incluido<select name="serviceType" id="plan-service-type"><option value="presencial">Entrenamiento presencial</option><option value="virtual">Entrenamiento virtual</option><option value="rutinas">Rutinas personalizadas</option></select>';
  const routinesWrap = document.createElement('label'); routinesWrap.id = 'plan-routines-label'; routinesWrap.hidden = true; routinesWrap.innerHTML = 'Rutinas por mes<input name="routinesPerMonth" type="number" min="1" max="31" /><small>La mensualidad de rutinas no abre clases ni saldo.</small>';
  packageFields.before(serviceWrap, routinesWrap);
  const serviceType = form.elements.serviceType; const routinesPerMonth = form.elements.routinesPerMonth;
  // Las sesiones se piden en las dos modalidades: en mensualidad son las del
  // mes y alimentan el cumplimiento; en paquete son el total contratado. Sólo
  // la vigencia en días sigue siendo cosa del paquete.
  const togglePackage = () => {
    const esPaquete = model.value === 'package';
    const esSuelta = model.value === 'single';
    packageFields.hidden = !esPaquete;
    // En sesiones individuales no hay número que declarar: se cobra una cada
    // vez que ocurre. Pedirlo obligaría a inventar una cifra que después
    // mediría un cumplimiento que nadie pactó.
    const etiqueta = document.getElementById('plan-sessions-label');
    etiqueta.hidden = esSuelta;
    etiqueta.querySelector('input').required = !esSuelta;
    etiqueta.childNodes[0].nodeValue = esPaquete ? 'Sesiones incluidas' : 'Sesiones por mes';
    document.getElementById('plan-sessions-hint').textContent = esPaquete
      ? 'Total del paquete. Se reparte entre los meses de vigencia para medir el cumplimiento.'
      : 'Es la meta contra la que se mide el cumplimiento del cliente.';
    document.getElementById('plan-price-label').childNodes[0].nodeValue = esSuelta ? 'Precio por sesión (USD)' : 'Precio (USD)';
    const esRutinas = serviceType.value === 'rutinas'; routinesWrap.hidden = !esRutinas; routinesPerMonth.required = esRutinas; if (esRutinas) { etiqueta.hidden = true; etiqueta.querySelector('input').required = false; model.value = 'monthly'; packageFields.hidden = true; }
  };
  model.addEventListener('change', togglePackage);
  serviceType.addEventListener('change', togglePackage);
  if (plan) {
    document.getElementById('plan-form-title').textContent = 'Editar tarifa';
    form.elements.name.value = plan.name; form.elements.description.value = plan.description; form.elements.billingModel.value = plan.billingModel; form.elements.price.value = plan.price;
    form.elements.sessionsIncluded.value = plan.sessionsIncluded || ''; form.elements.validityDays.value = plan.validityDays || 30; form.elements.zone.value = plan.zone || ''; form.elements.specialFor.value = plan.specialFor || ''; form.elements.active.checked = plan.active;
    serviceType.value = plan.serviceType || 'presencial'; routinesPerMonth.value = plan.routinesPerMonth || '';
  }
  togglePackage();
  form.addEventListener('submit', async event => {
    event.preventDefault(); const values = new FormData(event.target); const billingModel = values.get('billingModel');
    try {
      event.target.classList.add('loading-state');
      await api(plan ? `/api/plans/${plan.id}` : '/api/plans', { method: plan ? 'PATCH' : 'POST', body: { name: values.get('name'), description: values.get('description'), billingModel, serviceType: values.get('serviceType'), routinesPerMonth: values.get('routinesPerMonth') ? Number(values.get('routinesPerMonth')) : undefined, price: Number(values.get('price')), sessionsIncluded: billingModel === 'single' || values.get('serviceType') === 'rutinas' ? undefined : Number(values.get('sessionsIncluded')), validityDays: billingModel === 'package' ? Number(values.get('validityDays')) : undefined, zone: values.get('zone'), specialFor: values.get('specialFor'), active: Boolean(values.get('active')) } });
      await loadData(); renderAll(); modal.close(); toast(plan ? 'Plan actualizado' : 'Plan creado');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
  if (plan) {
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary wide-button'; remove.textContent = 'Desactivar plan';
    remove.addEventListener('click', () => deleteResource(`/api/plans/${plan.id}`, `¿Desactivar "${plan.name}"? Ya no estará disponible para nuevos clientes.`, 'Plan desactivado'));
    form.append(remove);
    // Desactivar lo esconde de los clientes nuevos pero lo deja en la lista
    // para siempre. Un plan creado por error no tiene por qué quedarse ahí.
    const borrar = document.createElement('button'); borrar.type = 'button'; borrar.className = 'secondary wide-button'; borrar.textContent = 'Borrar definitivamente';
    borrar.addEventListener('click', async () => {
      if (!confirm(`¿Borrar "${plan.name}" para siempre?\n\nSólo se puede si ningún cliente lo tiene asignado. Esto no deja rastro.`)) return;
      try {
        await api(`/api/plans/${plan.id}/permanent`, { method: 'DELETE' });
        await loadData(); renderAll(); modal.close(); toast('Plan borrado');
      } catch (error) { toast(error.message, true); }
    });
    form.append(borrar);
  }
}
function clientPlanEditor(client, offerContract = false) {
  const box = document.createElement('div'); const availablePlans = data.plans.filter(plan => plan.active || plan.id === client.planId);
  // "Clase suelta" no necesita un plan creado: pasa al cliente a modelo suelta
  // directo (se cobra por sesión, sin bolsa ni mensualidad).
  const sueltaSel = client.billingModel === 'single' && !client.planId ? ' selected' : '';
  box.innerHTML = `<form id="client-plan-form"><p class="eyebrow">CONDICIONES COMERCIALES</p><h2>Plan y día de corte</h2><p class="form-summary">${escapeHtml(client.name)}</p><label>Plan<select name="planId" required>${availablePlans.map(plan => `<option value="${plan.id}" ${plan.id === client.planId ? 'selected' : ''}>${escapeHtml(plan.name)} · ${money.format(plan.price)}</option>`).join('')}<option value="__single__"${sueltaSel}>Clase suelta · se cobra por sesión</option></select></label><label id="ref-price-label"${sueltaSel ? '' : ' hidden'}>Precio de referencia (USD)<input name="referencePrice" type="number" min="0" step="0.01" value="${sueltaSel ? client.plan : ''}" /><small>Prellena cada cobro; lo editas al cobrar (montos variables, cobros de grupo por separado). Déjalo en 0 si siempre varía.</small></label><label>Día de corte<input name="cutoffDay" type="number" min="1" max="31" value="${client.cutoffDay}" required /><small>Para meses cortos, el recordatorio se ajusta al último día disponible.</small></label><button class="primary wide-button">Guardar condiciones</button></form>`;
  openModal(box);
  // El precio de referencia sólo aplica a clase suelta: aparece al elegirla.
  const planSelect = box.querySelector('[name="planId"]');
  const refLabel = box.querySelector('#ref-price-label');
  const toggleRef = () => { const suelta = planSelect.value === '__single__'; refLabel.hidden = !suelta; refLabel.querySelector('input').disabled = !suelta; };
  planSelect.addEventListener('change', toggleRef); toggleRef();
  document.getElementById('client-plan-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target);
    const eleccion = form.get('planId');
    const body = eleccion === '__single__'
      ? { model: 'single', cutoffDay: Number(form.get('cutoffDay')), referencePrice: Number(form.get('referencePrice')) || 0 }
      : { planId: eleccion, cutoffDay: Number(form.get('cutoffDay')) };
    try { event.target.classList.add('loading-state'); await api(`/api/clients/${client.id}/plan`, { method: 'PATCH', body }); await loadData(); renderAll(); modal.close(); toast('Plan del cliente actualizado'); if (offerContract && window.confirm('¿Generar ahora el contrato con el plan elegido?')) contractEditor(data.clients.find(item => item.id === client.id)); }
    catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
// La entrenadora genera el enlace y lo comparte; el cliente define su propia
// contraseña. Antes ella tenía que inventarla y comunicarla, y cada olvido la
// obligaba a repetir el trámite a mano.
// Texto listo para pegar en WhatsApp: el enlace (que sirve una sola vez) y, aparte, la dirección permanente del portal,
// para que el cliente siempre tenga por dónde volver aunque el enlace ya no valga.
function portalAccessMessage(client, enlace) {
  const first = String(client.name || '').trim().split(/\s+/)[0] || '';
  const site = new URL(enlace.url).origin;
  return `Hola${first ? ` ${first}` : ''} 👋 Te comparto tu acceso al portal de Eileen Lifestyle, donde verás tus rutinas, tu agenda y tus pagos.\n\n` +
    `1️⃣ Abre este enlace y crea tu contraseña (sirve una sola vez y vence en ${enlace.expiresInHours} horas):\n${enlace.url}\n\n` +
    `2️⃣ Después, entra siempre desde ${site} con tu correo (${enlace.email}) y la contraseña que creaste.\n\n` +
    `📲 Al terminar te muestro cómo dejar la app como un ícono en tu pantalla de inicio. Si algo no sale, escríbeme.`;
}
async function portalAccessLink(client) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">ACCESO AL PORTAL</p><h2>Acceso para ${escapeHtml(client.name)}</h2>
    <div id="access-link-body"><p class="empty">Generando enlace…</p></div>`;
  openModal(box);
  try {
    const enlace = await api(`/api/clients/${client.id}/access-link`, { method: 'POST' });
    const target = document.getElementById('access-link-body');
    if (!target || !modal.open) return;
    const digits = typeof quotePhoneDigits === 'function' ? quotePhoneDigits(client.phone) : String(client.phone || '').replace(/\D/g, '');
    const mensaje = portalAccessMessage(client, enlace);
    target.innerHTML = `<p class="access-for">${enlace.firstTime ? '✨ Primer acceso' : '🔑 Recuperar acceso'} · para <b>${escapeHtml(enlace.email)}</b></p>
      <p class="access-step"><b>1.</b> Revisa el mensaje (puedes cambiarlo) y envíaselo:</p>
      <textarea id="access-message" class="access-message" rows="9" aria-label="Mensaje para el cliente">${escapeHtml(mensaje)}</textarea>
      <div class="access-actions">
        <a class="primary wide-button access-whatsapp" id="access-whatsapp" target="_blank" rel="noopener" href="">Enviar por WhatsApp</a>
        <button type="button" class="secondary wide-button" id="access-copy-message">Copiar mensaje</button>
        <button type="button" class="secondary wide-button" id="access-copy-link">Copiar solo el enlace</button>
        <a class="secondary wide-button" id="access-mail" href="">Enviar por correo</a>
      </div>
      <p class="access-step"><b>2.</b> Cuando lo abra, ${escapeHtml(String(client.name).split(/\s+/)[0] || 'tu cliente')} crea su contraseña y entra directo. Le sale una guía para dejar la app como ícono en su teléfono.</p>
      <p class="section-note">El enlace vence en ${enlace.expiresInHours} horas y sirve <b>una sola vez</b>; generar otro anula el anterior. Después de usarlo, tu cliente vuelve entrando a la dirección del portal con su correo y contraseña. Tú nunca ves su contraseña. ${digits ? '' : '<br><br>Este cliente no tiene teléfono guardado: WhatsApp te dejará elegir el contacto.'}</p>`;
    const area = document.getElementById('access-message');
    const refresh = () => {
      document.getElementById('access-whatsapp').href = `https://wa.me/${digits}?text=${encodeURIComponent(area.value)}`;
      document.getElementById('access-mail').href = `mailto:${encodeURIComponent(enlace.email)}?subject=${encodeURIComponent('Tu acceso a Eileen Lifestyle')}&body=${encodeURIComponent(area.value)}`;
    };
    area.addEventListener('input', refresh); refresh();
    const copy = async (text, button, done) => {
      try { await navigator.clipboard.writeText(text); button.textContent = done; }
      catch {
        // Sin permiso de portapapeles —común en iOS fuera de un gesto directo— se selecciona para copiarlo a mano.
        if (button.id === 'access-copy-message') { area.focus(); area.select(); button.textContent = 'Selecciónalo y cópialo'; }
        else { area.focus(); const start = area.value.indexOf(enlace.url); area.setSelectionRange(start, start + enlace.url.length); button.textContent = 'Selecciónalo y cópialo'; }
      }
    };
    document.getElementById('access-copy-message').onclick = event => copy(area.value, event.target, 'Mensaje copiado ✓');
    document.getElementById('access-copy-link').onclick = event => copy(enlace.url, event.target, 'Enlace copiado ✓');
  } catch (error) {
    const target = document.getElementById('access-link-body');
    if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

function portalAccessEditor(client) {
  const box = document.createElement('div'); box.innerHTML = `<form id="portal-access-form"><p class="eyebrow">PORTAL PRIVADO</p><h2>${client.portalActive ? 'Actualizar acceso' : 'Activar acceso'}</h2><p class="form-summary">${escapeHtml(client.name)}</p><label>Correo del cliente<input name="email" type="email" required value="${escapeHtml(client.email)}" /></label><label>Contraseña inicial<input name="password" type="password" minlength="10" required autocomplete="new-password" /><small>Mínimo 10 caracteres. El cliente podrá iniciar sesión desde la misma PWA.</small></label><button class="primary wide-button">${client.portalActive ? 'Actualizar credenciales' : 'Crear acceso al portal'}</button></form>`;
  openModal(box);
  document.getElementById('portal-access-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target);
    try { event.target.classList.add('loading-state'); await api(`/api/clients/${client.id}/portal-access`, { method: 'POST', body: { email: form.get('email'), password: form.get('password') } }); await loadData(); renderAll(); modal.close(); toast('Acceso del cliente configurado'); }
    catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
async function exportCompliance(period = compliancePeriod) {
  try {
    downloadBlob(await protectedBlob(`/api/compliance/report.csv?period=${period}`, 'No fue posible generar el reporte'), `cumplimiento-${period}.csv`);
    toast('Reporte de cumplimiento exportado');
  } catch (error) { toast(error.message, true); }
}
async function notificationCenter(isPortal = false) {
  const [todos, preferences] = await Promise.all([api('/api/notifications?conLeidos=1'), api('/api/notification-preferences')]);
  const notifications = [...todos.filter(item => !item.read), ...todos.filter(item => item.read)]; const primerLeido = notifications.findIndex(item => item.read);
  const box = document.createElement('div'); box.innerHTML = `<form id="notification-form"><p class="eyebrow">RECORDATORIOS</p><h2>Notificaciones</h2><div class="notification-list">${notifications.length ? notifications.map((item, i) => `${i === primerLeido ? '<p class="notification-vistos">Ya vistos (últimos 7 días)</p>' : ''}<div class="notification-item ${item.type}${item.read ? ' leido' : ''}"><b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.body)}${item.notificationId ? ` · ${fechaHoraPanama(item.scheduledFor)}` : ''}</span>${item.type === 'travel' && !isPortal ? `<div class="notification-actions"><button type="button" class="secondary outcome-btn outcome-done outcome-solid" data-viaje-aviso="${item.travelId}" data-viaje-cliente="${item.clientId}">Preparar rutina de viaje</button></div>` : ''}${item.type === 'quote_viewed' && !isPortal ? `<div class="notification-actions"><button type="button" class="secondary outcome-btn outcome-done outcome-solid" data-quote-notice="${item.quoteId}">Ver cotización</button></div>` : ''}${item.type === 'birthday' && !isPortal ? birthdayActions(item) : ''}${['routine_prep', 'billing_gap', 'routine_unfinished'].includes(item.type) && !isPortal ? `<div class="notification-actions"><button type="button" class="secondary outcome-btn outcome-done outcome-solid" data-prep-cliente="${item.clientId}">Abrir expediente</button></div>` : ''}${item.type === 'pending' && !isPortal ? `<div class="notification-actions"><button type="button" class="secondary outcome-btn outcome-done outcome-solid" data-marcar="completed" data-sesion="${item.sessionId}">Cumplió</button><button type="button" class="secondary outcome-btn outcome-cancel" data-marcar="cancel" data-sesion="${item.sessionId}">Cancelar clase</button></div>` : ''}${item.type === 'late_credit' && !isPortal ? `<div class="notification-actions"><button type="button" class="secondary outcome-btn outcome-done outcome-solid" data-cobrar-tarde="${i}">Crear factura</button>${item.late.reason === 'facturado' ? `<button type="button" class="secondary outcome-btn" data-resolver-tarde="${i}">No cobrar</button>` : ''}</div>` : ''}</div>`).join('') : '<p class="empty">No hay recordatorios pendientes.</p>'}</div><div class="notification-settings"><label class="checkbox-line"><input name="inAppEnabled" type="checkbox" ${preferences.in_app_enabled ? 'checked' : ''} /> Mostrar dentro de la aplicación</label><label class="checkbox-line"><input name="browserEnabled" type="checkbox" ${preferences.browser_enabled ? 'checked' : ''} /> Notificaciones push en este dispositivo</label><p class="section-note">Hay que activarlas en cada teléfono o computadora por separado. En iPhone sólo funcionan con la aplicación instalada en la pantalla de inicio.</p>${preferences.browser_enabled ? '<button type="button" class="secondary wide-button" id="push-test">Enviar notificación de prueba</button>' : ''}<div class="form-row"><label>Avisar sesión con horas de anticipación<input name="sessionReminderHours" type="number" min="1" max="168" value="${preferences.session_reminder_hours}" /></label><label>Avisar pago con días de anticipación<input name="paymentReminderDays" type="number" min="0" max="30" value="${preferences.payment_reminder_days}" /></label></div></div><button class="primary wide-button">Guardar preferencias</button></form>`;
  openModal(box, true);
  // Resolver desde el propio aviso. Mandarla a buscar la sesión en la agenda
  // para marcar lo que el aviso ya le está preguntando es pedirle que haga dos
  // veces el mismo camino, y por eso se quedaban sin marcar.
  box.querySelectorAll('[data-viaje-aviso]').forEach(boton => {
    boton.onclick = async () => {
      const clienteViaje = data.clients.find(item => item.id === boton.dataset.viajeCliente);
      const viaje = (data.travel || []).find(item => item.id === boton.dataset.viajeAviso);
      if (!clienteViaje || !viaje) { toast('No se encontró el viaje', true); return; }
      modal.close(); prepararRutinaDeViaje(clienteViaje, viaje);
    };
  });
  box.querySelectorAll('[data-quote-notice]').forEach(boton => { boton.onclick = () => { modal.close(); navigate('quotes'); openQuotePreview(boton.dataset.quoteNotice); }; });
  box.querySelectorAll('[data-prep-cliente]').forEach(boton => {
    boton.onclick = () => { const cliente = data.clients.find(item => item.id === boton.dataset.prepCliente); if (!cliente) { toast('No se encontró el cliente', true); return; } modal.close(); clientDetail(cliente.id); };
  });
  box.querySelectorAll('[data-cobrar-tarde]').forEach(boton => { boton.onclick = () => { modal.close(); facturarClasesTarde(notifications[boton.dataset.cobrarTarde].late); }; });
  box.querySelectorAll('[data-resolver-tarde]').forEach(boton => {
    boton.onclick = async () => {
      const { late } = notifications[boton.dataset.resolverTarde];
      if (!window.confirm(`¿Quitar el aviso sin cobrar ${plural(late.classes, 'clase', 'clases')} de ${late.beneficiaryName} (${money.format(late.amount)})?`)) return;
      boton.disabled = true;
      try { await resolverClasesTarde(late, late.classes); boton.closest('.notification-item').remove(); toast('Aviso resuelto sin cobrar'); }
      catch (error) { toast(error.message, true); boton.disabled = false; }
    };
  });
  box.querySelectorAll('[data-marcar]').forEach(boton => {
    boton.onclick = async () => {
      const fila = boton.closest('.notification-item');
      fila.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        let resumen = 'Guardado';
        if (boton.dataset.marcar === 'cancel') {
          await api(`/api/sessions/${boton.dataset.sesion}?rescheduled=false`, { method: 'DELETE' });
        } else {
          await api(`/api/sessions/${boton.dataset.sesion}/compliance`, { method: 'PATCH', body: {
            outcome: boton.dataset.marcar, completionPercent: boton.dataset.marcar === 'completed' ? 100 : 0
          } });
          resumen = boton.dataset.marcar === 'completed' ? 'Cumplió' : 'No asistió';
        }
        await loadData(); renderAll();
        fila.remove();
        const quedan = box.querySelectorAll('.notification-item.pending').length;
        toast(`${resumen} · ${quedan ? `quedan ${quedan} por marcar` : 'no queda ninguna por marcar'}`);
      } catch (error) {
        toast(error.message, true);
        fila.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
  });
  // Verlos aquí es leerlos: dejan de contar, y siguen en la lista como «Ya vistos».
  const vistos = notifications.filter(item => item.notificationId && !item.read).map(item => item.notificationId);
  if (vistos.length) api('/api/notifications/read', { method: 'POST', body: { ids: vistos } }).then(() => { data.notifications = data.notifications.filter(item => !vistos.includes(item.notificationId)); pintarContadorAvisos(); }).catch(() => { /* siguen sin leer y se reintenta al volver a abrir */ });
  // La prueba recorre el circuito completo desde el servidor. El aviso que sale
  // al guardar lo dibuja el propio navegador y no demuestra que el push llegue.
  document.getElementById('push-test')?.addEventListener('click', async event => {
    const boton = event.currentTarget; const texto = boton.textContent;
    boton.disabled = true; boton.textContent = 'Enviando…';
    try {
      const r = await api('/api/push/test', { method: 'POST' });
      toast(`Enviada a ${r.dispositivos} dispositivo${r.dispositivos === 1 ? '' : 's'}. Debería aparecer en unos segundos.`);
    } catch (error) { toast(error.message, true); }
    boton.disabled = false; boton.textContent = texto;
  });
  document.getElementById('notification-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target); let browserEnabled = Boolean(form.get('browserEnabled'));
    try {
      let registration;
      if (browserEnabled) {
        if (!('Notification' in window)) throw new Error('Este navegador no admite notificaciones');
        if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Debes permitir las notificaciones para recibir recordatorios');
        registration = await ensurePushSubscription();
      }
      await api('/api/notification-preferences', { method: 'PATCH', body: { inAppEnabled: Boolean(form.get('inAppEnabled')), browserEnabled, sessionReminderHours: Number(form.get('sessionReminderHours')), paymentReminderDays: Number(form.get('paymentReminderDays')) } });
      modal.close(); toast(browserEnabled ? 'Recordatorios push activados' : 'Preferencias guardadas');
      if (browserEnabled && registration) await registration.showNotification('Eileen Lifestyle', { body: 'Las notificaciones quedaron activadas en este dispositivo.', icon: './icon-192.png', badge: './favicon-32.png', data: { url: window.location.href } });
    }
    catch (error) { toast(error.message, true); }
  });
}
async function googleCalendarAction() {
  const button = document.getElementById('google-calendar-connect');
  const original = button.textContent;
  try {
    button.disabled = true;
    button.textContent = 'Comprobando…';
    data.googleCalendar = await api('/api/integrations/google-calendar/status');
    renderGoogleCalendar();
    if (!data.googleCalendar.configured) throw new Error('Las credenciales OAuth de Google todavía no están disponibles en Railway');
    button.disabled = true;
    if (data.googleCalendar.connected) {
      button.textContent = 'Sincronizando…';
      const result = await api('/api/integrations/google-calendar/sync', { method: 'POST' });
      await Promise.all([refreshSessions(), refreshGoogleCalendarState()]);
      renderDashboard(); renderGoogleCalendar(); renderCalendar();
      const incoming = Number(result.updatedFromGoogle || 0);
      const outgoing = Number(result.synced || 0);
      const message = result.alreadyRunning ? 'La sincronización ya estaba en curso'
        : result.failed ? `${outgoing} enviadas; ${result.failed} requieren revisión`
          : incoming || outgoing ? `${incoming} cambio${incoming === 1 ? '' : 's'} recibido${incoming === 1 ? '' : 's'} de Google · ${outgoing} enviado${outgoing === 1 ? '' : 's'}`
            : 'Calendarios al día';
      toast(message, Boolean(result.failed));
    } else {
      button.textContent = 'Abriendo Google…';
      const result = await api('/api/integrations/google-calendar/authorize');
      window.location.assign(result.authorizationUrl);
    }
  } catch (error) {
    toast(error.message, true); button.disabled = false; button.textContent = original;
  }
}
async function synchronizeCalendarSilently() {
  if (calendarSyncRunning || document.visibilityState !== 'visible' || !authToken || currentUser?.role === 'client' || !data.googleCalendar.connected) return;
  calendarSyncRunning = true;
  try {
    const result = await api('/api/integrations/google-calendar/sync', { method: 'POST' });
    await Promise.all([refreshSessions(), refreshGoogleCalendarState()]);
    renderDashboard(); renderGoogleCalendar(); renderCalendar();
    if (Number(result.updatedFromGoogle || 0) > 0) toast(`${result.updatedFromGoogle} horario${Number(result.updatedFromGoogle) === 1 ? '' : 's'} actualizado${Number(result.updatedFromGoogle) === 1 ? '' : 's'} desde Google`);
  } catch (error) {
    console.warn('No fue posible actualizar Google Calendar en segundo plano', error);
  } finally { calendarSyncRunning = false; }
}
function stopCalendarSynchronization() {
  if (calendarSyncTimer) clearInterval(calendarSyncTimer);
  calendarSyncTimer = null; calendarSyncRunning = false;
}
function startCalendarSynchronization() {
  stopCalendarSynchronization();
  if (currentUser?.role === 'client') return;
  // El temporizador arranca aunque Google no esté conectado en este momento:
  // synchronizeCalendarSilently ya comprueba la conexión en cada vuelta. Antes
  // se salía aquí, así que si la conexión estaba caída al abrir la aplicación
  // —por ejemplo con la API de Google todavía sin habilitar— no volvía a
  // sincronizar sola hasta recargar la página.
  calendarSyncTimer = setInterval(() => void synchronizeCalendarSilently(), 75_000);
}

// Al volver a la pestaña se sincroniza en el acto. Mover un evento en Google y
// tener que esperar setenta y cinco segundos a que aparezca se siente roto,
// aunque acabe llegando. Se limita a una vez cada veinte segundos para que
// alternar entre pestañas no dispare una llamada por cada cambio de foco.
let ultimaSincronizacionVisible = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (Date.now() - ultimaSincronizacionVisible < 20_000) return;
  ultimaSincronizacionVisible = Date.now();
  void synchronizeCalendarSilently();
});
async function disconnectGoogleCalendar() {
  if (!window.confirm('Se detendrá la sincronización. Los eventos que ya existen en Google Calendar se conservarán.')) return;
  const button = document.getElementById('google-calendar-disconnect');
  try {
    button.disabled = true; button.textContent = 'Desconectando…';
    await api('/api/integrations/google-calendar/disconnect', { method: 'POST' });
    data.googleCalendar = await api('/api/integrations/google-calendar/status');
    data.sessions.forEach(session => { session.googleSynced = false; session.googleEventLink = ''; session.googleSyncError = ''; });
    stopCalendarSynchronization(); renderGoogleCalendar(); renderCalendar(); toast('Google Calendar desconectado');
  } catch (error) { toast(error.message, true); button.disabled = false; button.textContent = 'Desconectar'; }
}
function showGoogleCalendarReturn() {
  const url = new URL(window.location.href); const result = url.searchParams.get('google');
  if (!result) return;
  if (result === 'connected') toast('Google Calendar conectado y sesiones sincronizadas');
  else if (result === 'partial') toast('Google Calendar se conectó; algunas sesiones requieren otra sincronización', true);
  else if (result === 'denied') toast('La autorización de Google fue cancelada', true);
  else if (result === 'start') toast('Inicia la conexión desde Agenda → Conectar calendario', true);
  else toast('No fue posible completar la conexión con Google Calendar', true);
  url.searchParams.delete('google');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
// Horarios fijos: verlos y detenerlos. Un horario indefinido sin un sitio
// visible donde pararlo sería una trampa —seguiría llenando la agenda de
// alguien que ya no entrena—, así que esto no es opcional.
// Tres letras, no una: 'M' vale igual para martes y para miércoles, y el
// horario de Beatris se guardó sin el martes por eso mismo.
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
// Cancelar preguntando si se reprograma. No es un detalle de formulario: una
// clase movida a otro día no debe penalizar al cliente, y una que simplemente
// no se dio, sí. Antes ninguna de las dos contaba, así que cancelar salía
// gratis y quien cancelaba media agenda seguía apareciendo al 100%.
// Rutina en lugar de la clase (J-102). Se pide la propuesta a la IA (que solo puede elegir ejercicios del catálogo y ya sabe lesiones y rutinas recientes del cliente),
// se abre el editor de rutinas con el borrador para que Eileen lo revise, y al guardarla se liga a la clase. El cliente la verá en el portal con la demostración en video de
// cada ejercicio del catálogo y un cronómetro; al cumplirla, su clase pasa a realizada.
// Guía corta de cómo se comportan las cancelaciones (J-106). Es texto fijo: refleja lo que hace el servidor al cancelar, no lo decide.
function guiaDeCancelaciones() {
  const caja = document.createElement('div');
  caja.className = 'guia-cancelaciones';
  caja.innerHTML = `<p class="eyebrow">AGENDA</p><h2>Cómo funcionan las cancelaciones</h2>
    <p class="section-note">Se cancela desde la clase: ábrela en la agenda y toca el botón rojo <b>Cancelar</b>.</p>
    <h3>Cancela el cliente <small>todo es opcional</small></h3>
    <ul>
      <li><b>Se reprogramará a otro día.</b> No afecta su cumplimiento; suma a sus reprogramaciones del mes. La clase nueva cuenta cuando se dé.</li>
      <li><b>Proponer rutina.</b> La clase no se cancela. Si la cumple <u>ese mismo día</u>, cuenta como clase dada. Si no, pasado el día la clase se da por perdida.</li>
      <li><b>Cancelar sin reprogramar ni rutina.</b> Cuenta como incumplida y <b>la clase se da por perdida</b> en su ciclo.</li>
      <li><b>A crédito:</b> cuando la cancelas tú en la agenda, decides si se cobra o no; en ambos casos cuenta como incumplida. Una clase que se cancela sola (por viaje o por una rutina no cumplida) <b>queda como cobrable</b> al precio por clase de su expediente. Se cobra en la factura de su ciclo, que sale el día de corte desde las 21:00; si esa factura ya había salido, te llega el aviso <b>Sin cobrar</b> y tú decides. Para no cobrarla, ábrela y usa <b>Editar cancelación</b> antes de que salga la factura.</li>
      <li><b>A crédito y rutina cumplida:</b> la rutina que cumple en lugar de la clase —por cancelación suya, tuya o por viaje— <b>se cobra como clase dada</b>.</li>
    </ul>
    <h3>Cancelas tú</h3>
    <ul>
      <li><b>Marcar para reprogramar.</b> No toca su cumplimiento; la clase nueva cuenta cuando se dé.</li>
      <li><b>Proponer rutina.</b> La clase no se cancela. Si la cumple ese día, cuenta como clase dada. Si no, queda pendiente y no pierde nada: tú decides.</li>
      <li><b>Cancelar sin reprogramar ni rutina.</b> No le cuesta una clase ni dinero y no afecta su cumplimiento. Puedes reponerla después.</li>
    </ul>
    <h3>Cliente de viaje <small>marcado en su expediente</small></h3>
    <ul>
      <li>Viajar <b>no pausa su plan ni su cobro</b>. Sus clases de esos días salen en azul con ✈.</li>
      <li>Para que cada clase cuente, debe <b>terminar su rutina el día de esa clase</b>, desde su portal o por el enlace que le enviaste. Si la termina, la clase cuenta como dada.</li>
      <li>Si no hay acción —no se le envió rutina, no quiso recibirla o no la confirmó—, esa clase <b>se cancela sola al terminar el día</b>: cancelación del cliente (cuenta como incumplida y la clase se da por perdida; a crédito, queda como cobrable).</li>
      <li>La cancelación queda <b>justificada con el viaje</b>: se ve en la clase y en el expediente (Viajes). Un viaje que justificó cancelaciones no se puede quitar, se conserva como registro.</li>
      <li>Solo se cancelan clases de días desde que registraste el viaje; no las anteriores.</li>
    </ul>
    <h3>Siempre</h3>
    <ul>
      <li>La rutina propuesta <b>solo vale el día de la clase</b> (hora de Panamá).</li>
      <li>Las clases se cuentan del calendario en su ciclo: una perdida es una clase que no se dio, no dinero. No hay descuentos en dólares por cancelar.</li>
      <li><b>Eliminar</b> no es cancelar: borra una clase agendada por error sin contar como incumplida.</li>
      <li>Una clase cuya hora ya pasó y sigue sin resolverse aparece en <b>Falta marcar</b> (campana).</li>
    </ul>`;
  openModal(caja, true);
}
// "Proponer rutina" directo desde la clase (J-110), sin pasar por Cancelar. En un día de viaje va directo a la rutina de viaje; si no, se pregunta por qué se propone, que es lo que
// decide qué pasa si el cliente no la cumple.
function proponerRutinaDesdeAgenda(sesion) {
  if (!sesion) return;
  const cliente = data.clients.find(item => item.id === sesion.clientId);
  if (!cliente) return;
  const viaje = viajeDelCliente(sesion.clientId, sesion.date);
  if (viaje && sesion.status === 'scheduled') { prepararRutinaDeViaje(cliente, viaje); return; }
  const esCredito = cliente.paymentMode === 'no_anticipado';
  const caja = document.createElement('div');
  caja.innerHTML = `<p class="eyebrow">AGENDA</p><h2>Proponer rutina</h2>
    <p class="form-summary"><b>${escapeHtml(sesion.client)}</b><br>${sesion.date} · ${sesion.time} · ${sesion.durationMinutes} min</p>
    <p style="color:#6f7b75">¿Por qué le propones una rutina en lugar de la clase?</p>
    <button class="secondary wide-button" id="propuesta-eileen">No puedo atender la clase</button>
    <p class="section-note">La clase NO se cancela. Si el cliente cumple la rutina ese día, cuenta como su clase; si no, no pierde nada y tú decides cómo cerrarla.</p>
    <button class="secondary wide-button" id="propuesta-cliente">El cliente no puede venir</button>
    <p class="section-note">Si cumple la rutina ese día, cuenta como su clase; si no, la clase se cancela sola (cancelación del cliente${esCredito ? '' : ': la clase se da por perdida'}).</p>
    ${esCredito ? `<p class="aviso-reprogramar">Como entrena a crédito, si cumple la rutina <b>se cobra como clase dada (${money.format(Number(cliente.creditSessionPrice || 25))})</b>.</p>` : ''}`;
  openModal(caja, true);
  caja.querySelector('#propuesta-eileen').onclick = () => ofrecerRutinaEnLugarDeClase(sesion, 'trainer');
  caja.querySelector('#propuesta-cliente').onclick = () => ofrecerRutinaEnLugarDeClase(sesion, 'client');
}

// ── Bloques o circuitos (J-113) ────────────────────────────────────────────────────────────────
// Cada ejercicio puede llevar `block` (1, 2, 3…) y `rounds` (rondas del bloque, iguales para todo el bloque). En un bloque se hacen sus ejercicios seguidos y se repite el bloque `rounds` veces,
// así que `sets` = `rounds`. Sin `block`, el ejercicio va suelto con sus series. Al editar, agregar o quitar uno no mueve los demás: sólo se compactan los números de bloque y se conserva el orden que dejó Eileen.
function normalizarBloques(lista) {
  const numeros = new Map(); const rondas = new Map();
  if (!lista.some(item => Number(item.block) > 0)) { lista.forEach(item => { delete item.block; delete item.rounds; }); return; }
  for (const item of lista) {
    const original = Number(item.block) || 0;
    if (!original) { delete item.block; delete item.rounds; continue; }
    if (!numeros.has(original)) numeros.set(original, numeros.size + 1);
    const nuevo = numeros.get(original);
    if (!rondas.has(nuevo)) rondas.set(nuevo, Number(item.rounds) || 3);
    item.block = nuevo; item.rounds = rondas.get(nuevo); item.sets = item.rounds;
  }
}
const textoRondas = rondas => `${rondas} ${Number(rondas) === 1 ? 'ronda' : 'rondas'}`;

// Un ejercicio admite que se le fije un peso si el catálogo lo marca "Lleva peso" o si usa máquina o peso libre (una plancha o la caminadora no lo piden).
const admitePeso = ejercicio => Boolean(ejercicio) && Boolean(ejercicio.usesWeight
  || (ejercicio.freeWeight && !/^no aplica/i.test(ejercicio.freeWeight))
  || (ejercicio.machine && !/^no aplica/i.test(ejercicio.machine)));

// ── Especificación breve de la rutina (J-111) ──────────────────────────────────────────────────
// Eileen sabe con qué cuenta el cliente, así que antes de generar con IA escribe UNA línea: "rutina de 45 min de espalda, tríceps y pierna; tiene mancuernas y bandas". La IA la toma como
// autoridad (duración, grupos y equipo). Es opcional: vacía, se genera una rutina general.
const campoEspecificacion = (ejemplo = 'Ej. Rutina de 45 min: espalda, tríceps y pierna. Tiene disponible: mancuernas y bandas') =>
  `<label>Especificación breve <small>(opcional)</small><textarea name="especificacion" rows="3" maxlength="300" placeholder="${escapeHtml(ejemplo)}"></textarea></label>
   <p class="section-note">En una línea: la duración, qué trabajar y con qué cuenta el cliente. Si lo dejas vacío, se genera una rutina general.</p>`;
const textoEspecificacion = formulario => String(new FormData(formulario).get('especificacion') || '').trim();
const descripcionConEspecificacion = (base, texto) => (texto ? `${base} Indicación de la entrenadora, que manda sobre lo demás: ${texto}` : base).slice(0, 600);

// Primer nombre para los textos («Rutina para Ana»); sin nombre, un genérico en vez de romperse.
function primerNombre(nombre, porDefecto = 'el cliente') { return String(nombre || '').trim().split(/\s+/)[0] || porDefecto; }

// Flujo único para generar una rutina con IA desde la agenda (clase cancelada) o un viaje:
// pide la especificación breve, genera, abre el editor y, si falla, deja reintentar o armarla a mano.
// `prefijo` nombra los formularios (#<prefijo>-especificaciones, #<prefijo>-sin-ia…).
function lanzarRutinaConIA({ prefijo, resumen, ejemplo, generando, pedido, alEditor, manual }) {
  const caja = document.createElement('div');
  openModal(caja, true);
  const pedirEspecificacion = () => {
    caja.innerHTML = `${resumen}<form id="${prefijo}-especificaciones">${campoEspecificacion(ejemplo)}
      <button class="primary wide-button">Generar con IA</button><button type="button" class="secondary wide-button" id="${prefijo}-sin-ia">Armarla yo, sin IA</button></form>`;
    caja.querySelector(`#${prefijo}-sin-ia`).onclick = manual;
    caja.querySelector(`#${prefijo}-especificaciones`).addEventListener('submit', evento => { evento.preventDefault(); generar(textoEspecificacion(evento.target)); });
  };
  const generar = async texto => {
    caja.innerHTML = `${resumen}<p class="section-note" role="status">${generando}</p>`;
    try {
      alEditor(await api('/api/routines/suggest', { method: 'POST', body: pedido(texto) }));
    } catch (error) {
      caja.innerHTML = `${resumen}<p class="conflict-warn">${escapeHtml(error.message)}</p>
        <button class="primary wide-button" id="${prefijo}-reintentar">Cambiar la especificación y reintentar</button>
        <button class="secondary wide-button" id="${prefijo}-manual">Armarla yo, sin IA</button>`;
      caja.querySelector(`#${prefijo}-reintentar`).onclick = pedirEspecificacion;
      caja.querySelector(`#${prefijo}-manual`).onclick = manual;
    }
  };
  pedirEspecificacion();
}

function ofrecerRutinaEnLugarDeClase(sesion, origen = 'trainer') {
  const cliente = data.clients.find(item => item.id === sesion.clientId);
  const nombre = primerNombre(cliente?.name);
  const alEditor = propuesta => { modal.close(); newRoutine(null, false, { ...propuesta, clientId: sesion.clientId, ofertaSesionId: sesion.id, ofertaCliente: sesion.client, ofertaOrigen: origen, ofertaDuracion: sesion.durationMinutes }); };
  lanzarRutinaConIA({
    prefijo: 'oferta',
    resumen: `<p class="eyebrow">AGENDA</p><h2>Proponer rutina</h2><p class="form-summary"><b>${escapeHtml(sesion.client)}</b><br>${sesion.date} · ${sesion.time} · ${sesion.durationMinutes} min</p>`,
    generando: 'Generando la rutina con tu catálogo de ejercicios… puede tardar unos segundos.',
    pedido: texto => ({
      description: descripcionConEspecificacion(`Rutina para que ${nombre} la haga por su cuenta en lugar de su clase de ${sesion.durationMinutes} min, con lo que tenga a mano.`, texto),
      clientId: sesion.clientId, forClient: true, durationMinutes: sesion.durationMinutes
    }),
    alEditor,
    manual: () => alEditor({ title: `Rutina para ${nombre}`, description: '', sessionsPerWeek: 1, exercises: [], rationale: '', avoided: [], descartados: [] })
  });
}

function cancelSessionDialog(sesion) {
  if (!sesion) return;
  const cliente = data.clients.find(c => c.id === sesion.clientId);
  const box = document.createElement('div');

  // Dos preguntas y no cuatro botones: quién cancela y qué se hace. La
  // primera decide a quién se le apunta la falta —hasta ahora una clase que
  // cancelaba la entrenadora le bajaba el cumplimiento al cliente— y sólo
  // entonces tiene sentido la segunda.
  const cabecera = `<p class="eyebrow">AGENDA</p><h2>Cancelar sesión</h2>
    <p class="form-summary"><b>${escapeHtml(sesion.client)}</b><br>${sesion.date} · ${sesion.time}</p>`;

  const esCredito = cliente?.paymentMode === 'no_anticipado';
  const tarifaCredito = Number(cliente?.creditSessionPrice || 25);

  const preguntarQuien = () => {
    const historial = cliente && (cliente.reprogramaciones || cliente.canceladas)
      ? `<p class="conflict-warn">Este mes lleva ${[
          cliente.reprogramaciones ? `<b>${cliente.reprogramaciones}</b> reprogramación${cliente.reprogramaciones === 1 ? '' : 'es'} pedida${cliente.reprogramaciones === 1 ? '' : 's'}` : null,
          cliente.canceladas ? `<b>${cliente.canceladas}</b> perdida${cliente.canceladas === 1 ? '' : 's'}` : null
        ].filter(Boolean).join(' y ')}.</p>` : '';
    box.innerHTML = `${cabecera}${historial}
      <p style="color:#6f7b75">¿Quién cancela?</p>
      <button class="secondary wide-button" id="cancela-cliente">La cancela el cliente</button>
      <p class="section-note">Cuenta en su historial del mes y puede afectar su cumplimiento.</p>
      <button class="secondary wide-button" id="cancela-entrenadora">La cancelo yo</button>
      <p class="section-note">No toca su cumplimiento ni su contador, y no le cuesta una clase ni dinero: se reprograma o se cancela sin más.</p>
      <p class="section-note">Si la agendaste por error, cierra esto y usa <b>Eliminar</b>: desaparece sin contar como incumplida.</p>
      <button type="button" class="text-button" id="guia-cancelaciones">ⓘ Cómo funcionan las cancelaciones</button>`;
    box.querySelector('#guia-cancelaciones').onclick = guiaDeCancelaciones;
    box.querySelector('#cancela-cliente').onclick = preguntarDestinoCliente;
    box.querySelector('#cancela-entrenadora').onclick = preguntarCompensacion;
  };

  // Al cancelar (quien sea) aparece el aviso "Proponer rutina": un clic genera la rutina con IA y el catálogo (J-105). Cancela el cliente: todo es opcional (reprogramar, rutina o nada),
  // y lo único seguro es que, sin reprogramación ni rutina, la clase se da por perdida. Cancela Eileen: se recuerda que también puede reprogramar.
  const avisoRutina = texto => `<div class="aviso-rutina"><b>💡 Proponer rutina</b><span>${texto}</span><button class="primary wide-button" id="proponer-rutina">Proponer rutina</button></div>`;

  const preguntarDestinoCliente = () => {
    const puedeRutina = sesion.status === 'scheduled';
    box.innerHTML = `${cabecera}
      <p style="color:#6f7b75">La cancela el cliente. <b>Todo es opcional</b>:</p>
      ${puedeRutina ? avisoRutina(`Para que no pierda la clase, puedes proponerle una rutina que haga por su cuenta. Solo vale el día de la clase: si la cumple, cuenta como su clase.${esCredito ? ' <b>Como entrena a crédito, si la cumple se cobra como clase dada ('+money.format(tarifaCredito)+').</b>' : ''}`) : ''}
      <button class="secondary wide-button" id="cancelar-reprogramada">Se reprogramará a otro día</button>
      <p class="section-note">No afecta el cumplimiento: contará la sesión nueva. Suma a sus reprogramaciones del mes.</p>
      ${!esCredito ? `<button class="secondary wide-button" id="cancelar-perdida">Cancelar sin reprogramar ni rutina</button>
      <p class="section-note"><b>La clase se da por perdida</b> en su ciclo. Cuenta como incumplida y baja su porcentaje.</p>` : ''}
      ${esCredito ? `<p style="color:#6f7b75">Como entrena a crédito, Eileen decide si esta cancelación se cobra.</p>
        <button class="secondary wide-button" id="cancelar-cobrada">Cancelar y cobrar ${money.format(tarifaCredito)}</button>
        <p class="section-note">Aparecerá como "Cancelación cobrada" en la factura y en tu portal.</p>
        <button class="secondary wide-button" id="cancelar-sin-cobro">Cancelar sin cobro</button>
        <p class="section-note">Se registra en asistencia, pero no genera cargo.</p>` : ''}
      ${puedeRutina ? `<p class="section-note">Si no la reprograma ni cumple la rutina, la clase se da por perdida.</p>` : ''}`;
    box.querySelector('#cancelar-reprogramada').onclick = () => cancelar({ reprogramada: true, quien: 'client' });
    box.querySelector('#proponer-rutina')?.addEventListener('click', () => ofrecerRutinaEnLugarDeClase(sesion, 'client'));
    const cancelarPerdida = box.querySelector('#cancelar-perdida');
    if (cancelarPerdida) cancelarPerdida.onclick = () => cancelar({ reprogramada: false, quien: 'client' });
    if (esCredito) {
      box.querySelector('#cancelar-cobrada').onclick = () => cancelar({ reprogramada: false, quien: 'client', creditCharge: true });
      box.querySelector('#cancelar-sin-cobro').onclick = () => cancelar({ reprogramada: false, quien: 'client', creditCharge: false });
    }
  };

  const preguntarCompensacion = () => {
    const puedeRutina = sesion.status === 'scheduled';
    box.innerHTML = `${cabecera}
      <p style="color:#6f7b75">La cancelas tú. ¿Qué hacemos?</p>
      ${puedeRutina ? avisoRutina(`Si no puedes atenderla, propónle una rutina para que entrene por su cuenta. Solo vale el día de la clase; si no la cumple, no pierde nada y tú decides cómo cerrarla.${esCredito ? ' <b>Como entrena a crédito, si la cumple se cobra como clase dada ('+money.format(tarifaCredito)+').</b>' : ''}`) : ''}
      <p class="aviso-reprogramar"><b>Recuerda:</b> también puedes <b>reprogramar</b> la clase.</p>
      <button class="secondary wide-button" id="compensar-reprogramar">Marcar para reprogramar</button>
      <p class="section-note">La nueva sesión cuenta en el ciclo que corresponda a su fecha.</p>
      <button class="secondary wide-button" id="compensar-nada">Cancelar sin reprogramar ni rutina</button>
      <p class="section-note">Se cancela sin más. No le cuesta una clase ni toca su cumplimiento; puedes reponerla después.</p>`;
    box.querySelector('#proponer-rutina')?.addEventListener('click', () => ofrecerRutinaEnLugarDeClase(sesion, 'trainer'));
    box.querySelector('#compensar-reprogramar').onclick = () => cancelar({ reprogramada: true, quien: 'trainer', compensa: 'none' });
    box.querySelector('#compensar-nada').onclick = () => cancelar({ reprogramada: false, quien: 'trainer', compensa: 'none' });
  };

  const cancelar = async ({ reprogramada, quien, compensa, creditCharge = false }) => {
    const resumen = quien === 'trainer'
      ? `Cancelar la clase de ${sesion.client}\n${compensa === 'none' ? 'Sin reposición ni descuento' : 'Queda una clase por reponer'}`
      : `Cancelar la clase de ${sesion.client}\n${reprogramada ? 'Se reprogramará' : creditCharge ? `No se reprograma: se cobrará ${money.format(tarifaCredito)}` : 'No se reprograma: sin cobro adicional'}`;
    if (!confirmarGuardado(resumen)) return;
    try {
      const partes = [`rescheduled=${reprogramada}`, `by=${quien}`];
      if (compensa) partes.push(`resolution=${compensa}`);
      if (creditCharge) partes.push('creditCharge=true');
      const r = await api(`/api/sessions/${sesion.id}?${partes.join('&')}`, { method: 'DELETE' });
      await loadData(); renderAll(); modal.close();
      toast(r.compensacion ? `Cancelada · ${r.compensacion.detalle}` : (reprogramada ? 'Cancelada para reprogramar' : 'Cancelada · cuenta como incumplida'));
    } catch (error) { toast(error.message, true); }
  };

  preguntarQuien();
  openModal(box, true);
}

function editCancellationDialog(sesion) {
  const box = document.createElement('div');
  const cliente = data.clients.find(c => c.id === sesion.clientId);
  const esCredito = cliente?.paymentMode === 'no_anticipado';
  const tarifaCredito = Number(cliente?.creditSessionPrice || 25);
  const by = sesion.cancelledBy || 'client';
  const res = esCredito ? 'none' : (sesion.cancellationResolution || (sesion.cancellationKind === 'rescheduled' ? 'none' : by === 'client' ? 'debit' : 'none'));
  const resolution = res === 'makeup' ? 'none' : res;
  box.innerHTML = `<form id="edit-cancellation-form"><p class="eyebrow">AGENDA</p><h2>Editar cancelación</h2><p class="form-summary"><b>${escapeHtml(sesion.client)}</b><br>${sesion.date} · ${sesion.time}</p><label>Quién canceló<select name="by"><option value="client" ${by === 'client' ? 'selected' : ''}>El cliente</option><option value="trainer" ${by === 'trainer' ? 'selected' : ''}>La entrenadora</option></select></label><label>¿Se reprogramó?<select name="rescheduled"><option value="false" ${sesion.cancellationKind !== 'rescheduled' ? 'selected' : ''}>No, perdió la clase</option><option value="true" ${sesion.cancellationKind === 'rescheduled' ? 'selected' : ''}>Sí, se reprogramará</option></select></label>${esCredito ? `<label class="completion-check"><input type="checkbox" name="creditCharge" ${sesion.creditCharge ? 'checked' : ''} /> <span>Cobrar cancelación (${money.format(tarifaCredito)})</span></label><p class="section-note">Sólo aplica si la canceló el cliente y no se reprograma. Se mostrará en la factura y el portal.</p>` : `<label>Resolución<select name="resolution"><option value="debit" ${resolution === 'debit' ? 'selected' : ''}>Se perdió la clase</option><option value="none" ${resolution === 'none' ? 'selected' : ''}>Sin reposición ni descuento</option>${resolution === 'discount' ? '<option value="discount" selected>Crédito para próximo cobro (anterior; ya no se ofrece)</option>' : ''}</select></label>`}<p class="section-note">La sesión nueva, si se reprograma, cuenta en el ciclo que corresponda a su fecha.</p><button class="primary wide-button">Guardar cambios</button></form>`;
  openModal(box, true);
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button'); button.disabled = true;
    try { await api(`/api/sessions/${sesion.id}/cancellation`, { method: 'PATCH', body: { cancelledBy: form.elements.by.value, rescheduled: form.elements.rescheduled.value === 'true', resolution: form.elements.resolution?.value || 'none', creditCharge: Boolean(form.elements.creditCharge?.checked) } }); await loadData(); renderAll(); modal.close(); toast('Cancelación actualizada'); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
}

// Editar el horario en vez de tirarlo abajo. Añadir un día olvidado obligaba a
// detener el horario entero y crear otro, con lo que se perdían las sesiones ya
// puestas —y quedaban dos reglas para la misma persona si no se acordaba de
// detener la vieja—.
function editarHorarioFijo(regla, alGuardar) {
  if (!regla) return;
  const marcados = (regla.weekdays || []).map(Number);
  const box = document.createElement('div');
  box.innerHTML = `
    <form id="editar-horario-form">
      <p class="eyebrow">HORARIO FIJO</p>
      <h2>Editar horario</h2>
      <p class="form-summary">${escapeHtml(regla.full_name)}</p>
      <fieldset class="repetir-semanal"><legend>Días</legend>
        <div class="dias-semana" id="editar-dias">
          ${[[1, 'lun'], [2, 'mar'], [3, 'mié'], [4, 'jue'], [5, 'vie'], [6, 'sáb'], [0, 'dom']]
            .map(([valor, texto]) => `<label><input type="checkbox" value="${valor}" ${marcados.includes(valor) ? 'checked' : ''} /><span>${texto}</span></label>`).join('')}
        </div>
      </fieldset>
      <div class="form-row">
        <label>Hora<input name="timeOfDay" type="time" required value="${String(regla.time_of_day).slice(0, 5)}" /></label>
        <label>Duración<select name="durationMinutes">${[30, 45, 60, 75, 90, 120].map(m => `<option value="${m}" ${Number(regla.duration_minutes) === m ? 'selected' : ''}>${m} minutos</option>`).join('')}</select></label>
      </div>
      <label>Modalidad<select name="mode">${['Presencial', 'Virtual', 'Exterior'].map(m => `<option ${m === regla.mode ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <p class="section-note">Este horario es indefinido: seguirá generando clases hasta que Eileen lo detenga o marque al cliente como inactivo.</p>
      <p class="commercial-note">Los días que quites retiran sus clases futuras que nadie haya tocado. Las ya marcadas o movidas se quedan. Todos los días marcados comparten esta hora: para otra hora en otro día, quita ese día aquí y agrégalo como un horario aparte (+ Agregar horario fijo).</p>
      <button class="primary wide-button">Guardar horario</button>
    </form>`;
  openModal(box);
  document.getElementById('editar-horario-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const dias = [...document.querySelectorAll('#editar-dias input:checked')].map(c => Number(c.value));
    if (!dias.length) { toast('Marca al menos un día', true); return; }
    const nombres = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
    if (!confirmarGuardado(`${regla.full_name}\nLos ${dias.sort().map(d => nombres[d]).join(', ')} a las ${form.get('timeOfDay')}`)) return;
    try {
      event.target.classList.add('loading-state');
      const r = await api(`/api/session-recurrences/${regla.id}`, { method: 'PATCH', body: {
        weekdays: dias, timeOfDay: form.get('timeOfDay'), durationMinutes: Number(form.get('durationMinutes')),
        mode: form.get('mode')
      } });
      await loadData(); renderAll(); modal.close();
      recurrenceManager();
      toast(`Horario guardado · ${r.creadas} agendada${r.creadas === 1 ? '' : 's'}${r.retiradas ? ` · ${r.retiradas} retirada${r.retiradas === 1 ? '' : 's'}` : ''}`);
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

// Mi horario de trabajo, por turnos.
//
// Antes se deducía de la agenda —de la clase más temprana a la más tardía— y
// eso no sabe de cortes: quien entrena de 5 a 11 y de 4 a 8 tenía toda la
// tarde muerta ofrecida como hueco libre. Aquí se dice en claro, y cada día
// puede tener los turnos que haga falta.
const DIAS_SEMANA = [[1, 'Lunes'], [2, 'Martes'], [3, 'Miércoles'], [4, 'Jueves'], [5, 'Viernes'], [6, 'Sábado'], [0, 'Domingo']];

async function workingHoursEditor() {
  let tramos;
  try { tramos = (await api('/api/working-hours')).tramos; }
  catch (error) { toast(error.message, true); return; }

  const box = document.createElement('div');
  const pintar = () => {
    box.innerHTML = `
      <p class="eyebrow">AGENDA</p>
      <h2>Mi horario de trabajo</h2>
      <p style="color:#6f7b75;margin-top:-12px">Marca en qué franjas atiendes. Un día puede tener varios turnos: mañana y tarde, con el corte del mediodía en medio. Un día sin turnos es un día libre.</p>
      ${tramos.length ? '' : '<p class="conflict-warn">Todavía no lo has configurado. Mientras tanto, los huecos libres se deducen de tu propia agenda, de tu clase más temprana a la más tardía, y no saben de cortes.</p>'}
      ${DIAS_SEMANA.map(([valor, nombre]) => {
        const suyos = tramos.filter(t => Number(t.weekday) === valor);
        return `
          <div class="turnos-dia">
            <div class="turnos-cabecera"><b>${nombre}</b><button type="button" class="secondary" data-anadir="${valor}">+ Turno</button></div>
            ${suyos.length ? suyos.map((t, indice) => `
              <div class="turno-fila">
                <input type="time" value="${t.starts_at}" data-campo="starts_at" data-dia="${valor}" data-indice="${indice}" />
                <span>a</span>
                <input type="time" value="${t.ends_at}" data-campo="ends_at" data-dia="${valor}" data-indice="${indice}" />
                <button type="button" class="secondary" data-quitar="${valor}" data-indice="${indice}">Quitar</button>
              </div>`).join('') : '<p class="section-note">Día libre.</p>'}
          </div>`;
      }).join('')}
      <button type="button" class="primary wide-button" id="guardar-horario">Guardar horario</button>`;

    box.querySelectorAll('[data-anadir]').forEach(boton => {
      boton.onclick = () => {
        const dia = Number(boton.dataset.anadir);
        const suyos = tramos.filter(t => Number(t.weekday) === dia);
        // El segundo turno se propone por la tarde: es el caso para el que
        // existe esto, y así no hay que teclear las cuatro horas.
        tramos.push(suyos.length
          ? { weekday: dia, starts_at: '16:00', ends_at: '20:00' }
          : { weekday: dia, starts_at: '05:00', ends_at: '11:00' });
        pintar();
      };
    });
    box.querySelectorAll('[data-quitar]').forEach(boton => {
      boton.onclick = () => {
        const dia = Number(boton.dataset.quitar);
        const suyos = tramos.filter(t => Number(t.weekday) === dia);
        const fuera = suyos[Number(boton.dataset.indice)];
        tramos = tramos.filter(t => t !== fuera);
        pintar();
      };
    });
    box.querySelectorAll('[data-campo]').forEach(campo => {
      campo.onchange = () => {
        const dia = Number(campo.dataset.dia);
        const suyos = tramos.filter(t => Number(t.weekday) === dia);
        suyos[Number(campo.dataset.indice)][campo.dataset.campo] = campo.value;
      };
    });
    // Dentro de box y no del documento: la primera pintada ocurre antes de
    // que el modal esté insertado, y getElementById devolvería null.
    box.querySelector('#guardar-horario').onclick = async () => {
      const cuerpo = { tramos: tramos.map(t => ({ weekday: Number(t.weekday), startsAt: t.starts_at, endsAt: t.ends_at })) };
      const resumen = DIAS_SEMANA.map(([valor, nombre]) => {
        const suyos = cuerpo.tramos.filter(t => t.weekday === valor);
        return suyos.length ? `${nombre}: ${suyos.map(t => `${t.startsAt}–${t.endsAt}`).join(' y ')}` : `${nombre}: libre`;
      }).join('\n');
      if (!confirmarGuardado(resumen)) return;
      try {
        tramos = (await api('/api/working-hours', { method: 'PUT', body: cuerpo })).tramos;
        pintar();
        toast('Horario guardado');
      } catch (error) { toast(error.message, true); }
    };
  };
  pintar();
  openModal(box, true);
}

// Alta de un horario fijo desde el administrador (antes solo se creaba escondido en "Agendar sesión"). Un cliente puede tener varios, uno por cada hora distinta.
function nuevoHorarioFijo() {
  const clientes = data.clients.filter(client => client.statusRaw === 'active').slice().sort((p, q) => p.name.localeCompare(q.name, 'es'));
  const box = document.createElement('div');
  box.innerHTML = `
    <form id="nuevo-horario-form">
      <p class="eyebrow">HORARIO FIJO</p>
      <h2>Agregar horario fijo</h2>
      <label>Cliente<select name="clientId" required><option value="">Elige al cliente</option>${clientes.map(client => `<option value="${client.id}">${escapeHtml(client.name)}</option>`).join('')}</select></label>
      <fieldset class="repetir-semanal"><legend>Días</legend>
        <div class="dias-semana" id="nuevo-dias">
          ${[[1, 'lun'], [2, 'mar'], [3, 'mié'], [4, 'jue'], [5, 'vie'], [6, 'sáb'], [0, 'dom']].map(([valor, texto]) => `<label><input type="checkbox" value="${valor}" /><span>${texto}</span></label>`).join('')}
        </div>
      </fieldset>
      <div class="form-row">
        <label>Hora<input name="timeOfDay" type="time" required /></label>
        <label>Duración<select name="durationMinutes">${[30, 45, 60, 75, 90, 120].map(m => `<option value="${m}" ${m === 60 ? 'selected' : ''}>${m} minutos</option>`).join('')}</select></label>
      </div>
      <label>Modalidad<select name="mode">${['Presencial', 'Virtual', 'Exterior'].map(m => `<option>${m}</option>`).join('')}</select></label>
      <p class="section-note">Este horario no tiene fecha de finalización: seguirá generando clases hasta que Eileen lo detenga o marque al cliente como inactivo.</p>
      <p class="commercial-note">Los días marcados comparten la hora. Si el mismo cliente entrena a otra hora otro día, agrega otro horario fijo para esa hora.</p>
      <button class="primary wide-button">Guardar horario</button>
    </form>`;
  openModal(box);
  document.getElementById('nuevo-horario-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const dias = [...document.querySelectorAll('#nuevo-dias input:checked')].map(c => Number(c.value));
    if (!dias.length) { toast('Marca al menos un día', true); return; }
    const nombres = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
    const cliente = clientes.find(client => client.id === form.get('clientId'));
    if (!confirmarGuardado(`${cliente?.name || ''}\nLos ${dias.sort().map(d => nombres[d]).join(', ')} a las ${form.get('timeOfDay')}`)) return;
    try {
      event.target.classList.add('loading-state');
      const r = await api('/api/session-recurrences', { method: 'POST', body: {
        clientId: form.get('clientId'), weekdays: dias, timeOfDay: form.get('timeOfDay'), durationMinutes: Number(form.get('durationMinutes')),
        mode: form.get('mode')
      } });
      await loadData(); renderAll(); modal.close();
      recurrenceManager();
      toast(`Horario fijo guardado · ${r.creadas} sesion${r.creadas === 1 ? '' : 'es'} agendada${r.creadas === 1 ? '' : 's'}`);
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

async function recurrenceManager() {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">AGENDA</p><h2>Horarios fijos</h2>
    <p style="color:#6f7b75;margin-top:-12px">Cada horario se repite solo, semana tras semana, hasta que lo detengas. Detener uno retira sus clases futuras y deja intactas las pasadas.</p>
    <button type="button" class="primary wide-button" id="agregar-horario-fijo">+ Agregar horario fijo</button>
    <p style="color:#6f7b75;margin-top:6px"><small>Todos los días de un horario comparten la misma hora. Si un cliente entrena a horas distintas (p. ej. lun y mar a las 17:30 y vie a las 10:00), agrega un horario por cada hora.</small></p>
    <div id="recurrencias-lista"><p class="empty">Cargando…</p></div>
    <div class="clases-dobles" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line, #e8dfe3)">
      <button type="button" class="secondary wide-button" id="buscar-clases-dobles">Buscar clases repetidas el mismo día</button>
      <p style="color:#6f7b75;margin:6px 0 0"><small>Muestra los días (de las últimas dos semanas en adelante) en que una persona tiene dos o más clases, estén marcadas o no. Las ya marcadas se listan para que las veas, pero solo se quitan desde aquí las programadas. Se sugiere quitar la que sobra: la programada de un día que ya tiene otra realizada, o la creada por un horario fijo en las últimas 36 horas. Tú decides cuáles se quitan.</small></p>
      <div id="clases-dobles-resultado"></div>
    </div>
    <div class="actualizar-calendario" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line, #e8dfe3)">
      <button type="button" class="secondary wide-button" id="rellenar-horarios">Actualizar el calendario ahora</button>
      <p style="color:#6f7b75;margin:6px 0 0"><small>El calendario se actualiza solo cada pocas horas con las próximas ocho semanas de cada horario. Pulsa aquí únicamente si acabas de cambiar un horario y todavía no ves sus clases. No toca los días en que el cliente ya tiene clase, aunque se haya corrido de hora.</small></p>
    </div>
    <div id="horarios-diagnostico"></div>`;
  openModal(box, true);
  document.getElementById('agregar-horario-fijo').onclick = () => nuevoHorarioFijo();
  document.getElementById('buscar-clases-dobles').onclick = async event => {
    const boton = event.currentTarget; const destino = document.getElementById('clases-dobles-resultado'); boton.disabled = true;
    try {
      const { groups } = await api('/api/sessions/duplicates');
      if (!groups.length) { destino.innerHTML = '<p class="form-summary">✓ No hay clases repetidas el mismo día.</p>'; return; }
      destino.innerHTML = `<p class="section-note">${groups.length} día${groups.length === 1 ? '' : 's'} con más de una clase. Marca las que se quitan (las ya marcadas no se pueden quitar desde aquí).</p>
        <div class="new-billing-allocs">${groups.map(group => `<div class="new-billing-alloc" style="grid-template-columns:1fr"><div><b>${escapeHtml(group.name)} · ${fechaCorta(group.day)}</b>${group.sessions.map(session => { const estado = session.status === 'completed' ? 'realizada' : session.status === 'no_show' ? 'no cumplió' : (session.past ? 'sin marcar' : 'programada'); return `<label style="display:flex;gap:8px;align-items:center;margin-top:4px">${session.removable ? `<input type="checkbox" data-quitar-clase="${session.id}"${session.suggestedRemove ? ' checked' : ''} />` : '<span style="width:13px"></span>'} ${escapeHtml(session.time)} <small>${estado} · ${session.fromRecurrence ? 'de un horario fijo' : 'agendada a mano'} · creada ${fechaHoraPanama(session.createdAt)}${session.suggestedRemove ? ' · sugerida para quitar' : ''}${session.removable ? '' : ' · ya marcada, no se quita aquí'}</small></label>`; }).join('')}</div></div>`).join('')}</div>
        <button type="button" class="primary wide-button" id="quitar-clases-dobles">Quitar las marcadas</button>`;
      document.getElementById('quitar-clases-dobles').onclick = async () => {
        const ids = [...destino.querySelectorAll('[data-quitar-clase]:checked')].map(input => input.dataset.quitarClase);
        if (!ids.length) return toast('No marcaste ninguna clase', true);
        if (!confirm(`Se borrarán ${ids.length} clase${ids.length === 1 ? '' : 's'} programadas. No cuentan como incumplidas y el calendario no las vuelve a crear. ¿Continuar?`)) return;
        let quitadas = 0;
        for (const id of ids) { try { await api(`/api/sessions/${id}/permanent`, { method: 'DELETE' }); quitadas += 1; } catch (error) { toast(error.message, true); } }
        await loadData(); renderAll(); toast(`${quitadas} clase${quitadas === 1 ? '' : 's'} quitada${quitadas === 1 ? '' : 's'}`); recurrenceManager();
      };
    } catch (error) { toast(error.message, true); } finally { boton.disabled = false; }
  };
  const pintar = async () => {
    const destino = document.getElementById('recurrencias-lista');
    try {
      const reglas = await api('/api/session-recurrences');
      if (!destino?.isConnected) return;
      reglas.sort((x, y) => String(x.full_name).localeCompare(String(y.full_name), 'es') || String(x.time_of_day).localeCompare(String(y.time_of_day)));
      destino.innerHTML = reglas.length ? `<div class="gasto-lista">${reglas.map(regla => {
        const dias = (regla.weekdays || []).map(d => DIAS_CORTOS[d]).join(' · ');
        const hora = String(regla.time_of_day).slice(0, 5);
        return `<article class="gasto-item">
          <div><b>${escapeHtml(regla.full_name)}${regla.paused ? ' · Paquete en pausa' : ''}</b><small>${dias} · ${hora} · ${regla.duration_minutes} min${regla.routine_title ? ` · ${escapeHtml(regla.routine_title)}` : ''}<br>${regla.proximas} sesion${regla.proximas === 1 ? '' : 'es'} ya agendada${regla.proximas === 1 ? '' : 's'}${regla.ends_on ? ` · hasta ${fechaCorta(regla.ends_on)}` : ' · sin fecha de fin'}${regla.paused ? ' · las sesiones futuras están retenidas' : ''}</small></div>
          <button class="secondary session-use" data-editar-horario="${regla.id}">Editar</button>
          <button class="secondary session-use" data-detener-horario="${regla.id}" data-nombre="${escapeHtml(regla.full_name)}">Detener</button>
        </article>`;
      }).join('')}</div>` : '<p class="empty">No hay horarios fijos activos.</p>';
      destino.querySelectorAll('[data-editar-horario]').forEach(boton => {
        boton.onclick = () => editarHorarioFijo(reglas.find(r => r.id === boton.dataset.editarHorario), pintar);
      });
      const rellenar = document.getElementById('rellenar-horarios');
      if (rellenar) rellenar.onclick = async () => {
        rellenar.disabled = true;
        try {
          const r = await api('/api/session-recurrences/extend', { method: 'POST' });
          await loadData(); renderAll(); pintar();
          toast(r.creadas ? `Calendario actualizado · ${r.creadas} clase${r.creadas === 1 ? '' : 's'} agregada${r.creadas === 1 ? '' : 's'}` : 'El calendario ya estaba al día');
          // Los días que siguen vacíos, con el motivo. Sin esto sólo queda
          // mirar el calendario y adivinar por qué falta uno.
          const diagnostico = document.getElementById('horarios-diagnostico');
          if (!diagnostico) return;
          if (r.fallidas?.length) toast(`${r.fallidas.length} horario${r.fallidas.length === 1 ? '' : 's'} dio error al rellenar`, true);
          const saltados = r.saltados || [];
          diagnostico.innerHTML = saltados.length ? `
            <p class="eyebrow" style="margin-top:16px">DÍAS SIN CLASE Y POR QUÉ</p>
            ${saltados.map(fila => {
              const cuando = formatoDiaCorto(fila.dia);
              if (fila.marcada) {
                const donde = new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Panama' }).format(new Date(fila.marcada.starts_at));
                const estados = { scheduled: 'programada', completed: 'realizada', cancelled: 'cancelada', no_show: 'no cumplió' };
                return `<p class="commercial-note"><b>${escapeHtml(fila.full_name)} · ${cuando}</b><br>Su clase de ese día está ahora el ${donde} (${estados[fila.marcada.status] || fila.marcada.status}). Por eso no se vuelve a crear.</p>`;
              }
              if (fila.choque) return `<p class="commercial-note"><b>${escapeHtml(fila.full_name)} · ${cuando}</b><br>Ya tiene otra sesión a esa misma hora.</p>`;
              return `<p class="commercial-note"><b>${escapeHtml(fila.full_name)} · ${cuando}</b><br>Vacío sin motivo aparente. Avísame de esto.</p>`;
            }).join('')}` : '';
        } catch (error) { toast(error.message, true); }
        finally { rellenar.disabled = false; }
      };
      destino.querySelectorAll('[data-detener-horario]').forEach(boton => {
        boton.onclick = async () => {
          if (!confirm(`¿Detener el horario fijo de ${boton.dataset.nombre}?\n\nSe retiran sus sesiones futuras que todavía nadie marcó. Las pasadas y las que ya tienen asistencia se quedan.`)) return;
          try {
            const r = await api(`/api/session-recurrences/${boton.dataset.detenerHorario}`, { method: 'DELETE' });
            await loadData(); renderAll(); await pintar();
            toast(`Horario detenido · ${r.sesionesRetiradas} sesiones futuras retiradas`);
          } catch (error) { toast(error.message, true); }
        };
      });
    } catch (error) {
      if (destino) destino.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
    }
  };
  await pintar();
}

// Choques de horario: aviso, no barrera.
//
// A veces dos personas entrenan a la vez a propósito —una pareja, un grupo—,
// así que impedirlo sería estorbar. Pero agendar encima de alguien sin
// enterarse es un problema real, y la entrenadora lo descubre el día de la
// clase. Se avisa y se deja seguir.
//
// Una sesión cancelada no cuenta: dejó el hueco libre, y avisar de ella sería
// avisar de algo que no va a pasar. Es justo el caso de mover a alguien de
// hora y volver a poner a otro en la que quedó vacía.
const minutosDelDia = hora => Number(String(hora).slice(0, 2)) * 60 + Number(String(hora).slice(3, 5));
const choquesEn = (fecha, hora, duracionMinutos, ignorarSesionId) => {
  if (!fecha || !hora) return [];
  const inicio = minutosDelDia(hora);
  const fin = inicio + (Number(duracionMinutos) || 60);
  return data.sessions.filter(sesion => sesion.date === fecha
    && sesion.id !== ignorarSesionId
    && sesion.status !== 'cancelled'
    // Se solapan de verdad, no sólo si empiezan a la misma hora: una clase de
    // 7:00 a 8:00 choca con otra de 7:30 aunque no coincidan los relojes.
    && minutosDelDia(sesion.time) < fin
    && minutosDelDia(sesion.time) + sesion.durationMinutes > inicio);
};

const diaCorto = fecha => new Intl.DateTimeFormat('es-PA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Panama' })
  .format(new Date(`${fecha}T12:00:00-05:00`));

// El texto del aviso para uno o varios días. Se nombra a quién ya está ahí:
// "choca con algo" no sirve para decidir, y "choca con Julio a las 7:00" sí.
const textoDeChoques = (fechas, hora, duracionMinutos, ignorarSesionId) => {
  const conChoque = fechas
    .map(fecha => ({ fecha, choques: choquesEn(fecha, hora, duracionMinutos, ignorarSesionId) }))
    .filter(item => item.choques.length);
  if (!conChoque.length) return '';
  if (fechas.length === 1) {
    const quienes = conChoque[0].choques.map(s => `${escapeHtml(s.client)} (${s.time})`).join(', ');
    return `Ojo: a esa hora ya está ${quienes}. Puedes agendar igual.`;
  }
  const muestra = conChoque.slice(0, 3)
    .map(item => `${diaCorto(item.fecha)} con ${escapeHtml(item.choques[0].client)}`).join(', ');
  const resto = conChoque.length > 3 ? ` y ${conChoque.length - 3} más` : '';
  return `Ojo: ${conChoque.length} de esos días chocan — ${muestra}${resto}. Puedes agendar igual.`;
};

// Los días que generará un horario indefinido en las próximas cuatro semanas.
// No están creados todavía, así que hay que calcularlos para poder avisar.
const proximosDiasDe = (desde, marcados, semanas = 4) => {
  if (!desde || !marcados.length) return [];
  const cursor = new Date(`${desde}T12:00:00`);
  const salida = [];
  for (let i = 0; i < semanas * 7; i += 1) {
    if (marcados.includes(cursor.getDay())) salida.push(dateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return salida;
};

function newSession() {
  const content = formFromTemplate('new-session-template'); openModal(content);
  const clientSelect = document.getElementById('session-client'); data.clients.filter(client => client.status === 'Activo').forEach(client => clientSelect.add(new Option(client.name, client.id)));
  const routineSelect = document.getElementById('session-routine'); data.routines.forEach(routine => routineSelect.add(new Option(routine.title, routine.id)));
  document.querySelector('#session-form [name="date"]').value = dateKey(calendarCursor);

  // Repetición semanal. La fecha de arriba es el primer día; los días marcados
  // se generan desde ahí hasta la fecha de corte.
  const dias = () => [...document.querySelectorAll('#session-weekdays input:checked')].map(c => Number(c.value));
  const fechaInput = document.querySelector('#session-form [name="date"]');
  const hastaLabel = document.getElementById('session-until-label');
  const hastaInput = hastaLabel.querySelector('input');
  const pista = document.getElementById('session-repeat-hint');
  const boton = document.getElementById('session-submit');
  const aviso = document.createElement('p');
  aviso.className = 'conflict-warn';
  aviso.hidden = true;
  pista.after(aviso);
  const horaInput = document.querySelector('#session-form [name="time"]');
  const duracionInput = document.querySelector('#session-form [name="durationMinutes"]');

  const fechasRepetidas = () => {
    const marcados = dias();
    if (!marcados.length || !fechaInput.value || !hastaInput.value) return [];
    // Se recorre en mediodía para que el cambio de horario no desplace el día.
    const cursor = new Date(`${fechaInput.value}T12:00:00`);
    const fin = new Date(`${hastaInput.value}T12:00:00`);
    const salida = [];
    while (cursor <= fin && salida.length < 60) {
      if (marcados.includes(cursor.getDay())) salida.push(dateKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return salida;
  };

  const perpetua = document.getElementById('session-forever');
  const perpetuaLabel = document.getElementById('session-forever-label');
  const refrescar = () => {
    const marcados = dias();
    perpetuaLabel.hidden = !marcados.length;
    // Sin fecha de fin no se agenda un montón de sesiones: se guarda el horario
    // y la aplicación mantiene creadas las de las próximas semanas.
    hastaLabel.hidden = !marcados.length || perpetua.checked;
    if (marcados.length && !hastaInput.value && fechaInput.value) {
      // Cuatro semanas por defecto: un mes de entrenamientos es lo que se
      // agenda de una sentada, y siempre se puede acortar.
      const sugerida = new Date(`${fechaInput.value}T12:00:00`);
      sugerida.setDate(sugerida.getDate() + 27);
      hastaInput.value = dateKey(sugerida);
    }
    if (marcados.length && perpetua.checked) {
      const nombres = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
      const cuales = marcados.sort().map(d => nombres[d]).join(', ');
      pista.textContent = `Se repetirá los ${cuales} indefinidamente. Se detiene desde Agenda → Horarios fijos.`;
      boton.textContent = 'Guardar horario fijo';
      return;
    }
    const total = marcados.length ? fechasRepetidas().length : 1;
    pista.textContent = marcados.length ? `Se agendarán ${total} sesion${total === 1 ? '' : 'es'}.` : '';
    boton.textContent = total > 1 ? `Agendar ${total} sesiones` : 'Agendar sesión';
    revisarChoques();
  };

  const revisarChoques = () => {
    const marcados = dias();
    const fechas = marcados.length
      ? (perpetua.checked ? proximosDiasDe(fechaInput.value, marcados) : fechasRepetidas())
      : (fechaInput.value ? [fechaInput.value] : []);
    const texto = textoDeChoques(fechas, horaInput.value, Number(duracionInput.value));
    aviso.innerHTML = texto;
    aviso.hidden = !texto;
  };
  horaInput.addEventListener('change', revisarChoques);
  horaInput.addEventListener('input', revisarChoques);
  duracionInput.addEventListener('change', revisarChoques);
  perpetua.addEventListener('change', refrescar);
  document.querySelectorAll('#session-weekdays input').forEach(c => c.addEventListener('change', refrescar));
  fechaInput.addEventListener('change', refrescar);
  hastaInput.addEventListener('change', refrescar);
  refrescar();

  document.getElementById('session-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target);
    try {
      event.target.classList.add('loading-state');
      const routineId = form.get('routine');
      if (dias().length && perpetua.checked) {
        const resultado = await api('/api/session-recurrences', { method: 'POST', body: {
          clientId: form.get('client'),
          routineId: routineId === 'Evaluación / seguimiento' ? undefined : routineId,
          weekdays: dias(), timeOfDay: form.get('time'),
          durationMinutes: Number(form.get('durationMinutes')), mode: form.get('mode'), notes: form.get('notes') || undefined
        } });
        await loadData(); renderAll(); modal.close(); navigate('calendar');
        toast(`Horario fijo guardado · ${resultado.creadas} sesiones agendadas por ahora`);
        return;
      }
      const repetidas = fechasRepetidas();
      if (repetidas.length) {
        const resultado = await api('/api/sessions/batch', { method: 'POST', body: {
          clientId: form.get('client'),
          routineId: routineId === 'Evaluación / seguimiento' ? undefined : routineId,
          startsAt: repetidas.map(dia => panamaDateTimeIso(dia, form.get('time'))),
          durationMinutes: Number(form.get('durationMinutes')), mode: form.get('mode'), notes: form.get('notes') || undefined
        } });
        await loadData(); renderAll(); modal.close(); navigate('calendar');
        toast(resultado.omitidas
          ? `${resultado.creadas} sesiones agendadas · ${resultado.omitidas} ya existían`
          : `${resultado.creadas} sesiones agendadas`);
        return;
      }
      await api('/api/sessions', { method: 'POST', body: { clientId: form.get('client'), routineId: routineId === 'Evaluación / seguimiento' ? undefined : routineId, startsAt: panamaDateTimeIso(form.get('date'), form.get('time')), durationMinutes: Number(form.get('durationMinutes')), mode: form.get('mode'), notes: form.get('notes') || undefined } });
      await loadData(); renderAll(); modal.close(); navigate('calendar'); toast('Sesión agendada');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
function editSessionSchedule(session) {
  if (!session) return;
  const content = document.createElement('div');
  content.innerHTML = `<form id="edit-session-form"><p class="eyebrow">HORARIO DE ENTRENAMIENTO</p><h2>Editar sesión</h2><p class="form-summary">${escapeHtml(session.routine)}</p><label>Cliente<select name="clientId" id="edit-session-client"></select><small>Si la agendaste a la persona equivocada, cámbiala aquí.</small></label><div class="form-row"><label>Fecha<input name="date" type="date" value="${session.date}" required /></label><label>Hora<input name="time" type="time" value="${session.time}" required /></label></div><div class="form-row"><label>Duración<select name="durationMinutes">${[30, 45, 60, 75, 90, 120].map(minutes => `<option value="${minutes}" ${minutes === session.durationMinutes ? 'selected' : ''}>${minutes} minutos</option>`).join('')}</select></label><label>Modalidad<select name="mode">${['Presencial', 'Virtual', 'Exterior'].map(mode => `<option ${mode === session.mode ? 'selected' : ''}>${mode}</option>`).join('')}</select></label></div><label>Notas<textarea name="notes" rows="3" placeholder="Opcional">${escapeHtml(session.notes)}</textarea></label><p class="calendar-edit-help">El cambio se enviará a Google Calendar. Si después arrastras el evento en Google, el nuevo horario regresará automáticamente a Eileen.</p><button class="primary wide-button">Guardar horario</button></form>`;
  openModal(content);
  const clienteSel = document.getElementById('edit-session-client');
  // Sólo activos: agendar a quien ya no entrena ensucia su expediente, porque
  // las sesiones cuentan para su cumplimiento aunque esté dado de baja. El
  // actual se incluye siempre, o no se podría editar la hora de una sesión de
  // alguien que se dio de baja después de agendarla.
  data.clients
    .filter(c => c.statusRaw === 'active' || c.id === session.clientId)
    .forEach(c => clienteSel.add(new Option(`${c.name}${c.status === 'Activo' ? '' : ` · ${c.status}`}`, c.id)));
  clienteSel.value = session.clientId;
  const formulario = document.getElementById('edit-session-form');
  const avisoEdicion = document.createElement('p');
  avisoEdicion.className = 'conflict-warn';
  avisoEdicion.hidden = true;
  formulario.querySelector('.calendar-edit-help').before(avisoEdicion);
  const revisarChoquesEdicion = () => {
    // Se excluye la propia sesión: chocaría consigo misma en cuanto se abriera.
    const texto = textoDeChoques([formulario.elements.date.value], formulario.elements.time.value,
      Number(formulario.elements.durationMinutes.value), session.id);
    avisoEdicion.innerHTML = texto;
    avisoEdicion.hidden = !texto;
  };
  ['date', 'time', 'durationMinutes'].forEach(campo => {
    formulario.elements[campo].addEventListener('change', revisarChoquesEdicion);
    formulario.elements[campo].addEventListener('input', revisarChoquesEdicion);
  });
  revisarChoquesEdicion();
  formulario.addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target);
    try {
      event.target.classList.add('loading-state');
      await api(`/api/sessions/${session.id}`, { method: 'PATCH', body: {
        startsAt: panamaDateTimeIso(form.get('date'), form.get('time')),
        durationMinutes: Number(form.get('durationMinutes')), mode: form.get('mode'), notes: form.get('notes') || undefined,
        clientId: form.get('clientId') || undefined
      } });
      await Promise.all([refreshSessions(), refreshGoogleCalendarState()]);
      renderDashboard(); renderGoogleCalendar(); renderCalendar(); modal.close();
      toast(data.googleCalendar.connected ? 'Horario actualizado en Eileen y Google Calendar' : 'Horario actualizado');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
const megabytes = bytes => `${(Number(bytes) / (1024 * 1024)).toFixed(1)} MB`;

// Registro diario: la entrenadora atiende presencialmente a la mayoría y no
// alcanza a crear una rutina por día. Aquí marca quién entrenó y eso cuenta
// igual en el cumplimiento.
async function dailyTrainingLog(date = hoyPanama()) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">ASISTENCIA</p><h2>Entrenamientos de hoy</h2>
    <p style="color:#6f7b75;margin-top:-12px">Marca a quien entrenó. Cada marca cuenta en su cumplimiento y en las clases de su ciclo.</p>
    <label>Día<input type="date" id="daily-date" value="${date}" max="${hoyPanama()}" /></label>
    <div id="daily-list"><p class="empty">Cargando clientes…</p></div>`;
  openModal(box, true);
  document.getElementById('daily-date').onchange = event => dailyTrainingLog(event.target.value);
  renderDailyLog(date);
}

async function renderDailyLog(date) {
  const target = document.getElementById('daily-list');
  if (!target) return;
  try {
    const rows = await api(`/api/trainings/daily?date=${encodeURIComponent(date)}`);
    if (!target.isConnected) return;
    const marcados = rows.filter(row => row.session_id && Number(row.completion_percent) > 0).length;
    target.innerHTML = `<p class="section-note">${rows.length} clientes activos · ${marcados} con entrenamiento registrado ese día.</p>
      <div class="daily-list">${rows.map(row => {
        // Una sesión agendada de verdad no se puede desmarcar desde aquí: esta
        // pantalla sólo administra lo que ella misma creó.
        const agendada = row.session_id && !row.quick_logged;
        const cumplida = Boolean(row.session_id) && Number(row.completion_percent) > 0;
        return `<label class="daily-item${agendada ? ' locked' : ''}">
          <input type="checkbox" data-daily-client="${row.client_id}" ${cumplida ? 'checked' : ''} ${agendada ? 'disabled' : ''} />
          <span class="daily-name"><b>${escapeHtml(row.full_name)}</b><small>${agendada ? `Sesión agendada${row.routine_title ? `: ${escapeHtml(row.routine_title)}` : ''} · se marca desde la agenda` : textoClasesDelCiclo(row.ciclo_clases) || (row.billing_model === 'package' ? 'Paquete' : 'Mensualidad')}</small></span>
        </label>`;
      }).join('')}</div>
      <button class="primary wide-button" id="daily-save">Guardar entrenamientos</button>`;

    document.getElementById('daily-save').onclick = async event => {
      const seleccion = [...target.querySelectorAll('[data-daily-client]')].filter(input => input.checked && !input.disabled).map(input => input.dataset.dailyClient);
      // Las agendadas van igual en la lista: si se omitieran, el servidor las
      // interpretaría como desmarcadas.
      const agendadas = [...target.querySelectorAll('[data-daily-client]')].filter(input => input.disabled && input.checked).map(input => input.dataset.dailyClient);
      try {
        event.target.disabled = true; event.target.textContent = 'Guardando…';
        const resultado = await api('/api/trainings/daily', { method: 'POST', body: { date, clientIds: [...seleccion, ...agendadas] } });
        await loadData(); renderAll();
        toast(`${resultado.registrados} registrado${resultado.registrados === 1 ? '' : 's'}${resultado.eliminados ? ` · ${resultado.eliminados} quitado${resultado.eliminados === 1 ? '' : 's'}` : ''}`);
        renderDailyLog(date);
      } catch (error) { toast(error.message, true); event.target.disabled = false; event.target.textContent = 'Guardar entrenamientos'; }
    };
  } catch (error) {
    if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

function exerciseCatalogManager() {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">ENTRENAMIENTO</p><h2>Catálogo de ejercicios</h2>
    <p style="color:#6f7b75;margin-top:-12px">Los ejercicios y sus videos de demostración. Lo que subas aquí es lo que verá el cliente en su rutina.</p>
    <div class="catalog-toolbar"><input id="catalog-search" type="search" placeholder="Buscar ejercicio…" autocomplete="off" /><select id="catalog-section-filter"></select><button class="secondary" id="catalog-new">+ Nuevo ejercicio</button></div>
    <div id="catalog-list"><p class="empty">Cargando catálogo…</p></div>`;
  openModal(box, true);

  const filter = document.getElementById('catalog-section-filter');
  filter.add(new Option('Todas las secciones', ''));
  exerciseSectionOrder.filter(section => section !== 'total_body').forEach(section => filter.add(new Option(exerciseSectionLabels[section], section)));
  document.getElementById('catalog-new').onclick = () => exerciseEditor(null);
  filter.onchange = () => renderCatalogList();
  // input y no change: con 77 ejercicios, esperar al Enter obliga a mirar la
  // lista entera mientras se escribe.
  document.getElementById('catalog-search').addEventListener('input', () => renderCatalogList());
  renderCatalogList();
}

function renderCatalogList() {
  const target = document.getElementById('catalog-list');
  if (!target) return;
  const section = document.getElementById('catalog-section-filter')?.value || '';
  // Se busca sin acentos y sin distinguir mayúsculas: escribir "bulgara" debe
  // encontrar "Sentadilla Búlgara". Y también por nombre en inglés, que es como
  // vienen rotulados muchos aparatos del gimnasio.
  const normalizar = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const busqueda = normalizar(document.getElementById('catalog-search')?.value.trim());
  const shown = exerciseCatalog.filter(exercise => {
    if (section && exercise.section !== section) return false;
    if (!busqueda) return true;
    return normalizar([exercise.name, exercise.english, exercise.pattern, exercise.machine, exercise.freeWeight].join(' ')).includes(busqueda);
  });
  const withVideo = exerciseCatalog.filter(exercise => exercise.hasVideo).length;

  const filtrando = busqueda || section;
  target.innerHTML = `<p class="section-note">${filtrando ? `${shown.length} de ${exerciseCatalog.length} ejercicios` : `${exerciseCatalog.length} ejercicios`} · ${withVideo} con video · ${exerciseCatalog.length - withVideo} sin video.</p>
    ${shown.length ? `<div class="catalog-list">${shown.map(exercise => `<article class="catalog-item">
      <div class="catalog-item-copy"><b>${escapeHtml(exercise.name)}</b><small>${escapeHtml([exerciseSectionLabels[exercise.section], exercise.pattern, exercise.level].filter(Boolean).join(' · '))}</small></div>
      <span class="catalog-video ${exercise.hasVideo ? 'ready' : ''}">${exercise.hasVideo ? `▶ ${exercise.videoCount > 1 ? `${exercise.videoCount} demostraciones` : exercise.videoDurationSeconds ? `${Math.round(exercise.videoDurationSeconds)} s` : 'con video'}` : 'sin video'}</span>
      <div class="catalog-item-actions">
        <button class="secondary session-use" data-edit-exercise="${exercise.id}">Editar</button>
        ${exercise.hasVideo ? `<button class="secondary session-use" data-preview-exercise="${exercise.id}">Ver demostraciones</button>` : ''}
        <button class="secondary session-use" data-video-exercise="${exercise.id}">${exercise.hasVideo ? 'Agregar video' : 'Subir video'}</button>
      </div></article>`).join('')}</div>` : `<p class="empty">${busqueda ? `Ningún ejercicio coincide con "${escapeHtml(document.getElementById('catalog-search').value.trim())}".` : 'No hay ejercicios en esta sección.'}</p>`}`;

  target.querySelectorAll('[data-edit-exercise]').forEach(button => {
    button.onclick = () => exerciseEditor(exerciseCatalog.find(exercise => exercise.id === button.dataset.editExercise));
  });
  target.querySelectorAll('[data-video-exercise]').forEach(button => {
    button.onclick = () => exerciseVideoUploader(exerciseCatalog.find(exercise => exercise.id === button.dataset.videoExercise));
  });
  target.querySelectorAll('[data-preview-exercise]').forEach(button => {
    button.onclick = () => previewExerciseVideo(exerciseCatalog.find(exercise => exercise.id === button.dataset.previewExercise));
  });
}

const routineDeliveryLabels = { assignment: 'Asignación', assignment_link: 'Asignación y enlace', assignment_travel_link: 'Asignación y enlace de viaje', link: 'Enlace', offer: 'Oferta por una clase', travel_link: 'Enlace de viaje', new_version: 'Nueva versión' };
const routineCompletionLabel = item => item.completed
  ? `Cumplida${item.completed_on ? ` · ${fechaCorta(item.completed_on)}` : ''}${item.completion_percent != null ? ` · ${Number(item.completion_percent)}%` : ''}`
  : 'Sin confirmar';
function copiarTexto(texto, mensaje = 'Resumen copiado') {
  const fallback = () => {
    const campo = document.createElement('textarea'); campo.value = texto; campo.setAttribute('readonly', ''); campo.style.position = 'fixed'; campo.style.opacity = '0';
    document.body.append(campo); campo.select(); document.execCommand('copy'); campo.remove(); toast(mensaje);
  };
  if (!navigator.clipboard?.writeText) { fallback(); return; }
  navigator.clipboard.writeText(texto).then(() => toast(mensaje)).catch(fallback);
}
// En el expediente manda el nombre de la rutina; en la ficha de la rutina, el del cliente.
function renderRoutineDeliveries(target, deliveries, onChange = null, titulo = 'client_name') {
  if (!target) return;
  target.innerHTML = deliveries.length ? `<div class="routine-delivery-list">${deliveries.map((item, index) => `<article class="routine-delivery-item"><header><div><b>${escapeHtml(item[titulo] || 'Rutina')}</b><small>${item.sent_approx ? fechaHoraPanama(item.sent_at, false) : fechaHoraPanama(item.sent_at)} · ${escapeHtml(routineDeliveryLabels[item.kind] || 'Envío')}</small></div><span class="routine-delivery-status ${item.completed ? 'done' : ''}">${routineCompletionLabel(item)}</span></header>${usosDeEnvio(item)}<div class="routine-delivery-actions">${accionesDeUsos(item, index)}<button type="button" class="secondary" data-show-delivery-summary="${index}">Ver resumen</button><button type="button" class="secondary" data-copy-delivery-summary="${index}">Copiar</button>${item.completed ? '' : `<button type="button" class="secondary danger" data-retract-delivery="${index}">Quitar</button>`}</div><div class="routine-delivery-summary" data-delivery-summary="${index}" hidden>${escapeHtml(item.summary_text || 'No hay resumen guardado.')}</div></article>`).join('')}</div>` : '<p class="empty">Aún no hay envíos registrados.</p>';
  target.querySelectorAll('[data-show-delivery-summary]').forEach(button => button.onclick = () => {
    const summary = target.querySelector(`[data-delivery-summary="${button.dataset.showDeliverySummary}"]`); if (!summary) return;
    summary.hidden = !summary.hidden; button.textContent = summary.hidden ? 'Ver resumen' : 'Ocultar resumen';
  });
  target.querySelectorAll('[data-copy-delivery-summary]').forEach(button => button.onclick = () => copiarTexto(deliveries[Number(button.dataset.copyDeliverySummary)]?.summary_text || ''));
  target.querySelectorAll('[data-change-uses]').forEach(button => button.onclick = async () => { if (await cambiarUsosDialog(deliveries[Number(button.dataset.changeUses)])) onChange?.(); });
  target.querySelectorAll('[data-finish-run]').forEach(button => button.onclick = async () => {
    const { uses } = deliveries[Number(button.dataset.finishRun)]; button.disabled = true;
    try { await api('/api/routines/complete-pending', { method: 'POST', body: { timerSessionId: (uses.active || uses.pending).id } }); toast('Rutina marcada como hecha'); await loadData(); renderAll(); onChange?.(); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
  target.querySelectorAll('[data-retract-delivery]').forEach(button => button.onclick = async () => {
    const item = deliveries[Number(button.dataset.retractDelivery)]; if (!item) return;
    if (!confirm(`¿Quitar «${item.routine_title || 'esta rutina'}» enviada a ${item.client_name || 'este cliente'}?\n\nDeja de estar asignada, el enlace deja de funcionar y el envío sale del historial. Si ya le llegó el aviso al teléfono, no se puede retirar.`)) return;
    button.disabled = true;
    try { await api(`/api/routine-deliveries/${encodeURIComponent(item.id)}/retract`, { method: 'POST', body: {} }); toast('Rutina quitada'); await loadData(); renderAll(); if (typeof onChange === 'function') onChange(); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
}
// Usos de una rutina: un uso es tocar «Iniciar», desde el enlace o desde el portal. Vacío = sin límite.
const usosTexto = cantidad => `${cantidad} ${cantidad === 1 ? 'vez' : 'veces'}`;
const opcionesDeUsos = (elegido = 1) => {
  const cantidades = [...new Set([1, 2, 3, 4, 5, 6, 8, 10, ...(elegido ? [Number(elegido)] : [])])].sort((a, b) => a - b);
  return `${cantidades.map(n => `<option value="${n}"${n === Number(elegido) ? ' selected' : ''}>${usosTexto(n)}</option>`).join('')}<option value=""${elegido ? '' : ' selected'}>Sin límite</option>`;
};
const usosDelCampo = valor => valor ? Number(valor) : null;
// Lo que ve Eileen de cada rutina enviada: usos gastados y si quedó iniciada sin marcar.
function usosDeEnvio(item) {
  if (!item.uses) return '';
  const { max, used } = item.uses; const abierta = item.uses.active || item.uses.pending;
  return `<div class="routine-uses-row"><span>${max ? `Usos: ${used} de ${max}` : `Usos: ${used} · sin límite`}</span>${abierta ? `<b class="routine-uses-open">Iniciada el ${fechaCorta(abierta.completedOn)}, sin completar</b>` : ''}</div>`;
}
const accionesDeUsos = (item, index) => item.uses ? `${item.uses.active || item.uses.pending ? `<button type="button" class="secondary" data-finish-run="${index}">Darla por hecha</button>` : ''}<button type="button" class="secondary" data-change-uses="${index}">Cambiar usos</button>` : '';
function cambiarUsosDialog(item) {
  return new Promise(resolve => {
    const quedan = item.uses.max ? item.uses.left : null; let guardado = false;
    const dialogo = document.createElement('dialog'); dialogo.className = 'routine-repeat-host';
    dialogo.innerHTML = `<form class="routine-repeat-dialog"><p class="eyebrow">USOS DE LA RUTINA</p><h2>${escapeHtml(item.routine_title || 'Rutina')}</h2><p>La ha iniciado ${usosTexto(item.uses.used)}. Vale igual para el enlace que ya tiene y para su portal.</p>
      <label>Veces más que puede usarla<select name="left">${item.uses.used ? `<option value="0"${quedan === 0 ? ' selected' : ''}>Ninguna más</option>` : ''}${opcionesDeUsos(quedan === 0 ? -1 : quedan).replace('<option value="-1" selected>-1 veces</option>', '')}</select></label>
      <div class="routine-repeat-actions"><button class="primary">Guardar</button><button type="button" class="secondary" data-cerrar>Cancelar</button></div></form>`;
    document.body.append(dialogo);
    dialogo.addEventListener('close', () => { dialogo.remove(); resolve(guardado); });
    dialogo.querySelector('[data-cerrar]').onclick = () => dialogo.close();
    dialogo.querySelector('form').onsubmit = async evento => {
      evento.preventDefault(); const valor = new FormData(evento.target).get('left');
      try { await api(`/api/routine-assignments/${item.current_assignment_id}/uses`, { method: 'PATCH', body: { left: valor === '' ? null : Number(valor) } }); guardado = true; dialogo.close(); toast('Usos actualizados'); }
      catch (error) { toast(error.message, true); }
    };
    dialogo.showModal();
  });
}
function routineDeliveriesSection(target, path) {
  if (!target) return;
  target.innerHTML = '<p class="empty">Cargando envíos de rutinas…</p>';
  api(path).then(deliveries => {
    if (!target.isConnected || !modal.open) return;
    renderRoutineDeliveries(target, Array.isArray(deliveries) ? deliveries : [], () => routineDeliveriesSection(target, path), path.startsWith('/api/clients/') ? 'routine_title' : 'client_name');
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

// La entrenadora necesita ver lo que subió —comprobar el encuadre, si se
// entiende el movimiento— sin tener que entrar como cliente.
// La rutina como la ve el cliente, para que la entrenadora pueda revisar los
// videos de sus ejercicios sin entrar al portal ni buscarlos en el catálogo.
function routineVersionFromApi(item) {
  return { id: item.id, title: item.title, description: item.description || '', clients: (item.assigned_client_ids || []).length, assignedClientIds: item.assigned_client_ids || [], sessions: item.sessions_per_week, startsOn: item.starts_on || null, dueOn: item.due_on || null, exercises: item.exercises || [], version: Number(item.version || 1), rootRoutineId: item.root_routine_id || item.id, archivedAt: item.archived_at || null, deliveryCount: Number(item.deliveries_count || 0), deliveryClients: Number(item.delivery_clients_count || 0), lastSentAt: item.last_sent_at || null, lastCompletedAt: item.last_completed_at || null };
}
function routineVersionsSection(target, rootRoutineId) {
  if (!target) return;
  api(`/api/routines?root=${encodeURIComponent(rootRoutineId)}`).then(items => {
    if (!target.isConnected || !modal.open) return;
    const versions = Array.isArray(items) ? items.slice().sort((a, b) => Number(b.version || 1) - Number(a.version || 1)) : [];
    target.innerHTML = versions.length > 1 ? `<div class="routine-version-list">${versions.map(item => `<article class="routine-version-item"><div><b>Versión ${Number(item.version || 1)}</b><small>${item.archived_at ? `Archivada ${fechaHoraPanama(item.archived_at, false)}` : 'Vigente'} · ${Number(item.deliveries_count || 0)} envío${Number(item.deliveries_count || 0) === 1 ? '' : 's'}</small></div><button type="button" class="secondary" data-view-routine-version="${item.id}">Ver versión</button></article>`).join('')}</div>` : '<p class="empty">Esta rutina todavía no tiene otras versiones.</p>';
    target.querySelectorAll('[data-view-routine-version]').forEach(button => button.onclick = () => routineDetail(routineVersionFromApi(versions.find(item => item.id === button.dataset.viewRoutineVersion)), true));
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}
function routineDetail(routine, soloLectura = false) {
  const asignados = (routine.assignedClientIds || []).map(id => data.clients.find(client => client.id === id)?.name).filter(Boolean);
  const conVideo = (routine.exercises || []).filter(exercise => {
    const entry = exerciseCatalog.find(item => item.id === exercise.catalogId || item.slug === exercise.catalogId);
    return entry?.hasVideo;
  }).length;
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">PLAN DE ENTRENAMIENTO</p><h2>${escapeHtml(routine.title)}</h2>
    <p style="color:#6f7b75;margin-top:-12px"><span class="routine-descripcion">${escapeHtml(routine.description || '')}</span><br>${asignados.length ? escapeHtml(asignados.join(', ')) : 'Sin asignar'} · ${routine.sessions} veces por semana</p>
    ${routine.dueOn ? `<p class="routine-due${dateOnly(routine.dueOn) < hoyPanama() ?' overdue' : ''}">Fecha límite: ${fechaCorta(routine.dueOn)}</p>` : ''}
    <p class="section-note">Versión ${routine.version || 1}${routine.archivedAt ? ' · archivada' : ' · vigente'} · ${routine.exercises.length} ejercicio${routine.exercises.length === 1 ? '' : 's'} · ${conVideo} con video. Esto es lo que ve el cliente en su portal.</p>
    <div class="exercise-preview">${exerciseRows(routine.exercises || [], exerciseCatalog, 'coachvideo')}</div>
    <p class="eyebrow" style="margin-top:20px">VERSIONES</p><div id="routine-version-history"><p class="empty">Cargando versiones…</p></div>
    <p class="eyebrow" style="margin-top:20px">HISTORIAL DE USO</p><div id="routine-delivery-history"><p class="empty">Cargando envíos de rutinas…</p></div>
    ${soloLectura ? '<p class="section-note">Esta versión se conserva como historial y no se puede editar.</p>' : '<button class="secondary wide-button" id="routine-detail-edit">Editar rutina</button>'}`;
  openModal(box, true);
  routineVersionsSection(document.getElementById('routine-version-history'), routine.rootRoutineId || routine.id);
  routineDeliveriesSection(document.getElementById('routine-delivery-history'), `/api/routines/${encodeURIComponent(routine.id)}/deliveries`);
  document.getElementById('routine-detail-edit')?.addEventListener('click', () => newRoutine(routine));
}

async function previewExerciseVideo(exercise) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">DEMOSTRACIÓN</p><h2>${escapeHtml(exercise.name)}</h2>
    <p style="color:#6f7b75;margin-top:-12px">Así lo ve el cliente en su rutina.</p>
    <div id="preview-video"><p class="empty">Cargando video…</p></div>
    <button class="secondary wide-button" id="preview-replace">Administrar demostraciones</button>`;
  openModal(box);
  document.getElementById('preview-replace').onclick = () => exerciseVideoUploader(exercise);
  try {
    const fuente = await api(`/api/exercises/${exercise.id}/video-urls`);
    const target = document.getElementById('preview-video');
    if (!target || !modal.open) return;
    // En bucle: son clips de pocos segundos y se revisan mirando el movimiento
    // repetido, no una sola vez.
    // Silenciado por necesidad, no por gusto: sin muted el navegador no deja
    // que un video arranque solo, y el clip no empezaría hasta pulsar play.
    target.innerHTML = fuente.videos.map(video => `<section class="exercise-video-variant"><b>${escapeHtml(video.label || 'Demostración')}</b><div class="exercise-video"><video controls loop muted autoplay playsinline preload="auto" src="${escapeHtml(video.videoUrl)}"></video></div></section>`).join('');
    target.querySelectorAll('video').forEach(video => video.play().catch(() => {}));
  } catch (error) {
    const target = document.getElementById('preview-video');
    if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

// Ejercicio del catálogo tal como llega de /api/exercises, en el formato del editor.
function ejercicioDelCatalogoApi(exercise) {
  return {
    id: exercise.id, slug: exercise.slug, name: exercise.name, english: exercise.english || '',
    section: exercise.section, pattern: exercise.pattern || '', level: exercise.level,
    machine: exercise.machine || 'No aplica', freeWeight: exercise.free_weight || 'No aplica',
    cues: exercise.cues || '', usesWeight: Boolean(exercise.uses_weight), hasVideo: Boolean(exercise.has_video),
    videoCount: Number(exercise.video_count || (exercise.has_video ? 1 : 0)),
    videoDurationSeconds: exercise.video_duration_seconds ? Number(exercise.video_duration_seconds) : null
  };
}

// Un ejercicio que propone la IA, completado con su ficha del catálogo (mismo formato que al agregarlo a mano,
// peso libre incluido). Si no está en el catálogo queda como «Propuesto».
function ejercicioDesdeCatalogo(sugerido) {
  const enCatalogo = exerciseCatalog.find(item => item.name.toLowerCase() === String(sugerido.name || '').toLowerCase());
  return {
    block: sugerido.block, rounds: sugerido.rounds,
    catalogId: enCatalogo?.id, name: sugerido.name, english: enCatalogo?.english || '',
    category: enCatalogo ? exerciseSectionLabels[enCatalogo.section] : 'Propuesto',
    level: enCatalogo?.level || '', machine: enCatalogo?.machine || '', freeWeight: enCatalogo?.freeWeight || '',
    sets: sugerido.sets || 3, reps: sugerido.reps || '12', notes: sugerido.notes || ''
  };
}

async function reloadCatalog() {
  const catalog = await api('/api/exercises');
  exerciseCatalog = catalog.map(ejercicioDelCatalogoApi);
}

function exerciseEditor(exercise) {
  const box = document.createElement('div');
  const value = field => escapeHtml(exercise?.[field] ?? '');
  const chosen = (field, option) => (exercise?.[field] || '') === option ? ' selected' : '';
  box.innerHTML = `<form id="exercise-form"><p class="eyebrow">CATÁLOGO</p><h2>${exercise ? 'Editar ejercicio' : 'Nuevo ejercicio'}</h2>
    <label>Nombre<input name="name" required maxlength="120" value="${value('name')}" placeholder="Sentadilla búlgara" /></label>
    <div class="form-row">
      <label>Nombre en inglés<input name="english" maxlength="120" value="${value('english')}" /></label>
      <label>Sección<select name="section" required>${exerciseSectionOrder.filter(section => section !== 'total_body').map(section => `<option value="${section}"${chosen('section', section)}>${exerciseSectionLabels[section]}</option>`).join('')}</select></label>
    </div>
    <div class="form-row">
      <label>Patrón<input name="pattern" maxlength="60" value="${value('pattern')}" placeholder="Empuje, Tirón, Cadera…" /></label>
      <label>Nivel<select name="level">${['Todos', 'Principiante', 'Intermedio', 'Intermedio/Av', 'Avanzado'].map(level => `<option value="${level}"${(exercise?.level || 'Todos') === level ? ' selected' : ''}>${level}</option>`).join('')}</select></label>
    </div>
    <label>Con máquina<input name="machine" maxlength="180" value="${value('machine')}" /></label>
    <label>Sin máquina<input name="freeWeight" maxlength="180" value="${value('freeWeight')}" /></label>
    <label>Claves de ejecución<textarea name="cues" rows="2" maxlength="600" placeholder="Lo que el cliente debe cuidar al ejecutarlo">${value('cues')}</textarea></label>
    <label class="checkbox-line"><input type="checkbox" name="usesWeight"${exercise?.usesWeight ? ' checked' : ''} /> Lleva peso</label>
    <p class="section-note">Si lo marcas, al armar una rutina aparecerá el campo para anotar la carga. Se clasificó solo a partir de la máquina y el implemento; corrígelo si falló.</p>
    <button class="primary wide-button">${exercise ? 'Guardar cambios' : 'Crear ejercicio'}</button>
    ${exercise ? '<button type="button" class="secondary wide-button" id="delete-exercise">Eliminar del catálogo</button>' : ''}</form>`;
  openModal(box);

  if (exercise) document.getElementById('delete-exercise').onclick = async () => {
    if (!confirm(`¿Eliminar "${exercise.name}" del catálogo? Si tiene video, también se borra. Las rutinas ya guardadas conservan su copia.`)) return;
    try { await api(`/api/exercises/${exercise.id}`, { method: 'DELETE' }); await reloadCatalog(); modal.close(); toast('Ejercicio eliminado'); exerciseCatalogManager(); }
    catch (error) { toast(error.message, true); }
  };

  document.getElementById('exercise-form').addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(event.target);
    const body = {
      name: values.get('name').trim(), english: values.get('english').trim() || null,
      section: values.get('section'), pattern: values.get('pattern').trim() || null,
      level: values.get('level'), machine: values.get('machine').trim() || null,
      freeWeight: values.get('freeWeight').trim() || null, cues: values.get('cues').trim() || null,
      usesWeight: Boolean(values.get('usesWeight'))
    };
    try {
      event.target.classList.add('loading-state');
      if (exercise) await api(`/api/exercises/${exercise.id}`, { method: 'PATCH', body });
      else await api('/api/exercises', { method: 'POST', body });
      await reloadCatalog(); modal.close(); toast(exercise ? 'Ejercicio actualizado' : 'Ejercicio creado'); exerciseCatalogManager();
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

function videoLabelFromFilename(filename) {
  const match = String(filename).match(/opci[oó]n\s*[-_ ]?(\d+)/i);
  return match ? `Opción ${match[1]}` : 'Demostración';
}

async function exerciseVideoUploader(exercise) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">DEMOSTRACIÓN</p><h2>Video de ${escapeHtml(exercise.name)}</h2>
    <p style="color:#6f7b75">Un clip corto ejecutando el ejercicio. El cliente lo verá en su rutina para hacerlo sin asistencia.</p>
    <p class="section-note">Puedes subir varias opciones sin reemplazarlas. Se comprimen antes de subir y se les quita el audio. Si el nombre incluye "opción 1", "opción 2", etc., esa etiqueta se conservará.</p>
    <div id="exercise-video-list"><p class="empty">Cargando demostraciones…</p></div>
    <label>Etiqueta opcional para los archivos seleccionados<input id="video-label" maxlength="80" placeholder="Se toma del nombre del archivo" /></label>
    <label style="border:2px dashed #d8a7bc;border-radius:9px;padding:24px;text-align:center;color:#8c5870;cursor:pointer">
      <input id="video-file" type="file" accept="video/*" multiple hidden />Agregar demostraciones<br><small style="color:#6f7b75;font-weight:400">Se acepta lo que grabe tu teléfono</small></label>
    <div id="video-result"></div>
    `;
  openModal(box);
  const result = document.getElementById('video-result');
  const list = document.getElementById('exercise-video-list');

  const renderExisting = async () => {
    try {
      const videos = await api(`/api/exercises/${exercise.id}/videos`);
      list.innerHTML = videos.length ? `<div class="exercise-video-list">${videos.map(video => `<div class="exercise-video-list-item"><span><b>${escapeHtml(video.label || 'Demostración')}</b><small>${video.duration_seconds ? `${Math.round(Number(video.duration_seconds))} s` : 'Duración no disponible'}</small></span><button type="button" class="secondary" data-delete-exercise-video="${video.id}">Quitar</button></div>`).join('')}</div>` : '<p class="empty">Todavía no hay demostraciones.</p>';
    } catch (error) { list.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
  };
  await renderExisting();

  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-delete-exercise-video]');
    if (!button || !confirm(`¿Quitar esta demostración de "${exercise.name}"?`)) return;
    try { button.disabled = true; await api(`/api/exercises/${exercise.id}/videos/${button.dataset.deleteExerciseVideo}`, { method: 'DELETE' }); await reloadCatalog(); await renderExisting(); toast('Demostración eliminada'); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });

  document.getElementById('video-file').addEventListener('change', async event => {
    const files = [...event.target.files]; if (!files.length) return;
    const say = (title, detail) => { result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>${escapeHtml(title)}</b><span>${escapeHtml(detail)}</span></div>`; };
    try {
      const customLabel = document.getElementById('video-label').value.trim();
      for (const file of files) {
        say('Comprimiendo…', `${file.name} · ${megabytes(file.size)} de origen.`);
        const compressed = await VideoCompressor.compress(file, { onProgress: fraction => say('Comprimiendo…', `${Math.round(fraction * 100)}% de ${file.name}`) });
        if (compressed.blob.size > 40 * 1024 * 1024) throw new Error(`Aun comprimido pesa ${megabytes(compressed.blob.size)} y el máximo son 40 MB. Graba un clip más corto.`);
        const ahorro = compressed.finalSize && compressed.originalSize && compressed.finalSize < compressed.originalSize ? ` (de ${megabytes(compressed.originalSize)} a ${megabytes(compressed.finalSize)})` : '';
        say('Subiendo…', `${file.name} · ${megabytes(compressed.blob.size)}${ahorro}`);
        const target = await api(`/api/exercises/${exercise.id}/videos-upload-url`, { method: 'POST', body: { contentType: compressed.contentType, sizeBytes: compressed.blob.size } });
        const upload = await fetch(target.uploadUrl, { method: 'PUT', headers: { 'Content-Type': compressed.contentType }, body: compressed.blob });
        if (!upload.ok) throw new Error(`El almacenamiento rechazó la subida (${upload.status})`);
        await api(`/api/exercises/${exercise.id}/videos`, { method: 'POST', body: { objectKey: target.objectKey, label: customLabel || videoLabelFromFilename(file.name), durationSeconds: compressed.durationSeconds || undefined } });
      }
      await reloadCatalog(); modal.close(); toast(`${files.length} demostración${files.length === 1 ? '' : 'es'} guardada${files.length === 1 ? '' : 's'}`); exerciseCatalogManager();
    } catch (error) {
      say('No se pudo guardar el video', error.message);
      event.target.value = '';
    }
  });
}

// duplicate = true reutiliza una rutina existente como punto de partida para
// otro cliente: copia los ejercicios pero nace sin asignar y se guarda como
// rutina nueva, sin tocar la original.
// ── Demostraciones en bucle (J-110) ──────────────────────────────────────────────────────────────
// Las URLs firmadas duran 5 minutos: se piden al aparecer el ejercicio en pantalla y se reutilizan 4 minutos. Los videos se reproducen solos, en bucle y sin sonido (el navegador no deja
// autoplay con sonido) y se pausan al salir de pantalla para no gastar datos con una rutina larga.
const demosEnMemoria = new Map();
async function demosDelEjercicio(exerciseId, { renovar = false } = {}) {
  const previo = demosEnMemoria.get(exerciseId);
  if (!renovar && previo && Date.now() - previo.at < 240_000) return previo.videos;
  const respuesta = await api(`/api/exercises/${exerciseId}/video-urls`);
  demosEnMemoria.set(exerciseId, { at: Date.now(), videos: respuesta.videos });
  return respuesta.videos;
}
async function pintarDemos(caja, renovar = false) {
  try {
    const videos = await demosDelEjercicio(caja.dataset.demoEjercicio, { renovar });
    caja.innerHTML = videos.map(video => `<figure class="exercise-demo-item"><video muted loop autoplay playsinline controls preload="metadata" src="${escapeHtml(video.videoUrl)}"></video>${videos.length > 1 ? `<figcaption>${escapeHtml(video.label || 'Demostración')}</figcaption>` : ''}</figure>`).join('');
    caja.dataset.cargado = '1';
    // Si la URL firmada venció con el editor abierto, se pide otra una sola vez.
    caja.querySelectorAll('video').forEach(video => { video.addEventListener('error', () => { if (!caja.dataset.renovado) { caja.dataset.renovado = '1'; pintarDemos(caja, true); } }, { once: true }); video.play().catch(() => {}); });
  } catch (error) { caja.textContent = 'No se pudo cargar la demostración.'; caja.dataset.cargado = ''; }
}
function observarDemos(contenedor) {
  const cajas = [...contenedor.querySelectorAll('[data-demo-ejercicio]')];
  if (!cajas.length) return null;
  if (!('IntersectionObserver' in window)) { cajas.forEach(caja => pintarDemos(caja)); return null; }
  const observador = new IntersectionObserver(entradas => entradas.forEach(entrada => {
    const caja = entrada.target;
    if (entrada.isIntersecting) {
      if (!caja.dataset.cargado) pintarDemos(caja); else caja.querySelectorAll('video').forEach(video => video.play().catch(() => {}));
    } else caja.querySelectorAll('video').forEach(video => video.pause());
  }), { rootMargin: '160px' });
  cajas.forEach(caja => observador.observe(caja));
  return observador;
}

function newRoutine(routine = null, duplicate = false, propuesta = null) {
  const editing = Boolean(routine) && !duplicate;
  const initialDueOn = editing ? dateOnly(routine?.dueOn || '') : '';
  const initialStartsOn = editing ? dateOnly(routine?.startsOn || '') : '';
  // Si la propuesta viene de una clase (oferta en lugar de la clase) o de un viaje, ese contexto se conserva al regenerarla con IA: sin esto, el segundo "Proponer con IA" tiraba el vínculo con la clase o el viaje.
  const contextoPropuesta = propuesta ? Object.fromEntries(['ofertaSesionId', 'ofertaCliente', 'ofertaOrigen', 'ofertaDuracion', 'enlaceViajeId', 'enlaceCliente', 'volverA'].filter(clave => propuesta[clave] !== undefined).map(clave => [clave, propuesta[clave]])) : {};
  const content = formFromTemplate('new-routine-template'); openModal(content, true);
  // OJO: openModal MUEVE los nodos del fragmento al diálogo, así que `content` queda vacío. Todo lo que sigue se busca en el formulario ya montado: antes se consultaba el fragmento vacío,
  // saltaba un TypeError al abrir "Editar" o "Reutilizar" y el editor se quedaba sin conectar (ningún botón respondía). Esto estaba así desde la primera versión del editor.
  const formularioRutina = document.getElementById('routine-form');
  if (routine) {
    formularioRutina.querySelector('h2').textContent = editing ? 'Editar rutina' : 'Reutilizar rutina';
    formularioRutina.querySelector('[name="title"]').value = routine.title;
    formularioRutina.querySelector('[name="description"]').value = routine.description;
    formularioRutina.querySelector('[name="sessions"]').value = routine.sessions;
    formularioRutina.querySelector('button.primary').textContent = editing ? 'Guardar cambios' : 'Guardar rutina completa';
    if (editing) {
      const aviso = document.createElement('p');
      aviso.className = 'section-note';
      aviso.textContent = 'Puedes agregar, quitar, cambiar y mover ejercicios entre bloques. El cliente asignado se conserva; la fecha límite sí puede cambiarse.';
      formularioRutina.prepend(aviso);
    }
  }
  const clientSelect = document.getElementById('routine-client');
  data.clients.forEach(client => clientSelect.add(new Option(`${client.name}${client.status === 'Activo' ? '' : ` · ${client.status}`}`, client.id)));
  // Una copia nace sin cliente a propósito: se está reutilizando justamente
  // porque va para otra persona, y heredar al cliente original invitaría a
  // pisarle la rutina sin darse cuenta.
  if (editing && routine?.assignedClientIds?.[0]) clientSelect.value = routine.assignedClientIds[0];
  if (editing) {
    clientSelect.disabled = true;
    clientSelect.closest('label')?.insertAdjacentHTML('beforeend', '<small>El cliente asignado se conserva al editar; puedes cambiar la fecha límite.</small>');
  }
  document.getElementById('routine-uses').innerHTML = opcionesDeUsos();
  document.getElementById('routine-uses-wrap').hidden = editing;
  if (editing && routine?.dueOn) document.getElementById('routine-due').value = dateOnly(routine.dueOn);
  if (editing && routine?.startsOn) document.getElementById('routine-starts').value = dateOnly(routine.startsOn);
  if (editing && !routine?.assignedClientIds?.length) {
    const due = document.getElementById('routine-due'); due.disabled = true;
    due.closest('label')?.insertAdjacentHTML('beforeend', '<small>Asigna la rutina a un cliente para ponerle fecha.</small>');
  }
  // Rutinas sueltas: si el cliente tiene ventas vigentes, la rutina puede asignarse "con cargo" a una de ellas y toma su ventana.
  const presetBono = routineEditorPreset; routineEditorPreset = null;
  const volverA = presetBono?.volverA || propuesta?.volverA || null;
  let cargarBonos = null;
  if (!editing) {
    document.getElementById('routine-cycle-fields')?.insertAdjacentHTML('afterend', '<label id="routine-entitlement-wrap" hidden>Con cargo a rutinas sueltas<select name="entitlementId" id="routine-entitlement"></select><small id="routine-entitlement-help"></small></label>');
    const bonoWrap = document.getElementById('routine-entitlement-wrap'); const bonoSelect = document.getElementById('routine-entitlement'); const bonoHelp = document.getElementById('routine-entitlement-help');
    let bonos = []; let turnoBonos = 0;
    const aplicarBono = () => {
      const bono = bonos.find(item => item.id === bonoSelect.value);
      bonoHelp.textContent = bono ? `Disponible del ${fechaCorta(bono.availableFrom)} al ${fechaCorta(bono.availableUntil)}. La rutina empieza cuando abre la ventana y vale hasta su último día. Quedan ${bono.remaining} de ${bono.quantity} por enviar.` : 'Sin cargo a una venta suelta: se usa la fecha que pongas arriba.';
      if (bono) { const hoyClave = dateKey(new Date()); document.getElementById('routine-starts').value = bono.availableFrom > hoyClave ? bono.availableFrom : hoyClave; document.getElementById('routine-due').value = bono.availableUntil; }
    };
    cargarBonos = async preseleccion => {
      const turno = ++turnoBonos; let recibidos = [];
      bonos = []; bonoSelect.replaceChildren(new Option('Sin cargo a una venta suelta', ''));
      if (clientSelect.value) { try { recibidos = (await api(`/api/clients/${encodeURIComponent(clientSelect.value)}/routine-entitlements`)).filter(item => ['active', 'upcoming'].includes(item.status)); } catch { recibidos = []; } }
      if (turno !== turnoBonos) return; // se eligió otro cliente mientras respondía
      bonos = recibidos;
      bonos.forEach(item => bonoSelect.add(new Option(`${item.quantity} suelta${item.quantity === 1 ? '' : 's'} · ${fechaCorta(item.availableFrom)} al ${fechaCorta(item.availableUntil)} · quedan ${item.remaining}`, item.id)));
      bonoWrap.hidden = !bonos.length;
      if (preseleccion && bonos.some(item => item.id === preseleccion)) { bonoSelect.value = preseleccion; aplicarBono(); }
    };
    bonoSelect.addEventListener('change', aplicarBono);
    clientSelect.addEventListener('change', () => cargarBonos());
    if (presetBono?.clientId) clientSelect.value = presetBono.clientId;
    cargarBonos(presetBono?.entitlementId);
  }
  const categorySelect = document.getElementById('exercise-category');
  const levelSelect = document.getElementById('exercise-level');
  const exerciseSelect = document.getElementById('exercise-choice');
  const reference = document.getElementById('exercise-reference');
  const selectedList = document.getElementById('selected-exercises');
  const exerciseCount = document.getElementById('exercise-count');
  const selectedExercises = routine ? routine.exercises.map(exercise => typeof exercise === 'string' ? { name: exercise, category: 'Importado', level: '', sets: 3, reps: '10' } : { ...exercise }) : [];
  const sectionsWithExercises = exerciseSectionOrder.filter(section => section === 'total_body' || exerciseCatalog.some(exercise => exercise.section === section));
  sectionsWithExercises.forEach(section => categorySelect.add(new Option(exerciseSectionLabels[section], section)));
  categorySelect.value = 'total_body';
  [...new Set(exerciseCatalog.map(exercise => exercise.level))].forEach(level => levelSelect.add(new Option(level, level)));

  const currentExercise = () => exerciseCatalog.find(exercise => exercise.id === exerciseSelect.value);
  const renderReference = () => {
    const exercise = currentExercise();
    // El video se abre aquí mismo, no en otro modal: reemplazar el modal
    // borraría la rutina a medio armar.
    reference.innerHTML = exercise ? `<div><b>${escapeHtml(exercise.name)}</b><span>${escapeHtml([exercise.english, exerciseSectionLabels[exercise.section], exercise.pattern].filter(Boolean).join(' · '))}</span></div><span class="exercise-level">${escapeHtml(exercise.level)}</span><small><b>Con máquina:</b> ${escapeHtml(exercise.machine)}<br><b>Sin máquina:</b> ${escapeHtml(exercise.freeWeight)}${exercise.cues ? `<br><b>Ejecución:</b> ${escapeHtml(exercise.cues)}` : ''}${exercise.hasVideo ? '' : '<br>Sin video: el cliente no podrá verlo ejecutado.'}</small>${exercise.hasVideo ? `<button type="button" class="secondary session-use exercise-video-toggle" data-play-exercise="${exercise.id}" data-video-target="refvideo-${exercise.id}">▶ Ver cómo se hace</button><div class="exercise-video" id="refvideo-${exercise.id}" hidden></div>` : ''}` : '<p class="empty">No hay ejercicios con estos filtros.</p>';
  };
  const renderChoices = () => {
    const choices = exerciseCatalog.filter(exercise =>
      (categorySelect.value === 'total_body' || exercise.section === categorySelect.value)
      && (!levelSelect.value || exercise.level === levelSelect.value));
    exerciseSelect.replaceChildren(...choices.map(exercise => new Option(
      `${exercise.hasVideo ? '▶ ' : ''}${exercise.name}${exercise.english ? ` · ${exercise.english}` : ''}`, exercise.id)));
    renderReference();
  };
  // Propuesta con IA: rellena el formulario y lo deja para revisar. No guarda
  // nada — asignar una rutina a una persona es criterio de la entrenadora, no
  // del modelo, y más aún cuando hay lesiones de por medio.
  // El panel de IA vive dentro del editor y no reemplaza el modal: así la rutina a medio armar
  // sigue visible y no se pierde si la IA falla o tarda.
  const panelIA = document.createElement('div');
  panelIA.className = 'exercise-reference ia-panel';
  panelIA.hidden = true;
  formularioRutina.querySelector('.routine-exercise-plan').before(panelIA);
  const abrirPanelIA = ({ titulo, descripcion, etiqueta, placeholder, minimo, extra = '', textoBoton, enviar }) => {
    panelIA.innerHTML = `<div class="ia-panel-texto"><p class="eyebrow">ENTRENAMIENTO</p><h3>${titulo}</h3><p class="section-note">${descripcion}</p></div>
      <label>${etiqueta}<textarea rows="3" maxlength="600" placeholder="${placeholder}"></textarea></label>${extra}
      <div class="ia-panel-acciones"><button type="button" class="primary" data-enviar>${textoBoton}</button><button type="button" class="secondary" data-cerrar>Cancelar</button></div>`;
    panelIA.hidden = false;
    const boton = panelIA.querySelector('[data-enviar]');
    panelIA.querySelector('[data-cerrar]').onclick = () => { panelIA.hidden = true; };
    boton.onclick = async () => {
      const texto = panelIA.querySelector('textarea').value.trim();
      if (texto.length < minimo) { toast(`Escribe al menos ${minimo} caracteres`, true); return; }
      boton.disabled = true; boton.textContent = 'Pensando…';
      try { await enviar(texto); panelIA.hidden = true; }
      catch (error) { toast(error.message, true); }
      finally { boton.disabled = false; boton.textContent = textoBoton; }
    };
    panelIA.querySelector('textarea').focus();
    panelIA.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  document.getElementById('routine-suggest').onclick = () => abrirPanelIA({
    titulo: 'Proponer con IA',
    descripcion: 'Describe lo que buscas. Se usarán sólo ejercicios de tu catálogo, y se tendrán en cuenta las lesiones del cliente y sus rutinas recientes.',
    etiqueta: 'Qué quieres para esta rutina',
    placeholder: 'Ej. Rutina de 45 min: espalda, tríceps y pierna. Tiene disponible: mancuernas y bandas',
    minimo: 10,
    extra: '<label class="checkbox-line"><input type="checkbox" name="repeat" /> Repetir los mismos grupos musculares aunque se hayan trabajado hace poco</label>',
    textoBoton: 'Proponer',
    enviar: async texto => {
      const generada = await api('/api/routines/suggest', { method: 'POST', body: {
        description: texto,
        clientId: clientSelect.value || undefined,
        repeatMuscleGroups: panelIA.querySelector('[name="repeat"]').checked,
        forClient: Boolean(contextoPropuesta.ofertaSesionId),
        forTravel: Boolean(contextoPropuesta.enlaceViajeId),
        durationMinutes: contextoPropuesta.ofertaDuracion || (contextoPropuesta.enlaceViajeId ? 40 : undefined)
      } });
      // La propuesta reemplaza lo que había, sin cerrar la ventana: cerrarla y abrirla dejaba el foco en la ×.
      terminarBorrador();
      // Se pasa como argumento y no por un evento en window: cada apertura
      // del formulario registraba un escucha que sólo se retiraba al
      // dispararse, así que los de las veces anteriores seguían vivos y la
      // nota de la propuesta salía repetida una vez por cada uno.
      newRoutine(null, false, { ...generada, ...contextoPropuesta, ...(volverA ? { volverA } : {}), clientId: clientSelect.value || '' });
      modal.scrollTop = 0;
    }
  });
  let intentosModificacion = 0;
  const MAX_INTENTOS_MODIFICACION = 10;
  const botonModificar = document.getElementById('routine-modify-ai');
  const actualizarBotonModificar = () => { if (botonModificar) botonModificar.hidden = selectedExercises.length === 0; };
  const aplicarRespuestaIA = generada => {
    selectedExercises.splice(0, selectedExercises.length, ...generada.exercises.map(ejercicioDesdeCatalogo));
    renderSelected();
    if (generada.title) formularioRutina.querySelector('[name="title"]').value = generada.title;
    if (generada.description) formularioRutina.querySelector('[name="description"]').value = generada.description;
    if (generada.sessionsPerWeek) formularioRutina.querySelector('[name="sessions"]').value = generada.sessionsPerWeek;
    const avisos = [];
    if (generada.rationale) avisos.push(generada.rationale);
    if (generada.descartados?.length) avisos.push(`Se descartaron por no estar en tu catálogo: ${generada.descartados.join(', ')}.`);
    avisos.push(`Intento ${intentosModificacion} de ${MAX_INTENTOS_MODIFICACION}. Revísala antes de guardar.`);
    formularioRutina.querySelectorAll('.aviso-ambito').forEach(n => n.remove());
    const nota = document.createElement('p');
    nota.className = 'section-note aviso-ambito';
    nota.textContent = avisos.join(' ');
    formularioRutina.prepend(nota);
    if (intentosModificacion >= MAX_INTENTOS_MODIFICACION) { botonModificar.disabled = true; botonModificar.textContent = '✦ Límite alcanzado'; }
    toast('Modificación lista · revísala antes de guardar');
  };
  botonModificar.onclick = () => {
    if (intentosModificacion >= MAX_INTENTOS_MODIFICACION) { toast('Alcanzaste el límite de 10 modificaciones con IA', true); return; }
    abrirPanelIA({
      titulo: 'Modificar con IA',
      descripcion: `Describe qué quieres cambiar. La IA devolverá la rutina modificada aquí mismo para que la revises antes de guardar. Intento ${intentosModificacion + 1} de ${MAX_INTENTOS_MODIFICACION}.`,
      etiqueta: '¿Qué quieres cambiar?',
      placeholder: 'Ej. Reemplaza la sentadilla por peso muerto. Agrega 10 min de calentamiento con bandas.',
      minimo: 5,
      textoBoton: 'Aplicar cambios',
      enviar: async texto => {
        const contexto = {
          existingExercises: selectedExercises.map(e => ({ name: e.name, sets: e.sets, reps: e.reps, notes: e.notes, block: e.block, rounds: e.rounds })),
          existingTitle: formularioRutina.querySelector('[name="title"]').value || undefined,
          existingDescription: formularioRutina.querySelector('[name="description"]')?.value || undefined,
          existingSessionsPerWeek: Number(formularioRutina.querySelector('[name="sessions"]')?.value) || undefined
        };
        const generada = editing && routine?.id
          ? await api(`/api/routines/${encodeURIComponent(routine.id)}/modify`, { method: 'POST', body: { instruction: texto, ...contexto } })
          : await api('/api/routines/suggest', { method: 'POST', body: { description: texto, clientId: clientSelect.value || undefined, ...contexto } });
        intentosModificacion++;
        aplicarRespuestaIA(generada);
      }
    });
  };
  // Se aplica al final del montaje, cuando renderSelected y la lista ya existen.
  const aplicarPropuesta = () => {
    selectedExercises.splice(0, selectedExercises.length, ...propuesta.exercises.map(ejercicioDesdeCatalogo));
    renderSelected();
    const avisos = [];
    if (propuesta.rationale) avisos.push(propuesta.rationale);
    if (propuesta.avoided?.length) avisos.push(`Se evitó repetir: ${propuesta.avoided.join(', ')}.`);
    if (propuesta.descartados?.length) avisos.push(`Se descartaron por no estar en tu catálogo: ${propuesta.descartados.join(', ')}.`);
    avisos.push('La propuesta es editable: puedes agregar o quitar ejercicios del catálogo y asignarlos a un bloque o dejarlos sueltos.');
    // La IA no inventa cargas: no conoce al cliente. Eileen las fija a su criterio.
    if (selectedExercises.some(item => admitePeso(exerciseCatalog.find(entrada => entrada.id === item.catalogId || entrada.name === item.name)))) avisos.push('Fija el peso de los ejercicios con carga.');
    if (avisos.length) {
      const nota = document.createElement('p');
      nota.className = 'section-note aviso-ambito';
      nota.textContent = `${avisos.join(' ')} Revísala antes de guardar.`;
      document.getElementById('routine-form').prepend(nota);
    }
    toast('Propuesta lista · revísala antes de guardar');
  };

  let observadorDemos = null;
  let bloqueTamano = 3; let bloqueRondas = 3;
  // Mover un ejercicio a un bloque lo deja al final del tramo de ese bloque (los bloques siguen contiguos); "sin bloque" lo manda al final de la lista; "nuevo" abre el bloque siguiente.
  const colocarEnBloque = (item, destino) => {
    const posicion = selectedExercises.indexOf(item); if (posicion >= 0) selectedExercises.splice(posicion, 1);
    const maximo = Math.max(0, ...selectedExercises.map(otro => Number(otro.block) || 0));
    const bloque = destino === 'nuevo' ? maximo + 1 : Number(destino) || 0;
    if (!bloque) { delete item.block; delete item.rounds; selectedExercises.push(item); return; }
    const companero = selectedExercises.find(otro => otro.block === bloque);
    let ultimo = -1; selectedExercises.forEach((otro, k) => { if (otro.block === bloque) ultimo = k; });
    item.block = bloque; item.rounds = companero?.rounds || 3; item.sets = item.rounds;
    selectedExercises.splice(ultimo >= 0 ? ultimo + 1 : selectedExercises.length, 0, item);
  };
  const agregarEjercicio = item => {
    selectedExercises.push(item);
    const destino = document.getElementById('agregar-a')?.value || '';
    if (destino) colocarEnBloque(item, destino);
    renderSelected();
    const filas = selectedList.querySelectorAll('.selected-exercise'); filas[selectedExercises.indexOf(item)]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const renderSelected = () => {
    observadorDemos?.disconnect();
    normalizarBloques(selectedExercises);
    // "Agregar a": sin bloque, cualquiera de los bloques actuales o uno nuevo. Con bloques, lo natural es seguir en el último.
    const agregarA = document.getElementById('agregar-a');
    if (agregarA) {
      const total = Math.max(0, ...selectedExercises.map(otro => Number(otro.block) || 0));
      const previo = agregarA.value;
      agregarA.innerHTML = `<option value="">Sin bloque (suelto)</option>${Array.from({ length: total }, (_, n) => `<option value="${n + 1}">Bloque ${n + 1}</option>`).join('')}<option value="nuevo">Un bloque nuevo (${total + 1})</option>`;
      agregarA.value = [...agregarA.options].some(o => o.value === previo) ? previo : (total ? String(total) : '');
    }
    selectedList.replaceChildren();
    exerciseCount.textContent = `${selectedExercises.length} ejercicio${selectedExercises.length !== 1 ? 's' : ''}`;
    actualizarBotonModificar();
    if (!selectedExercises.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'Todavía no has agregado ejercicios. Usa el selector superior para construir la rutina.'; selectedList.append(empty); return;
    }
    // Armar bloques de un golpe (J-113): "bloques de 3 ejercicios con 3 rondas". Después se puede cambiar el bloque de cada ejercicio y las rondas de cada bloque.
    if (selectedExercises.length >= 2) {
      const herramienta = document.createElement('div'); herramienta.className = 'bloques-herramienta';
      const opciones = (valores, elegido) => valores.map(valor => `<option value="${valor}" ${valor === elegido ? 'selected' : ''}>${valor}</option>`).join('');
      herramienta.innerHTML = `<span>Dividir en bloques de</span><select id="bloque-tamano" aria-label="Ejercicios por bloque">${opciones([2, 3, 4, 5, 6], bloqueTamano)}</select><span>ejercicios, con</span><select id="bloque-rondas" aria-label="Rondas por bloque">${opciones([1, 2, 3, 4, 5, 6], bloqueRondas)}</select><span>rondas</span><button type="button" class="secondary" id="armar-bloques">Armar bloques</button>${selectedExercises.some(item => item.block) ? '<button type="button" class="secondary" id="quitar-bloques">Quitar bloques</button>' : ''}`;
      selectedList.append(herramienta);
      herramienta.querySelector('#armar-bloques').onclick = () => {
        bloqueTamano = Number(herramienta.querySelector('#bloque-tamano').value); bloqueRondas = Number(herramienta.querySelector('#bloque-rondas').value);
        selectedExercises.forEach((item, posicion) => { item.block = Math.floor(posicion / bloqueTamano) + 1; item.rounds = bloqueRondas; item.sets = bloqueRondas; });
        renderSelected();
      };
      herramienta.querySelector('#quitar-bloques')?.addEventListener('click', () => { selectedExercises.forEach(item => { delete item.block; delete item.rounds; if (item.sets > 6) item.sets = 3; }); renderSelected(); });
    }
    // Si el cliente ya usó pesos en rutinas anteriores, se pueden traer todos de una vez; cada uno se puede cambiar después.
    const pendientes = selectedExercises.filter(item => !item.weight && pesosPrevios[item.name]);
    if (pendientes.length) {
      const traer = document.createElement('button'); traer.type = 'button'; traer.className = 'secondary usar-ultimos-pesos';
      traer.textContent = `Usar los últimos pesos del cliente (${pendientes.length})`;
      traer.onclick = () => { pendientes.forEach(item => { item.weight = pesosPrevios[item.name].weight; }); renderSelected(); };
      selectedList.append(traer);
    }
    selectedExercises.forEach((exercise, index) => {
      // Cabecera del bloque, con sus rondas editables (valen para todo el bloque).
      if (exercise.block && (index === 0 || selectedExercises[index - 1].block !== exercise.block)) {
        const cabecera = document.createElement('div'); cabecera.className = 'bloque-cabecera';
        cabecera.innerHTML = `<b>Bloque ${exercise.block}</b><label>Rondas <input type="number" min="1" max="10" value="${exercise.rounds || 3}" data-bloque-rondas="${exercise.block}" /></label><small>Los ejercicios se hacen seguidos y se repite el bloque.</small>`;
        selectedList.append(cabecera);
      } else if (!exercise.block && index > 0 && selectedExercises[index - 1].block) {
        const suelto = document.createElement('div'); suelto.className = 'bloque-cabecera suelto'; suelto.innerHTML = '<b>Sin bloque</b><small>Ejercicios sueltos, con sus series.</small>'; selectedList.append(suelto);
      }
      const row = document.createElement('div'); row.className = 'selected-exercise';
      const order = document.createElement('span'); order.className = 'selected-exercise-number'; order.textContent = String(index + 1);
      const copy = document.createElement('div'); const name = document.createElement('b'); const details = document.createElement('span');
      name.textContent = exercise.name; details.textContent = [exercise.category, exercise.level].filter(Boolean).join(' · '); copy.append(name, details);
      const mover = document.createElement('div'); mover.className = 'mover-ejercicio';
      mover.innerHTML = `<button type="button" class="secondary" data-mover-ejercicio="${index}" data-dir="-1" aria-label="Subir ${escapeHtml(exercise.name)}" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" class="secondary" data-mover-ejercicio="${index}" data-dir="1" aria-label="Bajar ${escapeHtml(exercise.name)}" ${index === selectedExercises.length - 1 ? 'disabled' : ''}>↓</button>`;
      copy.append(mover);
      const dose = document.createElement('div'); dose.className = 'selected-exercise-dose';
      const setsLabel = document.createElement('label'); setsLabel.className = 'selected-exercise-field'; const setsTitle = document.createElement('span'); setsTitle.textContent = 'Series'; const sets = document.createElement('input'); sets.type = 'number'; sets.min = '1'; sets.max = '20'; sets.value = exercise.sets; sets.dataset.exerciseSets = String(index); setsLabel.append(setsTitle, sets);
      const repsLabel = document.createElement('label'); repsLabel.className = 'selected-exercise-field'; const repsTitle = document.createElement('span'); repsTitle.textContent = 'Repeticiones / tiempo'; const reps = document.createElement('input'); reps.maxLength = 160; reps.value = exercise.reps; reps.dataset.exerciseReps = String(index); repsLabel.append(repsTitle, reps);
      // Un ejercicio de bloque no lleva series propias: sus rondas son las del bloque.
      const bloqueLabel = document.createElement('label'); bloqueLabel.className = 'selected-exercise-field campo-bloque';
      const maxBloque = Math.max(0, ...selectedExercises.map(item => item.block || 0));
      bloqueLabel.innerHTML = `<span>Bloque</span><select data-exercise-block="${index}"><option value="" ${exercise.block ? '' : 'selected'}>Sin bloque</option>${Array.from({ length: Math.min(20, maxBloque) }, (_, n) => `<option value="${n + 1}" ${exercise.block === n + 1 ? 'selected' : ''}>Bloque ${n + 1}</option>`).join('')}<option value="nuevo">Bloque nuevo (${maxBloque + 1})</option></select>`;
      // Cambiar por otro ejercicio del catálogo (agrupados por sección).
      const cambiarLabel = document.createElement('label'); cambiarLabel.className = 'selected-exercise-field campo-bloque';
      const porSeccion = exerciseSectionOrder.filter(seccion => seccion !== 'total_body').map(seccion => ({ seccion, lista: exerciseCatalog.filter(entrada => entrada.section === seccion) })).filter(grupo => grupo.lista.length);
      cambiarLabel.innerHTML = `<span>Cambiar por otro ejercicio</span><select data-cambiar-ejercicio="${index}"><option value="">Elegir otro…</option>${porSeccion.map(grupo => `<optgroup label="${escapeHtml(exerciseSectionLabels[grupo.seccion] || grupo.seccion)}">${grupo.lista.map(entrada => `<option value="${entrada.id}">${escapeHtml(entrada.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
      if (exercise.block) dose.append(bloqueLabel, cambiarLabel, repsLabel); else dose.append(bloqueLabel, cambiarLabel, setsLabel, repsLabel);
      // El peso sólo se pide donde tiene sentido: una plancha o la caminadora
      // no llevan kilos, y pedirlos en todos llenaría la rutina de huecos.
      const enCatalogo = exerciseCatalog.find(item => item.id === exercise.catalogId || item.name === exercise.name);
      if (admitePeso(enCatalogo)) {
        const pesoLabel = document.createElement('label'); pesoLabel.className = 'selected-exercise-field';
        const pesoTitulo = document.createElement('span'); pesoTitulo.textContent = 'Peso';
        const peso = document.createElement('input');
        peso.maxLength = 160; peso.value = exercise.weight || '';
        peso.dataset.exerciseWeight = String(index);
        // Nace en blanco a propósito. Lo que el cliente levantó la última vez
        // se ofrece como pista, no se rellena: el peso de hoy lo decide quien
        // lo tiene delante, y arrastrar el de hace dos meses sería colar un
        // número que nadie revisó.
        const anterior = pesosPrevios[exercise.name];
        peso.placeholder = anterior ? `Antes: ${anterior.weight}` : 'Ej. 20 lb';
        if (anterior) peso.title = `La última vez usó ${anterior.weight} (${anterior.on})`;
        pesoLabel.append(pesoTitulo, peso);
        const equivalencia = document.createElement('small');
        equivalencia.className = 'peso-equivalencia';
        const pintarEquivalencia = () => { equivalencia.textContent = equivalenciaPeso(peso.value); };
        pintarEquivalencia();
        peso.addEventListener('input', pintarEquivalencia);
        pesoLabel.append(equivalencia);
        if (anterior) {
          const pista = document.createElement('small');
          pista.className = 'peso-anterior';
          pista.textContent = `Última vez: ${anterior.weight} · ${anterior.on}`;
          pista.tabIndex = 0; pista.role = 'button';
          pista.onclick = () => {
            peso.value = anterior.weight;
            selectedExercises[index].weight = anterior.weight;
            peso.dispatchEvent(new Event('input'));
          };
          pesoLabel.append(pista);
        }
        dose.append(pesoLabel);
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'exercise-remove'; remove.dataset.removeExercise = String(index); remove.setAttribute('aria-label', `Quitar ${exercise.name}`); remove.textContent = '×';
      row.append(order, copy, dose, remove);
      // La demostración del catálogo se ve aquí mismo, en bucle y sin sonido, para revisar la rutina sin abrir ejercicio por ejercicio (J-110). Se carga al aparecer en pantalla.
      if (enCatalogo?.hasVideo) {
        const demo = document.createElement('div'); demo.className = 'exercise-demo'; demo.dataset.demoEjercicio = enCatalogo.id;
        demo.innerHTML = '<span class="exercise-demo-espera">Cargando demostración…</span>'; row.append(demo);
      } else {
        const sin = document.createElement('small'); sin.className = 'exercise-demo-sin'; sin.textContent = enCatalogo ? 'Sin video de demostración todavía' : 'Ejercicio fuera del catálogo · sin demostración'; row.append(sin);
      }
      selectedList.append(row);
    });
    observadorDemos = observarDemos(selectedList);
  };
  // Se copia explícitamente lo que la rutina necesita guardar. catalogId es lo
  // que después permite al portal encontrar el video del ejercicio.
  // Pesos que este cliente ya manejó. Se piden al elegir cliente, porque
  // dependen de él y no de la rutina.
  let pesosPrevios = {};
  const cargarPesosPrevios = async () => {
    const id = clientSelect.value;
    pesosPrevios = id ? await api(`/api/clients/${id}/exercise-weights`).catch(() => ({})) : {};
    renderSelected();
  };
  clientSelect.addEventListener('change', () => void cargarPesosPrevios());
  if (clientSelect.value) void cargarPesosPrevios();

  const prescription = exercise => ({
    catalogId: exercise.id, name: exercise.name, english: exercise.english,
    category: exerciseSectionLabels[exercise.section] || exercise.section,
    level: exercise.level, machine: exercise.machine, freeWeight: exercise.freeWeight,
    sets: Number(document.getElementById('exercise-sets').value) || 3,
    reps: document.getElementById('exercise-reps').value.trim() || '10'
  });
  categorySelect.addEventListener('change', renderChoices); levelSelect.addEventListener('change', renderChoices); exerciseSelect.addEventListener('change', renderReference);
  document.getElementById('add-exercise').insertAdjacentHTML('beforebegin', '<label class="campo-agregar-a">Agregar a<select id="agregar-a"></select></label>');
  renderSelected();
  document.getElementById('add-exercise').addEventListener('click', () => { const exercise = currentExercise(); if (!exercise) return; agregarEjercicio(prescription(exercise)); });
  document.getElementById('add-custom-exercise').addEventListener('click', () => {
    const input = document.getElementById('custom-exercise'); const name = input.value.trim(); if (!name) return;
    agregarEjercicio({ name, category: 'Personalizado', level: 'Personalizado', sets: Number(document.getElementById('exercise-sets').value) || 3, reps: document.getElementById('exercise-reps').value.trim() || '10' });
    input.value = ''; renderSelected();
  });
  selectedList.addEventListener('change', event => {
    if (!event.target.matches('[data-exercise-block]')) return;
    const item = selectedExercises[Number(event.target.dataset.exerciseBlock)]; if (!item) return;
    colocarEnBloque(item, event.target.value);
    renderSelected();
  });
  // Cambiar un ejercicio por otro del catálogo conservando su lugar, su bloque y sus repeticiones (el peso y las notas eran del ejercicio anterior).
  selectedList.addEventListener('change', event => {
    if (!event.target.matches('[data-cambiar-ejercicio]')) return;
    const item = selectedExercises[Number(event.target.dataset.cambiarEjercicio)]; const nuevo = exerciseCatalog.find(entrada => entrada.id === event.target.value);
    if (!item || !nuevo) return;
    Object.assign(item, { catalogId: nuevo.id, name: nuevo.name, english: nuevo.english, category: exerciseSectionLabels[nuevo.section] || nuevo.section, level: nuevo.level, machine: nuevo.machine, freeWeight: nuevo.freeWeight });
    delete item.notes; if (!admitePeso(nuevo)) delete item.weight;
    renderSelected(); toast(`Cambiado por ${nuevo.name}`);
  });
  // Subir o bajar un ejercicio dentro de la lista (también para pasarlo de un bloque a otro junto a su vecino).
  selectedList.addEventListener('click', event => {
    const boton = event.target.closest('[data-mover-ejercicio]'); if (!boton) return;
    const posicion = Number(boton.dataset.moverEjercicio); const destino = posicion + Number(boton.dataset.dir);
    if (destino < 0 || destino >= selectedExercises.length) return;
    [selectedExercises[posicion], selectedExercises[destino]] = [selectedExercises[destino], selectedExercises[posicion]];
    renderSelected();
  });
  selectedList.addEventListener('click', event => { const button = event.target.closest('[data-remove-exercise]'); if (!button) return; selectedExercises.splice(Number(button.dataset.removeExercise), 1); renderSelected(); });
  selectedList.addEventListener('input', event => {
    if (event.target.matches('[data-bloque-rondas]')) {
      const rondas = Math.max(1, Math.min(10, Number(event.target.value) || 1));
      selectedExercises.filter(item => item.block === Number(event.target.dataset.bloqueRondas)).forEach(item => { item.rounds = rondas; item.sets = rondas; });
    }
    if (event.target.matches('[data-exercise-sets]')) selectedExercises[Number(event.target.dataset.exerciseSets)].sets = Math.max(1, Math.min(20, Number(event.target.value) || 1));
    if (event.target.matches('[data-exercise-reps]')) selectedExercises[Number(event.target.dataset.exerciseReps)].reps = event.target.value.trim() || '1';
    // El peso puede quedarse vacío: no todos los días se anota, y forzar un
    // valor inventaría una carga que nadie usó.
    if (event.target.matches('[data-exercise-weight]')) selectedExercises[Number(event.target.dataset.exerciseWeight)].weight = event.target.value.trim();
  });
  renderChoices(); renderSelected();
  // Si se viene de la propuesta con IA, se vuelca aquí: ya existe el formulario
  // y la lista de ejercicios.
  if (propuesta) {
    const form = document.getElementById('routine-form');
    if (propuesta.enlaceViajeId) {
      const aviso = document.createElement('p'); aviso.className = 'conflict-warn';
      aviso.innerHTML = `Rutina de viaje para <b>${escapeHtml(propuesta.enlaceCliente || 'el cliente')}</b>. Al guardarla podrás enviársela por un <b>enlace temporal</b>, elegir su vigencia y compartirlo por WhatsApp.`;
      form.prepend(aviso);
    }
    if (propuesta.ofertaSesionId) {
      const aviso = document.createElement('p'); aviso.className = 'conflict-warn';
      aviso.innerHTML = `Esta rutina se le ofrecerá a <b>${escapeHtml(propuesta.ofertaCliente || 'el cliente')}</b> <b>en lugar de su clase, y solo vale el día de la clase</b>. Al guardarla se le avisa; si la cumple ese día, la clase cuenta como realizada${propuesta.ofertaOrigen === 'client' ? '; si no la cumple, <b>la clase se da por perdida</b>' : ''}.`;
      form.prepend(aviso);
    }
    form.elements.title.value = propuesta.title;
    form.elements.description.value = propuesta.description || propuesta.title;
    form.elements.sessions.value = propuesta.sessionsPerWeek;
    if (propuesta.clientId) { clientSelect.value = propuesta.clientId; void cargarPesosPrevios(); }
    if (propuesta.exercises?.length) aplicarPropuesta();
  }
  // Borrador y aviso al cerrar. Lo que propone la IA cuenta como trabajo sin guardar desde el primer momento.
  const claveBorrador = `${currentUser?.id || ''}:${editing ? `editar-${routine.id}` : propuesta?.ofertaSesionId ? `clase-${propuesta.ofertaSesionId}` : propuesta?.enlaceViajeId ? `viaje-${propuesta.enlaceViajeId}` : 'nueva'}`;
  const camposBorrador = ['title', 'description', 'sessions', 'client', 'startsOn', 'dueOn', 'entitlementId'];
  const estadoActual = () => ({ campos: Object.fromEntries(camposBorrador.filter(nombre => formularioRutina.elements[nombre]).map(nombre => [nombre, formularioRutina.elements[nombre].value])), ejercicios: selectedExercises });
  const ejerciciosIniciales = propuesta?.exercises?.length ? '' : JSON.stringify(selectedExercises);
  let tocada = false; let terminada = false; let ultimoGuardado = '';
  const hayCambios = () => !terminada && (tocada || JSON.stringify(selectedExercises) !== ejerciciosIniciales);
  const guardarBorrador = () => {
    if (!formularioRutina.isConnected || !hayCambios()) return;
    const estado = estadoActual(); const texto = JSON.stringify(estado);
    if (texto !== ultimoGuardado) { ultimoGuardado = texto; borradoresDeRutina.guardar(claveBorrador, estado); }
  };
  const terminarBorrador = () => { terminada = true; borradoresDeRutina.borrar(claveBorrador); };
  const marcarTocada = event => { if (camposBorrador.includes(event.target.name)) tocada = true; };
  formularioRutina.addEventListener('input', marcarTocada); formularioRutina.addEventListener('change', marcarTocada);
  protegidoDelModal = { hayCambios, guardar: guardarBorrador, descartar: terminarBorrador };
  const vigilarBorrador = () => {
    const reloj = setInterval(() => { if (!formularioRutina.isConnected || terminada) { clearInterval(reloj); document.removeEventListener('visibilitychange', guardarBorrador); return; } guardarBorrador(); }, 1000);
    document.addEventListener('visibilitychange', guardarBorrador);
  };
  const recuperarBorrador = async guardado => {
    const { campos } = guardado; tocada = true;
    selectedExercises.splice(0, selectedExercises.length, ...guardado.ejercicios);
    formularioRutina.querySelectorAll('.aviso-ambito').forEach(nota => nota.remove());
    for (const [nombre, valor] of Object.entries(campos)) if (nombre !== 'entitlementId' && !(nombre === 'client' && editing) && formularioRutina.elements[nombre]) formularioRutina.elements[nombre].value = valor;
    renderSelected();
    await Promise.all([cargarPesosPrevios(), cargarBonos?.(campos.entitlementId)]);
    // Elegir el cargo propone sus fechas: mandan las que tenía el borrador.
    for (const nombre of ['startsOn', 'dueOn']) formularioRutina.elements[nombre].value = campos[nombre] || '';
    toast('Rutina recuperada · revísala antes de guardar');
  };
  const borrador = borradoresDeRutina.leer(claveBorrador);
  if (borrador) {
    const cuando = new Date(borrador.guardadoEn);
    preguntar({ etiqueta: 'RUTINA SIN TERMINAR', titulo: '¿Continuar donde quedaste?', texto: `Hay una rutina sin guardar${borrador.campos?.title ? ` («${borrador.campos.title}»)` : ''} del ${fechaCorta(dateKey(cuando))}, con ${borrador.ejercicios.length} ejercicio${borrador.ejercicios.length === 1 ? '' : 's'}.`, si: 'Descartarla', no: 'Continuar' })
      .then(descartar => { if (!formularioRutina.isConnected) return; if (descartar) borradoresDeRutina.borrar(claveBorrador); else void recuperarBorrador(borrador); vigilarBorrador(); });
  } else vigilarBorrador();
  document.getElementById('routine-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target); const assigned = form.get('client');
    if (!selectedExercises.length) { toast('Agrega al menos un ejercicio a la rutina', true); return; }
    try {
      event.target.classList.add('loading-state');
      const cambiaConjunto = editing && !sameExerciseSetForVersion(routine.exercises || [], selectedExercises);
      let confirmVersion = false;
      if (cambiaConjunto && (Number(routine.deliveryCount || 0) > 0 || Number(routine.clients || 0) > 0)) {
        confirmVersion = await confirmarNuevaVersion(routine.deliveryClients || routine.clients || 1);
        if (!confirmVersion) { event.target.classList.remove('loading-state'); return; }
      }
      const cuerpo = { title: form.get('title'), description: form.get('description'), sessionsPerWeek: Number(form.get('sessions')), clientId: editing ? undefined : (assigned || undefined), exercises: selectedExercises };
      if (confirmVersion) cuerpo.confirmVersion = true;
      const startsOn = String(form.get('startsOn') || '');
      if (!editing || startsOn !== initialStartsOn) cuerpo.startsOn = startsOn || null;
      const dueOn = String(form.get('dueOn') || '');
      if (!editing || dueOn !== initialDueOn) cuerpo.dueOn = dueOn || null;
      if (!editing) cuerpo.maxUses = usosDelCampo(form.get('maxUses'));
      if (!editing && form.get('entitlementId')) cuerpo.entitlementId = String(form.get('entitlementId'));
      const rutaGuardado = editing ? `/api/routines/${routine.id}` : '/api/routines';
      let guardada;
      try { guardada = await apiConAvisoDeRepetido(rutaGuardado, { method: editing ? 'PATCH' : 'POST', body: cuerpo }); }
      catch (error) {
        // El servidor decide con más criterios que la pantalla si la rutina está en uso (cumplimientos, cronómetros, enlaces...). Si exige confirmar la versión y la pantalla no la había pedido, se pide ahora y se reintenta: sin esto Eileen quedaba con un error y sin forma de confirmar.
        if (error.code !== 'routine_version_required') throw error;
        if (!await confirmarNuevaVersion(error.clientCount || 1)) { event.target.classList.remove('loading-state'); return; }
        guardada = await apiConAvisoDeRepetido(rutaGuardado, { method: 'PATCH', body: { ...cuerpo, confirmVersion: true } });
      }
      if (!guardada) { event.target.classList.remove('loading-state'); return; }
      if (propuesta?.enlaceViajeId) {
        if (assigned !== propuesta.clientId) throw new Error('La rutina de viaje debe quedar asignada al mismo cliente.');
        terminarBorrador(); await loadData(); renderAll(); modal.close();
        const clienteViaje = data.clients.find(item => item.id === propuesta.clientId);
        const viajeActual = (data.travel || []).find(item => item.id === propuesta.enlaceViajeId) || null;
        enviarEnlaceRutina({ id: guardada.id, title: String(form.get('title')) }, clienteViaje, viajeActual, cuerpo.maxUses);
        return;
      }
      if (propuesta?.ofertaSesionId) {
        if (assigned !== propuesta.clientId) throw new Error('La rutina ofrecida debe quedar asignada al mismo cliente de la clase.');
        const oferta = await apiConAvisoDeRepetido(`/api/sessions/${propuesta.ofertaSesionId}/routine-offer`, { method: 'POST', body: { routineId: guardada.id, origin: propuesta.ofertaOrigen || 'trainer' } });
        if (!oferta) { event.target.classList.remove('loading-state'); return; }
        terminarBorrador(); await loadData(); renderAll(); modal.close(); toast(`Rutina ofrecida a ${propuesta.ofertaCliente || 'el cliente'} · la clase sigue pendiente`);
        return;
      }
      terminarBorrador(); await loadData(); renderAll(); modal.close();
      if (volverA && data.clients.some(item => item.id === volverA)) { clientDetail(volverA); toast('Rutina guardada y enviada al expediente'); return; }
      navigate('routines'); toast('Rutina guardada');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
async function completeSession(id) {
  try { await api(`/api/sessions/${id}/complete`, { method: 'POST' }); await loadData(); renderAll(); toast('Sesión completada'); }
  catch (error) { toast(error.message, true); }
}
// Cobrar en dos toques: abrir el selector y elegir el método. La fecha es hoy,
// que es el caso normal. Para un pago de otro día está "Otra fecha", que abre
// el formulario completo.
const metodosPago = ['Efectivo', 'Yappy', 'Transferencia bancaria', 'Tarjeta', 'Otro'];

// Barras enfrentadas por mes: ingreso y gasto lado a lado. Se eligió barras
// sobre líneas porque lo que importa aquí es la diferencia entre dos
// magnitudes en cada mes, no la tendencia de una sola.
function financeChartSvg(timeline) {
  const ancho = 560, alto = 210, izq = 46, der = 12, arriba = 16, abajo = 26;
  const tope = Math.max(1, ...timeline.map(m => Math.max(m.income, m.expense)));
  const escalaY = valor => alto - abajo - ((alto - arriba - abajo) * valor) / tope;
  const anchoMes = (ancho - izq - der) / timeline.length;
  const anchoBarra = Math.max(3, Math.min(14, anchoMes / 2.6));

  const marcas = [0, 0.5, 1].map(f => {
    const y = escalaY(tope * f);
    return `<line x1="${izq}" y1="${y}" x2="${ancho - der}" y2="${y}" stroke="#ece5e7" stroke-width="1"/><text x="${izq - 6}" y="${y + 3}" text-anchor="end" font-size="8" fill="#7c7077">${Math.round(tope * f).toLocaleString('en-US')}</text>`;
  }).join('');

  const barras = timeline.map((mes, i) => {
    const centro = izq + anchoMes * i + anchoMes / 2;
    const yIngreso = escalaY(mes.income), yGasto = escalaY(mes.expense);
    const base = alto - abajo;
    return `<rect x="${centro - anchoBarra - 1}" y="${yIngreso}" width="${anchoBarra}" height="${Math.max(0, base - yIngreso)}" rx="2" fill="#8fb89c"/>
      <rect x="${centro + 1}" y="${yGasto}" width="${anchoBarra}" height="${Math.max(0, base - yGasto)}" rx="2" fill="#dca78f"/>
      <text x="${centro}" y="${alto - 8}" text-anchor="middle" font-size="8" fill="#7c7077">${mes.month.slice(5)}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${ancho} ${alto}" class="finance-chart" role="img" aria-label="Ingresos contra gastos por mes">${marcas}${barras}</svg>
    <div class="chart-leyenda"><span><i style="background:#8fb89c"></i>Ingresos</span><span><i style="background:#dca78f"></i>Gastos</span></div>`;
}

function financeDashboard(rango = 'meses:12', mount = null) {
  const anio = new Date().getFullYear();
  const opciones = [
    ['meses:6', 'Últimos 6 meses'], ['meses:12', 'Últimos 12 meses'], ['meses:24', 'Últimos 24 meses'],
    ['anio:0', `Este año (${anio})`], ['anioAnterior:0', `Año anterior (${anio - 1})`], ['todo:0', 'Todo el historial']
  ];
  const [modo, meses] = rango.split(':');
  const consulta = modo === 'meses' ? `rango=meses&months=${meses}` : `rango=${modo}`;
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">FINANZAS</p><h2>Ingresos y gastos</h2>
    <label>Período<select id="fin-meses">${opciones.map(([valor, texto]) => `<option value="${valor}"${valor === rango ? ' selected' : ''}>${texto}</option>`).join('')}</select></label>
    <div id="fin-cuerpo"><p class="empty">Calculando…</p></div>`;
  const destino = mount || document.getElementById('finanzas-mount');
  if (destino) destino.replaceChildren(box); else openModal(box, true);
  document.getElementById('fin-meses').onchange = event => financeDashboard(event.target.value, destino);
  api(`/api/finance/summary?${consulta}`).then(datos => {
    const target = document.getElementById('fin-cuerpo');
    if (!target?.isConnected) return;
    const t = datos.totales;
    const filas = datos.timeline.filter(m => m.income || m.expense).reverse().map(mes => `<tr>
      <td>${attendanceMonthLabel(mes.month)}</td><td>${money.format(mes.income)}</td><td>${money.format(mes.expense)}</td>
      <td><span class="delta ${mes.net >= 0 ? 'good' : 'bad'}">${money.format(mes.net)}</span></td></tr>`).join('');

    // El negocio arriba y lo personal aparte. Mezclarlos daba un margen que no
    // describía ni una cosa ni la otra: el supermercado restando de lo que
    // cobra por entrenar.
    target.innerHTML = `<p class="eyebrow">EL NEGOCIO</p>
      <div class="metrics" style="grid-template-columns:repeat(2,1fr)">
        <article><span>Ingresos</span><strong>${money.format(t.ingresos)}</strong></article>
        <article><span>Gastos del negocio</span><strong>${money.format(t.gastosNegocio)}</strong></article>
        <article><span>Neto del negocio</span><strong class="${t.netoNegocio >= 0 ? 'neto-positivo' : 'neto-negativo'}">${t.gastosSinClasificar > 0 ? '—' : money.format(t.netoNegocio)}</strong>${t.gastosSinClasificar > 0 ? '<small>falta clasificar</small>' : ''}</article>
        <article><span>Margen</span><strong>${t.margenNegocio === null ? '—' : `${t.margenNegocio}%`}</strong><small>${t.margenNegocio === null ? (t.gastosSinClasificar > 0 ? 'falta clasificar' : 'sin ingresos') : 'de cada dólar cobrado'}</small></article>
      </div>
      ${t.gastosSinClasificar > 0 ? `<p class="section-note aviso-ambito">${money.format(t.gastosSinClasificar)} en categorías sin marcar como negocio o personal, fuera de este margen. Clasifícalas en <b>Gastos → Categorías</b>.</p>` : ''}
      <p class="eyebrow" style="margin-top:18px">PERSONAL Y TOTAL</p>
      <div class="metrics" style="grid-template-columns:repeat(2,1fr)">
        <article><span>Gastos personales</span><strong>${money.format(t.gastosPersonal)}</strong></article>
        <article><span>Gasto total</span><strong>${money.format(t.gastos)}</strong></article>
        <article><span>Neto total</span><strong class="${t.neto >= 0 ? 'neto-positivo' : 'neto-negativo'}">${money.format(t.neto)}</strong><small>ingresos menos todo el gasto</small></article>
        <article><span>Promedio mensual</span><strong>${money.format(t.promedioMensualNeto)}</strong><small>${t.mesesConActividad} mes${t.mesesConActividad === 1 ? '' : 'es'} con movimiento</small></article>
      </div>
      ${financeChartSvg(datos.timeline)}
      ${datos.categorias.length ? `<p class="eyebrow" style="margin-top:18px">GASTO POR CATEGORÍA</p><div class="gasto-resumen">${datos.categorias.map(c => `<span class="ambito-${c.ambito || 'ninguno'}"><b>${money.format(c.total)}</b>${escapeHtml(c.categoria)} · ${c.cantidad}${c.ambito ? '' : ' · sin clasificar'}</span>`).join('')}</div>` : ''}
      <p class="eyebrow" style="margin-top:18px">MES A MES</p>
      ${filas ? `<div class="table-wrap"><table><thead><tr><th>Mes</th><th>Ingresos</th><th>Gastos</th><th>Neto</th></tr></thead><tbody>${filas}</tbody></table></div>` : '<p class="empty">Sin movimientos en el período.</p>'}
      <p class="section-note">Ingreso son pagos recibidos, no facturas emitidas: una factura es una promesa y un pago es dinero que entró.${t.gastos === 0 ? ' Todavía no hay gastos registrados, así que el neto es igual al ingreso.' : ''}</p>`;
  }).catch(error => {
    const target = document.getElementById('fin-cuerpo');
    if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  });
}

// Vincular cobros ya hechos con su saldo de sesiones. Los que se pagaron en
// Zoho entraron como facturas sueltas: el cliente pagó pero la app no le
// reconoce sesiones disponibles.

// Gastos: la otra mitad de las finanzas. En lista y no en tabla, por el
// teléfono.
function expensesManager(desde = null, hasta = null, mount = null) {
  // Desde enero y no desde el primero del mes: con el historial importado de
  // Zoho, abrir en el mes en curso mostraba "no hay gastos" aunque hubiera
  // cientos registrados. El año entero cabe de sobra en el tope de la consulta.
  const primeroDelAnio = new Date(today.getFullYear(), 0, 1).toISOString().slice(0, 10);
  const rango = { desde: desde || primeroDelAnio, hasta: hasta || dateKey(today) };
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">FINANZAS</p><h2>Gastos</h2>
    <div class="metrics billing-metrics" id="gasto-metrics"><article><span>Gasto del año</span><strong>—</strong></article><article><span>Gasto del negocio</span><strong>—</strong></article><article><span>Gasto personal</span><strong>—</strong></article><article><span>Mayor categoría</span><strong>—</strong></article></div>
    <div class="billing-insights">
      <article class="card billing-trend-card"><div class="card-head"><div><h3>Gastos durante el año</h3><p id="gasto-chart-summary">Evolución mensual en USD</p></div><span class="insight-year" id="gasto-chart-year"></span></div><div class="billing-line-chart" id="gasto-line-chart" aria-live="polite"><p class="empty">Calculando tendencia anual…</p></div></article>
      <article class="card top-payers-card"><div class="card-head"><div><h3>Categorías con más gasto</h3><p id="gasto-rank-summary">Durante el año</p></div></div><div class="top-payers-list" id="gasto-rank-list"><p class="empty">Calculando ranking…</p></div></article>
    </div>
    <div class="form-row"><label>Desde<input type="date" id="gasto-desde" value="${rango.desde}" /></label><label>Hasta<input type="date" id="gasto-hasta" value="${rango.hasta}" /></label></div>
    <div class="catalog-toolbar"><button class="secondary" id="gasto-nuevo">+ Registrar gasto</button><button class="secondary" id="gasto-categorias">Categorías</button></div>
    <div id="gasto-lista"><p class="empty">Cargando gastos…</p></div>`;
  const destino = mount || document.getElementById('gastos-mount');
  if (destino) destino.replaceChildren(box); else openModal(box, true);
  const recargar = () => expensesManager(document.getElementById('gasto-desde').value, document.getElementById('gasto-hasta').value, destino);
  document.getElementById('gasto-desde').onchange = recargar;
  document.getElementById('gasto-hasta').onchange = recargar;
  document.getElementById('gasto-nuevo').onclick = () => expenseEditor(null, rango);
  document.getElementById('gasto-categorias').onclick = () => expenseCategories(rango);
  renderExpenses(rango);
  renderExpenseInsights();
}

// El mismo tratamiento visual que Cobros, pero para el gasto: KPIs del año, la
// tendencia mensual y el ranking de categorías que más gastan. Los datos salen
// del resumen de finanzas del año (timeline de gasto + gasto por categoría), así
// que no hace falta un endpoint nuevo. El gráfico es del año en curso, igual que
// la tendencia de facturación, no del rango de la lista de abajo.
function renderExpenseInsights() {
  const chartEl = document.getElementById('gasto-line-chart');
  const rankEl = document.getElementById('gasto-rank-list');
  const metricsEl = document.getElementById('gasto-metrics');
  if (!chartEl?.isConnected) return;
  const anio = today.getFullYear();
  const yearTag = document.getElementById('gasto-chart-year'); if (yearTag) yearTag.textContent = anio;
  api('/api/finance/summary?rango=anio').then(datos => {
    if (!chartEl.isConnected) return;
    const valores = Array(12).fill(0);
    (datos.timeline || []).forEach(mes => { const idx = Number(String(mes.month).slice(5, 7)) - 1; if (idx >= 0 && idx < 12) valores[idx] += Number(mes.expense || 0); });
    const totalAnio = valores.reduce((suma, valor) => suma + valor, 0);
    const maxValue = Math.max(...valores, 1);
    const left = 54; const top = 18; const plotWidth = 650; const plotHeight = 176;
    const points = valores.map((value, index) => ({ x: left + (index * plotWidth / 11), y: top + plotHeight - (value / maxValue * plotHeight), value }));
    const line = points.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
    const area = `${left},${top + plotHeight} ${line} ${left + plotWidth},${top + plotHeight}`;
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const compactMoney = value => new Intl.NumberFormat('es-PA', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(value);
    const grid = [0, .5, 1].map(ratio => {
      const y = top + plotHeight - ratio * plotHeight;
      return `<g><line x1="${left}" y1="${y}" x2="${left + plotWidth}" y2="${y}" /><text x="${left - 8}" y="${y + 4}" text-anchor="end">${compactMoney(maxValue * ratio)}</text></g>`;
    }).join('');
    const labels = monthNames.map((name, index) => `<text x="${points[index].x}" y="${top + plotHeight + 27}" text-anchor="middle">${name}</text>`).join('');
    const dots = points.map((point, index) => `<circle cx="${point.x}" cy="${point.y}" r="4"><title>${monthNames[index]}: ${money.format(point.value)}</title></circle>`).join('');
    chartEl.innerHTML = `<svg viewBox="0 0 720 235" role="img" aria-label="Gasto mensual de ${anio}"><g class="billing-chart-grid">${grid}${labels}</g><polygon class="billing-chart-area" points="${area}"/><polyline class="billing-chart-line" points="${line}"/>${dots}</svg>`;
    const resumen = document.getElementById('gasto-chart-summary'); if (resumen) resumen.textContent = `${money.format(totalAnio)} en gastos durante ${anio}`;
    const t = datos.totales || {};
    const cats = (datos.categorias || []).slice().sort((a, b) => Number(b.total || 0) - Number(a.total || 0));
    const mayor = cats[0];
    if (metricsEl) metricsEl.innerHTML = `<article><span>Gasto del año</span><strong>${money.format(Number(t.gastos || 0))}</strong></article><article><span>Gasto del negocio</span><strong>${money.format(Number(t.gastosNegocio || 0))}</strong></article><article><span>Gasto personal</span><strong>${money.format(Number(t.gastosPersonal || 0))}</strong></article><article><span>Mayor categoría</span><strong>${mayor ? money.format(Number(mayor.total || 0)) : '—'}</strong>${mayor ? `<small>${escapeHtml(mayor.categoria)}</small>` : ''}</article>`;
    const topCats = cats.slice(0, 6);
    const topAmount = Math.max(...topCats.map(c => Number(c.total || 0)), 1);
    if (rankEl) rankEl.innerHTML = topCats.length ? topCats.map((c, index) => `<div class="top-payer"><span class="top-payer-rank">${index + 1}</span><div class="top-payer-person"><b>${escapeHtml(c.categoria)}</b><small>${c.cantidad} gasto${Number(c.cantidad) === 1 ? '' : 's'}${c.ambito ? '' : ' · sin clasificar'}</small><i><span style="width:${Math.max(4, Number(c.total || 0) / topAmount * 100)}%"></span></i></div><strong>${money.format(Number(c.total || 0))}</strong></div>`).join('') : '<p class="empty">Sin gastos registrados este año.</p>';
  }).catch(error => {
    if (!chartEl.isConnected) return;
    chartEl.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
    if (rankEl) rankEl.innerHTML = '<p class="empty">No se pudo cargar el ranking.</p>';
  });
}

function renderExpenses(rango) {
  const target = document.getElementById('gasto-lista');
  api(`/api/expenses?from=${rango.desde}&to=${rango.hasta}`).then(gastos => {
    if (!target?.isConnected) return;
    const total = gastos.reduce((suma, gasto) => suma + Number(gasto.amount), 0);
    const porCategoria = new Map();
    gastos.forEach(gasto => {
      const clave = gasto.category_name || 'Sin categoría';
      porCategoria.set(clave, (porCategoria.get(clave) || 0) + Number(gasto.amount));
    });
    const resumen = [...porCategoria.entries()].sort((a, b) => b[1] - a[1]);

    target.innerHTML = `<p class="section-note">${gastos.length} gasto${gastos.length === 1 ? '' : 's'} · ${money.format(total)} en el período.</p>
      ${resumen.length ? `<div class="gasto-resumen">${resumen.map(([nombre, monto]) => `<span><b>${money.format(monto)}</b>${escapeHtml(nombre)}</span>`).join('')}</div>` : ''}
      ${gastos.length ? `<div class="gasto-lista">${gastos.map(gasto => `<article class="gasto-item">
        <div><b>${escapeHtml(gasto.description)}</b><small>${gasto.spent_on ? fechaCorta(gasto.spent_on) : ''} · ${escapeHtml(gasto.category_name || 'Sin categoría')}${gasto.client_name ? ` · ${escapeHtml(gasto.client_name)}` : ''}${gasto.source_system ? ' · importado de Zoho' : ''}</small></div>
        <span class="gasto-monto">${money.format(gasto.amount)}</span>
        <div class="gasto-acciones"><button class="secondary session-use" data-editar-gasto="${gasto.id}">Editar</button><button class="secondary session-use" data-borrar-gasto="${gasto.id}">Eliminar</button></div>
      </article>`).join('')}</div>` : '<p class="empty">No hay gastos en este período.</p>'}`;

    target.querySelectorAll('[data-editar-gasto]').forEach(b => {
      b.onclick = () => expenseEditor(gastos.find(g => g.id === b.dataset.editarGasto), rango);
    });
    target.querySelectorAll('[data-borrar-gasto]').forEach(b => {
      b.onclick = async () => {
        if (!confirm('¿Eliminar este gasto del registro?')) return;
        try { await api(`/api/expenses/${b.dataset.borrarGasto}`, { method: 'DELETE' }); toast('Gasto eliminado'); renderExpenses(rango); }
        catch (error) { toast(error.message, true); }
      };
    });
  }).catch(error => { if (target?.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

async function expenseEditor(gasto, rango) {
  const categorias = await api('/api/expense-categories').catch(() => []);
  const box = document.createElement('div');
  const v = campo => escapeHtml(gasto?.[campo] ?? '');
  box.innerHTML = `<form id="gasto-form"><p class="eyebrow">FINANZAS</p><h2>${gasto ? 'Editar gasto' : 'Registrar gasto'}</h2>
    <label>Descripción<input name="description" required maxlength="300" value="${v('description')}" placeholder="Alquiler del local" /></label>
    <div class="form-row">
      <label>Monto (USD)<input name="amount" type="number" min="0" step="0.01" required value="${gasto?.amount ?? ''}" /></label>
      <label>Fecha<input name="spentOn" type="date" required value="${gasto ? dateOnly(gasto.spent_on) : dateKey(today)}" /></label>
    </div>
    <label>Categoría<select name="categoryId"><option value="">Sin categoría</option>${categorias.filter(c => !c.archived).map(c => `<option value="${c.id}"${gasto?.category_id === c.id ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></label>
    <div class="form-row">
      <label>Método de pago<select name="paymentMethod"><option value="">Sin especificar</option>${metodosPago.map(m => `<option${gasto?.payment_method === m ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Referencia<input name="reference" maxlength="160" value="${v('reference')}" placeholder="Opcional" /></label>
    </div>
    <label>Notas<textarea name="notes" rows="2" maxlength="500">${v('notes')}</textarea></label>
    <button class="primary wide-button">${gasto ? 'Guardar cambios' : 'Registrar gasto'}</button></form>`;
  openModal(box);
  document.getElementById('gasto-form').addEventListener('submit', async event => {
    event.preventDefault();
    const valores = new FormData(event.target);
    const cuerpo = {
      description: valores.get('description').trim(), amount: Number(valores.get('amount')),
      spentOn: valores.get('spentOn'), categoryId: valores.get('categoryId') || null,
      paymentMethod: valores.get('paymentMethod') || null, reference: valores.get('reference').trim() || null,
      notes: valores.get('notes').trim() || null
    };
    try {
      event.target.classList.add('loading-state');
      if (gasto) await api(`/api/expenses/${gasto.id}`, { method: 'PATCH', body: cuerpo });
      else await api('/api/expenses', { method: 'POST', body: cuerpo });
      modal.close(); toast(gasto ? 'Gasto actualizado' : 'Gasto registrado'); expensesManager(rango.desde, rango.hasta);
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

async function expenseCategories(rango) {
  const categorias = await api('/api/expense-categories').catch(() => []);
  // Eileen lleva aquí también sus finanzas personales, así que cada categoría
  // dice a cuál de las dos pertenece. Sin eso, el alquiler de su apartamento
  // se restaría de lo que cobra por entrenar.
  const sinAmbito = categorias.filter(c => !c.ambito).length;
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">FINANZAS</p><h2>Categorías de gasto</h2>
    <form id="categoria-form" class="catalog-toolbar"><input name="name" required minlength="2" maxlength="120" placeholder="Nombre de la categoría" /><button class="secondary">Agregar</button></form>
    ${sinAmbito ? `<p class="section-note aviso-ambito">${sinAmbito} categoría${sinAmbito === 1 ? '' : 's'} sin marcar como negocio o personal. Hasta clasificarlas, su gasto no entra en el margen del negocio.</p>` : ''}
    ${categorias.length ? `<div class="gasto-lista">${categorias.map(c => `<article class="gasto-item">
      <div><b>${escapeHtml(c.name)}</b><small>${c.usos} gasto${c.usos === 1 ? '' : 's'} · ${money.format(c.total)}${c.source_system ? ' · de Zoho' : ''}</small></div>
      <div class="categoria-acciones">
        <select class="ambito-select" data-ambito="${c.id}" aria-label="Ámbito de ${escapeHtml(c.name)}">
          ${[['', 'Sin clasificar'], ['negocio', 'Negocio'], ['personal', 'Personal']].map(([v, t]) => `<option value="${v}"${(c.ambito || '') === v ? ' selected' : ''}>${t}</option>`).join('')}
        </select>
        <button class="secondary session-use" data-borrar-categoria="${c.id}">Eliminar</button>
      </div>
    </article>`).join('')}</div>` : '<p class="empty">Todavía no hay categorías.</p>'}
    <p class="section-note">Eliminar una categoría no borra sus gastos: quedan sin clasificar.</p>
    <button class="secondary wide-button" id="volver-gastos">Volver a gastos</button>`;
  openModal(box, true);
  document.getElementById('volver-gastos').onclick = () => { modal.close(); expensesManager(rango.desde, rango.hasta); };
  document.getElementById('categoria-form').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api('/api/expense-categories', { method: 'POST', body: { name: new FormData(event.target).get('name').trim() } }); toast('Categoría creada'); expenseCategories(rango); }
    catch (error) { toast(error.message, true); }
  });
  box.querySelectorAll('[data-ambito]').forEach(sel => {
    sel.onchange = async () => {
      try {
        await api(`/api/expense-categories/${sel.dataset.ambito}`, { method: 'PATCH', body: { ambito: sel.value || null } });
        toast('Ámbito actualizado'); expenseCategories(rango);
      } catch (error) { toast(error.message, true); }
    };
  });
  box.querySelectorAll('[data-borrar-categoria]').forEach(b => {
    b.onclick = async () => {
      if (!confirm('¿Eliminar esta categoría? Sus gastos quedarán sin clasificar.')) return;
      try { await api(`/api/expense-categories/${b.dataset.borrarCategoria}`, { method: 'DELETE' }); toast('Categoría eliminada'); expenseCategories(rango); }
      catch (error) { toast(error.message, true); }
    };
  });
}

const resumenBitacora = detalle => {
  if (!detalle || typeof detalle !== 'object') return '';
  for (const clave of ['concept', 'name', 'label', 'title', 'description', 'full_name']) {
    if (typeof detalle[clave] === 'string') return detalle[clave];
  }
  for (const anidado of ['plan', 'categoria', 'client', 'invoice', 'assessment', 'routine']) {
    const valor = detalle[anidado];
    if (valor && typeof valor === 'object') {
      const dentro = resumenBitacora(valor);
      if (dentro) return dentro;
    }
  }
  return '';
};

// Postgres devuelve las columnas date como Date, y al serializarse a JSON
// llegan en ISO largo. Un input[type=date] rechaza ese formato y se queda en
// blanco, así que la fecha guardada desaparecía al abrir el formulario.
const dateOnly = value => value ? String(value).slice(0, 10) : '';
// Formato para MOSTRAR: dd-mm-yyyy. Los valores de máquina (inputs, filtros,
// comparaciones) siguen en yyyy-mm-dd con dateOnly/dateKey; esto es sólo lo que
// ve la entrenadora. Acepta un Date o una cadena ISO/parcial.
const fechaCorta = value => {
  if (!value) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};
const poseLabels = { front: 'Frente', side: 'Perfil', back: 'Espalda', other: 'Otra' };
const conditionKindLabels = { injury: 'Lesión', condition: 'Padecimiento' };
const severityLabels = { mild: 'Leve', moderate: 'Moderada', severe: 'Severa' };
const conditionStatusLabels = { active: 'Activa', monitoring: 'En observación', recovered: 'Recuperada' };
const attendanceMonthLabel = month => {
  const [year, position] = month.split('-');
  return capitalized(new Intl.DateTimeFormat('es-PA', { month: 'long', year: 'numeric' }).format(new Date(Number(year), Number(position) - 1, 1)));
};

// ── Composición corporal · análisis en una sola pantalla (Fase 2) ───────────
// Una sola sección para el expediente y para el acceso directo desde la
// tarjeta. Sólo se pinta lo que trae la medición: el CSV del H40 no incluye
// agua, segmentos ni ECW, y otros InBody sí.
const sexoLabels = { female: 'Mujer', male: 'Hombre' };
// clave: [etiqueta, unidad, decimales]
const inbodyMetricas = {
  weightKg: ['Peso', ' kg', 1], skeletalMuscleMassKg: ['Músculo esquelético', ' kg', 1], percentBodyFat: ['Grasa corporal', '%', 1], bodyFatMassKg: ['Masa grasa', ' kg', 1],
  inBodyScore: ['InBody Score', '', 0], bmi: ['IMC', '', 1], visceralFatLevel: ['Nivel de grasa visceral', '', 0], waistHipRatio: ['Cintura-cadera', '', 2],
  upperBalanceCode: ['Equilibrio superior', '', 0], lowerBalanceCode: ['Equilibrio inferior', '', 0], upperLowerBalanceCode: ['Equilibrio superior-inferior', '', 0], legMuscleLevel: ['Músculo de piernas', '', 0],
  softLeanMassKg: ['Masa magra blanda', ' kg', 1], fatFreeMassKg: ['Masa libre de grasa', ' kg', 1], basalMetabolicRateKcal: ['Metabolismo basal', ' kcal', 0], recommendedCaloriesKcal: ['Calorías recomendadas', ' kcal', 0],
  totalBodyWaterL: ['Agua corporal total', ' L', 1], intracellularWaterL: ['Agua intracelular', ' L', 1], extracellularWaterL: ['Agua extracelular', ' L', 1], ecwRatio: ['Ratio ECW', '', 3],
  proteinKg: ['Proteína', ' kg', 1], mineralsKg: ['Minerales', ' kg', 2], boneMineralContentKg: ['Masa mineral ósea', ' kg', 2], visceralFatAreaCm2: ['Área de grasa visceral', ' cm²', 1],
  phaseAngleDeg: ['Ángulo de fase', '°', 1], waistCircumferenceCm: ['Cintura', ' cm', 1], heightCm: ['Estatura', ' cm', 0],
  targetWeightKg: ['Peso objetivo', ' kg', 1], weightControlKg: ['Control de peso', ' kg', 1], fatControlKg: ['Control de grasa', ' kg', 1], muscleControlKg: ['Control muscular', ' kg', 1]
};
// Hacia dónde mejora cada métrica. El peso (y con él el IMC) queda neutro a
// propósito: subir o bajar sólo es bueno según la meta del cliente.
const inbodyDireccion = { skeletalMuscleMassKg: 1, softLeanMassKg: 1, fatFreeMassKg: 1, inBodyScore: 1, percentBodyFat: -1, bodyFatMassKg: -1, visceralFatLevel: -1, waistHipRatio: -1, ecwRatio: -1 };
const inbodyMasDatos = ['softLeanMassKg', 'fatFreeMassKg', 'basalMetabolicRateKcal', 'recommendedCaloriesKcal', 'totalBodyWaterL', 'intracellularWaterL', 'extracellularWaterL', 'ecwRatio', 'proteinKg', 'mineralsKg', 'boneMineralContentKg', 'visceralFatAreaCm2', 'phaseAngleDeg', 'waistCircumferenceCm', 'heightCm', 'targetWeightKg', 'weightControlKg', 'fatControlKg', 'muscleControlKg'];
const inbodySegmentos = [['Brazo derecho', 'rightArm'], ['Brazo izquierdo', 'leftArm'], ['Tronco', 'trunk'], ['Pierna derecha', 'rightLeg'], ['Pierna izquierda', 'leftLeg']];
// Escalas para adultos: cada zona es [límite, incluye el límite, color, texto].
// IMC: OMS. Grasa visceral y % de grasa: guía de la hoja de resultados de InBody
// (au.inbody.com). Cintura-cadera: hombre, medido sobre las barras de la app de
// InBody; mujer, referencia clínica (0.80 ± 0.05). ECW: 0.360 a 0.390 (InBody).
function escalaInbody(key, sexo) {
  if (key === 'bmi') return { desde: 15, hasta: 35, zonas: [[18.5, false, 'warn', 'Bajo peso'], [25, false, 'good', 'Normal'], [30, false, 'warn', 'Sobrepeso'], [Infinity, true, 'bad', 'Obesidad']], referencia: 'Normal: 18.5 a 24.9' };
  if (key === 'visceralFatLevel') return { desde: 0, hasta: 20, zonas: [[10, false, 'good', 'Normal'], [15, false, 'warn', 'Elevado'], [Infinity, true, 'bad', 'Alto']], referencia: 'Normal: 1 a 9 · Alto: 15 o más' };
  if (key === 'ecwRatio') return { desde: 0.34, hasta: 0.42, zonas: [[0.36, false, 'warn', 'Bajo'], [0.39, true, 'good', 'Normal'], [0.4, true, 'warn', 'Límite'], [Infinity, true, 'bad', 'Elevado']], referencia: 'Normal: 0.360 a 0.390' };
  if (!sexo) return null;
  const mujer = sexo === 'female'; const quien = mujer ? 'mujer' : 'hombre';
  const zonas = (min, max) => [[min, false, 'warn', 'Bajo el rango'], [max, true, 'good', 'En rango'], [Infinity, true, 'warn', 'Sobre el rango']];
  if (key === 'percentBodyFat') return mujer ? { desde: 8, hasta: 43, zonas: zonas(18, 28), referencia: `Rango para ${quien}: 18 a 28%` } : { desde: 0, hasta: 35, zonas: zonas(10, 20), referencia: `Rango para ${quien}: 10 a 20%` };
  return mujer ? { desde: 0.65, hasta: 1, zonas: zonas(0.75, 0.85), referencia: `Rango para ${quien}: 0.75 a 0.85` } : { desde: 0.7, hasta: 1.05, zonas: zonas(0.8, 0.9), referencia: `Rango para ${quien}: 0.80 a 0.90` };
}
const inbodyConEscala = ['percentBodyFat', 'bmi', 'visceralFatLevel', 'waistHipRatio'];
const tieneMedida = (values, key) => values?.[key] !== null && values?.[key] !== undefined && values[key] !== '' && Number.isFinite(Number(values[key]));
// Todo se guarda en kilogramos; la unidad del cliente sólo cambia lo que se lee.
// Pintar es síncrono: basta con fijarla mientras se arma el texto.
const LIBRAS_POR_KG = 2.20462262; let unidadPeso = 'kg';
function conUnidad(unidad, pintar) { const antes = unidadPeso; unidadPeso = unidad === 'lb' ? 'lb' : 'kg'; try { return pintar(); } finally { unidadPeso = antes; } }
const textoPeso = (kg, decimales = 1) => `${(unidadPeso === 'lb' ? kg * LIBRAS_POR_KG : kg).toFixed(decimales)} ${unidadPeso}`;
const conSuUnidad = (key, valor) => { const [, unidad, decimales] = inbodyMetricas[key]; return unidad === ' kg' ? textoPeso(valor, decimales) : `${valor.toFixed(decimales)}${unidad}`; };
const textoMedida = (values, key) => (tieneMedida(values, key) ? conSuUnidad(key, Number(values[key])) : '—');
const selectorUnidad = unidad => `<div class="cc-unidad"><span>Ver los pesos en</span><div role="group" aria-label="Unidad de peso">${[['kg', 'kg'], ['lb', 'lb']].map(([valor, texto]) => `<button type="button" data-unidad="${valor}" aria-pressed="${valor === (unidad || 'kg')}">${texto}</button>`).join('')}</div></div>`;

function edadEnFecha(nacimiento, fechaDmy) {
  if (!nacimiento || !fechaDmy) return null;
  const [y, m, d] = nacimiento.split('-').map(Number); const [dia, mes, anio] = fechaDmy.split('-').map(Number);
  const edad = anio - y - (mes < m || (mes === m && dia < d) ? 1 : 0);
  return edad >= 0 && edad < 130 ? edad : null;
}
// Sin sexo o en menores de 18 no se clasifica: las escalas son de adulto.
function clasificarInbody(key, valor, sexo, edad) {
  if (edad !== null && edad < 18) return { tono: null, texto: 'Sin rango: menor de edad', escala: null };
  const escala = escalaInbody(key, sexo);
  if (!escala) return { tono: null, texto: 'Falta el sexo', escala: null };
  const [, , tono, texto] = escala.zonas.find(([limite, incluye]) => valor < limite || (incluye && valor === limite));
  return { tono, texto, escala };
}
// Cambio con color: verde si mejora, rojo si empeora, gris si no se juzga.
function cambioInbody(key, ahora, antes) {
  if (!tieneMedida(ahora, key) || !tieneMedida(antes, key)) return null;
  const [, unidad, decimales] = inbodyMetricas[key]; const valor = Number((Number(ahora[key]) - Number(antes[key])).toFixed(decimales));
  const direccion = inbodyDireccion[key] || 0;
  return { valor, tono: !valor || !direccion ? 'neutral' : (valor > 0) === (direccion > 0) ? 'good' : 'bad', texto: valor ? `${valor > 0 ? '▲ +' : '▼ -'}${unidad === '%' ? `${Math.abs(valor).toFixed(decimales)} pp` : conSuUnidad(key, Math.abs(valor))}` : 'sin cambio' };
}
const chipCambio = cambio => (cambio ? `<span class="cc-cambio ${cambio.tono}">${cambio.texto}</span>` : '');
const tarjetaInbody = (key, values, antes) => (tieneMedida(values, key) ? `<article class="cc-dato"><span>${inbodyMetricas[key][0]}</span><strong>${textoMedida(values, key)}</strong>${chipCambio(cambioInbody(key, values, antes))}</article>` : '');
// El estado va siempre escrito además del color. Los colores de la barra cambian
// justo en los límites del rango.
function indicadorInbody(key, values, antes, sexo, edad, portal) {
  if (!tieneMedida(values, key)) return '';
  const { tono, texto, escala } = clasificarInbody(key, Number(values[key]), sexo, edad); let barra = '';
  if (escala) {
    const en = valor => Math.min(100, Math.max(0, (valor - escala.desde) / (escala.hasta - escala.desde) * 100)); let inicio = 0;
    const zonas = escala.zonas.map(([limite, , color]) => { const fin = en(limite); const zona = `<i class="${color}" style="width:${(fin - inicio).toFixed(1)}%"></i>`; inicio = fin; return zona; }).join('');
    const decimales = key === 'waistHipRatio' ? 2 : key === 'ecwRatio' ? 3 : 0;
    const cortes = escala.zonas.slice(0, -1).map(([limite]) => `<span style="left:${en(limite).toFixed(1)}%">${Number.isInteger(limite) ? limite : limite.toFixed(decimales || 1)}</span>`).join('');
    barra = `<div class="cc-escala" aria-hidden="true"><div class="cc-zonas">${zonas}</div><b style="left:${Math.min(99, Math.max(1, en(Number(values[key])))).toFixed(1)}%"></b><div class="cc-cortes">${cortes}</div></div><small>${escala.referencia}</small>`;
  }
  return `<div class="cc-indicador ${tono || ''}" data-rango="${key}"><header><div><span>${inbodyMetricas[key][0]}</span><p><strong>${textoMedida(values, key)}</strong>${chipCambio(cambioInbody(key, values, antes))}</p></div>${tono || !portal ? `<em class="cc-estado">${texto}</em>` : ''}</header>${barra}</div>`;
}
// Las 12:00 en punto son el relleno cuando el reporte no trae hora: no se muestran.
const medicionSinHora = testedAt => new Date(testedAt).toISOString().slice(11, 19) === '17:00:00';
const fechaMedicion = testedAt => fechaHoraPanama(testedAt, !medicionSinHora(testedAt));
const nombreEquipo = device => (device ? `InBody ${escapeHtml(device.replace(/^InBody\s*/i, ''))}` : 'InBody');
const textoEquilibrio = valor => (Number(valor) === 0 ? 'Equilibrado' : `Código ${Number(valor)}`);

function segmentosInbody(values) {
  const filas = inbodySegmentos.filter(([, key]) => tieneMedida(values, `${key}LeanKg`) || tieneMedida(values, `${key}FatKg`));
  if (!filas.length) return '';
  const tope = sufijo => Math.max(...filas.map(([, key]) => Number(values[`${key}${sufijo}`]) || 0), 0.1);
  const topes = { LeanKg: tope('LeanKg'), FatKg: tope('FatKg') };
  const barra = (key, sufijo, clase, nombre, detalle) => (tieneMedida(values, `${key}${sufijo}`)
    ? `<div class="cc-seg-linea ${clase}"><div class="cc-seg-pista" role="img" aria-label="${nombre}"><i style="width:${(Number(values[`${key}${sufijo}`]) / topes[sufijo] * 100).toFixed(1)}%"></i></div><b>${textoPeso(Number(values[`${key}${sufijo}`]), 2)}</b>${detalle ? `<small>${detalle}</small>` : ''}</div>` : '');
  const parte = (key, sufijo, texto) => (tieneMedida(values, `${key}${sufijo}`) ? texto.replace('#', Number(values[`${key}${sufijo}`]).toFixed(0)) : '');
  return `<h3 class="cc-titulo">Análisis por segmento</h3><div class="cc-segmentos"><p class="cc-leyenda"><span class="magra">Músculo</span><span class="grasa">Grasa</span></p>${filas.map(([nombre, key]) => `<div class="cc-segmento"><b>${nombre}${tieneMedida(values, `${key}EcwRatio`) ? `<small>ECW ${Number(values[`${key}EcwRatio`]).toFixed(3)}</small>` : ''}</b><div>${barra(key, 'LeanKg', 'magra', 'Músculo', parte(key, 'LeanPercentIdeal', '#% del ideal') || parte(key, 'LeanPercentCurrent', '#% del peso actual'))}${barra(key, 'FatKg', 'grasa', 'Grasa', parte(key, 'FatPercent', '#% del estándar'))}</div></div>`).join('')}</div>`;
}

// Todo lo que un InBody trae además de lo principal. Sirve para la medición más
// reciente y para los datos que se conservan de una anterior.
const inbodyAgua = ['totalBodyWaterL', 'intracellularWaterL', 'extracellularWaterL'];
const inbodyPrincipales = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg', 'softLeanMassKg', 'basalMetabolicRateKcal'];
function detalleInbody(values, sexo, edad, portal, yaVistos = []) {
  const agua = inbodyAgua.map(key => tarjetaInbody(key, values)).join(''); const ecw = indicadorInbody('ecwRatio', values, null, sexo, edad, portal);
  const filas = inbodyMasDatos.filter(key => tieneMedida(values, key) && ![...inbodyAgua, 'ecwRatio', ...yaVistos].includes(key)).map(key => `<div><dt>${inbodyMetricas[key][0]}</dt><dd>${textoMedida(values, key)}</dd></div>`).join('');
  return `${agua || ecw ? `<h3 class="cc-titulo">Hidratación</h3>${agua ? `<div class="cc-grid cc-tres">${agua}</div>` : ''}${ecw}` : ''}${segmentosInbody(values)}${filas ? `<h3 class="cc-titulo">Más datos</h3><dl class="cc-lista">${filas}</dl>` : ''}`;
}
// Lo que la última medición no trae (la H40 no mide segmentos ni agua) sale de la
// medición anterior más reciente que sí lo tenga, siempre con su fecha y equipo.
// Los segmentos van juntos: no se mezclan brazos y piernas de fechas distintas.
function datosDeOtrasMediciones({ values, history }, sexo, edad, portal) {
  const clavesSegmento = reading => Object.keys(reading.values).filter(key => /^(?:rightArm|leftArm|trunk|rightLeg|leftLeg)/.test(key) && tieneMedida(reading.values, key));
  const conSegmentos = reading => Boolean(segmentosInbody(reading.values));
  const anteriores = history.slice(0, -1).reverse();
  const bloques = new Map();
  const tomar = (reading, claves) => { if (reading) bloques.set(reading, { ...bloques.get(reading), ...Object.fromEntries(claves.map(key => [key, reading.values[key]])) }); };
  for (const key of inbodyMasDatos) if (!tieneMedida(values, key)) tomar(anteriores.find(reading => tieneMedida(reading.values, key)), [key]);
  if (!segmentosInbody(values)) { const reading = anteriores.find(conSegmentos); if (reading) tomar(reading, clavesSegmento(reading)); }
  return anteriores.filter(reading => bloques.has(reading)).map(reading => `<div class="cc-anterior"><p class="cc-anterior-titulo"><b>${nombreEquipo(reading.device)} · ${reading.date}</b><small>Datos que la medición más reciente no trae.</small></p>${detalleInbody(bloques.get(reading), sexo, edad, portal)}</div>`).join('');
}

function evolucionInbody(client, history) {
  if (history.length < 2) return '';
  const serie = key => history.filter(reading => tieneMedida(reading.values, key)); const texto = (key, valor) => textoMedida({ [key]: valor }, key);
  const tendencia = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg', 'inBodyScore', 'visceralFatLevel'].map(key => {
    const lecturas = serie(key); if (!lecturas.length || lecturas[0].date === lecturas.at(-1).date) return '';
    const [primera, ultima] = [lecturas[0], lecturas.at(-1)]; const cambio = cambioInbody(key, ultima.values, primera.values);
    const puntos = lecturas.map(reading => ({ t: new Date(reading.testedAt).getTime(), v: Number(reading.values[key]) })); const valores = puntos.map(p => p.v); const [min, max] = [Math.min(...valores), Math.max(...valores)];
    const xy = puntos.map(p => [6 + (p.t - puntos[0].t) / ((puntos.at(-1).t - puntos[0].t) || 1) * 148, max === min ? 20 : 34 - (p.v - min) / (max - min) * 28]);
    return `<article class="cc-tendencia ${cambio.tono}"><span>${inbodyMetricas[key][0]}</span><strong>${cambio.texto}</strong><svg viewBox="0 0 160 40" role="img" aria-label="${inbodyMetricas[key][0]}: de ${texto(key, primera.values[key])} el ${primera.date} a ${texto(key, ultima.values[key])} el ${ultima.date}"><polyline points="${xy.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')}" />${xy.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === xy.length - 1 ? 4 : 2.5}"><title>${lecturas[i].date}: ${texto(key, valores[i])}</title></circle>`).join('')}</svg><small>${texto(key, primera.values[key])} → ${texto(key, ultima.values[key])}</small></article>`;
  }).join('');
  const rangos = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg'].map(key => {
    const valores = serie(key).map(reading => Number(reading.values[key])); const [min, max] = [Math.min(...valores), Math.max(...valores)];
    return valores.length > 1 && max > min ? `<div><b>${inbodyMetricas[key][0]}</b><small>${texto(key, min)}</small><span role="img" aria-label="Actual: ${texto(key, valores.at(-1))}"><i style="left:${((valores.at(-1) - min) / (max - min) * 100).toFixed(1)}%"></i></span><small>${texto(key, max)}</small></div>` : '';
  }).join('');
  const columnas = [['weightKg', 'Peso'], ['skeletalMuscleMassKg', 'Músculo'], ['percentBodyFat', 'Grasa'], ['bodyFatMassKg', 'Masa grasa'], ['bmi', 'IMC'], ['visceralFatLevel', 'Visceral'], ['waistHipRatio', 'Cintura-cadera'], ['ecwRatio', 'ECW'], ['inBodyScore', 'Score']].filter(([key]) => serie(key).length);
  const celda = (key, reading) => { const conColor = key === 'ecwRatio' || inbodyConEscala.includes(key); const tono = conColor && tieneMedida(reading.values, key) ? clasificarInbody(key, Number(reading.values[key]), client.sex, edadEnFecha(client.birthDate, reading.date)).tono : ''; return `<td class="${tono || ''}">${textoMedida(reading.values, key)}</td>`; };
  const equipos = [...new Set(history.map(reading => nombreEquipo(reading.device)))];
  return `${tendencia ? `<h3 class="cc-titulo">Tendencia desde el ${history[0].date} (${plural(history.length, 'medición', 'mediciones')})</h3>${equipos.length > 1 ? `<p class="cc-nota">Medido con equipos distintos (${equipos.join(', ')}): una parte del cambio puede deberse al equipo.</p>` : ''}<div class="cc-grid cc-tres">${tendencia}</div>` : ''}
    ${rangos ? `<h3 class="cc-titulo">Rango histórico</h3><p class="cc-nota">Del valor más bajo al más alto; la marca es el actual.</p><div class="cc-historico">${rangos}</div>` : ''}
    <h3 class="cc-titulo">Evolución completa</h3><div class="cc-tabla" tabindex="0"><table><thead><tr><th>Fecha</th>${columnas.map(([, titulo]) => `<th>${titulo}</th>`).join('')}</tr></thead><tbody>${history.map(reading => `<tr><th>${reading.date}${history.filter(otra => otra.date === reading.date).length > 1 ? `<small>${fechaMedicion(reading.testedAt).slice(11)}</small>` : ''}</th>${columnas.map(([key]) => celda(key, reading)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
// Se compara contra otro día: dos mediciones seguidas sólo muestran la variación de la balanza.
const anteriorInbody = history => history.findLast(reading => reading.date !== history.at(-1).date);
// El peso y el IMC dicen con qué estatura midió la balanza. Si la leída del reporte
// no cuadra (suele pasar con pies y pulgadas), no se muestra.
function sinEstaturaDudosa(values) {
  if (!['heightCm', 'weightKg', 'bmi'].every(key => tieneMedida(values, key)) || Math.abs(Math.sqrt(values.weightKg / values.bmi) * 100 - values.heightCm) <= 1) return values;
  const { heightCm, ...resto } = values; return resto;
}
// Cada cuánto le toca InBody. La fecha se cuenta desde la última medición, sea de
// la H40 o de otro lugar; sin mediciones, toca desde ya.
const frecuenciasInbody = { 1: 'Cada semana', 2: 'Cada 2 semanas', 4: 'Cada 4 semanas (1 mes)', 6: 'Cada 6 semanas', 8: 'Cada 8 semanas (2 meses)', 12: 'Cada 12 semanas (3 meses)', 24: 'Cada 24 semanas (6 meses)' };
const opcionesFrecuenciaInbody = actual => `<option value="">Sin definir</option>${Object.entries(frecuenciasInbody).map(([semanas, texto]) => `<option value="${semanas}"${Number(actual) === Number(semanas) ? ' selected' : ''}>${texto}</option>`).join('')}`;
const fechaIsoDmy = iso => iso.split('-').reverse().join('-');
function proximoInbody(client) {
  if (!client.inbodyEveryWeeks || !client.inbody) return null;
  const iso = addDaysIso(fechaIsoDmy(client.inbody.date), client.inbodyEveryWeeks * 7); const faltan = Math.round((Date.parse(iso) - Date.parse(hoyPanama())) / 86400000);
  const texto = faltan < 0 ? `Venció hace ${plural(-faltan, 'día', 'días')}: tocaba el ${fechaIsoDmy(iso)}` : faltan === 0 ? 'Toca hoy' : `Próximo: ${fechaIsoDmy(iso)}`;
  return { iso, faltan, texto };
}
// Avisos de Resumen: primero los más atrasados.
function avisosInbody(clientes) {
  const conFrecuencia = clientes.map(client => ({ client, proximo: proximoInbody(client) })).filter(({ proximo }) => proximo && proximo.faltan <= 7).sort((a, b) => a.proximo.faltan - b.proximo.faltan);
  const sinMedir = clientes.filter(client => !client.inbody);
  return [...conFrecuencia.map(({ client, proximo }) => [client, `InBody: ${proximo.texto}.`]), ...sinMedir.map(client => [client, client.inbodyEveryWeeks ? 'Primer InBody pendiente.' : 'Sin evaluación InBody registrada.'])]
    .map(([client, texto]) => `<button type="button" class="alert-item alert-boton" data-composicion="${client.id}"><b>${escapeHtml(client.name)}</b><span>${texto}</span></button>`).join('');
}
const historialInbody = lista => lista.map(item => ({ id: item.id, documentId: item.document_id || null, date: fechaHoraPanama(item.tested_at, false), testedAt: item.tested_at, source: item.source, device: item.device_model || '', smm: Number(item.values?.skeletalMuscleMassKg), fat: Number(item.values?.bodyFatMassKg), values: sinEstaturaDudosa(item.values || {}) }));

// El mismo panel para Eileen y para el portal del cliente.
const panelInbody = (client, history, portal = false) => conUnidad(client.weightUnit, () => armarPanelInbody(client, history, portal));
function armarPanelInbody(client, history, portal) {
  const actual = history.at(-1); const anterior = anteriorInbody(history); const { values } = actual; const { sex } = client; const edad = edadEnFecha(client.birthDate, actual.date);
  // La del expediente; si falta, la última que haya leído un InBody.
  const estatura = client.heightCm || history.findLast(reading => tieneMedida(reading.values, 'heightCm'))?.values.heightCm;
  const persona = [sexoLabels[sex], edad === null ? '' : plural(edad, 'año', 'años'), estatura ? `${Number(estatura)} cm` : ''].filter(Boolean).join(' · ');
  const indicadores = inbodyConEscala.map(key => indicadorInbody(key, values, anterior?.values, sex, edad, portal)).join('');
  const faltaSexo = !portal && !sex && (edad === null || edad >= 18) && inbodyConEscala.some(key => tieneMedida(values, key) && !escalaInbody(key, sex));
  const equilibrio = ['upperBalanceCode', 'lowerBalanceCode', 'upperLowerBalanceCode'].filter(key => tieneMedida(values, key))
    .map(key => `<article class="cc-dato"><span>${inbodyMetricas[key][0].replace('Equilibrio s', 'S').replace('Equilibrio i', 'I')}</span><strong class="cc-texto">${textoEquilibrio(values[key])}</strong></article>`).join('')
    + (tieneMedida(values, 'legMuscleLevel') ? `<article class="cc-dato"><span>Músculo de piernas</span><strong class="cc-texto">Nivel ${Number(values.legMuscleLevel)}</strong></article>` : '');
  return `<header class="cc-cabecera"><div><p class="eyebrow">ÚLTIMA MEDICIÓN</p><b>${fechaMedicion(actual.testedAt)}</b><small>${[nombreEquipo(actual.device), persona].filter(Boolean).join(' · ')}</small></div>${tieneMedida(values, 'inBodyScore') ? `<div class="cc-score"><strong>${textoMedida(values, 'inBodyScore')}</strong><small>InBody Score</small></div>` : ''}</header>
    <p class="cc-nota">${anterior ? `Cambios contra la medición del ${anterior.date}${anterior.device !== actual.device ? ` (${nombreEquipo(anterior.device)})` : ''}. Verde, mejora; rojo, retrocede.` : history.length > 1 ? 'Todas las mediciones son del mismo día: los cambios aparecen con la de otro día.' : 'Medición inicial: los cambios y la evolución aparecen con la segunda.'}</p>
    ${selectorUnidad(client.weightUnit)}${portal ? botonPdfInbody : ''}
    <h3 class="cc-titulo">Composición corporal</h3><div class="cc-grid cc-tres">${inbodyPrincipales.map(key => tarjetaInbody(key, values, anterior?.values)).join('')}</div>
    ${indicadores ? `<h3 class="cc-titulo">Indicadores</h3><div class="cc-indicadores">${indicadores}</div>${faltaSexo ? '<button type="button" class="secondary wide-button" id="completar-sexo">Agregar el sexo al expediente</button>' : ''}` : ''}
    ${equilibrio ? `<h3 class="cc-titulo">Equilibrio y piernas</h3><div class="cc-grid">${equilibrio}</div>` : ''}
    ${detalleInbody(values, sex, edad, portal, inbodyPrincipales)}
    ${datosDeOtrasMediciones({ values, history }, sex, edad, portal)}
    ${evolucionInbody(client, history)}`;
}

function bodyCompositionSection(client) {
  const { inbody } = client;
  const revisar = client.inbodyReviews.length ? `<button type="button" class="secondary wide-button" id="review-inbody">Revisar ${plural(client.inbodyReviews.length, 'evaluación pendiente', 'evaluaciones pendientes')}</button>` : '';
  const acciones = `${revisar}<button type="button" class="primary wide-button" id="open-csv-import">Importar CSV de InBody H40</button><div class="cc-acciones"><button type="button" class="secondary" id="open-scan">Leer reporte con IA</button><button type="button" class="secondary" id="open-inbody-trash">Papelera de mediciones</button></div>`;
  if (!inbody) return `<section class="cc" id="composicion-corporal"><p class="eyebrow">COMPOSICIÓN CORPORAL</p><p class="empty">Aún no se ha confirmado una evaluación InBody.</p>${acciones}</section>`;
  const proximo = proximoInbody(client);
  const frecuencia = `<button type="button" class="cc-frecuencia${proximo?.faltan < 0 ? ' vencido' : ''}" id="definir-frecuencia"><span><b>${proximo ? proximo.texto : 'Próximo InBody sin definir'}</b><small>${proximo ? frecuenciasInbody[client.inbodyEveryWeeks] || `Cada ${client.inbodyEveryWeeks} semanas` : 'Elige cada cuánto le toca medirse.'}</small></span><em>${proximo ? 'Cambiar' : 'Definir'}</em></button>`;
  const historial = conUnidad(client.weightUnit, () => inbody.history.slice().reverse().map(reading => `<li><div><b>${fechaMedicion(reading.testedAt)}</b><small>${nombreEquipo(reading.device)} · ${['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat'].map((key, i) => `${['', 'músculo ', 'grasa '][i]}${textoMedida(reading.values, key)}`).join(' · ')}</small></div><div class="cc-historial-botones">${reading.documentId ? `<button type="button" class="secondary session-use" data-view-inbody="${reading.documentId}" data-inbody-client="${client.id}">Ver reporte</button>` : ''}<button type="button" class="secondary session-use" data-delete-inbody="${reading.id}">Eliminar</button></div></li>`).join(''));
  return `<section class="cc" id="composicion-corporal">${frecuencia}${panelInbody(client, inbody.history)}
    <h3 class="cc-titulo">Informes</h3><div id="cc-informes"><p class="empty">Cargando informes…</p></div>
    <h3 class="cc-titulo">Mediciones</h3><ul class="cc-historial">${historial}</ul>
    <p class="inbody-review-note">Referencias generales para adultos; no son un diagnóstico médico.</p>${acciones}</section>`;
}
// Un informe por medición: lleva las notas de Eileen y los valores de ese momento.
const verInforme = (informe, client) => previewProtectedPdf(`/api/body-composition/reports/${informe.id}/pdf`, `Composición corporal · ${client.name}`, `composicion-corporal-${fechaHoraPanama(informe.tested_at, false)}.pdf`);
async function cargarInformes(box, client) {
  const destino = box.querySelector('#cc-informes'); if (!destino) return;
  try {
    const { reports } = await api(`/api/clients/${client.id}/body-composition/reports`);
    const pendiente = !reports.some(informe => informe.assessment_id === client.inbody.id);
    destino.innerHTML = `${reports.length ? `<ul class="cc-historial">${reports.map(informe => `<li><div><b>${fechaMedicion(informe.tested_at)}</b><small>${nombreEquipo(informe.device_model)} · ${informe.shared_at ? 'Notas compartidas en el portal' : 'Notas sin compartir'}</small></div><div class="cc-historial-botones"><button type="button" class="secondary session-use" data-ver-informe="${informe.id}">Ver</button><button type="button" class="secondary session-use" data-editar-informe="${informe.id}">Editar informe</button></div></li>`).join('')}</ul>` : ''}${pendiente ? '<button type="button" class="secondary wide-button" id="crear-informe">Crear informe de la última medición</button>' : ''}`;
    destino.querySelectorAll('[data-ver-informe]').forEach(boton => boton.addEventListener('click', () => verInforme(reports.find(item => item.id === boton.dataset.verInforme), client)));
    destino.querySelectorAll('[data-editar-informe]').forEach(boton => boton.addEventListener('click', () => editarInforme(client, reports.find(item => item.id === boton.dataset.editarInforme))));
    destino.querySelector('#crear-informe')?.addEventListener('click', () => editarInforme(client, { assessment_id: client.inbody.id, tested_at: client.inbody.testedAt }));
  } catch (error) { destino.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}
function editarInforme(client, informe) {
  const box = document.createElement('div'); const demo = client.serviceMode === 'demo';
  box.innerHTML = `<form id="informe-form"><p class="eyebrow">INFORME DE COMPOSICIÓN CORPORAL</p><h2>${escapeHtml(client.name)}</h2><p class="cc-nota">Medición: ${fechaMedicion(informe.tested_at)}<br>Las notas son opcionales y salen en el PDF.</p>
    <label>Observaciones<textarea name="observations" rows="4" maxlength="1500">${escapeHtml(informe.observations || '')}</textarea></label>
    <label>Objetivos<textarea name="goals" rows="3" maxlength="1500">${escapeHtml(informe.goals || '')}</textarea></label>
    <label>Próxima evaluación<input name="nextEvaluation" type="date" value="${escapeHtml(informe.id ? informe.next_evaluation || '' : proximoInbody(client)?.iso || '')}"></label>
    ${demo ? '<p class="cc-nota">Es un cliente demo: su portal no muestra informes.</p>' : `<label class="cc-compartir"><input name="shared" type="checkbox"${informe.shared_at ? ' checked' : ''}> Compartir en el portal del cliente</label><p class="cc-nota">El cliente siempre puede abrir su PDF en el portal. Tus notas solo salen ahí si compartes el informe.</p>`}
    <button class="primary wide-button">Guardar y ver el PDF</button>${informe.id ? '<button type="button" class="secondary wide-button" id="eliminar-informe">Eliminar informe</button>' : ''}<button type="button" class="secondary wide-button" id="volver-analisis">Volver al análisis</button></form>`;
  openModal(box); modal.scrollTop = 0;
  box.querySelector('#volver-analisis').addEventListener('click', () => bodyCompositionView(client.id));
  box.querySelector('#eliminar-informe')?.addEventListener('click', async () => {
    if (!window.confirm('¿Eliminar este informe? Tus notas también dejan de verse en el portal. La medición no se borra.')) return;
    try { await api(`/api/body-composition/reports/${informe.id}`, { method: 'DELETE' }); toast('Informe eliminado'); bodyCompositionView(client.id); } catch (error) { toast(error.message, true); }
  });
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.currentTarget); const boton = event.currentTarget.querySelector('.primary'); boton.disabled = true;
    try {
      const { id } = await api(`/api/clients/${client.id}/body-composition/reports`, { method: 'POST', body: { assessmentId: informe.assessment_id, observations: form.get('observations'), goals: form.get('goals'), nextEvaluation: form.get('nextEvaluation'), shared: form.get('shared') === 'on' } });
      toast('Informe guardado'); await verInforme({ ...informe, id }, client);
    } catch (error) { toast(error.message, true); boton.disabled = false; }
  });
}
function wireBodyComposition(box, client) {
  if (client.inbody) cargarInformes(box, client);
  const accion = (id, fn) => box.querySelector(`#${id}`)?.addEventListener('click', fn);
  accion('open-scan', () => inbodyImport(client));
  accion('open-csv-import', () => inbodyCsvImport(client));
  accion('open-inbody-trash', () => inbodyTrash(client));
  accion('review-inbody', () => inbodyReview(client, client.inbodyReviews));
  const completar = campo => () => { editClient(client, () => bodyCompositionView(client.id)); document.querySelector(`#edit-client-form [name="${campo}"]`)?.focus(); };
  // Se repinta sólo la sección, sin perder el lugar en el expediente.
  box.querySelectorAll('[data-unidad]').forEach(boton => boton.addEventListener('click', async () => {
    try {
      client.weightUnit = (await api(`/api/clients/${client.id}/weight-unit`, { method: 'PUT', body: { unit: boton.dataset.unidad } })).weight_unit;
      box.querySelector('#composicion-corporal').outerHTML = bodyCompositionSection(client); wireBodyComposition(box, client); renderDashboard(); renderClients();
    } catch (error) { toast(error.message, true); }
  }));
  accion('completar-sexo', completar('sex')); accion('definir-frecuencia', completar('inbodyEveryWeeks'));
}
// Acceso directo: desde la tarjeta y después de guardar, sin recorrer el expediente.
function bodyCompositionView(id) {
  const client = data.clients.find(item => item.id === id); if (!client) return;
  const box = document.createElement('div');
  box.innerHTML = `<h2>${escapeHtml(client.name)}</h2>${bodyCompositionSection(client)}<button type="button" class="secondary wide-button" id="ver-expediente">Ver expediente completo</button>`;
  openModal(box); wireBodyComposition(box, client);
  box.querySelector('#ver-expediente').addEventListener('click', () => clientDetail(id));
  modal.scrollTop = 0;
}

// Saldos en el expediente, en lista y no en tabla: la tabla de paquetes se
// desplaza en horizontal en el teléfono y su última columna queda escondida.
// Ver el archivo original de un expediente. Hasta ahora sólo se podía borrar:
// los datos del InBody estaban a la vista pero el reporte del que salieron era
// inalcanzable, así que no había forma de contrastarlos.
async function viewDocument(item) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">ARCHIVO DEL EXPEDIENTE</p><h2>${escapeHtml(item.original_name)}</h2>
    <div id="document-view"><p class="empty">Abriendo archivo…</p></div>`;
  openModal(box, true);
  try {
    const fuente = await api(`/api/documents/${item.id}/download-url`);
    const target = document.getElementById('document-view');
    if (!target || !modal.open) return;
    const esImagen = String(item.content_type || '').startsWith('image/');
    target.innerHTML = `${esImagen
      ? `<img class="document-image" src="${escapeHtml(fuente.downloadUrl)}" alt="${escapeHtml(item.original_name)}" />`
      : `<object class="document-embed" data="${escapeHtml(fuente.downloadUrl)}" type="${escapeHtml(item.content_type || 'application/pdf')}"><p class="empty">Tu navegador no puede mostrarlo aquí. Ábrelo en una pestaña.</p></object>`}
      <a class="secondary wide-button document-open" href="${escapeHtml(fuente.downloadUrl)}" target="_blank" rel="noopener">Abrir en una pestaña nueva</a>
      <p class="section-note">El enlace es privado y caduca en ${Math.round(fuente.expiresInSeconds / 60)} minutos.</p>`;
  } catch (error) {
    const target = document.getElementById('document-view');
    if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

// Cuenta de la persona en su expediente. Quien paga ve lo que debe completo (igual que sus facturas) y cuánto es suyo;
// quien tiene pagador ve su parte y a nombre de quién está. «Vencido» empieza al día siguiente del vencimiento.
function clientBillingSection(client) {
  const suyas = invoice => invoice.clientId === client.id || invoice.billedForClientId === client.id || invoice.beneficiaryIds.includes(client.id);
  const abiertas = facturasPorCobrar().filter(suyas);
  const comoPagador = abiertas.filter(invoice => invoice.clientId === client.id);
  const deOtros = abiertas.filter(invoice => invoice.clientId !== client.id);
  const parte = Number(client.deudaPendiente || 0);
  const deuda = comoPagador.length ? sumaSaldos(comoPagador) : parte;
  const vencidas = abiertas.filter(facturaVencida);
  const proxima = abiertas.map(invoice => invoice.due).sort()[0];
  const estado = vencidas.length
    ? `<span class="payment-status pending">Vencido desde el ${fechaCorta(proxima)}</span>`
    : abiertas.length
    ? `<span class="payment-status pending">Pendiente · vence ${fechaCorta(proxima)}</span>`
    : '<span class="payment-status confirmed">Al día</span>';
  const pagadores = [...new Set(deOtros.map(invoice => invoice.client))].join(' y ');
  const notas = [];
  if (comoPagador.length && Math.abs(parte - deuda) > 0.009) notas.push(`Suma sus facturas completas. Por sus propias clases: ${money.format(parte)}`);
  if (deOtros.length) notas.push(comoPagador.length ? `Además tiene su parte en la factura de ${pagadores}` : `Es su parte; la factura está a nombre de ${pagadores}`);
  const facturas = data.invoices.filter(invoice => invoice.status !== 'void' && suyas(invoice))
    .sort((a, b) => String(b.due || b.issued || '').localeCompare(String(a.due || a.issued || ''))).slice(0, 6);
  const filas = facturas.length ? facturas.map(invoice => {
    const debe = invoice.balance > 0;
    const detalle = [`${debe ? (facturaVencida(invoice) ? 'venció ' : 'vence ') : ''}${fechaCorta(invoice.due)}`, money.format(invoice.amount)];
    if (debe && invoice.balance < invoice.amount) detalle.push(`saldo ${money.format(invoice.balance)}`);
    if (invoice.clientId !== client.id) detalle.push(`Pagador: ${invoice.client}`);
    return `<div class="client-invoice-row"><div><b>${escapeHtml(invoice.concept)}</b><small>${escapeHtml(detalle.join(' · '))}</small></div><span class="payment-status ${invoice.status === 'confirmed' ? 'confirmed' : 'pending'}">${estadoDeFactura(invoice.status, invoice.paidAmount).texto}</span></div>`;
  }).join('') : '<p class="empty">No hay cobros registrados para este cliente.</p>';
  return `<p class="eyebrow" style="margin-top:20px">FACTURACIÓN Y COBROS</p><div class="client-billing-summary"><article><span>Estado</span><strong>${estado}</strong></article><article><span>Saldo pendiente</span><strong class="${deuda > 0 ? 'due' : ''}">${money.format(deuda)}</strong>${notas.length ? `<small>${escapeHtml(notas.join('. '))}.</small>` : ''}</article></div><div class="client-invoice-list">${filas}</div>`;
}

const billingKindLabels = { monthly: 'Mensualidad', credit: 'A crédito', package: 'Paquete' };
function billingDateText(value) {
  const [year, month, day] = String(value || '').slice(0, 10).split('-');
  return year && month && day ? `${day}-${month}-${year}` : String(value || '');
}
function billingLineText(line) {
  return `${billingKindLabels[line.kind] || line.kind} · ${money.format(Number(line.price))} · ${billingDateText(line.startsOn)}${line.endsOn ? ` → ${billingDateText(line.endsOn)}` : ' → vigente'}`;
}
function billingSubscriptionCard(line, editable = false, client = null) {
  const beneficiary = escapeHtml(line.beneficiaryName || 'Beneficiario');
  const payer = escapeHtml(line.payerName || 'Pagador');
  const terminada = Boolean(line.endsOn && line.endsOn < dateKey(new Date()));
  const automatic = editable && !terminada ? `<label class="declarative-billing-auto"><input type="checkbox" data-auto-billing="${line.id}"${line.autoGenerate !== false ? ' checked' : ''} /> Facturación automática</label>` : '';
  return `<article class="declarative-billing-line"><div><strong>${beneficiary}</strong><small>${(() => { const hoy = dateKey(new Date()); return line.startsOn > hoy ? `<b>Próximo · rige desde ${billingDateText(line.startsOn)}</b><br>` : line.endsOn && line.endsOn >= hoy ? `<b>Vigente hasta ${billingDateText(line.endsOn)}</b><br>` : ''; })()}${billingLineText(line)}${line.kind === 'package' && line.cycleDays ? ` · ciclo ${line.cycleDays} días` : ''}${line.sessionsReference ? ` · referencia ${line.sessionsReference} sesiones` : ''}</small><small>Pagador: ${payer}</small>${automatic}</div>${editable && line.endsOn === null ? `<div class="declarative-billing-actions"><button type="button" class="secondary" data-close-billing="${line.id}">Cerrar línea</button><button type="button" class="secondary" data-edit-billing="${line.id}">Cambiar monto</button><button type="button" class="secondary" data-correct-billing="${line.id}">Corregir monto</button></div>` : editable && line.endsOn >= dateKey(new Date()) && line.startsOn <= dateKey(new Date()) ? `<div class="declarative-billing-actions"><button type="button" class="secondary" data-reopen-billing="${line.id}">Reabrir línea</button><button type="button" class="secondary" data-correct-billing="${line.id}">Corregir monto</button><button type="button" class="secondary" data-close-billing="${line.id}">Cambiar fecha final</button></div>` : editable ? `<div class="declarative-billing-actions"><button type="button" class="secondary" data-close-billing="${line.id}">Cambiar fecha final</button></div>` : ''}</article>`;
}
// Corregir un monto equivocado en el mismo registro (no un cambio de precio con fecha): queda en la bitácora con su motivo.
function billingCorrectDialog(client, line) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="billing-correct-form"><p class="eyebrow">PLAN DE FACTURACIÓN</p><h2>Corregir monto</h2><p class="form-summary">${escapeHtml(line.beneficiaryName || '')} · ${escapeHtml(billingLineText(line))}</p>
    <label>Monto correcto<input name="price" type="number" min="0.01" step="0.01" required value="${Number(line.price || 0).toFixed(2)}" /></label>
    <label>Motivo<input name="reason" required minlength="3" maxlength="300" value="Monto corregido" /></label>
    <p class="section-note">Úsalo cuando el monto estaba mal, no cuando cambia el precio. Cambia el importe de esta línea tal como está (con la misma fecha de inicio). Si el siguiente tramo ya programado queda con el mismo importe, se unen en una sola línea.</p>
    <button class="primary wide-button">Corregir monto</button></form>`;
  openModal(box);
  box.querySelector('form').onsubmit = async event => {
    event.preventDefault(); const values = new FormData(event.target);
    try {
      const result = await api(`/api/billing-subscriptions/${line.id}/correct-price`, { method: 'POST', body: { price: Number(values.get('price')), reason: values.get('reason') } });
      modal.close(); await planCambiado(client); toast(result.merged ? 'Monto corregido y unido al tramo siguiente' : 'Monto corregido');
    } catch (error) { toast(error.message, true); }
  };
}
function billingCloseDialog(client, line) {
  const box = document.createElement('div');
  const cerrada = Boolean(line.endsOn);
  box.innerHTML = `<form id="billing-close-form"><p class="eyebrow">PLAN DE FACTURACIÓN</p><h2>${cerrada ? 'Cambiar fecha final' : 'Cerrar concepto a facturar'}</h2><p class="form-summary">${escapeHtml(billingLineText(line))}</p><label>Fecha final<input name="endsOn" type="date" required min="${line.startsOn}" value="${line.endsOn || dateKey(new Date())}" /></label><p class="section-note">${cerrada ? 'Las facturas y los cobros ya registrados no cambian. Si pones una fecha posterior, el concepto puede volver a facturarse hasta ese día. ' : ''}El concepto conserva su historial y deja de estar vigente desde el siguiente día.</p><button class="primary wide-button">${cerrada ? 'Guardar fecha' : 'Cerrar concepto'}</button></form>`;
  openModal(box);
  box.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const endsOn = new FormData(event.target).get('endsOn');
    try { await api(`/api/billing-subscriptions/${line.id}`, { method: 'PATCH', body: { endsOn } }); modal.close(); await planCambiado(client); toast(cerrada ? 'Fecha final actualizada' : 'Concepto cerrado'); } catch (error) { toast(error.message, true); }
  };
}
function renderBillingSubscriptions(target, payload, client, editable = false) {
  if (!target) return;
  if (payload.error) { target.innerHTML = `<p class="empty">${escapeHtml(payload.error)}</p>`; return; }
  const proposal = payload.proposal || [];
  target.innerHTML = `<div class="declarative-billing-summary">${(payload.summary?.breakdown || []).length ? `<strong>Total vigente hoy de ${escapeHtml(payload.summary?.payerName || client.name)}: ${money.format(Number(payload.summary?.totalForPayer || 0))}</strong>${payload.summary.breakdown.map(item => `<small>${escapeHtml(item.beneficiaryName)} · ${money.format(Number(item.amount))}</small>`).join('')}` : (payload.summary?.paidBy || []).length ? `<strong>${escapeHtml(client.name)} no es pagador</strong><small>Su mensualidad la factura ${escapeHtml(payload.summary.paidBy.join(' y '))}</small>` : '<strong>Sin conceptos vigentes hoy</strong>'}${payload.summary?.upcoming ? `<strong style="margin-top:8px">Desde ${billingDateText(payload.summary.upcoming.startsOn)}: ${money.format(Number(payload.summary.upcoming.totalForPayer))}</strong>${payload.summary.upcoming.breakdown.map(item => `<small>${escapeHtml(item.beneficiaryName)} · ${money.format(Number(item.amount))}</small>`).join('')}` : ''}</div>${payload.lines?.length ? (() => { const hoy = dateKey(new Date()); const vigentes = payload.lines.filter(line => !line.endsOn || line.endsOn >= hoy).sort((a, b) => (a.startsOn > hoy) - (b.startsOn > hoy) || a.beneficiaryName.localeCompare(b.beneficiaryName, 'es')); const historial = payload.lines.filter(line => line.endsOn && line.endsOn < hoy); return `<div class="declarative-billing-lines">${vigentes.map(line => billingSubscriptionCard(line, editable, client)).join('') || '<p class="empty">No hay conceptos vigentes.</p>'}</div>${historial.length ? `<details class="declarative-billing-history"><summary>Historial de montos anteriores (${historial.length})</summary><div class="declarative-billing-lines">${historial.map(line => billingSubscriptionCard(line, editable, client)).join('')}</div></details>` : ''}`; })() : '<p class="empty">Aún no hay conceptos confirmados.</p>'}${proposal.length ? `<div class="declarative-billing-proposals"><p class="section-note"><b>Propuestas tomadas del expediente</b><br>Inicio propuesto en el último corte. No se guarda hasta que confirmes o ajustes cada concepto.</p>${proposal.map((line, index) => `<article class="declarative-billing-line proposal"><div><strong>${escapeHtml(line.beneficiaryName)}</strong><small>${billingLineText(line)}</small></div><button type="button" class="secondary" data-confirm-billing-proposal="${index}">Confirmar concepto</button></article>`).join('')}</div>` : ''}<p class="section-note">La factura automática se calcula con los conceptos de este plan de facturación, no con el monto mensual del perfil.</p>`;
  target.querySelectorAll('[data-reopen-billing]').forEach(button => button.onclick = async () => {
    const line = payload.lines.find(item => item.id === button.dataset.reopenBilling);
    if (!line) return;
    if (!confirm(`¿Reabrir la línea de ${line.beneficiaryName}? Se eliminará la fecha de fin y la facturación continuará indefinidamente.`)) return;
    try { await api(`/api/billing-subscriptions/${line.id}`, { method: 'PATCH', body: { endsOn: null } }); toast('Línea reabierta'); await planCambiado(client); } catch (error) { toast(error.message, true); }
  });
  target.querySelectorAll('[data-correct-billing]').forEach(button => button.onclick = () => { const line = payload.lines.find(item => item.id === button.dataset.correctBilling); if (line) billingCorrectDialog(client, line); });
  target.querySelectorAll('[data-close-billing]').forEach(button => button.onclick = async () => {
    const line = payload.lines.find(item => item.id === button.dataset.closeBilling);
    if (line) billingCloseDialog(client, line);
  });
  target.querySelectorAll('[data-edit-billing]').forEach(button => button.onclick = () => {
    const line = payload.lines.find(item => item.id === button.dataset.editBilling); if (line) billingSubscriptionDialog(client, line);
  });
  target.querySelectorAll('[data-auto-billing]').forEach(input => input.onchange = async () => {
    const previous = !input.checked;
    try { await api(`/api/billing-subscriptions/${input.dataset.autoBilling}`, { method: 'PATCH', body: { autoGenerate: input.checked } }); toast(input.checked ? 'Facturación automática activada' : 'Facturación automática desactivada'); } catch (error) { input.checked = previous; toast(error.message, true); }
  });
  target.querySelectorAll('[data-confirm-billing-proposal]').forEach(button => button.onclick = () => {
    const line = proposal[Number(button.dataset.confirmBillingProposal)]; if (line) billingSubscriptionDialog(client, line);
  });
}
// Un plan que empieza, termina o se reabre cambia quién se queda sin factura: se repinta el plan y se releen los avisos.
async function planCambiado(client) { await loadBillingSubscriptionsEditor(client); await refrescarAvisos().catch(() => {}); }
async function loadBillingSubscriptionsEditor(client) {
  const target = document.getElementById('client-billing-subscriptions-editor');
  if (!target) return;
  try { renderBillingSubscriptions(target, await api(`/api/clients/${client.id}/billing-subscriptions`), client, true); } catch (error) { target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}
function billingSubscriptionDialog(client, initial = null) {
  const allClients = data.clients;
  const line = initial || { beneficiaryClientId: client.id, payerClientId: client.paysForMeId || client.id, kind: client.billingModel === 'package' ? 'package' : client.paymentMode === 'no_anticipado' ? 'credit' : 'monthly', price: client.plan || client.creditSessionPrice || 25, startsOn: dateKey(new Date()), endsOn: null, cycleDays: client.billingModel === 'package' ? 35 : null, sessionsReference: client.monthlySessionTarget || client.sessionsIncluded || null };
  const editingAmount = Boolean(initial?.id);
  const referenceModelFor = kind => kind === 'package' ? 'package' : kind === 'credit' ? 'single' : 'monthly';
  const referencePlansFor = (kind, includeSpecial) => data.plans.filter(plan => plan.active && plan.billingModel === referenceModelFor(kind) && (includeSpecial || !plan.specialFor));
  const referenceOption = plan => `${plan.name}${plan.zone ? ` · ${plan.zone}` : ''} · ${money.format(plan.price)}${plan.sessionsIncluded ? ` · ${plan.sessionsIncluded} sesiones` : ''}${plan.specialFor ? ` · especial para ${plan.specialFor}` : ''}`;
  const box = document.createElement('div');
  box.innerHTML = `<form id="billing-subscription-form"><p class="eyebrow">PLAN DE FACTURACIÓN</p><h2>${editingAmount ? 'Cambiar monto' : 'Agregar concepto a facturar'}</h2><label>Beneficiario<select name="beneficiaryClientId">${allClients.map(item => `<option value="${item.id}"${item.id === line.beneficiaryClientId ? ' selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label><label>Pagador<select name="payerClientId">${allClients.map(item => `<option value="${item.id}"${item.id === line.payerClientId ? ' selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label><label>Tipo<select name="kind"${editingAmount ? ' disabled' : ''}><option value="monthly"${line.kind === 'monthly' ? ' selected' : ''}>Mensualidad</option><option value="credit"${line.kind === 'credit' ? ' selected' : ''}>A crédito</option><option value="package"${line.kind === 'package' ? ' selected' : ''}>Paquete</option></select></label><fieldset class="billing-reference-picker"><legend>Tarifa de referencia</legend><label class="checkbox-line"><input name="showSpecialRates" type="checkbox" /> Mostrar tarifas especiales</label><select name="referencePlan"><option value="">Sin sugerencia</option></select><small>Solo prellena el monto y las sesiones; puedes modificarlos. No crea ningún vínculo con la tarifa.</small></fieldset><label>Monto<input name="price" type="number" min="0.01" step="0.01" required value="${Number(line.price || 0).toFixed(2)}" /></label><label>Desde${editingAmount ? ' <span class="muted">(desde cuándo rige el monto nuevo; debe ser posterior al inicio actual)</span>' : ''}<input name="startsOn" type="date" required value="${editingAmount ? '' : (line.startsOn || dateKey(new Date()))}" /></label><label>Hasta <span class="muted">(opcional)</span><input name="endsOn" type="date" value="${line.endsOn || ''}" /></label><label class="package-only">Días de ciclo<input name="cycleDays" type="number" min="1" max="366" value="${line.cycleDays || ''}" /></label><label>Sesiones de referencia <span class="muted">(opcional)</span><input name="sessionsReference" type="number" min="1" value="${line.sessionsReference || ''}" /></label><label class="checkbox-line"><input name="autoGenerate" type="checkbox"${line.autoGenerate !== false ? ' checked' : ''} /> Facturación automática</label><p class="section-note">Esta sección sólo registra el acuerdo comercial. No crea facturas, no cambia saldos y no modifica el monto mensual legado.</p><button class="primary wide-button">${editingAmount ? 'Guardar nuevo monto' : 'Confirmar concepto'}</button></form>`;
  openModal(box);
  const form = box.querySelector('form'); const kind = form.elements.kind; const packageOnly = box.querySelector('.package-only'); const referencePlan = form.elements.referencePlan; const showSpecialRates = form.elements.showSpecialRates;
  const refreshReferenceOptions = () => {
    const previous = referencePlan.value;
    const options = referencePlansFor(kind.value, showSpecialRates.checked);
    referencePlan.innerHTML = `<option value="">Sin sugerencia</option>${options.map(plan => `<option value="${plan.id}">${escapeHtml(referenceOption(plan))}</option>`).join('')}`;
    referencePlan.value = options.some(plan => plan.id === previous) ? previous : '';
  };
  const togglePackage = () => { packageOnly.hidden = kind.value !== 'package'; if (kind.value !== 'package') form.elements.cycleDays.value = ''; };
  const applyReference = () => {
    const selected = data.plans.find(plan => plan.id === referencePlan.value);
    if (!selected) return;
    form.elements.price.value = selected.price.toFixed(2);
    form.elements.sessionsReference.value = selected.sessionsIncluded || '';
    if (kind.value === 'package') form.elements.cycleDays.value = selected.validityDays || 30;
  };
  kind.onchange = () => { togglePackage(); refreshReferenceOptions(); };
  showSpecialRates.onchange = refreshReferenceOptions;
  referencePlan.onchange = applyReference;
  togglePackage(); refreshReferenceOptions();
  form.onsubmit = async event => {
    event.preventDefault(); const values = new FormData(form); const body = { beneficiaryClientId: values.get('beneficiaryClientId'), payerClientId: values.get('payerClientId'), kind: values.get('kind'), price: Number(values.get('price')), startsOn: values.get('startsOn'), endsOn: values.get('endsOn') || null, cycleDays: values.get('cycleDays') ? Number(values.get('cycleDays')) : null, sessionsReference: values.get('sessionsReference') ? Number(values.get('sessionsReference')) : null, autoGenerate: values.get('autoGenerate') === 'on' };
    try { await api(editingAmount ? `/api/billing-subscriptions/${initial.id}` : `/api/clients/${client.id}/billing-subscriptions`, { method: editingAmount ? 'PATCH' : 'POST', body: editingAmount ? { price: body.price, startsOn: body.startsOn, endsOn: body.endsOn, cycleDays: body.cycleDays, sessionsReference: body.sessionsReference, autoGenerate: body.autoGenerate } : body }); modal.close(); toast(editingAmount ? 'Monto del concepto actualizado' : 'Concepto a facturar confirmado'); await planCambiado(client); } catch (error) { toast(error.message, true); }
  };
}

// Gráfica lineal en SVG con viewBox: escala sola al ancho disponible, así se
// ve igual en el teléfono que en el escritorio, sin dos maquetaciones y sin
// meter una librería de gráficas.
function complianceChartSvg(timeline) {
  const ancho = 520, alto = 190, izq = 34, der = 14, arriba = 18, abajo = 26;
  if (timeline.filter(mes => mes.compliancePercent !== null).length < 2) {
    return '<p class="empty">Se necesitan al menos dos meses con actividad para comparar.</p>';
  }
  const paso = (ancho - izq - der) / Math.max(1, timeline.length - 1);
  const px = i => izq + paso * i;
  const py = p => alto - abajo - ((alto - arriba - abajo) * p) / 100;

  const rejilla = [0, 25, 50, 75, 100].map(p =>
    `<line x1="${izq}" y1="${py(p)}" x2="${ancho - der}" y2="${py(p)}" stroke="#ece5e7" stroke-width="1"/><text x="${izq - 6}" y="${py(p) + 3}" text-anchor="end" font-size="8" fill="#7c7077">${p}%</text>`).join('');

  // Un mes sin actividad corta la línea en vez de bajarla a cero: no es lo
  // mismo no cumplir que no haber tenido nada que cumplir.
  const tramos = []; let actual = [];
  timeline.forEach((mes, i) => {
    if (mes.compliancePercent === null) { if (actual.length > 1) tramos.push(actual); actual = []; return; }
    actual.push(`${px(i)},${py(Number(mes.compliancePercent))}`);
  });
  if (actual.length > 1) tramos.push(actual);
  const lineas = tramos.map(t => `<polyline points="${t.join(' ')}" fill="none" stroke="#c98aa6" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`).join('');

  const puntos = timeline.map((mes, i) => {
    const etiqueta = `<text x="${px(i)}" y="${alto - 8}" text-anchor="middle" font-size="8" fill="#7c7077">${mes.month.slice(5)}</text>`;
    if (mes.compliancePercent === null) return etiqueta;
    const y = py(Number(mes.compliancePercent));
    // El primer valor se ancla a la izquierda y el último a la derecha: centrados
    // se salían del área, y el del primer mes se encimaba con la escala del eje.
    const anclaje = i === 0 ? 'start' : i === timeline.length - 1 ? 'end' : 'middle';
    return `${etiqueta}<circle cx="${px(i)}" cy="${y}" r="3.5" fill="#c98aa6"/><text x="${px(i)}" y="${y - 8}" text-anchor="${anclaje}" font-size="8" font-weight="700" fill="#3d3238">${mes.compliancePercent}%</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${ancho} ${alto}" class="compliance-chart" role="img" aria-label="Cumplimiento mes a mes">${rejilla}${lineas}${puntos}</svg>`;
}

// Informe de asistencia: 1 a 4 clientes (o todos), por rango de fechas propio o
// por el ciclo de facturación vigente de cada cliente. Comparativa + mes a mes.
const pctColor = p => p === null ? 'neutral' : p >= 90 ? 'good' : p >= 70 ? 'neutral' : 'bad';
const pctChip = p => p === null ? '<span class="delta neutral">sin actividad</span>' : `<span class="delta ${pctColor(p)}">${p}%</span>`;
function complianceReport(client = null) {
  const seleccion = client ? [{ id: client.id, name: client.name }] : [];
  const ordenados = (data.clients || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const hoy = dateKey(today);
  const hace30 = dateKey(new Date(Date.now() - 30 * 24 * 3600_000));
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">INFORME DE ASISTENCIA</p><h2>Asistencia de clientes</h2>
    <div class="report-clients">
      <label class="checkbox-line"><input type="checkbox" id="report-all" ${seleccion.length ? '' : 'checked'} /> Todos los clientes activos</label>
      <div id="report-picker" ${seleccion.length ? '' : 'hidden'}>
        <div id="report-chips" class="report-chips"></div>
        <label>Agregar cliente (máx. 4)<select id="report-add"><option value="">— elegir —</option>${ordenados.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}</select></label>
      </div>
    </div>
    <label>Período<select id="report-mode"><option value="cycle">Ciclo actual de cada cliente (por corte)</option><option value="range">Rango de fechas</option></select></label>
    <div id="report-range" class="form-row" hidden><label>Desde<input type="date" id="report-from" value="${hace30}" max="${hoy}" /></label><label>Hasta<input type="date" id="report-to" value="${hoy}" max="${hoy}" /></label></div>
    <button class="primary wide-button" id="report-run">Generar informe</button>
    <div id="report-body"></div>
    ${!client ? `<div class="routine-report-all"><p class="eyebrow" style="margin-top:22px">RUTINAS</p><p class="section-note">Ciclo actual de cada cliente con plan de rutinas: enviadas, hechas, repeticiones y cumplimiento.</p>${routineReportActions({})}</div>` : client.serviceType === 'rutinas' ? `<div class="routine-report-all"><p class="eyebrow" style="margin-top:22px">RUTINAS</p>${routineReportActions({ clientId: client.id })}</div>` : ''}`;
  openModal(box, true);
  const bloqueRutinas = box.querySelector('.routine-report-all'); if (bloqueRutinas) bindRoutineReportActions(bloqueRutinas, { clientId: client?.id || null });

  const chips = document.getElementById('report-chips');
  const add = document.getElementById('report-add');
  const pintarChips = () => {
    chips.innerHTML = seleccion.map(c => `<span class="report-chip">${escapeHtml(c.name)}<button type="button" data-quitar="${c.id}" aria-label="Quitar">×</button></span>`).join('');
    chips.querySelectorAll('[data-quitar]').forEach(b => b.onclick = () => { const i = seleccion.findIndex(s => s.id === b.dataset.quitar); if (i >= 0) seleccion.splice(i, 1); pintarChips(); });
    add.disabled = seleccion.length >= 4;
  };
  pintarChips();
  add.onchange = () => {
    const c = ordenados.find(x => x.id === add.value);
    if (c && seleccion.length < 4 && !seleccion.some(s => s.id === c.id)) { seleccion.push({ id: c.id, name: c.name }); pintarChips(); }
    add.value = '';
  };
  document.getElementById('report-all').onchange = event => { document.getElementById('report-picker').hidden = event.target.checked; };
  document.getElementById('report-mode').onchange = event => { document.getElementById('report-range').hidden = event.target.value !== 'range'; };
  document.getElementById('report-run').onclick = () => renderComplianceReport(seleccion);
  if (seleccion.length) renderComplianceReport(seleccion);
}

let ultimoInformeAsistencia = null;
function renderComplianceReport(seleccion) {
  const target = document.getElementById('report-body');
  const todos = document.getElementById('report-all').checked;
  const mode = document.getElementById('report-mode').value;
  if (!todos && !seleccion.length) { target.innerHTML = '<p class="empty">Elige al menos un cliente o marca "Todos".</p>'; return; }
  const params = new URLSearchParams({ mode });
  if (!todos) params.set('clientIds', seleccion.map(s => s.id).join(','));
  if (mode === 'range') { params.set('from', document.getElementById('report-from').value); params.set('to', document.getElementById('report-to').value); }
  target.innerHTML = '<p class="empty">Calculando…</p>';
  api(`/api/compliance/report?${params.toString()}`).then(informe => {
    if (!target?.isConnected || !modal.open) return;
    ultimoInformeAsistencia = informe;
    const comparativa = informe.clients.map(c => `<tr><td data-label="Cliente"><b>${escapeHtml(c.name)}</b><br><small>${fechaCorta(c.from)} – ${fechaCorta(c.to)}</small></td><td data-label="%">${pctChip(c.compliancePercent)}</td><td data-label="Clases">${c.activities}</td><td data-label="Cumpl.">${c.completed}</td><td data-label="Sin hacer">${c.missed}</td></tr>`).join('');
    const detalle = informe.clients.map(c => {
      const filas = c.monthly.length ? c.monthly.map(m => `<tr><td>${attendanceMonthLabel(m.month)}</td><td>${m.activities || '—'}</td><td>${m.completed || '—'}</td><td>${m.missed || '—'}</td><td>${pctChip(m.compliancePercent)}</td></tr>`).join('') : '<tr><td colspan="5" class="empty">Sin actividad en el período.</td></tr>';
      return `<div class="report-client-detail"><h3>${escapeHtml(c.name)}</h3>${c.monthly.length ? complianceChartSvg(c.monthly) : ''}<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Mes</th><th>Clases</th><th>Cumpl.</th><th>Sin hacer</th><th>%</th></tr></thead><tbody>${filas}</tbody></table></div></div>`;
    }).join('');
    target.innerHTML = `<p class="eyebrow" style="margin-top:8px">COMPARATIVA ${informe.mode === 'cycle' ? '· CICLO ACTUAL' : '· RANGO'}</p>
      <div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Cliente</th><th>%</th><th>Clases</th><th>Cumpl.</th><th>Sin hacer</th></tr></thead><tbody>${comparativa}</tbody></table></div>
      <button class="secondary wide-button" id="report-csv" style="margin-top:12px">Exportar CSV ↓</button>
      <p class="eyebrow" style="margin-top:22px">DETALLE MES A MES</p>${detalle}
      <p class="section-note">Las clases pendientes, futuras, pausadas y canceladas por la entrenadora no forman parte de la métrica.</p>`;
    document.getElementById('report-csv').onclick = () => exportarInformeCsv();
  }).catch(error => { if (target?.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}
function exportarInformeCsv() {
  if (!ultimoInformeAsistencia) return;
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lineas = [['Cliente', 'Desde', 'Hasta', 'Mes', 'Clases', 'Completadas', 'Sin hacer', '% cumplimiento']];
  for (const c of ultimoInformeAsistencia.clients) {
    lineas.push([c.name, c.from, c.to, 'TOTAL', c.activities, c.completed, c.missed, c.compliancePercent ?? '']);
    for (const m of c.monthly) lineas.push([c.name, c.from, c.to, m.month, m.activities, m.completed, m.missed, m.compliancePercent ?? '']);
  }
  const csv = '﻿' + lineas.map(f => f.map(esc).join(',')).join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `asistencia-${hoyPanama()}.csv`);
}

function attendanceSection(target, clientId) {
  api(`/api/clients/${encodeURIComponent(clientId)}/attendance?months=6`).then(report => {
    if (!target.isConnected || !modal.open) return;
    const rows = report.timeline.map(month => {
      const compliance = month.complianceRate === null ? '<span class="delta neutral">sin referencia</span>'
        : `<span class="delta ${month.complianceRate >= 0.9 ? 'good' : month.complianceRate >= 0.7 ? 'neutral' : 'bad'}">${Math.round(month.complianceRate * 100)}%</span>`;
      return `<tr><td>${attendanceMonthLabel(month.month)}</td><td>${month.completed}${month.expected === null ? '' : ` / ${month.expected}`}</td><td>${compliance}</td><td>${month.noShow || '—'}</td><td>${month.cancelled || '—'}</td></tr>`;
    }).join('');
    const basis = report.timeline.at(-1)?.basis;
    const note = basis === 'client' ? `Meta pactada en la ficha del cliente: ${report.monthlySessionTarget} sesiones al mes. Se edita en "Editar contacto".`
      : basis === 'agenda' ? `La meta se mide contra su agenda de horarios fijos: ${report.agendaSessionsPerWeek} clase${report.agendaSessionsPerWeek === 1 ? '' : 's'} por semana.`
      : basis === 'routine' ? `La meta usa la cadencia de la rutina activa: ${report.sessionsPerWeek} por semana.`
      : 'Sin meta pactada, ni paquete con vencimiento, ni horario fijo, ni rutina activa. Fija las sesiones esperadas al mes en "Editar contacto", o dale un horario fijo, para medir el cumplimiento.';
    target.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Mes</th><th>Cumplidas</th><th>Cumplimiento</th><th>Faltas</th><th>Canceladas</th></tr></thead><tbody>${rows}</tbody></table></div><p class="section-note">${escapeHtml(note)}</p>`;
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

// Bitácora del ciclo de rutinas (Entrega B/D): la misma pantalla para Eileen y para el cliente.
// "Enviadas" y "hechas" son números distintos; una ejecución parcial cuenta como hecha (decisión 9 de Joel).
const routineFeelingLabels = { muy_dificil: 'Muy difícil', dificil: 'Difícil', bien: 'Bien', excelente: 'Excelente' };
const routineDifficultyLabels = { facil: 'Fácil', bien: 'Bien', dificil: 'Difícil' };
const routineSecondsText = seconds => {
  const total = Math.max(0, Math.round(Number(seconds) || 0)); const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
function routineCycleMarkup(report, audience = 'trainer') {
  const m = report.metrics; const q = m.quality; const cycle = report.cycle;
  const quota = m.quota; const pct = m.compliancePercent;
  const bar = pct == null ? '' : `<div class="cycle-bar" role="img" aria-label="Cumplimiento ${pct}%"><span style="width:${Math.min(100, pct)}%"></span></div>`;
  const over = pct != null && pct > 100 ? `<small class="cycle-over">+${m.done - quota} sobre el cupo</small>` : '';
  const chips = (labels, values) => Object.entries(values || {}).map(([key, count]) => `<span class="cycle-chip">${escapeHtml(labels[key] || key)} · ${count}</span>`).join('');
  const days = new Map((report.days || []).map(item => [item.date, item.count]));
  const cells = []; const first = new Date(`${cycle.start}T12:00:00Z`); const last = new Date(`${cycle.end}T12:00:00Z`);
  for (let d = new Date(first); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10); const count = days.get(key) || 0;
    cells.push(`<span class="cycle-day${count ? ' done' : ''}${key === report.today ? ' today' : ''}" title="${fechaCorta(key)}${count ? ` · ${count} hecha${count === 1 ? '' : 's'}` : ''}"><b>${Number(key.slice(8, 10))}</b>${count ? `<i>${count}</i>` : ''}</span>`);
  }
  const when = event => `${fechaCorta(event.date)}${event.at ? ` · ${horaPanama(event.at)}` : ''}`;
  const rows = (report.timeline || []).map(event => {
    if (event.type === 'sent') return `<li class="cycle-event sent"><span class="cycle-tag">Enviada</span><div><b>${escapeHtml(event.title)}</b><small>${when(event)} · disponible hasta ${fechaCorta(event.dueOn)}</small></div></li>`;
    if (event.type === 'expired') return `<li class="cycle-event expired"><span class="cycle-tag">Vencida</span><div><b>${escapeHtml(event.title)}</b><small>${fechaCorta(event.date)} · no se hizo en el ciclo</small></div></li>`;
    const extra = [event.repetition > 1 ? `repetición n.º ${event.repetition}` : '', event.partial ? `parcial (${event.percent} %)` : 'completa', event.seconds ? routineSecondsText(event.seconds) : '',
      event.feeling ? routineFeelingLabels[event.feeling] || '' : '', event.difficulty ? `dificultad: ${routineDifficultyLabels[event.difficulty] || ''}` : ''].filter(Boolean).join(' · ');
    return `<li class="cycle-event done${event.partial ? ' partial' : ''}"><span class="cycle-tag">Hecha</span><div><b>${escapeHtml(event.title)}</b><small>${when(event)}${extra ? ` · ${escapeHtml(extra)}` : ''}</small></div></li>`;
  }).join('');
  const empty = report.state === 'no_routines_yet'
    ? `<p class="empty">${audience === 'client' ? `Tu ciclo empezó el ${fechaCorta(cycle.start)} y Eileen aún no te ha enviado rutinas. Te avisará cuando estén listas.` : 'Aún no hay rutinas enviadas para este ciclo.'}</p>` : '';
  const next = report.next && audience === 'trainer'
    ? `<p class="section-note">Próximo ciclo desde ${fechaCorta(report.next.start)}: ${report.next.sent} de ${report.next.quota ?? '—'} rutinas asignadas${report.next.quota && report.next.sent < report.next.quota ? ' (faltan por enviar)' : ''}.</p>` : '';
  const nextClient = report.next && audience === 'client' ? `<p class="section-note">Tu próximo ciclo empieza el ${fechaCorta(report.next.start)}.</p>` : '';
  return `<div class="cycle-nav"><button type="button" class="secondary" data-cycle-step="-1" aria-label="Ciclo anterior">‹</button><div><b>${fechaCorta(cycle.start)} al ${fechaCorta(cycle.end)}</b><small>${cycle.isCurrent ? 'Ciclo actual' : cycle.closed ? 'Ciclo cerrado' : ''}</small></div><button type="button" class="secondary" data-cycle-step="1" aria-label="Ciclo siguiente"${cycle.offset >= 0 ? ' disabled' : ''}>›</button></div>
    <div class="cycle-metrics"><article><span>Enviadas</span><strong>${m.sent}${quota ? ` de ${quota}` : ''}</strong><small>rutinas del ciclo</small></article>
    <article><span>Hechas</span><strong>${m.done}</strong><small>${m.distinctDone} distintas${m.repeats ? ` · ${m.repeats} repetida${m.repeats === 1 ? '' : 's'}` : ''}</small></article>
    <article><span>Cumplimiento</span><strong>${pct == null ? '—' : `${pct} %`}</strong><small>hechas ÷ cupo</small>${bar}${over}</article>
    <article><span>Sin hacer</span><strong>${m.pending + m.expired}</strong><small>${m.pending} pendiente${m.pending === 1 ? '' : 's'} · ${m.expired} vencida${m.expired === 1 ? '' : 's'}</small></article></div>
    ${m.done ? `<div class="cycle-quality"><b>Calidad</b><small>${q.complete} completa${q.complete === 1 ? '' : 's'} · ${q.partial} parcial${q.partial === 1 ? '' : 'es'} · promedio ${q.averagePercent} % completado${q.totalSeconds ? ` · ${routineSecondsText(q.totalSeconds)} en total${q.averageSeconds ? ` (${routineSecondsText(q.averageSeconds)} por rutina)` : ''}` : ''}</small><div>${chips(routineFeelingLabels, q.feelings)}${chips(routineDifficultyLabels, q.difficulties)}</div></div>` : ''}
    <div class="cycle-calendar" aria-label="Días con rutinas hechas">${cells.join('')}</div>${empty}${rows ? `<ol class="cycle-timeline">${rows}</ol>` : ''}${next}${nextClient}`;
}
// Rutinas sueltas: 1 o un grupo de rutinas vendidas con una ventana desde-hasta, como una clase suelta (decisión de Joel, 21-10-2026).
const entitlementStatusLabels = { active: 'Vigente', upcoming: 'Aún no abre', expired: 'Vencido', cancelled: 'Anulado' };
const entitlementInvoiceLabels = { pendiente: 'pendiente de cobro', parcial: 'cobro parcial', pagada: 'pagada', anulada: 'anulada', abierta: 'abierta', vencida: 'vencida' };
let routineEditorPreset = null;
const entitlementDefaults = () => { const from = dateKey(new Date()); const until = new Date(); until.setDate(until.getDate() + 30); return { from, until: dateKey(until) }; };
function routineEntitlementCard(item, audience = 'trainer') {
  const stats = `Enviadas ${item.sent} de ${item.quantity} · Hechas ${item.done}${item.repeats ? ` (${item.repeats} repetida${item.repeats === 1 ? '' : 's'})` : ''}${item.remaining ? ` · Por enviar ${item.remaining}` : ''}`;
  const window = item.status === 'upcoming' ? `Abre el ${fechaCorta(item.availableFrom)} y vale hasta el ${fechaCorta(item.availableUntil)}` : `Disponible del ${fechaCorta(item.availableFrom)} al ${fechaCorta(item.availableUntil)}`;
  const billing = audience === 'client' ? '' : `<small>${item.invoice ? `${escapeHtml(item.invoice.code)} · ${money.format(item.invoice.total)} · ${entitlementInvoiceLabels[item.invoice.status] || escapeHtml(item.invoice.status)}` : 'Sin factura (cortesía)'}${item.notes ? ` · ${escapeHtml(item.notes)}` : ''}</small>`;
  const actions = audience === 'client' || item.status === 'cancelled' ? '' : `<div class="entitlement-actions">${item.status !== 'expired' ? `<button type="button" class="secondary" data-entitlement-assign="${item.id}">Asignar rutina</button>` : ''}<button type="button" class="secondary" data-entitlement-edit="${item.id}">Cambiar ventana</button><button type="button" class="secondary danger" data-entitlement-cancel="${item.id}">Anular</button></div>`;
  return `<article class="entitlement-card ${item.status}"><header><b>${item.quantity} rutina${item.quantity === 1 ? '' : 's'} suelta${item.quantity === 1 ? '' : 's'}</b><span class="cycle-chip">${entitlementStatusLabels[item.status] || item.status}</span></header><small>${window}</small><div class="entitlement-stats">${stats}</div>${billing}${actions}</article>`;
}
function routineEntitlementForm(client, item = null) {
  const defaults = entitlementDefaults();
  const box = document.createElement('div');
  box.innerHTML = `<form id="entitlement-form"><p class="eyebrow">RUTINAS SUELTAS</p><h2>${item ? 'Cambiar la ventana' : `Vender rutinas a ${escapeHtml(client.name)}`}</h2>
    <p class="section-note">${item ? 'Si amplías o recortas la ventana, se actualiza la fecha límite de las rutinas ya enviadas con cargo a este bono. La factura no cambia: si hace falta, anúlala y emite otra.' : 'Venta puntual, como una clase suelta: no cambia su plan. Las rutinas se asignan después "con cargo" a esta venta y solo están disponibles dentro de la ventana.'}</p>
    <div class="form-row"><label>Cantidad de rutinas<input name="quantity" type="number" min="1" max="100" value="${item ? item.quantity : 1}" required /></label>${item ? '' : '<label>Precio por rutina (USD)<input name="unitAmount" type="number" min="0" step="0.01" placeholder="0.00" required /></label>'}</div>
    <div class="form-row"><label>Disponibles desde<input name="availableFrom" type="date" value="${item ? item.availableFrom : defaults.from}" required /></label><label>Disponibles hasta<input name="availableUntil" type="date" value="${item ? item.availableUntil : defaults.until}" required /></label></div>
    ${item ? '' : '<p class="form-summary" id="entitlement-total">Total: —</p><label class="checkbox-line"><input type="checkbox" name="invoice" checked /> Generar la factura de rutina suelta</label>'}
    <label>Notas<textarea name="notes" rows="2" maxlength="500">${item?.notes ? escapeHtml(item.notes) : ''}</textarea></label>
    <div class="form-row"><button type="button" class="secondary" id="entitlement-cancel">Cancelar</button><button class="primary">${item ? 'Guardar cambios' : 'Registrar venta'}</button></div></form>`;
  openModal(box);
  const form = box.querySelector('#entitlement-form');
  const back = () => { modal.close(); clientDetail(client.id); };
  form.querySelector('#entitlement-cancel').onclick = back;
  const total = form.querySelector('#entitlement-total');
  const paintTotal = () => { if (!total) return; const value = Number(form.elements.quantity.value) * Number(form.elements.unitAmount.value || 0); total.textContent = value > 0 ? `Total: ${money.format(value)}` : 'Total: sin importe (cortesía, no genera factura)'; };
  form.elements.quantity.addEventListener('input', paintTotal); form.elements.unitAmount?.addEventListener('input', paintTotal); paintTotal();
  form.addEventListener('submit', async event => {
    event.preventDefault(); const values = new FormData(form); const button = form.querySelector('button.primary'); button.disabled = true;
    try {
      if (item) {
        await api(`/api/routine-entitlements/${item.id}`, { method: 'PATCH', body: { quantity: Number(values.get('quantity')), availableFrom: values.get('availableFrom'), availableUntil: values.get('availableUntil'), notes: String(values.get('notes') || '').trim() || null } });
        toast('Ventana actualizada');
      } else {
        const result = await api(`/api/clients/${client.id}/routine-entitlements`, { method: 'POST', body: { quantity: Number(values.get('quantity')), unitAmount: Number(values.get('unitAmount') || 0), availableFrom: values.get('availableFrom'), availableUntil: values.get('availableUntil'), invoice: values.get('invoice') === 'on', notes: String(values.get('notes') || '').trim() || undefined } });
        toast(result.invoice ? `Venta registrada · ${result.invoice.code} por ${money.format(result.invoice.total)}` : 'Venta registrada sin factura');
      }
      await loadData(); renderAll(); back();
    } catch (error) { toast(error.message, true); button.disabled = false; }
  });
}
function routineEntitlementsSection(target, client) {
  if (!target) return;
  target.innerHTML = '<p class="empty">Cargando rutinas sueltas…</p>';
  api(`/api/clients/${encodeURIComponent(client.id)}/routine-entitlements`).then(list => {
    target.innerHTML = `${list.length ? list.map(item => routineEntitlementCard(item)).join('') : '<p class="empty">No hay rutinas sueltas vendidas.</p>'}<button type="button" class="secondary wide-button" id="sell-routines">Vender rutinas sueltas</button>`;
    target.querySelector('#sell-routines').onclick = () => routineEntitlementForm(client);
    target.querySelectorAll('[data-entitlement-assign]').forEach(button => button.onclick = () => { routineEditorPreset = { clientId: client.id, entitlementId: button.dataset.entitlementAssign }; modal.close(); newRoutine(); });
    target.querySelectorAll('[data-entitlement-edit]').forEach(button => button.onclick = () => routineEntitlementForm(client, list.find(item => item.id === button.dataset.entitlementEdit)));
    target.querySelectorAll('[data-entitlement-cancel]').forEach(button => button.onclick = async () => {
      const item = list.find(entry => entry.id === button.dataset.entitlementCancel);
      if (!confirm(`¿Anular estas ${item.quantity} rutinas sueltas? Las rutinas ya enviadas con cargo a esta venta dejan de estar disponibles para el cliente.${item.invoice ? ` La factura ${item.invoice.code} no se anula sola: hazlo en Facturación si corresponde.` : ''}`)) return;
      try { await api(`/api/routine-entitlements/${item.id}/cancel`, { method: 'POST', body: {} }); toast('Venta anulada'); routineEntitlementsSection(target, client); } catch (error) { toast(error.message, true); }
    });
  }).catch(error => { target.innerHTML = `<p class="empty">${escapeHtml(error.message || 'No se pudieron cargar las rutinas sueltas.')}</p>`; });
}
// Informes de cumplimiento de rutinas (PDF y CSV): las mismas cifras que la bitácora del ciclo (enviadas ≠ hechas, parciales y repeticiones cuentan).
function routineReportActions({ clientId = null, portal = false } = {}) {
  const porCiclos = clientId || portal;
  return `<div class="routine-report-actions">${porCiclos ? '<label>Ciclos<select data-routine-report-cycles><option value="3">Últimos 3</option><option value="6" selected>Últimos 6</option><option value="12">Últimos 12</option></select></label>' : ''}<button type="button" class="secondary" data-routine-report="pdf">Informe PDF</button>${portal ? '' : '<button type="button" class="secondary" data-routine-report="csv">CSV por ciclo</button>'}${clientId ? '<button type="button" class="secondary" data-routine-report="detail">CSV con detalle</button>' : ''}</div>`;
}
function bindRoutineReportActions(root, { clientId = null, portal = false } = {}) {
  root.querySelectorAll('[data-routine-report]').forEach(button => button.onclick = async () => {
    const kind = button.dataset.routineReport; const cycles = root.querySelector('[data-routine-report-cycles]')?.value || '6';
    const base = portal ? '/api/portal/reports/routine-compliance' : '/api/reports/routine-compliance';
    const params = new URLSearchParams(); if (clientId && !portal) params.set('clientId', clientId); if (clientId || portal) params.set('cycles', cycles); if (kind === 'detail') params.set('detail', '1');
    const extension = kind === 'pdf' ? 'pdf' : 'csv'; const texto = button.textContent;
    button.disabled = true; button.textContent = 'Preparando…';
    try { downloadBlob(await protectedBlob(`${base}.${extension}${params.toString() ? `?${params}` : ''}`), `informe-rutinas${kind === 'detail' ? '-detalle' : ''}.${extension}`); }
    catch (error) { toast(error.message, true); }
    finally { button.disabled = false; button.textContent = texto; }
  });
}
function routineCycleSection(target, client) {
  if (!target) return;
  let offset = 0;
  const load = () => {
    target.innerHTML = '<p class="empty">Cargando rutinas del ciclo…</p>';
    api(`/api/clients/${encodeURIComponent(client.id)}/routine-cycle?offset=${offset}`).then(report => {
      target.innerHTML = `${routineCycleMarkup(report, 'trainer')}<p class="eyebrow" style="margin-top:14px">INFORME DE RUTINAS</p>${routineReportActions({ clientId: client.id })}`;
      bindRoutineReportActions(target, { clientId: client.id });
      target.querySelectorAll('[data-cycle-step]').forEach(button => button.onclick = () => { offset = Math.min(0, Math.max(-24, offset + Number(button.dataset.cycleStep))); load(); });
    }).catch(error => { target.innerHTML = `<p class="empty">${escapeHtml(error.message || 'No se pudo cargar el ciclo.')}</p>`; });
  };
  load();
}
const routineHistoryFilters = new Map();
function routineHistoryCycle(client, offset = 0) {
  const cutoff = Math.max(1, Number(client.cutoffDay || client.billingCutoffDay) || 1);
  const days = (year, month) => new Date(year, month + 1, 0).getDate();
  const cut = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(cutoff, days(year, month))).padStart(2, '0')}`;
  const hoy = hoyPanama(); let year = Number(hoy.slice(0, 4)); let month = Number(hoy.slice(5, 7)) - 1;
  if (hoy < cut(year, month)) month -= 1;
  month += offset;
  while (month > 11) { month -= 12; year += 1; }
  while (month < 0) { month += 12; year -= 1; }
  let nextYear = year; let nextMonth = month + 1;
  if (nextMonth > 11) { nextMonth = 0; nextYear += 1; }
  return { from: cut(year, month), to: cut(nextYear, nextMonth) };
}
function routineHistorySection(target, client) {
  if (!target) return;
  const key = client.id; const state = routineHistoryFilters.get(key) || { mode: 'month', month: dateKey(today).slice(0, 7), cutOffset: 0, from: '', to: '' };
  routineHistoryFilters.set(key, state);
  target.innerHTML = '<p class="empty">Cargando historial de rutinas…</p>';
  api(`/api/clients/${encodeURIComponent(client.id)}/routine-history`).then(initialPayload => {
    let payload = initialPayload;
    if (!target.isConnected || !modal.open) return;
    const render = () => {
      let from = ''; let to = '';
      if (state.mode === 'month') {
        const [year, month] = state.month.split('-').map(Number); from = `${state.month}-01`; to = `${state.month}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
      } else if (state.mode === 'cutoff') ({ from, to } = routineHistoryCycle(client, state.cutOffset));
      else { from = state.from; to = state.to; }
      const history = payload.history.filter(item => (!from || item.completed_on >= from) && (!to || item.completed_on <= to));
      const seconds = value => formatRoutineElapsed(value);
      const completed = history.filter(item => item.completion_percent >= 100).length;
      const timed = history.filter(item => item.elapsed_seconds > 0);
      const average = timed.length ? Math.round(timed.reduce((sum, item) => sum + item.elapsed_seconds, 0) / timed.length) : 0;
      const omitted = new Map(); history.forEach(item => item.exercises.filter(exercise => !exercise.completed).forEach(exercise => omitted.set(exercise.name, (omitted.get(exercise.name) || 0) + 1)));
      const omittedText = [...omitted.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => `${name} (${count})`).join(' · ');
      const modeLabel = state.mode === 'month' ? `Mes · ${attendanceMonthLabel(state.month)}` : state.mode === 'cutoff' ? `Corte ${state.cutOffset === 0 ? 'actual' : 'anterior'}` : 'Rango personalizado';
      const rows = history.map(item => `<article class="routine-history-item"><header><div><b>${escapeHtml(item.title)}</b><small>${item.completed_at ? fechaHoraPanama(item.completed_at) : fechaCorta(item.completed_on)} · ejecución n.º ${Number(item.run_number || 1)} · ${item.completion_percent}% de avance</small></div><strong>${seconds(item.elapsed_seconds)}</strong></header><p>${item.exercises.filter(exercise => exercise.completed).length} de ${item.exercises.length} ejercicios · ${item.feeling ? escapeHtml({ muy_dificil: '😣 Muy difícil', dificil: '😕 Difícil', bien: '🙂 Bien', excelente: '😄 Excelente' }[item.feeling] || item.feeling) : 'sin sensación indicada'}${item.difficulty ? ` · dificultad: ${escapeHtml({ facil: 'Fácil', bien: 'Bien', dificil: 'Difícil' }[item.difficulty] || item.difficulty)}` : ''}</p><div class="routine-history-exercises">${item.exercises.map(exercise => `<span class="${exercise.completed ? 'done' : ''}">${exercise.completed ? '✓' : '○'} ${escapeHtml(exercise.name)}</span>`).join('')}</div>${item.feedback ? `<p class="routine-history-feedback">${escapeHtml(item.feedback)}</p>` : ''}<button type="button" class="secondary routine-history-edit" data-correct-routine-duration="${item.id}" data-current-duration="${item.elapsed_seconds}">Corregir duración</button></article>`).join('');
      target.innerHTML = `<div class="routine-history-controls${state.mode === 'range' ? ' range-mode' : ''}"><label>Filtrar por<select data-routine-history-mode><option value="month" ${state.mode === 'month' ? 'selected' : ''}>Mes</option><option value="cutoff" ${state.mode === 'cutoff' ? 'selected' : ''}>Corte</option><option value="range" ${state.mode === 'range' ? 'selected' : ''}>Rango de fechas</option></select></label><label>Mes<input type="month" data-routine-history-month value="${state.month}" max="${dateKey(today).slice(0, 7)}" /></label><label data-routine-history-range>Desde<input type="date" data-routine-history-from value="${state.from}" /></label><label data-routine-history-range>Hasta<input type="date" data-routine-history-to value="${state.to}" /></label><button type="button" class="secondary" data-routine-history-apply>Aplicar filtro</button><button type="button" class="secondary" data-routine-history-previous>${state.mode === 'cutoff' ? '‹ Corte anterior' : '‹ Mes anterior'}</button><button type="button" class="secondary" data-routine-history-current>${state.mode === 'cutoff' ? (state.cutOffset === 0 ? 'Corte actual' : 'Corte actual') : 'Mes actual'}</button></div><p class="section-note">${modeLabel} · ${from ? `${fechaCorta(from)} al ${fechaCorta(to)}` : 'elige un rango'}.</p><div class="routine-history-summary"><article><strong>${history.length}</strong><span>rutinas registradas</span></article><article><strong>${completed}</strong><span>completadas</span></article><article><strong>${seconds(average)}</strong><span>duración promedio</span></article></div>${omittedText ? `<p class="section-note">Ejercicios omitidos con más frecuencia: ${escapeHtml(omittedText)}</p>` : ''}<div>${rows || '<p class="routine-history-empty">No hay rutinas registradas en este período.</p>'}</div>`;
      target.querySelector('[data-routine-history-mode]').onchange = event => { state.mode = event.target.value; render(); };
      target.querySelector('[data-routine-history-month]').onchange = event => { state.month = event.target.value; state.mode = 'month'; render(); };
      target.querySelector('[data-routine-history-from]').onchange = event => { state.from = event.target.value; };
      target.querySelector('[data-routine-history-to]').onchange = event => { state.to = event.target.value; };
      target.querySelector('[data-routine-history-apply]').onclick = () => render();
      target.querySelector('[data-routine-history-previous]').onclick = () => { if (state.mode === 'cutoff') state.cutOffset = Math.max(-24, state.cutOffset - 1); else { const [year, month] = state.month.split('-').map(Number); const date = new Date(year, month - 2, 1); state.month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; } render(); };
      target.querySelector('[data-routine-history-current]').onclick = () => { if (state.mode === 'cutoff') state.cutOffset = 0; else state.month = dateKey(today).slice(0, 7); render(); };
      target.querySelectorAll('[data-correct-routine-duration]').forEach(button => button.onclick = async () => {
        const current = Number(button.dataset.currentDuration || 0); const answer = window.prompt('Duración activa en minutos (Eileen puede corregirla dejando bitácora):', String(Math.round(current / 60)));
        if (answer === null) return; const minutes = Number(answer); if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) { toast('Indica minutos entre 0 y 1440', true); return; }
        try { await api(`/api/clients/${client.id}/routine-history/${button.dataset.correctRoutineDuration}`, { method: 'PATCH', body: { elapsedSeconds: Math.round(minutes * 60) } }); toast('Duración corregida y registrada'); const fresh = await api(`/api/clients/${encodeURIComponent(client.id)}/routine-history`); payload = fresh; render(); } catch (error) { toast(error.message, true); }
      });
    };
    render();
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

function conditionsSection(target, client) {
  api(`/api/clients/${encodeURIComponent(client.id)}/conditions`).then(items => {
    if (!target.isConnected || !modal.open) return;
    target.innerHTML = `${items.length ? `<div class="condition-list">${items.map(item => `<article class="condition-item ${item.status}">
      <header><b>${escapeHtml(item.title)}</b><span class="condition-tag ${item.severity}">${severityLabels[item.severity]}</span></header>
      <small>${conditionKindLabels[item.kind]}${item.body_area ? ` · ${escapeHtml(item.body_area)}` : ''} · ${conditionStatusLabels[item.status]}${item.started_on ? ` · desde ${fechaCorta(item.started_on)}` : ' · antecedente sin fecha'}${item.resolved_on ? ` · resuelta ${fechaCorta(item.resolved_on)}` : ''}</small>
      ${item.restrictions ? `<p class="condition-restriction">Restricción: ${escapeHtml(item.restrictions)}</p>` : ''}
      ${item.notes ? `<p>${escapeHtml(item.notes)}</p>` : ''}
      <div class="condition-actions"><button class="secondary session-use" data-edit-condition="${item.id}">Editar</button><button class="secondary session-use" data-delete-condition="${item.id}">Eliminar</button></div>
    </article>`).join('')}</div>` : '<p class="empty">No hay lesiones ni padecimientos registrados.</p>'}<button class="secondary wide-button" id="add-condition">+ Registrar lesión o padecimiento</button>`;
    document.getElementById('add-condition').onclick = () => conditionEditor(client, null);
    target.querySelectorAll('[data-edit-condition]').forEach(button => {
      button.onclick = () => conditionEditor(client, items.find(item => item.id === button.dataset.editCondition));
    });
    target.querySelectorAll('[data-delete-condition]').forEach(button => {
      button.onclick = async () => {
        if (!confirm('¿Eliminar este registro del expediente?')) return;
        try { await api(`/api/conditions/${button.dataset.deleteCondition}`, { method: 'DELETE' }); toast('Registro eliminado'); conditionsSection(target, client); }
        catch (error) { toast(error.message, true); }
      };
    });
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

function conditionEditor(client, condition) {
  const box = document.createElement('div');
  const value = (field, fallback = '') => escapeHtml(condition?.[field] ?? fallback);
  const selected = (field, option) => (condition?.[field] || (field === 'kind' ? 'injury' : field === 'severity' ? 'moderate' : 'active')) === option ? ' selected' : '';
  box.innerHTML = `<form id="condition-form"><p class="eyebrow">EXPEDIENTE CLÍNICO</p><h2>${condition ? 'Editar registro' : 'Registrar lesión o padecimiento'}</h2>
    <label>Título<input name="title" required maxlength="160" value="${value('title')}" placeholder="Tendinitis de hombro derecho" /></label>
    <div class="form-row">
      <label>Tipo<select name="kind"><option value="injury"${selected('kind', 'injury')}>Lesión</option><option value="condition"${selected('kind', 'condition')}>Padecimiento</option></select></label>
      <label>Zona<input name="bodyArea" maxlength="120" value="${value('body_area')}" placeholder="Hombro" /></label>
    </div>
    <div class="form-row">
      <label>Severidad<select name="severity"><option value="mild"${selected('severity', 'mild')}>Leve</option><option value="moderate"${selected('severity', 'moderate')}>Moderada</option><option value="severe"${selected('severity', 'severe')}>Severa</option></select></label>
      <label>Estado<select name="status"><option value="active"${selected('status', 'active')}>Activa</option><option value="monitoring"${selected('status', 'monitoring')}>En observación</option><option value="recovered"${selected('status', 'recovered')}>Recuperada</option></select></label>
    </div>
    <div class="form-row">
      <label>Desde<input name="startedOn" type="date" value="${dateOnly(condition?.started_on)}" /></label>
      <label>Resuelta el<input name="resolvedOn" type="date" value="${dateOnly(condition?.resolved_on)}" /></label>
    </div>
    <p class="section-note">Deja la fecha vacía si es un antecedente y el cliente no recuerda cuándo empezó.</p>
    <label>Restricciones de entrenamiento<textarea name="restrictions" rows="2" maxlength="1000" placeholder="Evitar press por encima de la cabeza">${value('restrictions')}</textarea></label>
    <label>Notas<textarea name="notes" rows="2" maxlength="2000">${value('notes')}</textarea></label>
    <button class="primary wide-button">${condition ? 'Guardar cambios' : 'Registrar'}</button></form>`;
  openModal(box);
  document.getElementById('condition-form').addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(event.target);
    const body = {
      kind: values.get('kind'), title: values.get('title').trim(), bodyArea: values.get('bodyArea').trim() || null,
      severity: values.get('severity'), status: values.get('status'),
      startedOn: values.get('startedOn') || null, resolvedOn: values.get('resolvedOn') || null,
      restrictions: values.get('restrictions').trim() || null, notes: values.get('notes').trim() || null
    };
    try {
      event.target.classList.add('loading-state');
      if (condition) await api(`/api/conditions/${condition.id}`, { method: 'PATCH', body });
      else await api(`/api/clients/${client.id}/conditions`, { method: 'POST', body });
      modal.close(); toast(condition ? 'Registro actualizado' : 'Registro agregado'); clientDetail(client.id);
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}

function photosSection(target, client) {
  api(`/api/clients/${encodeURIComponent(client.id)}/progress-photos`).then(photos => {
    if (!target.isConnected || !modal.open) return;
    target.innerHTML = `${photos.length ? `<div class="photo-grid">${photos.map(photo => {
      const near = photo.nearest_inbody;
      const linked = near
        ? `<small>InBody ${fechaHoraPanama(near.testedAt, false)} · ${near.daysApart === 0 ? 'mismo día' : `${near.daysApart} día${near.daysApart === 1 ? '' : 's'} de diferencia`}${Number.isFinite(Number(near.values?.weightKg)) ? ` · ${conUnidad(client.weightUnit, () => textoPeso(Number(near.values.weightKg)))}` : ''}${Number.isFinite(Number(near.values?.percentBodyFat)) ? ` · ${Number(near.values.percentBodyFat)}% grasa` : ''}</small>`
        : '<small>Sin InBody con el cual comparar</small>';
      return `<figure class="photo-card">${photo.viewUrl ? `<img src="${escapeHtml(photo.viewUrl)}" alt="Foto de progreso del ${fechaCorta(photo.taken_on)}" loading="lazy" />` : '<div class="photo-missing">Archivo no disponible</div>'}
        <figcaption><b>${fechaCorta(photo.taken_on)}</b><span>${poseLabels[photo.pose]}</span>${linked}${photo.notes ? `<small>${escapeHtml(photo.notes)}</small>` : ''}
        <button class="secondary session-use" data-delete-photo="${photo.id}">Eliminar</button></figcaption></figure>`;
    }).join('')}</div>` : '<p class="empty">No hay fotos de progreso en este expediente.</p>'}<button class="secondary wide-button" id="add-photo">+ Subir foto de progreso</button>`;
    document.getElementById('add-photo').onclick = () => photoUploader(client);
    target.querySelectorAll('[data-delete-photo]').forEach(button => {
      button.onclick = async () => {
        if (!confirm('¿Eliminar esta foto de progreso? El archivo permanece en el expediente.')) return;
        try { await api(`/api/progress-photos/${button.dataset.deletePhoto}`, { method: 'DELETE' }); toast('Foto eliminada'); photosSection(target, client); }
        catch (error) { toast(error.message, true); }
      };
    });
  }).catch(error => { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

function photoUploader(client) {
  const box = document.createElement('div');
  const today = hoyPanama();
  box.innerHTML = `<form id="photo-form"><p class="eyebrow">SEGUIMIENTO VISUAL</p><h2>Foto de progreso</h2>
    <p style="color:#6f7b75">Se guarda en el expediente privado de ${escapeHtml(client.name)} y se compara contra el InBody más cercano a su fecha.</p>
    <div class="form-row">
      <label>Fecha de la foto<input name="takenOn" type="date" required value="${today}" max="${today}" /></label>
      <label>Vista<select name="pose"><option value="front">Frente</option><option value="side">Perfil</option><option value="back">Espalda</option><option value="other">Otra</option></select></label>
    </div>
    <p class="section-note">Usa la fecha en que se tomó la foto, no la de hoy: así se empareja con el InBody correcto.</p>
    <label>Nota<input name="notes" maxlength="500" placeholder="Opcional" /></label>
    <label style="border:2px dashed #d8a7bc;border-radius:9px;padding:24px;text-align:center;color:#8c5870;cursor:pointer">
      <input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp" hidden />Seleccionar foto<br><small style="color:#6f7b75;font-weight:400">JPG, PNG o WebP · máximo 20 MB</small></label>
    <div id="photo-result"></div></form>`;
  openModal(box);
  const result = document.getElementById('photo-result');
  document.getElementById('photo-file').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    const values = new FormData(document.getElementById('photo-form'));
    result.innerHTML = '<div class="alert-item" style="margin-top:15px"><b>Subiendo foto…</b><span>Conexión privada con el expediente.</span></div>';
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} supera el límite de 20 MB`);
      const extension = file.name.split('.').pop()?.toLowerCase();
      const contentType = file.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })[extension];
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) throw new Error(`${file.name} no es una imagen JPG, PNG o WebP válida`);
      const created = await api('/api/documents/upload-url', { method: 'POST', body: { clientId: client.id, kind: 'progress_photo', fileName: file.name, contentType, sizeBytes: file.size } });
      await api(`/api/documents/${created.document.id}/content`, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
      await api(`/api/clients/${client.id}/progress-photos`, { method: 'POST', body: { documentId: created.document.id, takenOn: values.get('takenOn'), pose: values.get('pose'), notes: values.get('notes').trim() || null } });
      modal.close(); toast('Foto de progreso guardada'); clientDetail(client.id);
    } catch (error) {
      result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>No se pudo guardar la foto</b><span>${escapeHtml(error.message)}</span></div>`;
      event.target.value = '';
    }
  });
}

// Mismo texto en la pausa, la reactivación y la tarjeta «En pausa». El día de corte lo fija quien entrena y no cambia con la pausa.
const TEXTO_CLASES_FUERA_DE_CICLO = 'El día de corte no cambia con la pausa: lo fija quien entrena. <b>Clases fuera de ciclo:</b> si la persona se reactiva antes de que empiece su siguiente ciclo, las clases que toma en ese tramo se cobran aparte, prorrateadas al precio por clase de su concepto (precio ÷ clases del concepto).';
function reanudarPausaDialog(client, pauseId) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="resume-pause-form"><p class="eyebrow">REACTIVAR</p><h2>Reactivar a ${escapeHtml(client.name)}</h2><label>Fecha de reactivación<input name="resumedOn" type="date" value="${dateKey(new Date())}" required /><small>Desde esta fecha cuentan las clases fuera de ciclo. No puede ser futura.</small></label><p class="form-summary">${TEXTO_CLASES_FUERA_DE_CICLO}</p><button class="primary wide-button">Reactivar</button></form>`;
  openModal(box, true);
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button'); button.disabled = true;
    try { await api(`/api/client-pauses/${pauseId}/resume`, { method: 'POST', body: { resumedOn: form.elements.resumedOn.value } }); modal.close(); await loadData(); renderAll(); toast('Cliente reactivado'); clientDetail(client.id); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
}
// Dos formas de ausentarse: la pausa no cobra y suelta el horario; la reserva cobra un porcentaje y lo guarda.
const etiquetaReserva = client => client.reserva ? `<p class="viaje-etiqueta">🔒 Horario reservado al ${client.reserva.percent} % · ${fechaCorta(client.reserva.startsOn)} → ${fechaCorta(client.reserva.endsOn)}${client.reserva.releasedOn ? ` · vuelve el ${fechaCorta(client.reserva.releasedOn)}` : ''}</p>` : '';
function pausaOReservaDialog(client) {
  // Un plan de rutinas no tiene horario que guardar: solo se pausa.
  if (client.serviceType === 'rutinas' || client.serviceMode !== 'standard' || client.statusRaw !== 'active') { pausePackageDialog(client); return; }
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">AUSENCIA</p><h2>${escapeHtml(client.name)}</h2>
    <button type="button" class="primary wide-button" id="elegir-reserva">Reservar su horario (50 %)</button><p class="section-note">Paga la mitad de lo suyo en los ciclos que elijas y su horario queda guardado.</p>
    <button type="button" class="secondary wide-button" id="elegir-pausa">Pausar sin cobro</button><p class="section-note">No se le factura mientras dure la pausa y su horario queda libre para otras personas.</p>
    <button type="button" class="help-chip" data-help-topic="ausencias">ⓘ ¿Cuál elijo?</button>`;
  openModal(box, true);
  box.querySelector('#elegir-reserva').onclick = () => reservarHorarioDialog(client);
  box.querySelector('#elegir-pausa').onclick = () => pausePackageDialog(client);
}
async function reservarHorarioDialog(client) {
  let opciones;
  try { opciones = await api(`/api/clients/${client.id}/schedule-reservation`); } catch (error) { toast(error.message, true); return; }
  const { cycles, maxStartOptions, maxCycles } = opciones;
  const box = document.createElement('div');
  if (!cycles.length) {
    box.innerHTML = `<p class="eyebrow">RESERVA DE HORARIO</p><h2>${escapeHtml(client.name)}</h2><p class="form-summary">No tiene próximas facturas de mensualidad o paquete, así que no hay de qué calcular la reserva. Revisa su plan de facturación. A crédito solo se cobran las clases que toma.</p>`;
    openModal(box, true); return;
  }
  box.innerHTML = `<form id="reserva-form"><p class="eyebrow">RESERVA DE HORARIO</p><h2>${escapeHtml(client.name)}</h2>
    <label>Desde el corte del<select name="startsOn">${cycles.slice(0, maxStartOptions).map(cycle => `<option value="${cycle.cycleStart}">${fechaCorta(cycle.cycleStart)}</option>`).join('')}</select><small>Lo que ya está facturado no cambia: la reserva empieza en un corte.</small></label>
    <label>Cuántos ciclos<select name="cycles">${Array.from({ length: maxCycles }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select></label>
    <label>Paga (%)<input name="percent" type="number" min="1" max="100" step="1" value="50" required /></label>
    <label>Motivo <span style="color:#8c6f7d">(opcional)</span><input name="reason" maxlength="300" placeholder="Ej. viaje" /></label>
    <div class="form-summary" id="reserva-resumen"></div>
    <a class="secondary wide-button reserva-whatsapp" id="reserva-whatsapp" target="_blank" rel="noopener" hidden>Proponérselo por WhatsApp</a>
    <button class="primary wide-button">Reservar horario</button></form>`;
  openModal(box, true);
  const form = box.querySelector('form'); const enlace = box.querySelector('#reserva-whatsapp'); const boton = form.querySelector('button');
  const pintar = () => {
    const desde = cycles.findIndex(cycle => cycle.cycleStart === form.elements.startsOn.value);
    [...form.elements.cycles.options].forEach(option => { option.disabled = desde + Number(option.value) > cycles.length; });
    if (form.elements.cycles.selectedOptions[0].disabled) form.elements.cycles.value = '1';
    const elegidos = cycles.slice(desde, desde + Number(form.elements.cycles.value)); const porcentaje = Number(form.elements.percent.value) || 0;
    const parte = monto => money.format(Math.round(monto * porcentaje) / 100); const hasta = fechaCorta(elegidos.at(-1).cycleEnd);
    box.querySelector('#reserva-resumen').innerHTML = `${elegidos.map(cycle => `<b>${fechaCorta(cycle.cycleStart)} → ${fechaCorta(cycle.cycleEnd)}:</b> ${parte(cycle.amount)} en vez de ${money.format(cycle.amount)}`).join('<br>')}<br><small>Sale en la factura de ${escapeHtml(elegidos[0].payerName)}. Después del ${hasta} vuelve a su precio normal. Si regresa antes, cada clase que tome cobra solo lo que falta de su precio, en la factura siguiente.</small>`;
    const telefono = quotePhoneDigits(client.phone); enlace.hidden = !telefono;
    if (telefono) enlace.href = `https://wa.me/${telefono}?text=${encodeURIComponent(`Hola, ${client.name.trim().split(/\s+/)[0]}. Mientras estés fuera puedo guardarte tu horario. Del ${fechaCorta(elegidos[0].cycleStart)} al ${hasta} pagarías el ${porcentaje} % de lo tuyo: ${elegidos.map(cycle => parte(cycle.amount)).join(' + ')}. Si vuelves antes, las clases que tomes se suman en la siguiente factura, solo por lo que falta de su precio. ¿Te lo reservo?`)}`;
  };
  form.addEventListener('input', pintar); pintar();
  form.addEventListener('submit', async event => {
    event.preventDefault(); boton.disabled = true;
    try {
      await api(`/api/clients/${client.id}/schedule-reservation`, { method: 'POST', body: { startsOn: form.elements.startsOn.value, cycles: Number(form.elements.cycles.value), percent: Number(form.elements.percent.value), reason: form.elements.reason.value || undefined } });
      modal.close(); await loadData(); renderAll(); toast('Horario reservado'); clientDetail(client.id);
    } catch (error) { toast(error.message, true); boton.disabled = false; }
  });
}
function terminarReservaDialog(client) {
  const { id, startsOn, endsOn, percent, releasedOn } = client.reserva; const hoy = dateKey(new Date());
  const box = document.createElement('div');
  box.innerHTML = `<form id="terminar-reserva-form"><p class="eyebrow">RESERVA DE HORARIO</p><h2>${escapeHtml(client.name)}</h2><p class="form-summary">Reservado al ${percent} % del ${fechaCorta(startsOn)} al ${fechaCorta(endsOn)}. Si vuelve cuando termina, no tienes que hacer nada.</p>
    <label>Vuelve el<input name="returnsOn" type="date" max="${endsOn}" value="${releasedOn || (hoy > endsOn ? endsOn : hoy)}" required /><small>Desde ese día sus clases vuelven a la normalidad. Si es antes de que empiece un ciclo reservado que aún no se factura, ese ciclo se cobra completo.</small></label>
    <p class="section-note">Las clases que tome en un ciclo ya reservado se cobran en la siguiente factura, solo por el ${100 - percent} % que falta.</p><button class="primary wide-button">Guardar regreso</button></form>`;
  openModal(box, true);
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button'); button.disabled = true;
    try { const result = await api(`/api/schedule-reservations/${id}/release`, { method: 'POST', body: { returnsOn: form.elements.returnsOn.value } }); modal.close(); await loadData(); renderAll(); toast(result.cancelled ? 'Reserva quitada: vuelve a su precio normal' : 'Regreso guardado'); clientDetail(client.id); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
}
function pausePackageDialog(client) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="pause-package-form"><p class="eyebrow">PAUSA</p><h2>Pausar cliente</h2><p class="form-summary">${escapeHtml(client.name)} · Sus clases agendadas quedan en pausa y su horario, libre. ${TEXTO_CLASES_FUERA_DE_CICLO}</p><label>Fecha inicial<input name="startsOn" type="date" value="${dateKey(new Date())}" required /><small>No puede ser una fecha futura.</small></label><label>Fecha prevista de fin <span style="color:#8c6f7d">(opcional)</span><input name="endsOn" type="date" /><small>Recibirás un recordatorio dos días antes. Déjala vacía para una pausa indefinida.</small></label><label>Justificación<textarea name="reason" rows="3" maxlength="300" placeholder="Ej. viaje, lesión o acuerdo con la entrenadora"></textarea></label><button class="primary wide-button">Confirmar pausa</button></form>`;
  openModal(box, true);
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button'); button.disabled = true;
    try { await api(`/api/clients/${client.id}/package-pause`, { method: 'POST', body: { startsOn: form.elements.startsOn.value, endsOn: form.elements.endsOn.value || undefined, reason: form.elements.reason.value || undefined } }); modal.close(); await loadData(); renderAll(); toast('Cliente en pausa: sus clases agendadas quedan congeladas'); clientDetail(client.id); }
    catch (error) { toast(error.message, true); button.disabled = false; }
  });
}

// ── Viajes del cliente y rutina por enlace (J-107) ───────────────────────────────────────────────
// Un enlace "hasta el día X" vence a la medianoche siguiente: se muestra como las 11:59 p. m. de X para que no parezca que vence al empezar el día.
const venceTexto = iso => { const d = new Date(iso); const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Panama' }).format(d); return fechaHoraPanama(hm === '00:00' ? new Date(d.getTime() - 60000) : d); };
const fechaViaje = valor => valor ? fechaCorta(`${String(valor).slice(0, 10)}T12:00:00-05:00`) : '';
function etiquetaViaje(clientId) {
  const hoy = dateKey(today);
  const actual = viajeDelCliente(clientId, hoy);
  if (actual) return `<p class="viaje-etiqueta">✈ De viaje${actual.ends_on ? ` hasta el ${fechaViaje(actual.ends_on)}` : ' · regreso sin definir'}${actual.destination ? ` · ${escapeHtml(actual.destination)}` : ''}</p>`;
  const proximo = (data.travel || []).filter(item => item.client_id === clientId && item.starts_on > hoy).sort((x, y) => x.starts_on.localeCompare(y.starts_on))[0];
  return proximo ? `<p class="viaje-etiqueta proximo">✈ Viaja el ${fechaViaje(proximo.starts_on)}</p>` : '';
}

function viajeDialog(client, viaje = null) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="viaje-form"><p class="eyebrow">VIAJE</p><h2>${viaje ? 'Editar viaje' : 'Marcar viaje'}</h2>
    <p class="form-summary"><b>${escapeHtml(client.name)}</b></p>
    <div class="aviso-reprogramar">Viajar <b>no pausa su plan ni su cobro</b>. Pregúntale si quiere una rutina: si la acepta y la confirma <b>el día de cada clase</b>, esa clase cuenta. Si no hay acción, esa clase <b>se cancela sola</b> al terminar el día (cancelación del cliente) y queda registrada con este viaje.</div>
    <div class="form-row"><label>Sale el<input type="date" name="startsOn" required value="${viaje?.starts_on || dateKey(today)}" /></label>
    <label>Regresa el<input type="date" name="endsOn" value="${viaje?.ends_on || ''}" /><small>Déjalo vacío si aún no lo sabe.</small></label></div>
    <label>Destino (opcional)<input name="destination" maxlength="80" value="${escapeHtml(viaje?.destination || '')}" placeholder="Ej. Madrid" /></label>
    <label>Nota (opcional)<textarea name="note" rows="2" maxlength="300">${escapeHtml(viaje?.note || '')}</textarea></label>
    <button class="primary wide-button">${viaje ? 'Guardar cambios' : 'Marcar viaje'}</button></form>`;
  openModal(box);
  document.getElementById('viaje-form').addEventListener('submit', async evento => {
    evento.preventDefault();
    const valores = new FormData(evento.target);
    const cuerpo = { startsOn: valores.get('startsOn'), endsOn: valores.get('endsOn') || null, destination: valores.get('destination') || undefined, note: valores.get('note') || undefined };
    try {
      evento.target.classList.add('loading-state');
      const guardado = viaje
        ? await api(`/api/travel/${viaje.id}`, { method: 'PATCH', body: cuerpo })
        : await api(`/api/clients/${client.id}/travel`, { method: 'POST', body: cuerpo });
      await loadData(); renderAll(); modal.close();
      toast(viaje ? 'Viaje actualizado' : 'Viaje marcado');
      if (!viaje && confirm(`¿Preparar ahora una rutina de viaje para ${primerNombre(client.name)}?\n\nSin una rutina que confirmar, sus clases de esos días no tienen cómo contar.`)) prepararRutinaDeViaje(client, guardado);
      else clientDetail(client.id);
    } catch (error) { toast(error.message, true); evento.target.classList.remove('loading-state'); }
  });
}

async function viajesSection(target, client) {
  if (!target) return;
  try {
    const [viajes, enlaces] = await Promise.all([api(`/api/clients/${client.id}/travel`), api(`/api/clients/${client.id}/share-links`).catch(() => [])]);
    if (!target.isConnected) return;
    const hoy = dateKey(today);
    const estado = viaje => viaje.ends_on && viaje.ends_on < hoy ? 'pasado' : viaje.starts_on > hoy ? 'próximo' : 'en curso';
    const activos = enlaces.filter(item => item.active);
    target.innerHTML = `<button type="button" class="secondary wide-button" id="marcar-viaje">✈ Marcar viaje</button>
      ${viajes.length ? viajes.map(viaje => `<div class="viaje-fila ${estado(viaje).replace(' ', '-')}"><div><b>✈ ${fechaViaje(viaje.starts_on)} → ${viaje.ends_on ? fechaViaje(viaje.ends_on) : 'regreso sin definir'}${viaje.ends_on ? ` · ${Math.round((new Date(`${viaje.ends_on}T12:00:00`) - new Date(`${viaje.starts_on}T12:00:00`)) / 86400000) + 1} días` : ''}</b><small>${estado(viaje)}${viaje.destination ? ` · ${escapeHtml(viaje.destination)}` : ''}${viaje.note ? ` · ${escapeHtml(viaje.note)}` : ''}${viaje.cancelled_sessions ? ` · <b>${viaje.cancelled_sessions} clase${viaje.cancelled_sessions === 1 ? '' : 's'} cancelada${viaje.cancelled_sessions === 1 ? '' : 's'} por este viaje</b>` : ''}</small></div>
        <div class="viaje-acciones">${estado(viaje) !== 'pasado' ? `<button type="button" class="secondary" data-viaje-rutina="${viaje.id}">Preparar rutina</button>` : ''}<button type="button" class="secondary" data-viaje-editar="${viaje.id}">Editar</button>${viaje.cancelled_sessions ? '' : `<button type="button" class="secondary" data-viaje-borrar="${viaje.id}">Quitar</button>`}</div></div>`).join('')
        : '<p class="empty">No hay viajes marcados.</p>'}
      ${activos.length ? `<p class="section-note" style="margin-top:12px"><b>Enlaces de rutina activos</b></p>${activos.map(item => `<div class="viaje-fila"><div><b>${escapeHtml(item.routine_title)}</b><small>Vence el ${venceTexto(item.expires_at)} · abierto ${item.opens} vez${item.opens === 1 ? '' : 'es'}</small></div><div class="viaje-acciones"><button type="button" class="secondary" data-enlace-revocar="${item.id}">Revocar</button></div></div>`).join('')}` : ''}`;
    target.querySelector('#marcar-viaje').onclick = () => viajeDialog(client);
    target.querySelectorAll('[data-viaje-editar]').forEach(boton => { boton.onclick = () => viajeDialog(client, viajes.find(item => item.id === boton.dataset.viajeEditar)); });
    target.querySelectorAll('[data-viaje-rutina]').forEach(boton => { boton.onclick = () => prepararRutinaDeViaje(client, viajes.find(item => item.id === boton.dataset.viajeRutina)); });
    target.querySelectorAll('[data-viaje-borrar]').forEach(boton => {
      boton.onclick = async () => {
        if (!confirm('¿Quitar este viaje? Sus clases dejarán de marcarse como de viaje.')) return;
        try { await api(`/api/travel/${boton.dataset.viajeBorrar}`, { method: 'DELETE' }); await loadData(); renderAll(); viajesSection(target, client); toast('Viaje quitado'); }
        catch (error) { toast(error.message, true); }
      };
    });
    target.querySelectorAll('[data-enlace-revocar]').forEach(boton => {
      boton.onclick = async () => {
        if (!confirm('¿Revocar este enlace? Quien lo tenga dejará de poder abrirlo.')) return;
        try { await api(`/api/share-links/${boton.dataset.enlaceRevocar}`, { method: 'DELETE' }); viajesSection(target, client); toast('Enlace revocado'); }
        catch (error) { toast(error.message, true); }
      };
    });
  } catch (error) { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}

// Preparar la rutina de viaje: un clic la genera con IA y el catálogo (sin máquinas ni equipo), se revisa en el editor y al guardarla se ofrece el enlace para enviarla.
function prepararRutinaDeViaje(client, viaje) {
  const nombre = primerNombre(client.name);
  const alEditor = propuesta => { modal.close(); newRoutine(null, false, { ...propuesta, clientId: client.id, enlaceViajeId: viaje.id, enlaceCliente: client.name }); };
  lanzarRutinaConIA({
    prefijo: 'viaje',
    resumen: `<p class="eyebrow">VIAJE</p><h2>Rutina de viaje</h2><p class="form-summary"><b>${escapeHtml(client.name || '')}</b><br>✈ ${fechaViaje(viaje.starts_on)} → ${viaje.ends_on ? fechaViaje(viaje.ends_on) : 'regreso sin definir'}${viaje.destination ? ` · ${escapeHtml(viaje.destination)}` : ''}</p>`,
    ejemplo: 'Ej. Rutina de 30 min de pierna y core. Tiene gimnasio en el hotel: mancuernas y caminadora',
    generando: 'Generando una rutina que se pueda hacer de viaje, con tu catálogo de ejercicios… puede tardar unos segundos.',
    pedido: texto => ({
      description: descripcionConEspecificacion(`Rutina de viaje para que ${nombre} entrene por su cuenta mientras está fuera${viaje.destination ? ` (${viaje.destination})` : ''}.`, texto),
      clientId: client.id, forTravel: true, durationMinutes: 40
    }),
    alEditor,
    manual: () => alEditor({ title: `Rutina de viaje de ${nombre}`, description: '', sessionsPerWeek: 3, exercises: [], rationale: '', avoided: [], descartados: [] })
  });
}

// Lo mismo que verá en la página antes de iniciar, para que llegue avisado desde el mensaje.
const avisoDeUsosMensaje = quedan => quedan == null ? '' : `\n\n⚠️ Puedes usarla ${usosTexto(quedan)}. Cada vez que tocas «Iniciar rutina» gastas un uso, así que iníciala cuando vayas a entrenar y, al terminar, toca «Terminé mi rutina».`;
// Enviar una rutina por enlace temporal: sin cuenta ni contraseña para el cliente, con la vigencia que elija Eileen.
function enviarEnlaceRutina(rutina, client, viaje = null, usos = 1) {
  const nombre = primerNombre(client.name);
  const box = document.createElement('div');
  const hastaRegreso = viaje?.ends_on && viaje.ends_on >= dateKey(today);
  box.innerHTML = `<form id="enlace-form"><p class="eyebrow">RUTINA POR ENLACE</p><h2>Enviar a ${escapeHtml(nombre)}</h2>
    <p class="form-summary"><b>${escapeHtml(rutina.title)}</b></p>
    <p class="section-note">El cliente la abre sin cuenta ni contraseña, ve los videos de cada ejercicio, usa el cronómetro y confirma al terminar. Pasada la vigencia el enlace deja de funcionar, y puedes revocarlo antes.</p>
    <fieldset class="enlace-vigencia"><legend>Vigencia</legend>
      ${hastaRegreso ? `<label class="checkbox-line"><input type="radio" name="vigencia" value="regreso" checked /> Hasta su regreso (${fechaViaje(viaje.ends_on)})</label>` : ''}
      <label class="checkbox-line"><input type="radio" name="vigencia" value="24" ${hastaRegreso ? '' : 'checked'} /> 24 horas</label>
      <label class="checkbox-line"><input type="radio" name="vigencia" value="72" /> 3 días</label>
      <label class="checkbox-line"><input type="radio" name="vigencia" value="168" /> 7 días</label>
      <label class="checkbox-line"><input type="radio" name="vigencia" value="fecha" /> Hasta una fecha <input type="date" name="hasta" min="${dateKey(today)}" /></label>
    </fieldset>
    <label>Veces que puede usarla<select name="usos">${opcionesDeUsos(usos)}</select><small>Cuenta desde este envío. Cada vez que toca «Iniciar» gasta un uso; si vuelve el mismo día, continúa sin gastar otro.</small></label>
    ${viaje ? '<div class="aviso-reprogramar">Recuerda: durante el viaje, confirmar la rutina <b>el día de su clase</b> es lo que hace que esa clase cuente.</div>' : ''}
    <button class="primary wide-button">Crear enlace</button></form>`;
  openModal(box);
  document.getElementById('enlace-form').addEventListener('submit', async evento => {
    evento.preventDefault();
    const valores = new FormData(evento.target); const vigencia = valores.get('vigencia');
    const cuerpo = { clientId: client.id, travelId: viaje?.id, uses: usosDelCampo(valores.get('usos')) };
    if (vigencia === 'regreso') cuerpo.until = viaje.ends_on;
    else if (vigencia === 'fecha') { if (!valores.get('hasta')) { toast('Elige la fecha hasta la que vale', true); return; } cuerpo.until = valores.get('hasta'); }
    else cuerpo.hours = Number(vigencia);
    try {
      evento.target.classList.add('loading-state');
      const enlace = await apiConAvisoDeRepetido(`/api/routines/${rutina.id}/share-links`, { method: 'POST', body: cuerpo });
      if (!enlace) { evento.target.classList.remove('loading-state'); return; }
      const mensaje = `Hola ${nombre}, te dejé tu rutina${viaje ? ' para el viaje' : ''}: ${enlace.url}\n\nÁbrela, mira los videos y confirma al terminar${viaje ? ' (confírmala el día de tu clase para que cuente)' : ''}.${enlace.dueOn ? ` Tienes hasta el ${fechaCorta(enlace.dueOn)} para completarla.` : ''}${avisoDeUsosMensaje(enlace.usesLeft)}`;
      box.innerHTML = `<p class="eyebrow">RUTINA POR ENLACE</p><h2>Enlace listo</h2>
        <p class="form-summary">Vale hasta el <b>${venceTexto(enlace.expiresAt)}</b> (hora de Panamá).</p>
        <label>Enlace<input id="enlace-url" readonly value="${escapeHtml(enlace.url)}" /></label>
        <button type="button" class="primary wide-button" id="enlace-copiar">Copiar enlace</button>
        <a class="secondary wide-button enlace-whatsapp" id="enlace-whatsapp" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(mensaje)}">Enviar por WhatsApp</a>
        <p class="section-note">El enlace no se vuelve a mostrar completo después; si lo pierdes, crea otro. Lo ves y revocas en el expediente, sección Viajes.</p>`;
      document.getElementById('enlace-copiar').onclick = async () => {
        try { await navigator.clipboard.writeText(enlace.url); toast('Enlace copiado'); }
        catch { const campo = document.getElementById('enlace-url'); campo.select(); document.execCommand('copy'); toast('Enlace copiado'); }
      };
    } catch (error) { toast(error.message, true); evento.target.classList.remove('loading-state'); }
  });
}

async function downloadContract(contractId) {
  const result = await api(`/api/contracts/${contractId}/download`);
  if (result.url) { window.open(result.url, '_blank', 'noopener'); return; }
  // En pruebas sin R2, la API devuelve el PDF por la misma sesión autorizada.
  downloadBlob(await protectedBlob(`/api/contracts/${contractId}/pdf`, 'No se pudo descargar el contrato'), 'contrato.pdf');
}
// Firma de Eileen en los contratos: aviso cuando falta y acceso directo para guardarla o cambiarla sin ir a los ajustes de la cuenta.
let ownerSignatureCache = null;
async function ownerSignatureState() {
  const settings = await api('/api/account-settings');
  ownerSignatureCache = { saved: Boolean(settings.has_owner_signature), legalName: settings.legal_name || '', legalId: settings.legal_id || '' };
  return ownerSignatureCache;
}
async function captureOwnerSignature() {
  const state = ownerSignatureCache || await ownerSignatureState();
  const signature = await openSignatureCapture({ title: 'Firma de Eileen', allowUpload: true, previewName: state.legalName, previewLegalId: state.legalId });
  if (!signature) return false;
  await api('/api/account-settings/signature', { method: 'POST', body: signature });
  ownerSignatureCache = { ...state, saved: true };
  return true;
}
async function ownerSignatureNotice(slot, { onSaved } = {}) {
  if (!slot) return;
  let state; try { state = await ownerSignatureState(); } catch { return; }
  slot.innerHTML = state.saved
    ? '<div class="owner-sign-notice ok"><span aria-hidden="true">✍️</span><p>Tu firma saldrá sola en el contrato.</p><button type="button" class="text-button" data-owner-sign>Cambiar mi firma</button></div>'
    : '<div class="owner-sign-notice warn" role="alert"><span aria-hidden="true">✍️</span><div><b>Aún no has guardado tu firma</b><p>El contrato saldrá con el espacio de tu firma en blanco y, una vez firmado por el cliente, ya no se puede cambiar. Guárdala una sola vez y aparecerá sola en todos los contratos.</p></div><button type="button" class="primary" data-owner-sign>Guardar mi firma ahora</button></div>';
  slot.querySelector('[data-owner-sign]').onclick = async () => {
    try {
      if (!(await captureOwnerSignature())) return;
      toast('Firma guardada');
      await ownerSignatureNotice(slot, { onSaved });
      if (onSaved) await onSaved();
    } catch (error) { toast(error.message, true); }
  };
}
async function clientContractsSection(target, client) {
  if (!target) return;
  try {
    const contracts = await api(`/api/clients/${client.id}/contracts`);
    if (!target.isConnected) return;
    const label = value => ({ borrador: 'Borrador', enviado: 'Pendiente de firma', firmado: 'Firmado', reemplazado: 'Reemplazado', anulado: 'Anulado' }[value] || value);
    target.innerHTML = `<div id="owner-sign-slot"></div>${contracts.length ? contracts.map(contract => `<div class="viaje-fila"><div><b>${label(contract.status)} · ${contract.template_key}${contract.is_test ? ' · <span class="status estado-demo">PRUEBA</span>' : ''}</b><small>${contract.signed_at ? `Firmado ${fechaHoraPanama(contract.signed_at, false)}${contract.signature_method ? ` · ${contract.signature_method === 'presencial' ? 'presencial' : contract.signature_method}` : ''}` : contract.sent_at ? `Enviado ${fechaHoraPanama(contract.sent_at, false)}` : 'Sin enviar'}${contract.signed_name ? ` · ${escapeHtml(contract.signed_name)}` : ''}</small></div><div class="viaje-acciones"><button type="button" class="secondary" data-contract-download="${contract.id}">Descargar PDF</button>${contract.status === 'borrador' ? `<button type="button" class="primary" data-contract-send="${contract.id}">Enviar al portal</button>` : ''}${['borrador', 'enviado'].includes(contract.status) ? `<button type="button" class="primary contract-in-person" data-contract-in-person="${contract.id}">Firmar en este dispositivo</button>` : ''}${['borrador', 'enviado'].includes(contract.status) ? `<button type="button" class="secondary" data-contract-paper="${contract.id}">Firmado en papel</button><button type="button" class="secondary" data-contract-edit="${contract.id}">Editar</button>` : ''}${!contract.signed_at || contract.is_test ? `<button type="button" class="secondary danger" data-contract-delete="${contract.id}">Eliminar${contract.signed_at ? ' (prueba)' : ''}</button>` : ''}</div></div>`).join('') : '<p class="empty">Sin contrato.</p>'}<button type="button" class="primary wide-button" id="generate-client-contract">Generar contrato</button><button type="button" class="secondary wide-button" id="contract-whatsapp">Enviar por WhatsApp</button>`;
    target.querySelector('#generate-client-contract').onclick = () => contractEditor(client);
    ownerSignatureNotice(target.querySelector('#owner-sign-slot'));
    target.querySelectorAll('[data-contract-download]').forEach(button => { button.onclick = () => downloadContract(button.dataset.contractDownload).catch(error => toast(error.message, true)); });
    target.querySelectorAll('[data-contract-send]').forEach(button => { button.onclick = async () => { try { await api(`/api/contracts/${button.dataset.contractSend}/send`, { method: 'POST', body: {} }); await loadData(); renderAll(); await clientContractsSection(target, client); toast('Contrato enviado al portal'); } catch (error) { toast(error.message, true); } }; });
    target.querySelectorAll('[data-contract-paper]').forEach(button => { button.onclick = () => paperContractDialog(client, button.dataset.contractPaper); });
    target.querySelectorAll('[data-contract-edit]').forEach(button => { button.onclick = () => contractEditor(client, contracts.find(item => item.id === button.dataset.contractEdit)); });
    target.querySelectorAll('[data-contract-delete]').forEach(button => { button.onclick = async () => {
      const contract = contracts.find(item => item.id === button.dataset.contractDelete);
      const aviso = contract.signed_at ? 'Este contrato de PRUEBA ya está firmado. Se borrará con su PDF y sus firmas. ¿Eliminarlo?' : 'Se borrará este contrato y su PDF. ¿Eliminarlo?';
      if (!window.confirm(aviso)) return;
      try { await api(`/api/contracts/${contract.id}`, { method: 'DELETE' }); await loadData(); renderAll(); await clientContractsSection(target, client); toast('Contrato eliminado'); } catch (error) { toast(error.message, true); }
    }; });
    target.querySelectorAll('[data-contract-in-person]').forEach(button => { button.onclick = () => inPersonContractDialog(client, button.dataset.contractInPerson); });
    target.querySelector('#contract-whatsapp').onclick = () => {
      // Solo el enlace genérico al portal: sin nombre, cédula ni token en la URL.
      const portalUrl = new URL('./', window.location.href); portalUrl.hash = 'portal-routines'; portalUrl.search = '';
      window.open(`https://wa.me/?text=${encodeURIComponent(portalUrl.toString())}`, '_blank', 'noopener');
    };
  } catch (error) { if (target.isConnected) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}
async function inPersonContractDialog(client, contractId) {
  const box = document.createElement('div'); box.innerHTML = `<form id="in-person-contract"><p class="eyebrow">FIRMA PRESENCIAL</p><h2>Firmar en este dispositivo</h2><div id="owner-sign-slot"></div><p class="section-note">Entrega el iPad a ${escapeHtml(client.name)}. Debe leer hasta el final, confirmar su nombre y dibujar su firma.</p><pre class="contract-text" tabindex="0">Cargando contrato…</pre><label class="checkbox-line"><input name="accept" type="checkbox" required disabled /> He leído y acepto este contrato</label><label>Nombre completo como aparece en el contrato<input name="signedName" required value="${escapeHtml(client.name)}" /></label><div id="in-person-guardian" hidden><label>Nombre del representante legal<input name="guardianName" /></label><label>Identificación del representante<input name="guardianId" /></label></div><button class="primary wide-button" disabled>Continuar a firmar</button></form>`; openModal(box, true);
  const form = box.querySelector('form'); const text = box.querySelector('.contract-text'); const submit = form.querySelector('button'); let loaded = false; let read = false;
  ownerSignatureNotice(box.querySelector('#owner-sign-slot'));
  const update = () => { if (loaded && text.scrollTop + text.clientHeight >= text.scrollHeight - 2) read = true; form.elements.accept.disabled = !read; submit.disabled = !read || !form.elements.accept.checked; };
  text.addEventListener('scroll', update); form.elements.accept.addEventListener('change', update);
  try { const result = await api(`/api/contracts/${contractId}/download`); text.textContent = result.bodyText; loaded = true; box.querySelector('#in-person-guardian').hidden = !result.requiresGuardian; form.elements.guardianName.required = result.requiresGuardian; form.elements.guardianId.required = result.requiresGuardian; requestAnimationFrame(update); }
  catch (error) { text.textContent = error.message; return; }
  form.onsubmit = async event => {
    event.preventDefault(); if (!read || !form.elements.accept.checked) return;
    const signature = await openSignatureCapture({ title: form.elements.guardianName.required ? 'Firma del representante legal' : `Firma de ${client.name}` }); if (!signature) return;
    const values = new FormData(form);
    try { form.classList.add('loading-state'); await api(`/api/contracts/${contractId}/sign-in-person`, { method: 'POST', body: { accepted: true, signedName: values.get('signedName'), signaturePng: signature.imageData, signatureStrokes: signature.strokes,
      ...(form.elements.guardianName.required ? { guardianName: values.get('guardianName'), guardianId: values.get('guardianId') } : {}) } }); await loadData(); renderAll(); clientDetail(client.id); toast('Contrato firmado presencialmente'); }
    catch (error) { toast(error.message, true); } finally { form.classList.remove('loading-state'); }
  };
}
function paperContractDialog(client, contractId) {
  const box = document.createElement('div');
  box.innerHTML = '<form id="paper-contract"><h2>Contrato firmado en papel</h2><p>Sube el escaneo firmado antes de registrar la aceptación.</p><label>Escaneo<input name="scan" type="file" accept="application/pdf,image/jpeg,image/png" required /></label><button class="primary wide-button">Subir y registrar firma</button></form>'; openModal(box);
  box.querySelector('form').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget; const file = form.elements.scan.files[0]; if (!file) return;
    try {
      form.classList.add('loading-state');
      const contentType = file.type || ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' })[file.name.split('.').pop().toLowerCase()];
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(contentType) || file.size > 20 * 1024 * 1024) throw new Error('Usa PDF, JPG o PNG de hasta 20 MB');
      const created = await api('/api/documents/upload-url', { method: 'POST', body: { clientId: client.id, kind: 'contract', fileName: file.name, contentType, sizeBytes: file.size } });
      await api(`/api/documents/${created.document.id}/content`, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
      await api(`/api/clients/${client.id}/contracts/paper`, { method: 'POST', body: { contractId, documentId: created.document.id } });
      await loadData(); renderAll(); clientDetail(client.id); toast('Firma en papel registrada');
    } catch (error) { toast(error.message, true); } finally { form.classList.remove('loading-state'); }
  };
}
function contractEditor(client, existing = null) {
  const box = document.createElement('div');
  if (client.serviceMode === 'demo') {
    box.innerHTML = `<p class="eyebrow">CONTRATO</p><h2>Primero convierte la demo en cliente</h2><p class="section-note">Los contratos informativos corresponden a servicios de pago. El período demo y sus rutinas actuales no se modifican hasta que confirmes la conversión.</p><button type="button" class="primary wide-button" id="contract-convert-demo">Convertir en cliente</button>`;
    openModal(box); box.querySelector('#contract-convert-demo').onclick = () => demoConvert(client); return;
  }
  box.innerHTML = '<p class="empty">Preparando los términos del contrato…</p>'; openModal(box);
  const numberOrNull = value => value === '' || value == null ? null : Number(value);
  const optionLabel = option => `${option.templateKey === 'rutinas' ? 'Rutinas' : option.templateKey === 'paquete' ? 'Paquete' : 'Mensualidad'} · ${escapeHtml(option.name)} · ${option.quantity} ${option.unitLabel}${option.quantity === 1 ? '' : 's'} · ${money.format(option.price)} → ${money.format(option.price / option.quantity)} por ${option.unitLabel}`;
  const showError = error => { box.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; };
  // Editar: se parte de los términos ya guardados en el contrato (no de los del expediente) y se guarda sobre el mismo contrato.
  const values = existing?.values || {};
  const existingBody = existing ? { templateKey: existing.template_key, quantity: values.QUANTITY ?? values.SESSIONS ?? values.ROUTINES_PER_MONTH ?? null, price: values.PRICE_AMOUNT ?? null,
    creditClassPrice: values.CREDIT_CLASS_PRICE_AMOUNT ?? null, cutoffDay: Number(values.CUTOFF_DAY) || null, startsOn: values.STARTS_ON || null, commitmentMonths: Number(values.COMMITMENT_MONTHS) || 0,
    rescheduleFrom: values.RESCHEDULE_FROM || null, rescheduleTo: values.RESCHEDULE_TO || null, planName: values.PLAN_NAME || null } : {};
  api(`/api/clients/${client.id}/contracts/preview`, { method: 'POST', body: existingBody }).then(initial => {
    if (!box.isConnected) return;
    const terms = initial.terms || initial.defaults;
    const options = (initial.options || []).slice(0, 3);
    // El contrato sale según el TIPO DE CLIENTE del expediente: a crédito -> contrato de crédito; anticipado -> mensualidad, paquete o rutinas.
    const isCredit = (terms.templateKey || initial.templateKey) === 'credito' || terms.paymentMode === 'no_anticipado';
    box.innerHTML = `<form id="contract-editor"><p class="eyebrow">CONTRATO INFORMATIVO · BORRADOR PARA REVISIÓN LEGAL</p><h2>${existing ? 'Editar contrato' : 'Generar contrato'}</h2>${existing ? `<p class="section-note">Al guardar se actualizan el texto y el PDF con los montos y clases nuevos.${existing.status === 'enviado' ? ' Como ya estaba enviado, vuelve a borrador: tendrás que enviarlo de nuevo para que lo firme.' : ''}</p>` : ''}
      <p class="section-note">Estos términos quedan únicamente en el contrato. No cambian el expediente, el plan de facturación, las facturas ni los saldos.</p>
      <div id="owner-sign-slot"></div><div id="contract-missing"></div><div id="contract-warning"></div>
      ${isCredit ? '<p class="contract-type"><b>Contrato de cliente a crédito</b> · según su expediente (paga cada clase al cierre del mes).</p><input name="templateKey" type="hidden" value="credito" />' : '<p class="contract-type"><b>Cliente de pago anticipado</b> · según su expediente.</p><label>Modelo<select name="templateKey"><option value="mensualidad">Mensualidad anticipada (sugerida)</option><option value="paquete">Paquete</option><option value="rutinas">Rutinas personalizadas</option></select></label>'}
      <input name="planName" type="hidden" value="${escapeHtml(terms.planName || 'Acuerdo personalizado')}" />
      <div class="form-row"><label><span id="contract-quantity-label">Sesiones al mes</span><input name="quantity" type="number" min="1" max="366" value="${terms.quantity || ''}" required /></label>${isCredit ? '<input name="price" type="hidden" value="" />' : `<label>Precio declarado (USD)<input name="price" type="number" min="0.01" max="100000" step="0.01" value="${terms.price || ''}" required /></label>`}</div>
      <input name="paymentMode" type="hidden" value="${isCredit ? 'no_anticipado' : 'anticipado'}" />${isCredit ? `<label id="contract-credit-price">Precio por clase (USD)<input name="creditClassPrice" type="number" min="0.01" max="100000" step="0.01" value="${terms.creditClassPrice || ''}" required /></label>` : '<input name="creditClassPrice" type="hidden" value="" />'}
      <div class="form-row"><label>Día de corte<input name="cutoffDay" type="number" min="1" max="31" value="${terms.cutoffDay || client.cutoffDay || 1}" required /></label><label>Inicio<input name="startsOn" type="date" value="${escapeHtml(terms.startsOn || dateKey(today))}" required /></label></div>
      <label>Meses de compromiso<input name="commitmentMonths" type="number" min="0" max="60" value="${terms.commitmentMonths || 0}" /><small>0 = sin fecha límite (mes a mes)</small></label>
      <fieldset class="contract-reschedule"><legend>Ventana de reprogramación · lunes a viernes</legend><div class="form-row"><label>Desde<input name="rescheduleFrom" type="time" value="${escapeHtml(terms.rescheduleFrom || '')}" required /></label><label>Hasta<input name="rescheduleTo" type="time" max="17:00" value="${escapeHtml(terms.rescheduleTo || '')}" required /></label></div><small>La hora final no puede pasar de las 17:00. Si Eileen cambia su disponibilidad, avisará con 24 horas de anticipación.</small></fieldset>
      ${options.length ? `<section class="contract-options"><p class="eyebrow">OPCIONES DE REFERENCIA</p>${options.map((option, index) => `<article><div><b>${index === 0 && option.templateKey === 'mensualidad' ? 'Sugerida · ' : ''}${optionLabel(option)}</b></div><button type="button" class="secondary" data-contract-option="${index}">Usar este plan</button></article>`).join('')}</section>` : ''}
      <label class="checkbox-line"><input name="isTest" type="checkbox" ${existing?.is_test ? 'checked' : ''} ${existing?.signed_at ? 'disabled' : ''} /> Contrato de prueba (se podrá eliminar aunque se firme)</label>
      <label class="checkbox-line"><input name="send" type="checkbox" /> Enviar al portal al guardar</label>
      <button type="button" class="secondary wide-button" id="preview-contract">Actualizar vista previa</button><button class="primary wide-button" id="save-contract">Guardar contrato</button><div id="contract-preview"></div></form>`;
    const form = box.querySelector('form'); const preview = box.querySelector('#contract-preview');
    if (!isCredit) form.elements.templateKey.value = terms.templateKey && terms.templateKey !== 'credito' ? terms.templateKey : 'mensualidad';
    const payload = send => ({ templateKey: form.elements.templateKey.value, quantity: numberOrNull(form.elements.quantity.value), price: numberOrNull(form.elements.price.value), paymentMode: form.elements.paymentMode.value,
      creditClassPrice: numberOrNull(form.elements.creditClassPrice.value), cutoffDay: numberOrNull(form.elements.cutoffDay.value), startsOn: form.elements.startsOn.value || null,
      commitmentMonths: Number(form.elements.commitmentMonths.value || 0), rescheduleFrom: form.elements.rescheduleFrom.value || null,
      rescheduleTo: form.elements.rescheduleTo.value || null, planName: form.elements.planName.value || 'Acuerdo personalizado', isTest: form.elements.isTest.checked, send });
    const syncFields = () => {
      const key = form.elements.templateKey.value;
      box.querySelector('#contract-quantity-label').textContent = key === 'credito' ? 'Clases por mes acordadas' : key === 'rutinas' ? 'Rutinas al mes' : key === 'paquete' ? 'Sesiones del paquete' : 'Sesiones al mes';
    };
    const renderPreview = result => {
      box.querySelector('#contract-missing').innerHTML = result.missing?.length ? `<div class="contract-missing"><b>Falta completar:</b> ${escapeHtml(result.missing.join(', '))}. Puedes revisar el expediente o Ajustes de la cuenta si se trata de datos personales o legales.</div>` : '';
      box.querySelector('#contract-warning').innerHTML = (result.warnings || []).map(message => `<div class="contract-warning">${escapeHtml(message)}</div>`).join('');
      preview.innerHTML = `<p class="section-note">${result.canSend ? 'Listo para enviar.' : 'Puedes guardar el borrador, pero no enviarlo hasta completar lo indicado.'}</p><a class="secondary" href="data:application/pdf;base64,${result.pdfBase64}" download="contrato-borrador.pdf">Descargar PDF</a><iframe title="Vista previa del contrato" class="contract-pdf-preview" src="data:application/pdf;base64,${result.pdfBase64}"></iframe><details><summary>Leer texto</summary><pre class="contract-text">${escapeHtml(result.bodyText)}</pre></details>`;
      form.dataset.canSend = result.canSend ? 'true' : 'false';
    };
    const refreshPreview = async () => { const result = await api(`/api/clients/${client.id}/contracts/preview`, { method: 'POST', body: payload(false) }); renderPreview(result); return result; };
    ownerSignatureNotice(box.querySelector('#owner-sign-slot'), { onSaved: () => refreshPreview().catch(error => toast(error.message, true)) });
    box.querySelectorAll('[data-contract-option]').forEach(button => button.onclick = async () => {
      const option = options[Number(button.dataset.contractOption)];
      form.elements.templateKey.value = option.templateKey; form.elements.quantity.value = option.quantity; form.elements.price.value = option.price;
      form.elements.cutoffDay.value = option.cutoffDay; form.elements.planName.value = option.planName; syncFields();
      try { await refreshPreview(); toast('Opción copiada al contrato; el expediente y el cobro no cambiaron'); } catch (error) { toast(error.message, true); }
    });
    form.elements.templateKey.onchange = syncFields; syncFields(); renderPreview(initial);
    box.querySelector('#preview-contract').onclick = () => refreshPreview().catch(error => toast(error.message, true));
    form.onsubmit = async event => {
      event.preventDefault(); const sending = form.elements.send.checked;
      try {
        form.classList.add('loading-state'); const checked = await refreshPreview();
        if (sending && !checked.canSend) throw new Error('Completa los datos indicados antes de enviar el contrato al portal');
        await api(existing ? `/api/contracts/${existing.id}` : `/api/clients/${client.id}/contracts`, { method: existing ? 'PATCH' : 'POST', body: payload(sending) });
        await loadData(); renderAll(); clientDetail(client.id); toast(existing ? (sending ? 'Contrato actualizado y enviado al portal' : 'Contrato actualizado') : sending ? 'Contrato enviado al portal' : 'Contrato guardado como borrador');
      } catch (error) { toast(error.message, true); } finally { form.classList.remove('loading-state'); }
    };
  }).catch(showError);
}

function clientDetail(id) {
  const client = data.clients.find(item => item.id === id);
  const esDemo = client.serviceMode === 'demo'; const esPrueba = client.serviceMode === 'test';
  const pagador = client.paysForMeId ? data.clients.find(item => item.id === client.paysForMeId) : null;
  const dependientes = data.clients.filter(item => item.paysForMeId === client.id);
  const notaPago = pagador ? `<br><span class="pago-nota">Paga ${escapeHtml(pagador.name)}</span>`
    : dependientes.length ? `<br><span class="pago-nota">Paga también por ${escapeHtml(dependientes.map(d => d.name).join(', '))}</span>` : '';
  const commercialDescription = client.serviceType === 'rutinas' && !esDemo
    ? `${client.routinesPerMonth} rutinas al mes · ${money.format(client.plan)} · corte día ${client.cutoffDay}`
    : esPrueba
    ? 'PERFIL DE PRUEBA · sin plan ni cobros'
    : esDemo
    ? `DEMO · gratis · ${client.demoRoutinesUsed || 0}${client.demoRoutineLimit == null ? '' : ` de ${client.demoRoutineLimit}`} rutinas usadas`
    : client.billingModel === 'package'
    ? `${client.planName || `Paquete ${client.sessionsIncluded || 0} sesiones`} · ${textoClasesDelCiclo(client.cicloClases) || `${client.sessionsIncluded || 0} clases de referencia`} · ${money.format(client.plan)}`
    : client.billingModel === 'single'
    ? `${client.planName || 'Sesiones individuales'} · ${money.format(client.plan)} por sesión`
    : client.paymentMode === 'no_anticipado'
    ? `Crédito · ${money.format(client.creditSessionPrice || 25)} por sesión · corte día ${client.cutoffDay}`
    : `${client.planName || 'Mensualidad'} · ${money.format(client.plan)} al mes · corte día ${client.cutoffDay}`;
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">EXPEDIENTE</p><h2>${escapeHtml(client.name)}</h2><p style="color:#6f7b75;margin-top:-12px">${escapeHtml(client.goal)}<br>${commercialDescription}${notaPago}</p>${clientBillingSection(client)}<p class="eyebrow" style="margin-top:20px">PLAN DE FACTURACIÓN</p><div id="client-billing-subscriptions"><p class="empty">Cargando conceptos a facturar…</p></div><button type="button" class="secondary wide-button" id="add-billing-subscription-detail">Agregar concepto a facturar</button><p class="section-note">La factura automática se calcula con los conceptos de este plan de facturación, no con el monto mensual del perfil.</p>${bodyCompositionSection(client)}<p class="eyebrow" style="margin-top:20px">ASISTENCIA MENSUAL</p><div id="client-attendance"><p class="empty">Calculando cumplimiento…</p></div>${client.serviceType === 'rutinas' && !esDemo ? '<p class="eyebrow" style="margin-top:20px">RUTINAS DEL CICLO</p><div id="client-routine-cycle"><p class="empty">Cargando rutinas del ciclo…</p></div>' : ''}${!esDemo ? '<p class="eyebrow" style="margin-top:20px">RUTINAS SUELTAS</p><div id="client-routine-entitlements"><p class="empty">Cargando rutinas sueltas…</p></div>' : ''}<p class="eyebrow" style="margin-top:20px">COTIZACIONES</p><div id="client-quotes"><p class="empty">Cargando cotizaciones…</p></div><p class="eyebrow" style="margin-top:20px">RUTINAS ENVIADAS</p><button type="button" class="secondary wide-button" id="client-new-routine">🏋️ Nueva rutina para ${escapeHtml(String(client.name || 'este cliente').split(' ')[0])}</button><div id="client-routine-deliveries" style="margin-top:10px"><p class="empty">Cargando envíos de rutinas…</p></div><p class="eyebrow" style="margin-top:20px">HISTORIAL DE RUTINAS</p><div id="client-routine-history"><p class="empty">Cargando historial de rutinas…</p></div><p class="eyebrow" style="margin-top:20px">LESIONES Y PADECIMIENTOS</p><div id="client-conditions"><p class="empty">Cargando expediente clínico…</p></div><p class="eyebrow" style="margin-top:20px">FOTOS DE PROGRESO</p><div id="client-photos"><p class="empty">Cargando fotos…</p></div><p class="eyebrow" style="margin-top:20px">DOCUMENTOS PRIVADOS</p><div id="client-documents"><p class="empty">Cargando documentos del expediente…</p></div><div class="detail-actions"><button class="secondary" id="edit-client-contact">Editar contacto</button><button class="secondary" id="edit-client-plan">Editar plan y corte</button><button class="secondary" id="client-report">Informe de cumplimiento</button><button class="secondary" id="portal-link">${client.portalActive ? 'Enviar enlace de acceso' : 'Activar portal con enlace'}</button><button class="secondary" id="portal-access">${client.portalActive ? 'Poner contraseña a mano' : 'Activar con contraseña'}</button><button class="secondary" id="delete-client">Eliminar cliente</button></div>`;
  box.innerHTML = box.innerHTML.replace('<p class="eyebrow" style="margin-top:20px">HISTORIAL DE RUTINAS</p>', '<p class="eyebrow" style="margin-top:20px">CONTRATO</p><div id="client-contracts"><p class="empty">Cargando contratos…</p></div><p class="eyebrow" style="margin-top:20px">HISTORIAL DE RUTINAS</p>');
  openModal(box);
  const detailActions = box.querySelector('.detail-actions');
  if (esDemo) {
    const demoPanel = document.createElement('section');
    demoPanel.className = 'demo-client-panel';
    demoPanel.innerHTML = `<p class="eyebrow">CLIENTE DEMO · GRATIS</p><p class="section-note">${client.demoEndsOn ? `Termina el <b>${fechaCorta(client.demoEndsOn)}</b>.` : 'Sin fecha de término.'} Enviadas: <b>${client.demoRoutinesUsed || 0}${client.demoRoutineLimit == null ? '' : ` de ${client.demoRoutineLimit}`}</b>.</p><div class="detail-actions demo-actions"><button type="button" class="secondary" data-demo-adjust="${client.id}">Acortar / alargar</button><button type="button" class="primary" data-demo-convert="${client.id}">Convertir en cliente</button><button type="button" class="secondary" data-demo-test="${client.id}">Pasar a perfil de prueba</button></div></section>`;
    box.querySelector('h2').after(demoPanel);
    box.querySelectorAll('#client-billing-subscriptions, #add-billing-subscription-detail, #client-attendance').forEach(node => { node.previousElementSibling?.matches('.eyebrow') && node.previousElementSibling.remove(); node.remove(); });
    box.querySelectorAll('.client-billing-summary, .client-invoice-list').forEach(node => { node.previousElementSibling?.matches('.eyebrow') && node.previousElementSibling.remove(); node.remove(); });
    box.querySelectorAll('.declarative-billing, #client-travel').forEach(node => { node.previousElementSibling?.remove(); node.remove(); });
    detailActions?.querySelectorAll('#edit-client-plan, #client-report').forEach(button => button.remove());
  }
  if (esPrueba) {
    // Sin nada de dinero: el servidor tampoco lo admite para un perfil de prueba.
    box.querySelector('#add-billing-subscription-detail').nextElementSibling.remove();
    box.querySelectorAll('.client-billing-summary, .client-invoice-list, #client-billing-subscriptions, #client-routine-entitlements').forEach(node => { if (node.previousElementSibling?.matches('.eyebrow')) node.previousElementSibling.remove(); node.remove(); });
    box.querySelectorAll('#add-billing-subscription-detail, #edit-client-plan').forEach(node => node.remove());
    box.querySelector('h2').nextElementSibling.insertAdjacentHTML('beforeend', '<small class="nota-prueba">Activa su acceso y entra al portal para ver lo que ve un cliente. No cuenta en el Resumen ni en los reportes, no ocupa horarios y no te envía avisos. Al eliminarlo se borra todo, también su acceso.</small>');
  }
  const pauseButton = document.createElement('button'); pauseButton.className = 'secondary wide-button'; pauseButton.textContent = client.pauseId ? 'Reanudar cliente' : client.reserva ? 'Horario reservado · volvió antes' : client.serviceType === 'rutinas' ? 'Pausar cliente' : 'Pausar o reservar horario';
  if (!esDemo) detailActions?.appendChild(pauseButton);
  pauseButton.onclick = () => (client.pauseId ? reanudarPausaDialog(client, client.pauseId) : client.reserva ? terminarReservaDialog(client) : pausaOReservaDialog(client));
  const action = id => box.querySelector(`#${id}`);
  wireBodyComposition(box, client);
  action('edit-client-contact')?.addEventListener('click', () => editClient(client));
  action('edit-client-plan')?.addEventListener('click', () => clientPlanEditor(client));
  action('portal-access')?.addEventListener('click', () => portalAccessEditor(client));
  action('portal-link')?.addEventListener('click', () => portalAccessLink(client));
  action('client-report')?.addEventListener('click', () => complianceReport(client));
  action('delete-client')?.addEventListener('click', () => deleteResource(`/api/clients/${client.id}`, `¿Eliminar a ${client.name}? También se eliminarán sus documentos, sesiones y cobros asociados.`, 'Cliente eliminado'));
  if (esDemo) {
    box.querySelector('[data-demo-adjust]').onclick = () => demoAdjustDialog(client);
    box.querySelector('[data-demo-convert]').onclick = () => demoConvert(client);
    box.querySelector('[data-demo-test]').onclick = () => demoToTest(client);
  } else if (!esPrueba) {
    const pasarDemo = document.createElement('button'); pasarDemo.type = 'button'; pasarDemo.className = 'secondary'; pasarDemo.textContent = 'Pasar a modo demo';
    detailActions?.insertBefore(pasarDemo, detailActions.querySelector('#delete-client')); pasarDemo.onclick = () => demoAdjustDialog(client, true);
  }
  if (!esDemo && !esPrueba) api(`/api/clients/${client.id}/billing-subscriptions`).then(payload => renderBillingSubscriptions(document.getElementById('client-billing-subscriptions'), payload, client)).catch(error => {
    const target = document.getElementById('client-billing-subscriptions'); if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  });
  if (!esDemo && !esPrueba) document.getElementById('add-billing-subscription-detail').onclick = () => billingSubscriptionDialog(client);
  // Viajes: arriba del expediente, junto al resumen del cliente, para encontrarlos sin recorrer todo el modal.
  box.querySelector('h2').nextElementSibling?.insertAdjacentHTML('afterend', '<p class="eyebrow" style="margin-top:20px">VIAJES</p><div id="client-travel"><p class="empty">Cargando…</p></div>');
  if (!esDemo) viajesSection(document.getElementById('client-travel'), client);
  const attendanceTarget = document.getElementById('client-attendance');
  if (attendanceTarget) {

    attendanceTarget.previousElementSibling.insertAdjacentHTML('beforebegin', '<p class="eyebrow" style="margin-top:20px">PESO REGISTRADO POR EL CLIENTE</p><div id="client-weight-logs"><p class="empty">Cargando registros…</p></div>');
    clientWeightLogsSection(document.getElementById('client-weight-logs'), client.id);
  }
  if (!esDemo) attendanceSection(document.getElementById('client-attendance'), client.id);
  if (client.serviceType === 'rutinas' && !esDemo) routineCycleSection(document.getElementById('client-routine-cycle'), client);
  if (!esDemo && !esPrueba) routineEntitlementsSection(document.getElementById('client-routine-entitlements'), client);
  clientQuotesSection(document.getElementById('client-quotes'), client);
  routineDeliveriesSection(document.getElementById('client-routine-deliveries'), `/api/clients/${encodeURIComponent(client.id)}/routine-deliveries`);
  document.getElementById('client-new-routine')?.addEventListener('click', () => { routineEditorPreset = { clientId: client.id, volverA: client.id }; modal.close(); newRoutine(); });
  clientContractsSection(document.getElementById('client-contracts'), client);
  routineHistorySection(document.getElementById('client-routine-history'), client);
  clientWeightLogsSection(document.getElementById('client-weight-logs'), client.id);
  conditionsSection(document.getElementById('client-conditions'), client);
  photosSection(document.getElementById('client-photos'), client);
  api(`/api/documents?clientId=${encodeURIComponent(client.id)}`).then(items => {
    const target = document.getElementById('client-documents');
    if (!target || !modal.open) return;
    // En lista y no en tabla: la tabla se desplaza en horizontal en el teléfono
    // y la última columna —donde viven las acciones— queda fuera de la vista.
    const tipos = { inbody: 'InBody', contract: 'Contrato', receipt: 'Comprobante', progress_photo: 'Foto de progreso', other: 'Otro' };
    target.innerHTML = items.length ? `<div class="document-list">${items.map(item => `<article class="document-item">
      <div><b>${escapeHtml(item.original_name)}</b><small>${tipos[item.kind] || escapeHtml(item.kind)} · ${fechaHoraPanama(item.created_at, false)}${item.size_bytes ? ` · ${(Number(item.size_bytes) / 1024).toFixed(0)} KB` : ''}${item.upload_status !== 'ready' ? ' · incompleto' : ''}</small></div>
      <div class="document-actions">
        ${item.upload_status === 'ready' ? `<button class="secondary session-use" data-view-document="${item.id}">Ver archivo</button>` : ''}
        <button class="secondary session-use" data-delete-document="${item.id}">Eliminar</button>
      </div></article>`).join('')}</div>` : '<p class="empty">No hay archivos guardados en este expediente.</p>';
    target.querySelectorAll('[data-view-document]').forEach(button => {
      button.onclick = () => viewDocument(items.find(item => item.id === button.dataset.viewDocument));
    });
  }).catch(error => {
    const target = document.getElementById('client-documents');
    if (target) target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  });
}

function demoDateDefault(days = 14) {
  const date = new Date(`${dateKey(today)}T12:00:00-05:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function demoAdjustDialog(client, convertExisting = false) {
  const box = document.createElement('div');
  const currentEnd = client.demoEndsOn || demoDateDefault(14);
  box.innerHTML = `<form id="demo-adjust-form"><p class="eyebrow">${convertExisting ? 'PROMOCIÓN' : 'CLIENTE DEMO'}</p><h2>${convertExisting ? 'Pasar a modo demo' : 'Ajustar demostración'}</h2><p class="section-note">${convertExisting ? 'Solo cambia la modalidad y conserva intactos sus rutinas, enlaces, envíos y fechas límite.' : `Ya usó ${client.demoRoutinesUsed || 0}${client.demoRoutineLimit == null ? '' : ` de ${client.demoRoutineLimit}`} rutinas distintas.`}</p><label>Fin de la demostración<input name="demoEndsOn" type="date" min="${dateKey(today)}" value="${currentEnd}" required /></label><label>Rutinas gratis <span class="muted">(vacío = sin tope)</span><input name="demoRoutineLimit" type="number" min="1" value="${client.demoRoutineLimit ?? ''}" placeholder="Sin tope" /></label><label>Nota / origen<textarea name="demoNote" rows="2">${escapeHtml(client.demoNote || '')}</textarea></label><button class="primary wide-button">${convertExisting ? 'Pasar a demo' : 'Guardar cambios'}</button></form>`;
  openModal(box);
  box.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const values = new FormData(form); const limit = values.get('demoRoutineLimit');
    try {
      form.classList.add('loading-state');
      await api(`/api/clients/${client.id}/demo`, { method: convertExisting ? 'POST' : 'PATCH', body: { demoEndsOn: values.get('demoEndsOn'), demoRoutineLimit: limit || null, demoNote: values.get('demoNote') || undefined } });
      await loadData(); renderAll(); modal.close(); clientDetail(client.id); toast(convertExisting ? 'Cliente pasado a modo demo' : 'Demostración actualizada');
    } catch (error) { toast(error.message, true); form.classList.remove('loading-state'); }
  });
}

async function demoToTest(client) {
  if (!window.confirm(`¿Pasar a ${client.name} a perfil de prueba?\n\nConserva sus mediciones, informes, rutinas y acceso, y verá el portal completo. Úsalo solo con perfiles que no son de una persona real: no se puede convertir después en cliente.`)) return;
  try { await api(`/api/clients/${client.id}/test`, { method: 'POST', body: {} }); await loadData(); renderAll(); clientDetail(client.id); toast('Ahora es un perfil de prueba'); }
  catch (error) { toast(error.message, true); }
}
function demoConvert(client) {
  if (!window.confirm(`Convertir a ${client.name} en cliente estándar?\n\nSu historial de rutinas se conserva y no se cobrarán días anteriores. Luego podrás elegir su plan comercial.`)) return;
  void (async () => {
    try {
      await api(`/api/clients/${client.id}/demo/convert`, { method: 'POST', body: {} });
      await loadData(); renderAll(); modal.close(); toast('Demo convertida. Completa ahora su plan comercial.');
      const updated = data.clients.find(item => item.id === client.id); if (updated) clientPlanEditor(updated, true);
    } catch (error) { toast(error.message, true); }
  })();
}

// ── Composición corporal · importación CSV y papelera (Fase 1) ──────────────
// Nada se guarda hasta confirmar. La vista previa la calcula el servidor con
// la misma regla que la confirmación; el texto del archivo se reenvía tal cual.
const cifraCsv = (valor, decimales = 1) => (valor === undefined || valor === null || !Number.isFinite(Number(valor)) ? '—' : Number(valor).toFixed(decimales));
const estadoCsv = { nueva: ['Nueva', 'ok'], duplicada: ['Duplicada', 'neutral'], conflicto: ['Conflicto', 'warn'], rechazada: ['Rechazada', 'warn'] };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function inbodyCsvImport(client) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">IMPORTACIÓN CSV</p><h2>Importar InBody H40</h2><p style="color:#6f7b75">Expediente de <b>${escapeHtml(client.name)}</b>. Sube el CSV que exporta la app oficial de InBody. Verás cada medición y su estado antes de guardar; nada se guarda hasta que confirmes.</p><form id="csv-preview-form"><label style="border:2px dashed #d8a7bc;border-radius:9px;padding:24px;text-align:center;color:#8c5870;cursor:pointer;display:block"><input id="csv-file" type="file" accept=".csv,text/csv" hidden />Seleccionar archivo CSV<br><small id="csv-file-name" style="color:#6f7b75;font-weight:400">Ningún archivo seleccionado · máximo 1 MB</small></label><button class="primary wide-button" id="csv-preview-btn" type="submit" disabled style="margin-top:12px">Revisar archivo</button></form><div id="csv-result"></div>`;
  openModal(box);
  const input = document.getElementById('csv-file');
  const boton = document.getElementById('csv-preview-btn');
  input.addEventListener('change', () => {
    const file = input.files[0];
    document.getElementById('csv-file-name').textContent = file ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB` : 'Ningún archivo seleccionado · máximo 1 MB';
    boton.disabled = !file;
  });
  document.getElementById('csv-preview-form').addEventListener('submit', async event => {
    event.preventDefault();
    const file = input.files[0];
    if (!file) return;
    if (file.size > 1000000) { toast('El archivo es demasiado grande (máximo 1 MB).', true); return; }
    boton.disabled = true; boton.textContent = 'Revisando…';
    try {
      const csv = await file.text();
      const preview = await api(`/api/clients/${client.id}/body-composition/import/preview`, { method: 'POST', body: { fileName: file.name, csv } });
      renderCsvPreview(client, csv, preview);
    } catch (error) {
      document.getElementById('csv-result').innerHTML = `<div class="alert-item" style="margin-top:15px"><b>No se pudo revisar el archivo</b><span>${escapeHtml(error.message)}</span></div>`;
    } finally {
      boton.disabled = false; boton.textContent = 'Revisar archivo';
    }
  });
}

function renderCsvPreview(client, csv, preview) {
  const c = preview.counts;
  const filas = preview.items.map(item => {
    const [texto, clase] = estadoCsv[item.estado];
    const v = item.values || {};
    const medidas = item.estado === 'rechazada' ? '—' : `${cifraCsv(v.weightKg)} kg · músculo ${cifraCsv(v.skeletalMuscleMassKg)} kg · grasa ${cifraCsv(v.percentBodyFat)}% · score ${cifraCsv(v.inBodyScore, 0)}`;
    const motivo = item.motivo ? `<small>${escapeHtml(item.motivo)}</small>` : '';
    const diferencias = item.diferencias?.length ? `<small>Distinto en: ${escapeHtml(item.diferencias.map(key => inbodyMetricas[key]?.[0] || key).join(', '))}</small>` : '';
    return `<tr><td>${item.testedAt ? escapeHtml(fechaHoraPanama(item.testedAt)) : `Fila ${item.fila}`}</td><td><span class="delta ${clase === 'warn' ? 'warn' : 'neutral'}">${texto}</span></td><td>${medidas}${motivo}${diferencias}</td></tr>`;
  }).join('');
  const hayNuevas = c.nuevas > 0;
  document.getElementById('csv-result').innerHTML = `
    <p class="eyebrow" style="margin-top:18px">REVISIÓN · ${escapeHtml(preview.deviceLabel)}${preview.deviceModel ? ` (${escapeHtml(preview.deviceModel)})` : ''}</p>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px">${[['Nuevas', c.nuevas], ['Duplicadas', c.duplicadas], ['En conflicto', c.conflictos], ['Rechazadas', c.rechazadas]].map(([etiqueta, numero]) => `<div style="border:1px solid #eadbe2;border-radius:9px;padding:10px 12px;background:#fff"><small style="display:block;color:#6f7b75">${etiqueta}</small><b style="font-size:1.4rem">${numero}</b></div>`).join('')}</div>
    <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Fecha</th><th>Estado</th><th>Medición</th></tr></thead><tbody>${filas}</tbody></table></div>
    <p class="inbody-review-note">Las duplicadas no se guardan otra vez. Los conflictos tampoco: la medición que ya tienes se conserva y no se sobrescribe.</p>
    <button class="primary wide-button" id="csv-confirm" ${hayNuevas ? '' : 'disabled'}>${hayNuevas ? `Guardar ${plural(c.nuevas, 'medición nueva', 'mediciones nuevas')}` : 'No hay mediciones nuevas para guardar'}</button>
    <button class="secondary wide-button" type="button" id="csv-cancel" style="margin-top:8px">Cancelar</button>`;
  document.getElementById('csv-cancel').addEventListener('click', () => modal.close());
  document.getElementById('csv-confirm')?.addEventListener('click', async event => {
    const boton = event.currentTarget;
    boton.disabled = true; boton.textContent = 'Guardando…';
    try {
      await api(`/api/clients/${client.id}/body-composition/import/confirm`, { method: 'POST', body: { fileName: preview.fileName, csv, sha256: preview.sha256 } });
      await loadData(); renderAll(); bodyCompositionView(client.id);
      toast(`Importación guardada: ${plural(c.nuevas, 'nueva', 'nuevas')}, ${c.duplicadas} duplicadas, ${c.conflictos} en conflicto, ${c.rechazadas} rechazadas`);
    } catch (error) {
      toast(error.message, true); boton.disabled = false; boton.textContent = 'Reintentar guardado';
    }
  });
}

async function moveInbodyToTrash(id) {
  if (!window.confirm('¿Mover esta medición a la papelera? Puedes restaurarla desde «Papelera de mediciones».')) return;
  try { await api(`/api/inbody/${id}`, { method: 'DELETE' }); await loadData(); renderAll(); modal.close(); toast('Medición movida a la papelera'); }
  catch (error) { toast(error.message, true); }
}

async function inbodyTrash(client) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">PAPELERA</p><h2>Mediciones eliminadas</h2><p style="color:#6f7b75">Estas mediciones de ${escapeHtml(client.name)} no aparecen en el historial. Restaura las que se eliminaron por error.</p><div id="trash-list"><p class="empty">Cargando…</p></div>`;
  openModal(box);
  const lista = document.getElementById('trash-list');
  try {
    const { assessments } = await api(`/api/clients/${client.id}/body-composition/trash`);
    if (!assessments.length) { lista.innerHTML = '<p class="empty">La papelera está vacía.</p>'; return; }
    lista.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Medición</th><th>Eliminada</th><th></th></tr></thead><tbody>${assessments.map(row => `<tr><td>${fechaMedicion(row.tested_at)}<br><small>${escapeHtml(row.values?.weightKg !== undefined ? `${cifraCsv(row.values.weightKg)} kg` : '')}</small></td><td><small>${escapeHtml(fechaHoraPanama(row.deleted_at))}</small><br><small>${escapeHtml(row.delete_reason || '')}</small></td><td><button class="secondary session-use" data-restore-inbody="${row.id}">Restaurar</button></td></tr>`).join('')}</tbody></table></div>`;
    lista.querySelectorAll('[data-restore-inbody]').forEach(boton => boton.addEventListener('click', async () => {
      try { await api(`/api/inbody/${boton.dataset.restoreInbody}/restore`, { method: 'POST', body: {} }); await loadData(); renderAll(); bodyCompositionView(client.id); toast('Medición restaurada al historial'); }
      catch (error) { toast(error.message, true); }
    }));
  } catch (error) {
    lista.innerHTML = `<div class="alert-item"><b>No se pudo cargar la papelera</b><span>${escapeHtml(error.message)}</span></div>`;
  }
}

const inbodyReviewFields = [['heightCm', 'Estatura', 'cm'], 
  ['weightKg', 'Peso', 'kg'], ['skeletalMuscleMassKg', 'Músculo', 'kg'], ['bodyFatMassKg', 'Masa grasa', 'kg'],
  ['percentBodyFat', 'Grasa', '%'], ['bmi', 'IMC', ''], ['visceralFatAreaCm2', 'Área grasa visceral', 'cm²'], ['visceralFatLevel', 'Nivel grasa visceral', 'nivel'],
  ['totalBodyWaterL', 'Agua corporal total', 'L'], ['softLeanMassKg', 'Masa magra suave', 'kg'], ['fatFreeMassKg', 'Masa libre de grasa', 'kg'],
  ['ecwRatio', 'ECW', ''], ['phaseAngleDeg', 'Ángulo de fase', '°'], ['basalMetabolicRateKcal', 'Metabolismo basal', 'kcal'], ['inBodyScore', 'Score', '']
];

function inbodyReview(client, assessments, pageErrors = [], skippedPages = [], conflicts = []) {
  const box = document.createElement('div');
  const rows = assessments.map((item, index) => {
    return `<section class="inbody-review-item" data-assessment="${item.id}"><div class="inbody-review-item-head"><b>Medición ${index + 1}</b><label>Fecha<input aria-label="Fecha" data-inbody-date type="date" required value="${fechaHoraPanama(item.tested_at, false).split('-').reverse().join('-')}"></label><label>Hora del reporte (opcional)<input aria-label="Hora del reporte" data-inbody-time type="time" value="${medicionSinHora(item.tested_at) ? '' : new Date(new Date(item.tested_at).getTime() - 5 * 3600000).toISOString().slice(11, 16)}"></label></div><div class="inbody-review-fields">${inbodyReviewFields.map(([key, label, unit]) => `<label class="inbody-cell"><span>${label}</span><input aria-label="${label}" data-inbody-key="${key}" type="number" step="0.001" value="${item.values[key] ?? ''}"><small>${unit}</small></label>`).join('')}</div></section>`;
  }).join('');
  const notes = assessments.flatMap(item => item.review_notes || []);
  box.innerHTML = `<form id="inbody-review-form"><p class="eyebrow">REVISIÓN DE DATOS</p><h2>Confirmar historial InBody</h2><p class="inbody-review-copy">Compara estos datos con el reporte de ${escapeHtml(client.name)}. Solo corrige una cifra si no coincide; el resto ya fue capturado automáticamente.</p>${notes.length ? `<div class="inbody-warnings"><b>Revisar con atención</b>${[...new Set(notes)].map(note => `<span>${escapeHtml(note)}</span>`).join('')}</div>` : ''}${pageErrors.length ? `<div class="inbody-warnings"><b>Archivos con lectura incompleta</b>${pageErrors.map(note => `<span>${escapeHtml(note)}</span>`).join('')}</div>` : ''}${conflicts.length ? `<div class="inbody-warnings"><b>Ya confirmadas: no se sobrescribieron</b>${conflicts.map(fecha => `<span>${fechaMedicion(fecha)}</span>`).join('')}</div>` : ''}${skippedPages.length ? `<div class="inbody-warnings"><b>Ahorro de IA activado</b><span>${skippedPages.length} página${skippedPages.length > 1 ? 's quedaron' : ' quedó'} guardada${skippedPages.length > 1 ? 's' : ''} sin enviarse a IA porque no contiene métricas comparables.</span></div>` : ''}<div class="inbody-review-list">${rows}</div><p class="inbody-review-note">La confirmación guarda el historial y habilita las comparaciones. No genera diagnósticos médicos.</p><button class="primary wide-button">Confirmar resultados</button></form>`;
  openModal(box, true);
  document.getElementById('inbody-review-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button'); button.disabled = true; button.textContent = 'Guardando…';
    try {
      for (const row of form.querySelectorAll('[data-assessment]')) {
        const original = assessments.find(item => item.id === row.dataset.assessment); const values = { ...original.values };
        row.querySelectorAll('[data-inbody-key]').forEach(input => { if (input.value === '') delete values[input.dataset.inbodyKey]; else values[input.dataset.inbodyKey] = Number(input.value); });
        const date = row.querySelector('[data-inbody-date]').value;
        const hora = row.querySelector('[data-inbody-time]').value || '12:00';
        const testedAt = new Date(`${date}T${hora}:00-05:00`).toISOString();
        await api(`/api/inbody/${original.id}`, { method: 'PATCH', body: { testedAt, values, extractionStatus: 'ready' } });
      }
      await loadData(); renderAll(); bodyCompositionView(client.id); toast('Historial InBody confirmado');
    } catch (error) { toast(error.message, true); button.disabled = false; button.textContent = 'Confirmar resultados'; }
  });
}

function inbodyImport(client) {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">IMPORTACIÓN AUTOMÁTICA</p><h2>Analizar InBody</h2><p style="color:#6f7b75">Sube las páginas del reporte en JPG, PNG o WebP. Se guardarán en el expediente privado antes de iniciar el análisis.</p><p class="inbody-review-note">La extracción se revisa antes de guardar el historial. Para DeepSeek, sube las páginas del reporte como imágenes.</p><label style="border:2px dashed #d8a7bc;border-radius:9px;padding:24px;text-align:center;color:#8c5870;cursor:pointer"><input id="inbody-file" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden />Seleccionar reporte InBody<br><small style="color:#6f7b75;font-weight:400">Máximo 20 MB por archivo</small></label><div id="scan-result"></div>`;
  openModal(box);
  const result = document.getElementById('scan-result');
  const analyzeDocuments = async documentIds => {
    result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>Analizando el reporte…</b><span>Leyendo métricas, fechas e historial y comprobando la coherencia de los resultados.</span></div>`;
    try {
      const analyzed = await api('/api/inbody/analyze', { method: 'POST', body: { clientId: client.id, documentIds } });
      inbodyReview(client, analyzed.assessments, analyzed.pageErrors, analyzed.skippedPages, analyzed.conflicts || []);
    } catch (analysisError) {
      result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>Reporte guardado; análisis pendiente</b><span>${escapeHtml(analysisError.message)}. El archivo permanece seguro y puedes reintentarlo desde esta misma pantalla.</span></div>`;
    }
  };
  api(`/api/documents?clientId=${encodeURIComponent(client.id)}`).then(documents => {
    const saved = documents.filter(document => document.kind === 'inbody' && document.upload_status === 'ready');
    if (!saved.length || result.children.length) return;
    result.innerHTML = `<div class="alert-item inbody-retry" style="margin-top:15px"><b>${saved.length > 1 ? `${saved.length} archivos guardados disponibles` : 'Archivo guardado disponible'}</b><span>${saved.length > 1 ? 'Puedes volver a analizar todos juntos para reconstruir el historial completo y comparar las fechas.' : `${escapeHtml(saved[0].original_name)} ya está en el expediente.`}</span><div class="saved-inbody-list">${saved.map(document => `<label><input type="checkbox" data-saved-inbody value="${document.id}" checked> ${escapeHtml(document.original_name)}</label>`).join('')}</div><button class="secondary" id="retry-saved-inbody">Volver a analizar seleccionados</button></div>`;
    document.getElementById('retry-saved-inbody').addEventListener('click', () => {
      const ids = [...result.querySelectorAll('[data-saved-inbody]:checked')].map(input => input.value);
      if (!ids.length) return toast('Selecciona al menos un archivo', true);
      analyzeDocuments(ids);
    });
  }).catch(() => {});
  document.getElementById('inbody-file').addEventListener('change', async event => {
    const files = [...event.target.files]; if (!files.length) return;
    result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>Subiendo ${files.length} archivo${files.length > 1 ? 's' : ''}…</b><span>Conexión privada con el expediente de ${escapeHtml(client.name)}.</span></div>`;
    try {
      const documentIds = [];
      for (const file of files) {
        if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} supera el límite de 20 MB`);
        const extension = file.name.split('.').pop()?.toLowerCase();
        const contentType = file.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })[extension];
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) throw new Error(`${file.name} no es una imagen JPG, PNG o WebP válida`);
        const created = await api('/api/documents/upload-url', { method: 'POST', body: { clientId: client.id, kind: 'inbody', fileName: file.name, contentType, sizeBytes: file.size } });
        await api(`/api/documents/${created.document.id}/content`, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
        documentIds.push(created.document.id);
      }
      await analyzeDocuments(documentIds);
    } catch (error) { result.innerHTML = `<div class="alert-item" style="margin-top:15px"><b>No se pudo completar la carga</b><span>${escapeHtml(error.message)}</span></div>`; }
  });
}
document.querySelectorAll('.nav-link').forEach(link => link.addEventListener('click', event => {
  event.preventDefault(); navigate(link.dataset.view);
}));
document.querySelectorAll('[data-view-go]').forEach(button => button.addEventListener('click', event => {
  event.preventDefault(); navigate(button.dataset.viewGo);
}));
// ── Facturas del módulo nuevo (1B-2) ─────────────────────────────────────────
// Documento por cobrar con número FAC-. Módulo interno: hoy convive con el
// sistema anterior y NO cambia lo que éste factura. El dinero recibido (cobros)
// se registra aparte (1B-3).
const newBillingKinds = { mensual: 'Mensualidad', credito: 'A crédito', clase_suelta: 'Clase suelta', rutina_suelta: 'Rutina suelta', paquete: 'Paquete', manual: 'Manual' };
const newBillingStatusLabels = { pendiente: 'Pago pendiente', parcial: 'Pago parcial', pagada: 'Pagada', anulada: 'Anulada' };
const newBillingStatusClass = { pendiente: 'pago-pendiente', parcial: 'parcial', pagada: 'pagada', anulada: 'anulada' };
// Estado de una factura con los nombres del módulo nuevo, venga del módulo nuevo (pendiente/parcial/pagada/anulada)
// o de la forma heredada (pending/confirmed/void). Así la ficha, el portal y Facturación dicen lo mismo.
function estadoDeFactura(status, pagado = 0) {
  const clave = { confirmed: 'pagada', void: 'anulada', pending: Number(pagado) > 0 ? 'parcial' : 'pendiente' }[status] || status;
  return { clave, texto: newBillingStatusLabels[clave] || clave, clase: newBillingStatusClass[clave] || clave };
}
const newBillingFilters = { status: 'activa', clientId: '', month: '', cutDay: '' };
const newBillingMonthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const newBillingMonthText = value => { const [year, month] = value.split('-'); const name = newBillingMonthNames[Number(month) - 1]; return `${name[0].toUpperCase()}${name.slice(1)} ${year}`; };
function newBillingStatusText(invoice) {
  return newBillingStatusLabels[invoice.status] || invoice.status;
}
// Estado con color bien visible (J-097): pago pendiente = ámbar, pagada = verde, parcial = azul, anulada = gris.
function newBillingStatusChip(invoice) {
  return `<span class="estado-chip ${newBillingStatusClass[invoice.status] || ''}">${escapeHtml(newBillingStatusText(invoice))}</span>`;
}
const estadoPausaChip = texto => `<span class="estado-chip en-pausa">${escapeHtml(texto || 'En pausa')}</span>`;
async function newBillingInvoices() {
  const root = document.getElementById('facturas-nuevo-mount');
  if (!root) return;
  const f = newBillingFilters;
  if (!root.querySelector('#new-billing-list')) root.innerHTML = '<article class="card"><p class="empty">Cargando facturas…</p></article>';
  let result;
  try {
    const query = new URLSearchParams({ status: f.status, details: '1' });
    if (f.clientId) query.set('clientId', f.clientId);
    if (f.month) query.set('month', f.month);
    if (f.cutDay) query.set('cutDay', f.cutDay);
    result = await api(`/api/billing/invoices?${query}`);
  } catch (error) { root.innerHTML = `<article class="card"><p class="empty">${escapeHtml(error.message)}</p></article>`; return; }
  const { invoices, summary, meta } = result;
  const clientOptions = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).map(client => `<option value="${client.id}"${client.id === f.clientId ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('');
  const monthOptions = meta.months.map(month => `<option value="${month}"${month === f.month ? ' selected' : ''}>${newBillingMonthText(month)}</option>`).join('');
  const cutOptions = meta.cutDays.map(day => `<option value="${day}"${String(day) === String(f.cutDay) ? ' selected' : ''}>Corte del ${day}</option>`).join('');
  const percent = summary.total > 0 ? Math.round((summary.paid / summary.total) * 100) : 0;
  const filtered = f.status !== 'activa' || f.clientId || f.month || f.cutDay;
  root.innerHTML = `<article class="card"><div class="card-head"><div><h3>Facturas</h3><p id="new-billing-summary">${summary.count} facturas${filtered ? ' con estos filtros' : ''} · Total ${money.format(summary.total)} · Saldo ${money.format(summary.balance)}</p></div></div>
    <div class="subpanel-toolbar"><button class="primary" type="button" id="new-billing-create">+ Nueva factura</button></div>
    <div class="billing-period-bar">
      <label>Mes de emisión<select id="new-billing-month"><option value="">Todos</option>${monthOptions}</select></label>
      <label>Corte<select id="new-billing-cut"><option value="">Todos</option>${cutOptions}</select></label>
      <label>Cliente<select id="new-billing-client"><option value="">Todos</option>${clientOptions}</select></label>
      <label>Estado<select id="new-billing-status">${[['activa', 'Vigentes'], ['pendiente', 'Pago pendiente'], ['parcial', 'Pago parcial'], ['pagada', 'Pagadas'], ['vencida', 'Pago pendiente con fecha cumplida'], ['anulada', 'Anuladas'], ['all', 'Todas (con anuladas)']].map(([value, text]) => `<option value="${value}"${value === f.status ? ' selected' : ''}>${text}</option>`).join('')}</select></label>
      ${filtered ? '<button class="secondary" type="button" id="new-billing-clear">Quitar filtros</button>' : ''}</div>
    <div class="metrics new-billing-metrics">
      <article><span>Facturado</span><strong>${summary.count} · ${money.format(summary.total)}</strong></article>
      <article><span>Cobrado</span><strong>${summary.paymentsCount} · ${money.format(summary.paid)}</strong></article>
      <article><span>Saldo pendiente</span><strong>${money.format(summary.balance)}</strong></article>
      <article><span>Pagadas / pendientes</span><strong>${summary.paidCount} / ${summary.pendingCount}</strong></article>
      <article class="kpi-pendiente"><span>Pago pendiente con fecha cumplida</span><strong>${summary.overdueCount} · ${money.format(summary.overdueBalance)}</strong></article>
      <article><span>% cobrado</span><strong>${percent}%</strong></article></div>
    <div id="new-billing-list">${invoices.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Factura</th><th>Pagador</th><th>Ciclo</th><th>Líneas</th><th>Total</th><th>Cobro</th><th>Estado</th><th></th></tr></thead><tbody>${invoices.map(invoice => `<tr>
      <td data-label="Factura"><b>${escapeHtml(invoice.code)}</b><br><small>${escapeHtml(newBillingKinds[invoice.kind] || invoice.kind)} · corte ${invoice.cutDay}</small></td>
      <td data-label="Pagador">${escapeHtml(invoice.payerName)}</td>
      <td data-label="Ciclo">${fechaCorta(invoice.cycleStart)} → ${fechaCorta(invoice.cycleEnd)}<br><small>vence ${fechaCorta(invoice.dueOn)}</small></td>
      <td data-label="Líneas">${invoice.lines.map(line => `${escapeHtml(line.beneficiaryName)}: ${money.format(line.amount)}`).join('<br>')}</td>
      <td data-label="Total">${money.format(invoice.total)}</td>
      <td data-label="Cobro">${invoice.payments.length ? invoice.payments.map(payment => `${money.format(payment.amount)} · ${escapeHtml(payment.method)}<br><small>${fechaCorta(payment.paidOn)}</small>`).join('<br>') : 'Sin cobro'}${invoice.balance > 0 && invoice.paid > 0 ? `<br><small>saldo ${money.format(invoice.balance)}</small>` : ''}</td>
      <td data-label="Estado">${newBillingStatusChip(invoice)}${invoice.status === 'anulada' && invoice.voidReason ? `<br><small>${escapeHtml(invoice.voidReason)}</small>` : ''}</td>
      <td data-label="">${invoice.status !== 'anulada' && invoice.balance > 0 ? `<button class="primary" type="button" data-new-invoice-pay="${invoice.id}">Registrar cobro</button> ` : ''}${invoice.status !== 'anulada' && ['mensual', 'paquete'].includes(invoice.kind) && invoice.lines.filter(line => line.lineType === 'plan').length > 1 ? `<button class="secondary" type="button" data-new-invoice-split="${invoice.id}">Corregir reparto</button> ` : ''}<button class="secondary" type="button" data-new-invoice-pdf="${invoice.id}" data-code="${escapeHtml(invoice.code)}">Ver PDF</button>${invoice.status === 'anulada' || invoice.paid > 0 ? '' : ` <button class="secondary" type="button" data-new-invoice-void="${invoice.id}" data-code="${escapeHtml(invoice.code)}">Anular</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No hay facturas con estos filtros.</p>'}</div></article>`;
  document.getElementById('new-billing-create').onclick = () => newBillingInvoiceDialog();
  const bind = (id, key) => { document.getElementById(id).onchange = event => { f[key] = event.target.value; newBillingInvoices(); }; };
  bind('new-billing-month', 'month'); bind('new-billing-cut', 'cutDay'); bind('new-billing-client', 'clientId'); bind('new-billing-status', 'status');
  const clear = document.getElementById('new-billing-clear');
  if (clear) clear.onclick = () => { Object.assign(f, { status: 'activa', clientId: '', month: '', cutDay: '' }); newBillingInvoices(); };
  const list = document.getElementById('new-billing-list');
  list.querySelectorAll('[data-new-invoice-pay]').forEach(button => button.onclick = () => { const invoice = invoices.find(item => item.id === button.dataset.newInvoicePay); newBillingPaymentDialog({ payerId: invoice.payerClientId, amount: invoice.balance, invoiceId: invoice.id }); });
  list.querySelectorAll('[data-new-invoice-split]').forEach(button => button.onclick = () => newBillingSplitDialog(invoices.find(item => item.id === button.dataset.newInvoiceSplit)));
  list.querySelectorAll('[data-new-invoice-pdf]').forEach(button => button.onclick = () => previewProtectedPdf(`/api/billing/invoices/${button.dataset.newInvoicePdf}/pdf`, `Factura ${button.dataset.code}`, `factura-${button.dataset.code}.pdf`));
  list.querySelectorAll('[data-new-invoice-void]').forEach(button => button.onclick = () => newBillingVoidDialog(invoices.find(item => item.id === button.dataset.newInvoiceVoid)));
}
// Historial de Zoho (solo lectura): lo facturado en Zoho antes del inicio en limpio. No tiene botones que escriban.
const newArchiveFilters = { month: '', status: '', clientId: '' };
const newArchiveStatus = { pagada: 'Pagada', pendiente: 'Sin cobro registrado', anulada: 'Anulada' };
async function newBillingArchive() {
  const root = document.getElementById('archivo-mount');
  if (!root) return;
  const f = newArchiveFilters;
  if (!root.querySelector('#new-archive-list')) root.innerHTML = '<article class="card"><p class="empty">Cargando archivo…</p></article>';
  let result;
  try {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(f)) if (value) query.set(key, value);
    result = await api(`/api/billing/archive?${query}`);
  } catch (error) { root.innerHTML = `<article class="card"><p class="empty">${escapeHtml(error.message)}</p></article>`; return; }
  const { invoices, summary, meta } = result;
  const clientOptions = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).map(client => `<option value="${client.id}"${client.id === f.clientId ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('');
  const monthOptions = meta.months.map(month => `<option value="${month}"${month === f.month ? ' selected' : ''}>${newBillingMonthText(month)}</option>`).join('');
  const filtered = Object.values(f).some(Boolean);
  root.innerHTML = `<article class="card"><div class="card-head"><div><h3>Historial de Zoho</h3><p>${summary.count} facturas${filtered ? ' con estos filtros' : ''} · Total ${money.format(summary.total)} · Solo lectura</p></div></div>
    <p class="section-note">Lo facturado en Zoho antes de ${fechaCorta(result.cleanStart)}, solo para consultar. Desde esa fecha todo vive en Facturas y Cobros.</p>
    <div class="billing-period-bar">
      <label>Mes<select id="new-archive-month"><option value="">Todos</option>${monthOptions}</select></label>
      <label>Cliente<select id="new-archive-client"><option value="">Todos</option>${clientOptions}</select></label>
      <label>Estado<select id="new-archive-status"><option value="">Todos</option>${Object.entries(newArchiveStatus).map(([value, text]) => `<option value="${value}"${f.status === value ? ' selected' : ''}>${text}</option>`).join('')}</select></label>
      ${filtered ? '<button class="secondary" type="button" id="new-archive-clear">Quitar filtros</button>' : ''}</div>
    <div class="metrics new-billing-metrics">
      <article><span>Facturado</span><strong>${summary.count} · ${money.format(summary.total)}</strong></article>
      <article><span>Cobrado</span><strong>${money.format(summary.paid)}</strong></article></div>
    <div id="new-archive-list">${invoices.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Factura</th><th>Cliente</th><th>Concepto</th><th>Emisión</th><th>Total</th><th>Cobro</th><th>Estado</th></tr></thead><tbody>${invoices.map(invoice => `<tr>
      <td data-label="Factura"><b>${escapeHtml(invoice.number || '—')}</b><br><small>Zoho</small></td>
      <td data-label="Cliente">${escapeHtml(invoice.client)}</td>
      <td data-label="Concepto">${escapeHtml(invoice.concept)}</td>
      <td data-label="Emisión">${fechaCorta(invoice.issuedOn)}${invoice.dueOn ? `<br><small>vence ${fechaCorta(invoice.dueOn)}</small>` : ''}</td>
      <td data-label="Total">${money.format(invoice.amount)}</td>
      <td data-label="Cobro">${invoice.payments.length ? invoice.payments.map(payment => `${money.format(payment.amount)}${payment.method ? ` · ${escapeHtml(payment.method)}` : ''}<br><small>${fechaCorta(payment.paidOn)}</small>`).join('<br>') : '—'}</td>
      <td data-label="Estado">${escapeHtml(newArchiveStatus[invoice.status] || invoice.status)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No hay facturas con estos filtros.</p>'}</div></article>`;
  const bind = (id, key) => { document.getElementById(id).onchange = event => { f[key] = event.target.value; newBillingArchive(); }; };
  bind('new-archive-month', 'month'); bind('new-archive-client', 'clientId'); bind('new-archive-status', 'status');
  const clear = document.getElementById('new-archive-clear');
  if (clear) clear.onclick = () => { Object.assign(f, { month: '', status: '', clientId: '' }); newBillingArchive(); };
}
// Corregir el reparto por persona de una factura ya emitida (aunque esté pagada) SIN cambiar su total: el servidor revierte los cobros aplicados, anula la factura,
// emite una nueva con el mismo ciclo y fechas, y vuelve a aplicar los mismos cobros, todo en una sola operación.
function newBillingSplitDialog(invoice) {
  // Las clases sueltas, de una reserva o los ajustes no se reparten: pasan a la factura nueva tal como están.
  const planLines = invoice.lines.filter(line => line.lineType === 'plan'); const otras = invoice.lines.filter(line => line.lineType !== 'plan');
  const repartible = planLines.reduce((sum, line) => sum + centsOf(line.amount), 0);
  const box = document.createElement('div');
  box.innerHTML = `<form id="new-split-form"><p class="eyebrow">FACTURAS</p><h2>Corregir reparto de ${escapeHtml(invoice.code)}</h2>
    <p class="section-note">El total de ${money.format(invoice.total)} no cambia: solo cómo se reparte entre las personas. ${invoice.paid > 0 ? `Los ${money.format(invoice.paid)} ya cobrados se vuelven a aplicar solos a la factura nueva. ` : ''}La factura actual queda anulada con su motivo y la nueva toma el siguiente número, con el mismo ciclo y fechas.</p>
    ${planLines.map(line => `<label>${escapeHtml(line.beneficiaryName)}<input name="line" data-beneficiary="${line.beneficiaryClientId}" type="number" min="0.01" step="0.01" required value="${Number(line.amount).toFixed(2)}" /></label>`).join('')}
    ${otras.length ? `<p class="section-note">Sin cambios: ${otras.map(line => `${escapeHtml(line.beneficiaryName)} ${money.format(line.amount)}`).join(' · ')}</p>` : ''}
    <p class="form-summary" id="new-split-total"></p>
    <label>Motivo<input name="reason" required minlength="3" maxlength="300" value="Reparto por persona corregido" /></label>
    <button class="primary wide-button">Corregir reparto</button></form>`;
  openModal(box);
  const form = box.querySelector('form'); const summary = form.querySelector('#new-split-total');
  const inputs = [...form.querySelectorAll('[name=line]')];
  const refresh = () => {
    const sum = inputs.reduce((total, input) => total + centsOf(input.value), 0); const target = repartible;
    summary.textContent = sum === target ? `Total ${money.format(sum / 100)} ✓` : `Suma ${money.format(sum / 100)}; debe seguir sumando ${money.format(target / 100)}`;
    summary.classList.toggle('error', sum !== target);
  };
  inputs.forEach(input => input.addEventListener('input', refresh)); refresh();
  form.onsubmit = async event => {
    event.preventDefault();
    const body = { reason: form.elements.reason.value, lines: inputs.map(input => ({ beneficiaryClientId: input.dataset.beneficiary, amount: Number(input.value) })) };
    try {
      form.classList.add('loading-state');
      const result = await api(`/api/billing/invoices/${invoice.id}/redistribute`, { method: 'POST', body });
      modal.close(); toast(`${result.oldCode} reemplazada por ${result.newCode}`); refrescarDinero();
    } catch (error) { toast(error.message, true); form.classList.remove('loading-state'); }
  };
}
function newBillingVoidDialog({ id, code, origin, issuedOn }) {
  // El día de su corte el generador la vuelve a emitir con el plan vigente: se avisa antes, para corregir primero el plan.
  const vuelveASalir = origin === 'auto' && issuedOn === dateKey(new Date());
  const box = document.createElement('div');
  box.innerHTML = `<form id="new-billing-void-form"><p class="eyebrow">FACTURAS (NUEVO)</p><h2>Anular ${escapeHtml(code)}</h2><p class="section-note">La factura queda en el historial con su número y el motivo; no se borra. Si tiene cobros aplicados, hay que revertirlos antes.</p>${vuelveASalir ? '<p class="form-summary"><b>Es la factura automática de hoy.</b> Si la anulas, en unos minutos sale otra con el plan de facturación vigente. Si el monto está mal, corrige primero el plan en el expediente.</p>' : ''}<label>Motivo<input name="reason" required minlength="3" maxlength="300" placeholder="Ej.: capturada con el monto equivocado" /></label><button class="primary wide-button">Anular factura</button></form>`;
  openModal(box);
  box.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    try { await api(`/api/billing/invoices/${id}/void`, { method: 'POST', body: { reason: new FormData(event.target).get('reason') } }); modal.close(); toast(`Factura ${code} anulada`); refrescarDinero(); } catch (error) { toast(error.message, true); }
  };
}
// Clases a crédito marcadas cuando su ciclo ya había pasado: se abre la factura de siempre, ya llena, para revisarla antes de crearla.
async function resolverClasesTarde(late, classes, invoiceId) {
  await api('/api/billing/credit-late/resolve', { method: 'POST', body: { payerClientId: late.payerId, beneficiaryClientId: late.beneficiaryId, cycleStart: late.cycleStart, classes, invoiceId } });
  await refrescarAvisos();
}
async function refrescarAvisos() { data.notifications = await api('/api/notifications'); renderDashboard(); }
function facturarClasesTarde(late) {
  const ciclo = `${fechaCorta(late.cycleStart)} → ${fechaCorta(late.cycleEnd)}`; const sinFactura = late.reason === 'sin_factura';
  newBillingInvoiceDialog({
    payerClientId: late.payerId, kind: sinFactura ? 'credito' : 'clase_suelta', ...(sinFactura ? { cycleStart: late.cycleStart, cycleEnd: late.cycleEnd } : {}),
    line: { beneficiaryClientId: late.beneficiaryId, description: sinFactura ? 'Sesiones a crédito' : `Sesiones a crédito del ciclo ${ciclo}`, quantity: late.classes, unitAmount: late.unitAmount },
    onCreated: async (result, lines) => {
      if (sinFactura) { data.notifications = await api('/api/notifications'); pintarContadorAvisos(); return; }
      const cobradas = Math.min(late.classes, Math.floor(lines.filter(line => line.beneficiaryClientId === late.beneficiaryId).reduce((sum, line) => sum + line.quantity, 0)));
      if (cobradas > 0) await resolverClasesTarde(late, cobradas, result.id);
    }
  });
}
function newBillingInvoiceDialog(inicial = null) {
  const clientsSorted = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const options = (selected = '') => clientsSorted.map(client => `<option value="${client.id}"${client.id === selected ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('');
  const today = dateKey(new Date());
  const box = document.createElement('div');
  box.innerHTML = `<form id="new-billing-form"><p class="eyebrow">FACTURAS (NUEVO)</p><h2>Nueva factura</h2>
    <label>Pagador<select name="payerClientId" required><option value="">Elige al pagador</option>${options()}</select><small>Quien paga. En una familia es uno solo; sus beneficiarios van como líneas.</small></label>
    <label>Tipo<select name="kind">${Object.entries(newBillingKinds).map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select></label>
    <label>Inicio del ciclo<input name="cycleStart" type="date" value="${today}" required /></label>
    <label>Fin del ciclo<input name="cycleEnd" type="date" /><small>Vacío: el siguiente corte del pagador (o el mismo día en clases sueltas y manuales).</small></label>
    <label class="new-billing-package" hidden>Días del ciclo<input name="cycleDays" type="number" min="1" max="366" placeholder="Ej.: 35" /></label>
    <label>Fecha de emisión<input name="issuedOn" type="date" value="${today}" required /></label>
    <label>Vencimiento<input name="dueOn" type="date" /><small>Vacío: el mismo día de la emisión.</small></label>
    <p class="eyebrow" style="margin-top:14px">LÍNEAS POR BENEFICIARIO</p><div id="new-billing-lines"></div>
    <button type="button" class="secondary" id="new-billing-add-line">+ Agregar persona</button>
    <label>Notas<textarea name="notes" rows="2" maxlength="500"></textarea></label>
    <p class="form-summary" id="new-billing-total">Total: ${money.format(0)}</p>
    <button class="primary wide-button">Crear factura</button></form>`;
  openModal(box);
  const form = box.querySelector('form'); const linesBox = box.querySelector('#new-billing-lines');
  const recalc = () => {
    let total = 0;
    linesBox.querySelectorAll('.new-billing-line').forEach(row => { total += Math.round((Number(row.querySelector('[name=quantity]').value || 0) * Number(row.querySelector('[name=unitAmount]').value || 0)) * 100); });
    box.querySelector('#new-billing-total').textContent = `Total: ${money.format(total / 100)}`;
  };
  const addLine = () => {
    const row = document.createElement('div'); row.className = 'new-billing-line';
    row.innerHTML = `<select name="beneficiaryClientId" required><option value="">Beneficiario</option>${options()}</select><input name="description" placeholder="Concepto (ej.: Paquete 12 sesiones)" maxlength="200" /><label class="new-billing-field">Cantidad<input name="quantity" type="number" min="0.01" step="0.01" value="1" aria-label="Cantidad" /><small>Casi siempre 1</small></label><label class="new-billing-field">Importe por unidad (USD)<input name="unitAmount" type="number" step="0.01" placeholder="Ej.: 420" required aria-label="Importe" /><small>Lo que cuesta, ej. 420</small></label><label class="new-billing-field">Clases de referencia<input name="sessionsReference" type="number" min="1" placeholder="Opcional" aria-label="Clases de referencia" /><small>Solo informativo</small></label><button type="button" class="secondary">Quitar persona</button>`;
    row.querySelector('button').onclick = () => { if (linesBox.children.length > 1) { row.remove(); recalc(); } };
    row.addEventListener('input', recalc); linesBox.appendChild(row);
  };
  addLine();
  box.querySelector('#new-billing-add-line').onclick = addLine;
  const kind = form.elements.kind; const packageField = form.querySelector('.new-billing-package');
  kind.onchange = () => { packageField.hidden = kind.value !== 'paquete'; };
  if (inicial) {
    for (const campo of ['payerClientId', 'kind', 'cycleStart', 'cycleEnd']) if (inicial[campo]) form.elements[campo].value = inicial[campo];
    for (const [campo, valor] of Object.entries(inicial.line)) linesBox.querySelector(`[name=${campo}]`).value = valor;
    recalc();
  }
  form.elements.payerClientId.onchange = event => { const first = linesBox.querySelector('[name=beneficiaryClientId]'); if (first && !first.value) first.value = event.target.value; };
  form.onsubmit = async event => {
    event.preventDefault();
    const values = new FormData(form);
    const lines = [...linesBox.querySelectorAll('.new-billing-line')].map(row => {
      const item = { beneficiaryClientId: row.querySelector('[name=beneficiaryClientId]').value, quantity: Number(row.querySelector('[name=quantity]').value || 1), unitAmount: Number(row.querySelector('[name=unitAmount]').value) };
      const description = row.querySelector('[name=description]').value.trim(); if (description) item.description = description;
      const sessions = row.querySelector('[name=sessionsReference]').value; if (sessions) item.sessionsReference = Number(sessions);
      return item;
    });
    const body = { payerClientId: values.get('payerClientId'), kind: values.get('kind'), cycleStart: values.get('cycleStart'), issuedOn: values.get('issuedOn'), lines };
    if (values.get('cycleEnd')) body.cycleEnd = values.get('cycleEnd');
    if (values.get('dueOn')) body.dueOn = values.get('dueOn');
    if (values.get('cycleDays')) body.cycleDays = Number(values.get('cycleDays'));
    if (values.get('notes').trim()) body.notes = values.get('notes').trim();
    // Mismo patrón que el alta de cliente: si el periodo ya está facturado para alguien, se pregunta antes de crear otra.
    const crear = confirmDuplicate => api('/api/billing/invoices', { method: 'POST', body: confirmDuplicate ? { ...body, confirmDuplicate: true } : body });
    try {
      form.classList.add('loading-state');
      let result;
      try { result = await crear(false); }
      catch (error) {
        if (error.code !== 'duplicate_cycle') throw error;
        const choques = (error.conflicts || []).map(item => `${item.code} · ${item.beneficiaryName} · ${newBillingKinds[item.kind] || item.kind} · ${fechaCorta(item.cycleStart)} → ${fechaCorta(item.cycleEnd)} · ${newBillingStatusLabels[item.status] || item.status} · ${money.format(item.total)}`).join('\n');
        if (!window.confirm(`Este periodo ya está facturado:\n\n${choques}\n\nSi lo que quieres es registrar el pago, aplícalo a esa factura en Cobros.\n\n¿Crear otra factura de todos modos?`)) { form.classList.remove('loading-state'); return; }
        result = await crear(true);
      }
      modal.close(); toast(`Factura ${result.code} creada`); refrescarDinero();
      // La factura ya existe: un fallo aquí no puede dejar el formulario como si no se hubiera creado.
      if (inicial?.onCreated) await inicial.onCreated(result, lines).catch(() => toast(`Factura ${result.code} creada, pero el aviso sigue en la campanita: no la crees otra vez.`, true));
    }
    catch (error) { toast(error.message, true); form.classList.remove('loading-state'); }
  };
}
// ── Cobros del módulo nuevo (1B-3) ───────────────────────────────────────────
// COBRO = dinero recibido (no es una factura). Se aplica a una o varias facturas del
// mismo pagador; lo que no se aplica queda como saldo a favor. Un cobro no se edita ni se
// borra: una aplicación equivocada se REVIERTE y un cobro mal registrado se ANULA, ambos
// con motivo.
const newBillingMethods = ['Efectivo', 'Yappy', 'Transferencia bancaria', 'Tarjeta', 'Otro'];
const newBillingPaymentStatus = { sin_aplicar: 'Sin aplicar', parcial: 'Aplicado en parte', aplicado: 'Aplicado', anulado: 'Anulado' };
const newBillingPaymentFilters = { status: 'all', payerId: '' };
const centsOf = value => Math.round(Number(value || 0) * 100);

// Lista las facturas abiertas del pagador con un campo de importe por factura. Reparte
// `getAvailable()` empezando por la más antigua; el usuario puede cambiar cualquier importe.
async function newBillingAllocator(container, payerId, getAvailable, firstInvoiceId = '') {
  container.innerHTML = '<p class="empty">Cargando facturas abiertas…</p>';
  let open = [];
  try { open = (await api(`/api/billing/invoices?status=abierta&payerId=${payerId}`)).invoices.slice().sort((a, b) => (b.id === firstInvoiceId) - (a.id === firstInvoiceId) || a.cycleStart.localeCompare(b.cycleStart) || a.number - b.number); }
  // null = no se sabe qué debe: quien llama no deja registrar ni aplicar hasta que la consulta salga bien.
  catch { container.innerHTML = '<p class="empty">No se pudieron cargar las facturas abiertas.</p><button type="button" class="secondary" data-alloc-retry>Reintentar</button>'; return null; }
  if (!open.length) { container.innerHTML = '<p class="empty">Este pagador no tiene facturas abiertas: el cobro quedará como saldo a favor.</p>'; return { open, items: () => [], suggest: () => {} }; }
  container.innerHTML = `<div class="new-billing-allocs">${open.map(invoice => `<div class="new-billing-alloc" data-invoice="${invoice.id}">
      <div><b>${escapeHtml(invoice.code)}</b><small>${fechaCorta(invoice.cycleStart)} → ${fechaCorta(invoice.cycleEnd)} · saldo ${money.format(invoice.balance)}</small></div>
      <input type="number" min="0" max="${invoice.balance}" step="0.01" value="0" aria-label="Importe para ${escapeHtml(invoice.code)}" data-balance="${invoice.balance}" /></div>`).join('')}
    <p class="form-summary" data-alloc-summary></p></div>`;
  const inputs = [...container.querySelectorAll('input')];
  const summary = container.querySelector('[data-alloc-summary]');
  const refresh = () => {
    const used = inputs.reduce((sum, input) => sum + centsOf(input.value), 0);
    const left = centsOf(getAvailable()) - used;
    summary.textContent = `Aplicado ${money.format(used / 100)} · ${left >= 0 ? `queda como saldo a favor ${money.format(left / 100)}` : `excede lo disponible por ${money.format(-left / 100)}`}`;
    summary.classList.toggle('error', left < 0);
  };
  const suggest = () => {
    let left = centsOf(getAvailable());
    inputs.forEach(input => { const take = Math.max(0, Math.min(left, centsOf(input.dataset.balance))); input.value = take ? (take / 100).toFixed(2) : '0'; left -= take; });
    refresh();
  };
  inputs.forEach(input => input.addEventListener('input', refresh));
  suggest();
  return {
    open, suggest,
    items: () => inputs.map(input => ({ invoiceId: input.closest('[data-invoice]').dataset.invoice, amount: Number(input.value) })).filter(item => item.amount > 0)
  };
}

async function newBillingPayments() {
  const root = document.getElementById('cobros-nuevo-mount');
  if (!root) return;
  const payerOptions = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).map(client => `<option value="${client.id}"${client.id === newBillingPaymentFilters.payerId ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('');
  root.innerHTML = `<article class="card"><div class="card-head"><div><h3>Cobros</h3><p id="new-payment-summary">Cargando…</p></div></div>
    <p class="section-note">Cobro = dinero recibido. Se aplica a las facturas del mismo pagador; lo que no se aplica queda como saldo a favor. Un cobro no se edita: se revierte la aplicación o se anula el cobro, con motivo.</p>
    <div class="subpanel-toolbar"><button class="primary" type="button" id="new-payment-create">+ Registrar cobro</button></div>
    <div class="billing-period-bar"><label>Estado<select id="new-payment-status">${[['all', 'Todos'], ['available', 'Con saldo a favor'], ['voided', 'Anulados']].map(([value, text]) => `<option value="${value}"${value === newBillingPaymentFilters.status ? ' selected' : ''}>${text}</option>`).join('')}</select></label>
      <label>Pagador<select id="new-payment-payer"><option value="">Todos</option>${payerOptions}</select></label></div>
    <div id="new-payment-list"><p class="empty">Cargando cobros…</p></div></article>`;
  document.getElementById('new-payment-create').onclick = () => newBillingPaymentDialog();
  document.getElementById('new-payment-status').onchange = event => { newBillingPaymentFilters.status = event.target.value; newBillingPayments(); };
  document.getElementById('new-payment-payer').onchange = event => { newBillingPaymentFilters.payerId = event.target.value; newBillingPayments(); };
  const list = document.getElementById('new-payment-list');
  try {
    const query = new URLSearchParams({ status: newBillingPaymentFilters.status });
    if (newBillingPaymentFilters.payerId) query.set('payerId', newBillingPaymentFilters.payerId);
    const result = await api(`/api/billing/payments?${query}`);
    document.getElementById('new-payment-summary').textContent = `${result.summary.count} cobros · Recibido ${money.format(result.summary.total)} · Aplicado ${money.format(result.summary.applied)} · Saldo a favor ${money.format(result.summary.available)}`;
    if (!result.payments.length) { list.innerHTML = '<p class="empty">No hay cobros con este filtro.</p>'; return; }
    list.innerHTML = `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Fecha</th><th>Pagador</th><th>Monto</th><th>Método</th><th>Referencia</th><th>Aplicado</th><th>Disponible</th><th>Estado</th><th></th></tr></thead><tbody>${result.payments.map(payment => `<tr>
      <td data-label="Fecha">${fechaCorta(payment.paidOn)}</td>
      <td data-label="Pagador">${escapeHtml(payment.payerName)}</td>
      <td data-label="Monto">${money.format(payment.amount)}</td>
      <td data-label="Método">${escapeHtml(payment.method)}</td>
      <td data-label="Referencia">${escapeHtml(payment.reference || '—')}</td>
      <td data-label="Aplicado">${money.format(payment.applied)}</td>
      <td data-label="Disponible">${money.format(payment.available)}</td>
      <td data-label="Estado">${escapeHtml(newBillingPaymentStatus[payment.status] || payment.status)}${payment.voidReason ? `<br><small>${escapeHtml(payment.voidReason)}</small>` : ''}</td>
      <td data-label=""><button class="secondary" type="button" data-new-payment-open="${payment.id}">${payment.status === 'anulado' ? 'Ver' : 'Aplicar / ver'}</button></td></tr>`).join('')}</tbody></table></div>`;
    list.querySelectorAll('[data-new-payment-open]').forEach(button => button.onclick = () => newBillingPaymentDetail(button.dataset.newPaymentOpen));
  } catch (error) { list.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; }
}

function newBillingPaymentDialog(preset = {}) {
  const clientsSorted = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const box = document.createElement('div');
  box.innerHTML = `<form id="new-payment-form"><p class="eyebrow">COBROS (NUEVO)</p><h2>Registrar cobro</h2>
    <label>Pagador<select name="payerClientId" required><option value="">Elige al pagador</option>${clientsSorted.map(client => `<option value="${client.id}">${escapeHtml(client.name)}</option>`).join('')}</select><small>Quien entregó el dinero. En una familia es quien paga por todos.</small></label>
    <label>Fecha del cobro<input name="paidOn" type="date" value="${dateKey(new Date())}" required /></label>
    <label>Monto recibido (USD)<input name="amount" type="number" min="0.01" step="0.01" required /></label>
    <label>Método<select name="method">${newBillingMethods.map(method => `<option>${method}</option>`).join('')}</select></label>
    <label>Referencia<input name="reference" maxlength="160" placeholder="Opcional: número de transferencia, Yappy…" /></label>
    <label>Notas<textarea name="notes" rows="2" maxlength="500"></textarea></label>
    <p class="eyebrow" style="margin-top:14px">APLICAR A FACTURAS ABIERTAS</p><div id="new-payment-allocator"><p class="empty">Elige primero al pagador.</p></div>
    <button class="primary wide-button">Registrar cobro</button></form>`;
  openModal(box);
  const form = box.querySelector('form'); const allocatorBox = box.querySelector('#new-payment-allocator');
  const boton = form.querySelector('.wide-button');
  // El mismo identificador en cada reintento de este formulario: si la respuesta se pierde, volver a enviar no crea otro cobro.
  const operationId = crypto.randomUUID?.();
  let allocator = null;
  const loadAllocator = async () => {
    const payerId = form.elements.payerClientId.value;
    // Cada carga pinta en su propio hueco: la respuesta de un pagador anterior llega a uno que ya no está en pantalla.
    const hueco = document.createElement('div'); allocatorBox.replaceChildren(hueco); allocator = null; boton.disabled = true;
    if (!payerId) { hueco.innerHTML = '<p class="empty">Elige primero al pagador.</p>'; boton.disabled = false; return; }
    const cargado = await newBillingAllocator(hueco, payerId, () => form.elements.amount.value, preset.invoiceId);
    if (!hueco.isConnected) return;
    if (!cargado) { hueco.querySelector('[data-alloc-retry]').onclick = loadAllocator; return; }
    allocator = cargado; boton.disabled = false;
  };
  form.elements.payerClientId.onchange = loadAllocator;
  if (preset.payerId) { form.elements.payerClientId.value = preset.payerId; if (preset.amount) form.elements.amount.value = Number(preset.amount).toFixed(2); loadAllocator(); }
  form.elements.amount.addEventListener('input', () => allocator?.suggest());
  form.onsubmit = async event => {
    event.preventDefault();
    if (boton.disabled || !allocator) return;
    const values = new FormData(form);
    const body = { operationId, payerClientId: values.get('payerClientId'), paidOn: values.get('paidOn'), amount: Number(values.get('amount')), method: values.get('method') };
    if (values.get('reference').trim()) body.reference = values.get('reference').trim();
    if (values.get('notes').trim()) body.notes = values.get('notes').trim();
    const applications = allocator.items(); if (applications.length) body.applications = applications;
    const olvidada = preset.invoiceId && body.payerClientId === preset.payerId && !applications.some(item => item.invoiceId === preset.invoiceId);
    boton.disabled = true;
    try {
      if ((olvidada || (!applications.length && allocator.open.length)) && !await preguntar({ etiqueta: 'COBRO SIN APLICAR', titulo: applications.length ? '¿Registrar sin aplicarlo a esta factura?' : '¿Dejar todo como saldo a favor?',
        texto: olvidada && !allocator.open.some(item => item.id === preset.invoiceId) ? 'La factura desde la que abriste este cobro ya no tiene saldo: puede que ya esté pagada. Revísala antes de registrar otro cobro.' : 'La factura seguirá pendiente de pago.',
        si: 'Registrar así', no: 'Volver y revisar' })) return;
      form.classList.add('loading-state');
      const result = await api('/api/billing/payments', { method: 'POST', body });
      modal.close(); toast(`Cobro registrado${result.available > 0 ? ` · saldo a favor ${money.format(result.available)}` : ''}`); refrescarDinero(newBillingPayments);
    } catch (error) {
      // Sin código de estado no hubo respuesta: el cobro pudo guardarse o no.
      toast(error.status || !operationId ? error.message : 'Se cortó la conexión. Toca «Registrar cobro» otra vez: si ya se había guardado, no se duplicará.', true);
    } finally { form.classList.remove('loading-state'); boton.disabled = false; }
  };
}

async function newBillingPaymentDetail(id) {
  let payment;
  try { payment = await api(`/api/billing/payments/${id}`); } catch (error) { return toast(error.message, true); }
  const box = document.createElement('div');
  const active = payment.applications.filter(item => !item.reversedAt);
  box.innerHTML = `<div><p class="eyebrow">COBROS (NUEVO)</p><h2>${money.format(payment.amount)} · ${escapeHtml(payment.payerName)}</h2>
    <p class="form-summary">${fechaCorta(payment.paidOn)} · ${escapeHtml(payment.method)}${payment.reference ? ` · ${escapeHtml(payment.reference)}` : ''}<br>${escapeHtml(newBillingPaymentStatus[payment.status] || payment.status)} · aplicado ${money.format(payment.applied)} · disponible ${money.format(payment.available)}${payment.voidReason ? `<br>Anulado: ${escapeHtml(payment.voidReason)}` : ''}</p>
    <p class="eyebrow" style="margin-top:14px">APLICACIONES</p>
    ${payment.applications.length ? `<div class="new-billing-allocs">${payment.applications.map(item => `<div class="new-billing-alloc"><div><b>${escapeHtml(item.invoiceCode)}</b><small>${money.format(item.amount)} · ${fechaCorta(item.appliedOn)}${item.reversedAt ? ` · revertida: ${escapeHtml(item.reversalReason || '')}` : ''}</small></div>${item.reversedAt ? '<span></span>' : `<button type="button" class="secondary" data-reverse="${item.id}" data-code="${escapeHtml(item.invoiceCode)}">Revertir</button>`}</div>`).join('')}</div>` : '<p class="empty">Todavía no se aplicó a ninguna factura.</p>'}
    ${payment.status !== 'anulado' && payment.available > 0 ? `<p class="eyebrow" style="margin-top:14px">APLICAR EL SALDO A FAVOR (${money.format(payment.available)})</p><div id="new-payment-detail-alloc"></div><button class="primary wide-button" type="button" id="new-payment-apply">Aplicar</button>` : ''}
    ${payment.status !== 'anulado' && !active.length ? '<button class="secondary wide-button" type="button" id="new-payment-void" style="margin-top:12px">Anular este cobro</button>' : ''}</div>`;
  openModal(box);
  const refreshAll = () => { modal.close(); refrescarDinero(newBillingPayments); };
  box.querySelectorAll('[data-reverse]').forEach(button => button.onclick = () => newBillingReasonDialog(`Revertir la aplicación a ${button.dataset.code}`, 'Revertir aplicación', async reason => {
    await api(`/api/billing/payment-applications/${button.dataset.reverse}/reverse`, { method: 'POST', body: { reason } }); toast('Aplicación revertida'); refreshAll();
  }));
  const voidButton = box.querySelector('#new-payment-void');
  if (voidButton) voidButton.onclick = () => newBillingReasonDialog('Anular el cobro', 'Anular cobro', async reason => {
    await api(`/api/billing/payments/${id}/void`, { method: 'POST', body: { reason } }); toast('Cobro anulado'); refreshAll();
  });
  const allocBox = box.querySelector('#new-payment-detail-alloc');
  if (allocBox) {
    const aplicar = box.querySelector('#new-payment-apply');
    const cargar = async () => {
      aplicar.disabled = true;
      const allocator = await newBillingAllocator(allocBox, payment.payerClientId, () => payment.available);
      if (!allocator) { allocBox.querySelector('[data-alloc-retry]').onclick = cargar; return; }
      aplicar.disabled = false;
      aplicar.onclick = async () => {
        const applications = allocator.items();
        if (!applications.length) return toast('Indica el importe de al menos una factura', true);
        aplicar.disabled = true;
        try { await api(`/api/billing/payments/${id}/applications`, { method: 'POST', body: { applications } }); toast('Cobro aplicado'); refreshAll(); }
        // Sin respuesta no se sabe si se aplicó: se cierra y se vuelve a mostrar lo que quedó guardado.
        catch (error) { toast(error.status ? error.message : 'Se cortó la conexión. Abre el cobro otra vez para ver si quedó aplicado.', true); aplicar.disabled = false; if (!error.status) refreshAll(); }
      };
    };
    await cargar();
  }
}

function newBillingReasonDialog(title, action, onSubmit) {
  const box = document.createElement('div');
  box.innerHTML = `<form id="new-billing-reason-form"><p class="eyebrow">COBROS (NUEVO)</p><h2>${escapeHtml(title)}</h2><p class="section-note">Queda en el historial con su motivo; nada se borra.</p><label>Motivo<input name="reason" required minlength="3" maxlength="300" placeholder="Ej.: se aplicó a la factura equivocada" /></label><button class="primary wide-button">${escapeHtml(action)}</button></form>`;
  openModal(box);
  box.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    try { await onSubmit(new FormData(event.target).get('reason')); } catch (error) { toast(error.message, true); }
  };
}
// ── Próximas facturas (1B-6) ─────────────────────────────────────────────────
// Lo que el generador emitirá en los próximos 35 días y las alertas que impedirían emitir bien (cliente con cobro sin plan, pagador sin factura
// de referencia, línea que se perdería de una factura, ciclo atrasado). Es la pantalla de vigilancia de todos los días; el corte y la carga inicial ya se hicieron.
const newCutoverKinds = { monthly: 'Mensualidad', credit: 'A crédito', package: 'Paquete', mensual: 'Mensualidad', credito: 'A crédito', paquete: 'Paquete' };
const newCutoverPlanStatus = { emitir: 'Se emite hoy', programada: 'Programada', omitida: 'Omitida (se crea a mano)', sin_cargo: 'Sin cargo', sin_referencia: 'Sin factura previa' };
const newUpcomingAlertKeys = ['plans', 'reference', 'dropped-lines', 'omitted', 'late-credit'];
function newCutoverItemText(item) {
  return Object.entries(item).map(([key, value]) => {
    if (typeof value === 'number') return /price|amount/i.test(key) ? money.format(value) : String(value);
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return fechaCorta(value);
    return newCutoverKinds[value] || String(value ?? '');
  }).filter(Boolean).join(' · ');
}

async function newBillingUpcoming() {
  const root = document.getElementById('proximas-mount');
  if (!root) return;
  root.innerHTML = '<article class="card"><p class="empty">Cargando…</p></article>';
  try {
    const [readiness, plan] = await Promise.all([api('/api/billing/cutover/readiness'), api('/api/billing/generation/plan?horizon=35')]);
    const engine = readiness.engine;
    const alerts = readiness.checks.filter(check => newUpcomingAlertKeys.includes(check.key) && check.status !== 'ok');
    const toIssue = plan.plan.filter(item => item.status === 'emitir').length;
    const scheduled = plan.plan.filter(item => item.status === 'programada').length;
    root.innerHTML = `<article class="card"><div class="card-head"><div><h3>Próximas facturas</h3><p>${toIssue} se emiten hoy · ${scheduled} programadas en los próximos ${plan.horizon} días · ${fechaCorta(readiness.today)}</p></div></div>
      ${engine.state === 'new' ? '' : `<p class="form-summary error"><b>Atención:</b> el generador nuevo no está activo (estado ${escapeHtml(engine.state)}). Lo que ves es solo una vista previa.</p>`}
      ${(() => { const enPausa = data.clients.filter(client => client.statusRaw === 'paused'); return enPausa.length ? `<p class="eyebrow">EN PAUSA</p><div class="new-billing-allocs">${enPausa.map(client => `<div class="new-billing-alloc" style="grid-template-columns:1fr"><div><b>${estadoPausaChip('En pausa')} ${escapeHtml(client.name)}</b><small>Sin facturación mientras dure la pausa. ${TEXTO_CLASES_FUERA_DE_CICLO} (A crédito: se factura lo ya dado al cerrar el ciclo.)</small></div></div>`).join('')}</div>` : ''; })()}
      <p class="eyebrow">ALERTAS</p>
      ${alerts.length ? `<div class="new-billing-allocs">${alerts.map(check => `<div class="new-billing-alloc" style="grid-template-columns:1fr"><div><b>${check.status === 'warn' ? '!' : '✗'} ${escapeHtml(check.label)}</b><small>${escapeHtml(check.detail)}</small>${check.items?.length ? `<small>${check.items.slice(0, 12).map(item => escapeHtml(newCutoverItemText(item))).join('<br>')}${check.items.length > 12 ? `<br>… y ${check.items.length - 12} más` : ''}</small>` : ''}</div></div>`).join('')}</div>` : '<p class="form-summary">✓ Todo en orden: cada cliente con cobro tiene su plan, cada pagador su factura de referencia y no hay ciclos atrasados.</p>'}
      <p class="eyebrow" style="margin-top:14px">LO QUE EMITIRÁ EL GENERADOR (PRÓXIMOS ${plan.horizon} DÍAS)</p>
      ${plan.plan.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr><th>Emisión</th><th>Pagador</th><th>Modalidad</th><th>Ciclo</th><th>Líneas</th><th>Total</th><th>Estado</th></tr></thead><tbody>${plan.plan.map(item => `<tr><td data-label="Emisión">${item.status === 'sin_referencia' ? '—' : fechaCorta(item.kind === 'credito' ? item.cycleEnd : item.cycleStart)}</td><td data-label="Pagador">${escapeHtml(item.payerName)}</td><td data-label="Modalidad">${escapeHtml(newCutoverKinds[item.kind] || item.kind)}</td><td data-label="Ciclo">${item.status === 'sin_referencia' ? '—' : `${fechaCorta(item.cycleStart)} → ${fechaCorta(item.cycleEnd)}`}</td><td data-label="Líneas">${item.lines.map(line => `${escapeHtml(line.beneficiaryName)}: ${money.format(line.amount)}${line.reservationId ? `<br><small>${escapeHtml(line.description)}</small>` : ''}`).join('<br>') || '—'}</td><td data-label="Total">${money.format(item.total)}</td><td data-label="Estado">${escapeHtml(newCutoverPlanStatus[item.status] || item.status)}${item.reason ? `<br><small>${escapeHtml(item.reason)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No hay nada programado en este período.</p>'}
      <p class="section-note">El generador corre solo, cada 15 minutos, y emite las facturas <b>únicamente el mismo día del corte</b>. Si alguna no salió ese día, queda como "Omitida (se crea a mano)" y se crea en Facturas. Las a crédito (Julio) se emiten el último día del mes, <b>desde las 21:00</b>, con las clases que Eileen ya marcó en Asistencia: hay que marcar las del día antes de esa hora.</p>
      <div class="subpanel-toolbar"><button class="secondary" type="button" id="new-upcoming-run"${engine.newWrites ? '' : ' disabled'}>Generar ahora lo que toca hoy</button></div></article>`;
    const run = document.getElementById('new-upcoming-run');
    if (run && engine.newWrites) run.onclick = async () => {
      run.disabled = true;
      try { const result = await api('/api/billing/generation/run', { method: 'POST', body: {} }); toast(`${result.created.length} factura(s) generada(s)`); refrescarDinero(newBillingUpcoming); } catch (error) { toast(error.message, true); run.disabled = false; }
    };
  } catch (error) { root.innerHTML = `<article class="card"><p class="empty">${escapeHtml(error.message)}</p></article>`; }
}
function addDaysIso(iso, days) { const base = new Date(`${iso}T12:00:00Z`); base.setUTCDate(base.getUTCDate() + days); return base.toISOString().slice(0, 10); }

// dd-mm-aaaa y hora de 12 h (a. m./p. m.) en horario de Panamá, sin depender del idioma del navegador.
function fechaHoraPanama(value, withTime = true) {
  const date = new Date(value); if (Number.isNaN(date.getTime())) return '';
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date).split('-');
  if (!withTime) return `${d}-${m}-${y}`;
  const hora = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit', hour12: true }).format(date).replace('AM', 'a. m.').replace('PM', 'p. m.');
  return `${d}-${m}-${y} ${hora}`;
}
function horaPanama(value) {
  const date = new Date(value); if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Panama', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

// ── Reportes del módulo nuevo (1B-5) ─────────────────────────────────────────
// Estado de cuenta por pagador, cuentas por cobrar con antigüedad, cobrado por mes y método, morosidad con los beneficiarios
// afectados, pagos sin aplicar y la bitácora. Todo sale de las tablas nuevas; los CSV y el PDF se descargan con la sesión.
const newReportState = { report: 'receivables', payerId: '', from: '', to: '', year: '', asOf: '', month: '', categoryId: '' };
const newReportOptions = [['receivables', 'Cuentas por cobrar'], ['statement', 'Estado de cuenta por pagador'], ['collections', 'Cobrado por mes y método'], ['delinquency', 'Morosidad'], ['unapplied', 'Pagos sin aplicar'], ['monthly', 'Informe mensual'], ['audit', 'Bitácora de cambios']];
const newAgingLabels = { al_dia: 'Al día', '1-7': '1 a 7 días', '8-30': '8 a 30 días', '31+': 'Más de 30 días' };

async function newBillingDownload(path, filename) {
  try {
    downloadBlob(await protectedBlob(path, 'No se pudo generar el archivo'), filename);
  } catch (error) { toast(error.message, true); }
}

async function newBillingReports() {
  const root = document.getElementById('reportes-nuevo-mount');
  if (!root) return;
  const hoy = dateKey(new Date());
  if (!newReportState.to) { newReportState.to = hoy; newReportState.from = dateKey(new Date(Date.now() - 180 * 86_400_000)); newReportState.year = hoy.slice(0, 4); newReportState.asOf = hoy; }
  if (!newReportState.month) newReportState.month = hoy.slice(0, 7);
  const payers = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
  if (!newReportState.payerId && payers[0]) newReportState.payerId = payers[0].id;
  root.innerHTML = `<article class="card"><div class="card-head"><div><h3>Reportes</h3><p id="new-report-summary">Cargando…</p></div></div>
    <p class="section-note">Salen solo de las facturas y cobros del módulo nuevo. Los importes están en USD y las fechas en dd-mm-aaaa.</p>
    <div class="billing-period-bar"><label>Reporte<select id="new-report-kind">${newReportOptions.map(([value, text]) => `<option value="${value}"${value === newReportState.report ? ' selected' : ''}>${text}</option>`).join('')}</select></label>
      ${newReportState.report === 'statement' ? `<label>Pagador<select id="new-report-payer">${payers.map(client => `<option value="${client.id}"${client.id === newReportState.payerId ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('')}</select></label><label>Desde<input type="date" id="new-report-from" value="${newReportState.from}" /></label><label>Hasta<input type="date" id="new-report-to" value="${newReportState.to}" /></label>` : ''}
      ${newReportState.report === 'receivables' ? `<label>Al día<input type="date" id="new-report-asof" value="${newReportState.asOf}" /></label>` : ''}
      ${newReportState.report === 'collections' ? `<label>Año<input type="number" id="new-report-year" min="2020" max="2100" value="${newReportState.year}" /></label>` : ''}
      ${newReportState.report === 'monthly' ? `<label>Mes<input type="month" id="new-report-month" value="${newReportState.month}" /></label><label>Categoría de gasto<select id="new-report-cat"><option value="">Todas</option></select></label>` : ''}</div>
    <div class="subpanel-toolbar" id="new-report-actions"></div><div id="new-report-body"><p class="empty">Cargando…</p></div></article>`;
  const rerender = () => newBillingReports();
  document.getElementById('new-report-kind').onchange = event => { newReportState.report = event.target.value; rerender(); };
  const bind = (id, key) => { const element = document.getElementById(id); if (element) element.onchange = event => { newReportState[key] = event.target.value; rerender(); }; };
  bind('new-report-payer', 'payerId'); bind('new-report-from', 'from'); bind('new-report-to', 'to'); bind('new-report-asof', 'asOf'); bind('new-report-year', 'year'); bind('new-report-month', 'month'); bind('new-report-cat', 'categoryId');
  const body = document.getElementById('new-report-body'); const summary = document.getElementById('new-report-summary'); const actions = document.getElementById('new-report-actions');
  const button = (text, onClick) => { const element = document.createElement('button'); element.type = 'button'; element.className = 'secondary'; element.textContent = text; element.onclick = onClick; actions.appendChild(element); };
  const table = (head, rows) => rows.length ? `<div class="table-wrap"><table class="stack-mobile"><thead><tr>${head.map(label => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map((cell, index) => `<td data-label="${head[index]}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="empty">No hay datos para este reporte.</p>';
  try {
    if (newReportState.report === 'receivables') {
      const r = await api(`/api/billing/reports/receivables?asOf=${newReportState.asOf}`);
      summary.textContent = `${r.rows.length} facturas con saldo · Total por cobrar ${money.format(r.total)}`;
      button('Descargar CSV', () => newBillingDownload(`/api/billing/reports/receivables?asOf=${newReportState.asOf}&format=csv`, `cuentas-por-cobrar-${newReportState.asOf}.csv`));
      body.innerHTML = `<div class="metrics" style="grid-template-columns:repeat(2,1fr)">${r.buckets.map(bucket => `<article><span>${newAgingLabels[bucket.bucket]}</span><strong>${money.format(bucket.balance)}</strong><small>${bucket.count} factura(s)</small></article>`).join('')}</div>` +
        table(['Pagador', 'Factura', 'Ciclo', 'Vence', 'Total', 'Pagado', 'Saldo', 'Antigüedad'], r.rows.map(row => [escapeHtml(row.payer), escapeHtml(row.code), `${fechaCorta(row.cycleStart)} → ${fechaCorta(row.cycleEnd)}`, fechaCorta(row.dueOn), money.format(row.total), money.format(row.paid), money.format(row.balance), `${newAgingLabels[row.bucket]}${row.daysOverdue ? ` · ${row.daysOverdue} d` : ''}`]));
    } else if (newReportState.report === 'statement') {
      const query = `from=${newReportState.from}&to=${newReportState.to}`;
      const r = await api(`/api/billing/accounts/${newReportState.payerId}/statement?${query}`);
      summary.textContent = `${r.client.full_name} · Facturado ${money.format(r.totals.invoiced)} · Cobrado ${money.format(r.totals.received)} · Saldo ${money.format(r.totals.balance)}`;
      button('Ver PDF', () => previewProtectedPdf(`/api/billing/accounts/${newReportState.payerId}/statement?${query}&format=pdf`, `Estado de cuenta · ${r.client.full_name}`, `estado-de-cuenta-${newReportState.from}-${newReportState.to}.pdf`));
      button('Descargar CSV', () => newBillingDownload(`/api/billing/accounts/${newReportState.payerId}/statement?${query}&format=csv`, `estado-de-cuenta-${newReportState.from}-${newReportState.to}.csv`));
      body.innerHTML = '<p class="eyebrow">FACTURAS</p>' + table(['Fecha', 'Factura', 'Concepto', 'Facturado', 'Pagado', 'Saldo'], r.rows.map(row => [fechaCorta(row.issued_on), escapeHtml(row.invoice_number), escapeHtml(row.concept), money.format(row.amount), money.format(row.paid_amount), money.format(row.balance_amount)])) +
        '<p class="eyebrow" style="margin-top:14px">COBROS</p>' + table(['Fecha', 'Método', 'Referencia', 'Monto', 'Aplicado', 'A favor'], r.payments.map(row => [fechaCorta(row.paid_on), escapeHtml(row.method), escapeHtml(row.reference || '—'), money.format(row.amount), money.format(row.applied), money.format(row.available)]));
    } else if (newReportState.report === 'collections') {
      const r = await api(`/api/billing/reports/collections?year=${newReportState.year}`);
      summary.textContent = `${r.year} · Cobrado ${money.format(r.total)}`;
      button('Descargar CSV', () => newBillingDownload(`/api/billing/reports/collections?year=${newReportState.year}&format=csv`, `cobrado-${newReportState.year}.csv`));
      body.innerHTML = table(['Mes', 'Cobros', 'Total', 'Por método'], r.months.map(row => [escapeHtml(row.month.split('-').reverse().join('-')), String(row.count), money.format(row.total), Object.entries(row.methods).map(([method, total]) => `${escapeHtml(method)}: ${money.format(total)}`).join('<br>')]));
    } else if (newReportState.report === 'delinquency') {
      const r = await api('/api/billing/reports/delinquency');
      summary.textContent = `${r.payers.length} pagador(es) con pago pendiente · ${money.format(r.total)} por cobrar`;
      body.innerHTML = table(['Pagador', 'Pago pendiente', 'Más antigua', 'Facturas', 'Beneficiarios afectados'], r.payers.map(row => [escapeHtml(row.payer), money.format(row.balance), `${row.oldestDays} días`, row.invoices.map(invoice => `${escapeHtml(invoice.code)} (${fechaCorta(invoice.dueOn)})`).join('<br>'), row.beneficiaries.length ? row.beneficiaries.map(escapeHtml).join(', ') : '—']));
    } else if (newReportState.report === 'monthly') {
      const { month: mes, categoryId: cat } = newReportState;
      const sel = document.getElementById('new-report-cat');
      if (sel) api('/api/expense-categories').then(cats => (cats || []).filter(c => !c.archived).forEach(c => sel.add(new Option(c.name, c.id, false, c.id === cat)))).catch(() => {});
      if (!mes) { summary.textContent = ''; body.innerHTML = '<p class="empty">Elige un mes.</p>'; return; }
      const r = await api(`/api/finance/monthly?month=${mes}${cat ? `&categoryId=${cat}` : ''}`);
      summary.textContent = `Ingresos ${money.format(Number(r.resumen.ingresos) || 0)} · Gastos ${money.format(Number(r.resumen.gastos) || 0)} · Margen ${money.format(Number(r.resumen.margen) || 0)}`;
      button('Descargar CSV', () => newBillingDownload(`/api/finance/monthly.csv?month=${mes}${cat ? `&categoryId=${cat}` : ''}`, `informe-${mes}.csv`));
      button('Descargar PDF', () => newBillingDownload(`/api/finance/monthly.pdf?month=${mes}${cat ? `&categoryId=${cat}` : ''}`, `informe-${mes}.pdf`));
      body.innerHTML = renderInforme(r);
    } else if (newReportState.report === 'unapplied') {
      const r = await api('/api/billing/payments?status=available');
      summary.textContent = `${r.payments.length} cobro(s) con saldo a favor · ${money.format(r.summary.available)}`;
      body.innerHTML = table(['Fecha', 'Pagador', 'Monto', 'Método', 'Aplicado', 'A favor'], r.payments.map(row => [fechaCorta(row.paidOn), escapeHtml(row.payerName), money.format(row.amount), escapeHtml(row.method), money.format(row.applied), money.format(row.available)]));
    } else {
      const r = await api('/api/billing/audit?limit=100');
      summary.textContent = `Últimos ${r.entries.length} cambios`;
      body.innerHTML = table(['Fecha y hora', 'Acción', 'Quién', 'Detalle'], r.entries.map(row => [escapeHtml(fechaHoraPanama(row.at)), escapeHtml(row.action), escapeHtml(row.user), `<small style="overflow-wrap:anywhere;word-break:break-word">${escapeHtml(JSON.stringify(row.detail).slice(0, 160))}</small>`]));
    }
  } catch (error) { body.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; summary.textContent = ''; }
}
// Sub-pestañas del área financiera: Cobros / Finanzas / Planes / Gastos.
// Cada dataset en su propia pantalla, para no amontonar todo en una sola página
// —sobre todo en el teléfono—. Finanzas y Gastos se pintan al abrir su pestaña.
function activarSubtab(nombre) {
  document.querySelectorAll('#billing .subtab').forEach(boton => boton.classList.toggle('active', boton.dataset.subtab === nombre));
  document.querySelectorAll('#billing .subpanel').forEach(panel => panel.classList.toggle('active', panel.id === `subpanel-${nombre}`));
  if (nombre === 'facturas-nuevo') newBillingInvoices();
  if (nombre === 'cobros-nuevo') newBillingPayments();
  if (nombre === 'proximas') newBillingUpcoming();
  if (nombre === 'reportes-nuevo') newBillingReports();
  if (nombre === 'archivo') newBillingArchive();
  if (nombre === 'finanzas') financeDashboard();
  if (nombre === 'gastos') expensesManager();
}
document.getElementById('billing-subtabs')?.addEventListener('click', event => {
  const boton = event.target.closest('[data-subtab]');
  if (boton) activarSubtab(boton.dataset.subtab);
});
// Arrastrar, en pantalla grande. Es el mismo gesto que en Google y termina en
// el mismo diálogo que el de tocar: una sola forma de confirmar.
document.addEventListener('dragstart', event => {
  const chip = event.target.closest?.('[data-mover-sesion]');
  if (!chip) return;
  event.dataTransfer.setData('text/plain', chip.dataset.moverSesion);
  event.dataTransfer.effectAllowed = 'move';
  chip.classList.add('moviendo');
});
document.addEventListener('dragend', event => {
  event.target.closest?.('[data-mover-sesion]')?.classList.remove('moviendo');
});
document.addEventListener('dragover', event => {
  const dia = event.target.closest?.('[data-calendar-date]');
  if (!dia) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  dia.classList.add('destino-posible');
});
document.addEventListener('dragleave', event => {
  event.target.closest?.('[data-calendar-date]')?.classList.remove('destino-posible');
});
document.addEventListener('drop', event => {
  const dia = event.target.closest?.('[data-calendar-date]');
  if (!dia) return;
  event.preventDefault();
  dia.classList.remove('destino-posible');
  const sesion = data.sessions.find(item => item.id === event.dataTransfer.getData('text/plain'));
  sesionAMover = null; renderCalendar();
  if (sesion && sesion.date !== dia.dataset.calendarDate) moverSesionA(sesion, dia.dataset.calendarDate);
});
window.addEventListener('popstate', () => { if (currentUser?.role !== 'client') view(viewFromHash()); });
window.addEventListener('hashchange', () => {
  // Un enlace público (rutina o cotización) pegado en una pestaña con la app abierta: se recarga para mostrarlo como lo vería quien lo recibe.
  if (rutinaPublicaDelHash() || cotizacionPublicaDelHash()) { location.reload(); return; }
  if (currentUser?.role !== 'client') view(viewFromHash());
});
document.addEventListener('click', event => {
  const actionButton = event.target.closest('[data-action]');
  const demoClientButton = event.target.closest('[data-demo-client]');
  const invoicePdfButton = event.target.closest('[data-invoice-pdf]');
  const editSessionButton = event.target.closest('[data-edit-session]');
  const calendarModeButton = event.target.closest('[data-calendar-mode]');
  const calendarShiftButton = event.target.closest('[data-calendar-shift]');
  const calendarDateButton = event.target.closest('[data-calendar-date]');
  // Tocar una clase la pone "en la mano"; el siguiente toque en un día la
  // mueve allí. Tiene que salir antes que el manejador del día, o el propio
  // toque que la coge saltaría también al día donde ya estaba.
  const chipSesion = event.target.closest('[data-mover-sesion]');
  if (chipSesion) {
    event.preventDefault(); event.stopPropagation();
    const sesion = data.sessions.find(item => item.id === chipSesion.dataset.moverSesion);
    if (!sesion || sesion.status !== 'scheduled') { toast('Sólo se pueden mover las clases programadas'); return; }
    sesionAMover = sesionAMover === sesion.id ? null : sesion.id;
    renderCalendar();
    return;
  }
  if (event.target.closest('#calendar-mover-cancelar')) { sesionAMover = null; renderCalendar(); return; }
  if (calendarDateButton && sesionAMover) {
    event.preventDefault();
    const sesion = data.sessions.find(item => item.id === sesionAMover);
    const destino = calendarDateButton.dataset.calendarDate;
    sesionAMover = null; renderCalendar();
    if (sesion && sesion.date !== destino) moverSesionA(sesion, destino);
    return;
  }
  if (calendarModeButton) { calendarMode = calendarModeButton.dataset.calendarMode; renderCalendar(); }
  if (calendarShiftButton) {
    const amount = Number(calendarShiftButton.dataset.calendarShift);
    if (calendarMode === 'month') { calendarCursor.setDate(1); calendarCursor.setMonth(calendarCursor.getMonth() + amount); }
    else calendarCursor.setDate(calendarCursor.getDate() + amount * (calendarMode === 'week' ? 7 : 1));
    renderCalendar();
  }
  if (event.target.closest('[data-calendar-today]')) { calendarCursor = new Date(today); calendarCursor.setHours(12, 0, 0, 0); renderCalendar(); }
  // La tira de días de la lista mueve el mismo cursor que el calendario, para
  // que "el día seleccionado" sea una sola cosa y no dos que se contradicen.
  const diaLista = event.target.closest('[data-session-day]');
  if (diaLista) { calendarCursor = new Date(`${diaLista.dataset.sessionDay}T12:00:00`); renderCalendar(); }
  const semanaLista = event.target.closest('[data-session-week]');
  if (semanaLista) {
    calendarCursor.setDate(calendarCursor.getDate() + Number(semanaLista.dataset.sessionWeek) * 7);
    renderCalendar();
  }
  if (calendarDateButton) { calendarCursor = new Date(`${calendarDateButton.dataset.calendarDate}T12:00:00`); calendarMode = 'day'; renderCalendar(); }
  if (actionButton?.dataset.action === 'new-client') newClient();
  if (actionButton?.dataset.action === 'new-session') newSession();
  if (actionButton?.dataset.action === 'new-routine') newRoutine();
  if (actionButton?.dataset.action === 'exercise-catalog') exerciseCatalogManager();
  if (actionButton?.dataset.action === 'daily-log') dailyTrainingLog();
  if (actionButton?.dataset.action === 'recurrences') recurrenceManager();
  if (actionButton?.dataset.action === 'working-hours') workingHoursEditor();
  if (actionButton?.dataset.action === 'cancel-guide') guiaDeCancelaciones();
  if (actionButton?.dataset.action === 'compliance-report') complianceReport();
  if (actionButton?.dataset.action === 'new-plan') planEditor();
  if (actionButton?.dataset.action === 'export-compliance') exportCompliance();
  if (actionButton?.dataset.action === 'demo-filter') { navigate('clients'); const filter = document.getElementById('client-status-filter'); if (filter) filter.value = 'demo'; renderClients(); }
  if (invoicePdfButton) previewProtectedPdf(`/api/invoices/${invoicePdfButton.dataset.invoicePdf}/pdf`, `Comprobante ${invoicePdfButton.dataset.invoiceNumber}`, `comprobante-${invoicePdfButton.dataset.invoiceNumber}.pdf`);
  if (editSessionButton) editSessionSchedule(data.sessions.find(session => session.id === editSessionButton.dataset.editSession));
  if (event.target.dataset.editPlan) planEditor(data.plans.find(plan => plan.id === event.target.dataset.editPlan));
  if (event.target.dataset.client) clientDetail(event.target.dataset.client);
  const huecoButton = event.target.closest?.('[data-hueco-cliente]'); if (huecoButton) { clientDetail(huecoButton.dataset.huecoCliente); return; }
  const contratoButton = event.target.closest?.('[data-contrato-cliente]'); if (contratoButton) { clientDetail(contratoButton.dataset.contratoCliente); document.getElementById('client-contracts')?.scrollIntoView({ block: 'center' }); }
  const composicionButton = event.target.closest?.('[data-composicion]'); if (composicionButton) bodyCompositionView(composicionButton.dataset.composicion);
  if (demoClientButton) clientDetail(demoClientButton.dataset.demoClient);
  if (event.target.dataset.editClient) editClient(data.clients.find(client => client.id === event.target.dataset.editClient));
  if (event.target.dataset.editRoutine) newRoutine(data.routines.find(routine => routine.id === event.target.dataset.editRoutine));
  if (event.target.dataset.duplicateRoutine) newRoutine(data.routines.find(routine => routine.id === event.target.dataset.duplicateRoutine), true);
  if (event.target.dataset.toggleExercises) {
    // "+N más" de la tarjeta de rutina: muestra u oculta el resto de los ejercicios sin abrir el detalle.
    const lista = event.target.closest('.exercise-preview'); const abierta = lista.classList.toggle('expanded');
    event.target.setAttribute('aria-expanded', String(abierta)); event.target.textContent = abierta ? 'Ver menos' : `+${event.target.dataset.toggleExercises} más`;
  }
  if (event.target.dataset.openRoutine) routineDetail(data.routines.find(routine => routine.id === event.target.dataset.openRoutine));
  if (event.target.dataset.deleteRoutine) {
    const rutina = data.routines.find(item => item.id === event.target.dataset.deleteRoutine);
    const enUso = Number(rutina?.deliveryCount || 0) > 0 || Number(rutina?.clients || 0) > 0;
    deleteResource(`/api/routines/${event.target.dataset.deleteRoutine}`, enUso ? 'Esta rutina ya tiene historial. Se archivará y dejará de estar vigente; sus envíos y cumplimientos se conservarán.' : '¿Eliminar esta rutina? Las sesiones ya realizadas conservarán su historial.', enUso ? 'Rutina archivada' : 'Rutina eliminada');
  }
  if (event.target.dataset.inbody) inbodyImport(data.clients.find(client => client.id === event.target.dataset.inbody));
  if (event.target.dataset.completeSession) completeSession(event.target.dataset.completeSession);
  if (event.target.dataset.reactivarSesion) {
    const sesion = data.sessions.find(item => item.id === event.target.dataset.reactivarSesion);
    const reprogramada = sesion?.cancellationKind === 'rescheduled';
    const aviso = reprogramada
      ? `Esta cancelación de ${sesion?.client} está marcada como reprogramada.\n\nReactivarla podría dejar dos clases si ya creaste la de reemplazo. Si no la creaste, primero edita la cancelación a «No, perdió la clase».`
      : `¿Reactivar la clase de ${sesion?.client} del ${sesion?.date} a las ${sesion?.time}?\n\nVuelve a estar programada y se deshace la cancelación: se devuelve la clase al paquete o se retira el crédito pendiente.`;
    if (confirm(aviso)) {
      api(`/api/sessions/${event.target.dataset.reactivarSesion}/reactivate`, { method: 'POST' })
        .then(async () => { await loadData(); renderAll(); toast('Clase reactivada'); })
        .catch(error => toast(error.message, true));
    }
  }
  if (event.target.dataset.purgeSession) {
    const sesion = data.sessions.find(item => item.id === event.target.dataset.purgeSession);
    const cancelada = sesion?.status === 'cancelled';
    const aviso = cancelada
      ? `¿Quitar de la agenda la sesión cancelada de ${sesion?.client} del ${sesion?.date}?\n\nDesaparece del historial y del contador de canceladas. No deja rastro.`
      : `¿Eliminar la sesión de ${sesion?.client} del ${sesion?.date} a las ${sesion?.time}?\n\nDesaparece de la agenda y de Google Calendar. No cuenta como incumplida: úsalo cuando se agendó por error.`;
    if (confirm(aviso)) {
      api(`/api/sessions/${event.target.dataset.purgeSession}/permanent`, { method: 'DELETE' })
        .then(async () => { await loadData(); renderAll(); toast('Sesión quitada de la agenda'); })
        .catch(error => toast(error.message, true));
    }
  }
  if (event.target.dataset.viewInbody) {
    // Sin await: este manejador no es async y usarlo aquí rompe el archivo
    // entero al interpretarse, no sólo esta línea.
    const documentId = event.target.dataset.viewInbody;
    api(`/api/documents?clientId=${encodeURIComponent(event.target.dataset.inbodyClient)}`)
      .then(documentos => {
        const archivo = documentos.find(item => item.id === documentId);
        if (archivo) viewDocument(archivo); else toast('El archivo original ya no está en el expediente', true);
      })
      .catch(error => toast(error.message, true));
  }
  if (event.target.dataset.deleteInbody) moveInbodyToTrash(event.target.dataset.deleteInbody);
  if (event.target.dataset.deleteDocument) deleteResource(`/api/documents/${event.target.dataset.deleteDocument}`, '¿Eliminar este archivo? Si corresponde a un InBody, también se eliminarán sus métricas asociadas.', 'Archivo del expediente eliminado');
  if (event.target.dataset.cancelSession) cancelSessionDialog(data.sessions.find(item => item.id === event.target.dataset.cancelSession));
  if (event.target.dataset.proponerRutina) proponerRutinaDesdeAgenda(data.sessions.find(item => item.id === event.target.dataset.proponerRutina));
  if (event.target.dataset.shareRoutine) {
    const rutina = data.routines.find(item => item.id === event.target.dataset.shareRoutine);
    const clienteRutina = data.clients.find(item => item.id === rutina?.assignedClientIds?.[0]);
    if (rutina && clienteRutina) enviarEnlaceRutina(rutina, clienteRutina, (data.travel || []).filter(item => item.client_id === clienteRutina.id && (!item.ends_on || item.ends_on >= dateKey(today))).sort((x, y) => x.starts_on.localeCompare(y.starts_on))[0] || null);
  }
  if (event.target.dataset.retirarRutina) {
    if (!confirm('¿Retirar la rutina ofrecida? La clase sigue programada y el cliente ya no la verá como pendiente.')) return;
    api(`/api/sessions/${event.target.dataset.retirarRutina}/routine-offer`, { method: 'DELETE' })
      .then(async () => { await loadData(); renderAll(); toast('Rutina retirada'); })
      .catch(error => toast(error.message, true));
  }
  if (event.target.dataset.editCancellation) editCancellationDialog(data.sessions.find(item => item.id === event.target.dataset.editCancellation));
});
document.addEventListener('submit', async event => {
  const form = event.target.closest('[data-session-compliance]'); if (!form) return;
  event.preventDefault();
  const outcome = form.elements.outcome ? form.elements.outcome.value : (form.elements.completed.checked ? 'completed' : 'no_show');
  const completionPercent = outcome === 'completed' ? Number(form.elements.completionPercent.value) : 0;
  const dicho = { scheduled: 'Sin marcar', completed: 'Cumplió', no_show: 'No asistió' }[outcome];
  try { form.classList.add('loading-state'); await api(`/api/sessions/${form.dataset.sessionCompliance}/compliance`, { method: 'PATCH', body: { outcome, completionPercent } }); await loadData(); renderAll(); toast(`Guardado · ${dicho}`); }
  catch (error) { toast(error.message, true); form.classList.remove('loading-state'); }
});
document.addEventListener('change', event => {
  const checkbox = event.target.matches('input[name="completed"]') ? event.target : null;
  if (checkbox && checkbox.closest('[data-session-compliance], [data-portal-routine], [data-portal-session]')) { const percent = checkbox.closest('form').elements.completionPercent; percent.value = checkbox.checked ? (Number(percent.value) || 100) : 0; }
  const outcome = event.target.matches('select[name="outcome"], input[type="radio"][name="outcome"]') ? event.target : null;
  if (outcome && outcome.closest('[data-session-compliance]')) {
    const percent = outcome.closest('form').elements.completionPercent;
    percent.value = outcome.value === 'completed' ? (Number(percent.value) || 100) : 0;
    percent.disabled = outcome.value !== 'completed';
  }
});
document.querySelector('.modal-close').addEventListener('click', () => void cerrarModalConCuidado());
document.getElementById('client-search').addEventListener('input', event => renderClients(event.target.value));
document.getElementById('client-status-filter').addEventListener('change', () => renderClients(document.getElementById('client-search').value));
document.getElementById('compliance-period').addEventListener('change', async event => {
  compliancePeriod = event.target.value;
  try { data.compliance = await api(`/api/compliance/summary?period=${compliancePeriod}`); renderDashboard(); }
  catch (error) { toast(error.message, true); }
});
document.getElementById('attendance-month')?.addEventListener('change', event => {
  attendanceMonth = event.target.value || dateKey(today).slice(0, 7);
  attendanceFrom = '';
  attendanceTo = '';
  attendanceCurrentCutOnly = false;
  attendanceCutOffset = 0;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('attendance-current')?.addEventListener('click', () => {
  attendanceMonth = dateKey(today).slice(0, 7);
  attendanceFrom = '';
  attendanceTo = '';
  attendanceCurrentCutOnly = false;
  attendanceCutOffset = 0;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('attendance-apply-range')?.addEventListener('click', () => {
  const from = document.getElementById('attendance-from')?.value || '';
  const to = document.getElementById('attendance-to')?.value || '';
  if (!from || !to || from > to) {
    toast('Selecciona un rango válido: la fecha final debe ser igual o posterior a la inicial.', true);
    return;
  }
  attendanceFrom = from;
  attendanceTo = to;
  attendanceCurrentCutOnly = false;
  attendanceCutOffset = 0;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('attendance-clear-range')?.addEventListener('click', () => {
  attendanceFrom = '';
  attendanceTo = '';
  attendanceCurrentCutOnly = false;
  attendanceCutOffset = 0;
  attendanceReport = null;
  loadAttendanceReport();
});
document.querySelectorAll('[data-attendance-status]').forEach(input => input.addEventListener('change', event => {
  attendanceStatusFilters[event.target.value] = event.target.checked;
  renderAttendanceReport();
}));
document.getElementById('attendance-client-filter')?.addEventListener('input', event => {
  attendanceClientFilter = event.target.value;
  if (attendanceCurrentCutOnly && !attendanceCutClient()) { attendanceCurrentCutOnly = false; attendanceCutOffset = 0; }
  if (attendanceCurrentCutOnly) {
    attendanceReport = null;
    loadAttendanceReport();
  } else renderAttendanceReport();
});
document.getElementById('attendance-current-cut')?.addEventListener('change', event => {
  if (event.target.checked && !attendanceCutClient()) {
    event.target.checked = false;
    attendanceCurrentCutOnly = false;
    attendanceCutOffset = 0;
    toast('Escribe un cliente único para consultar su corte vigente.', true);
    renderAttendanceReport();
    return;
  }
  attendanceCurrentCutOnly = event.target.checked;
  if (!attendanceCurrentCutOnly) attendanceCutOffset = 0;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('attendance-cut-previous')?.addEventListener('click', () => {
  if (!attendanceCurrentCutOnly || !attendanceCutClient()) return;
  attendanceCutOffset += 1;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('attendance-cut-next')?.addEventListener('click', () => {
  if (!attendanceCurrentCutOnly || attendanceCutOffset === 0 || !attendanceCutClient()) return;
  attendanceCutOffset -= 1;
  attendanceReport = null;
  loadAttendanceReport();
});
document.getElementById('notification-button').addEventListener('click', () => notificationCenter(false));
document.getElementById('today').textContent = new Intl.DateTimeFormat('es-PA', { weekday: 'long', day: 'numeric', month: 'long' }).format(today);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  let refreshingApplication = false; let recargaPendiente = null;
  const reloadForUpdate = () => {
    if (refreshingApplication) return;
    // Con una ventana o una cotización abierta, recargar borraría lo que se está escribiendo: la versión nueva espera a que se cierre.
    if (document.querySelector('dialog[open]') || quotesState.editor) { clearTimeout(recargaPendiente); recargaPendiente = setTimeout(reloadForUpdate, 3000); return; }
    refreshingApplication = true;
    window.location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    reloadForUpdate();
  });
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'EILEEN_UPDATE_READY' && event.data.version !== APP_VERSION) reloadForUpdate();
    // Llegó una notificación push con la app abierta: además de la burbuja del sistema, suena el acorde y se refrescan los datos.
    if (event.data?.type === 'EILEEN_PUSH' && event.data.sound && currentUser?.role !== 'client') {
      sonarAviso();
      toast(`${event.data.title} · ${event.data.body}`);
      loadData().then(renderAll).catch(() => {});
    }
  });
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register(`./sw.js?v=${APP_VERSION}`, { updateViaCache: 'none' });
      const activateWaitingWorker = () => registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
      activateWaitingWorker();
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) worker.postMessage({ type: 'SKIP_WAITING' });
        });
      });
      await registration.update();
      activateWaitingWorker();

      const checkApplicationVersion = async () => {
        try {
          const response = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
          if (!response.ok) return;
          const latest = await response.json();
          if (latest.version === APP_VERSION) return;
          await registration.update();
          activateWaitingWorker();
        } catch {}
      };
      await checkApplicationVersion();
      window.setInterval(checkApplicationVersion, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkApplicationVersion();
      });
    } catch {
      await navigator.serviceWorker.register(`./sw.js?v=${APP_VERSION}`).catch(() => {});
    }
  });
}

const portalViewTitles = { 'portal-dashboard': 'Mi progreso', 'portal-routines': 'Mis rutinas', 'portal-calendar': 'Mi agenda', 'portal-billing': 'Facturación', 'portal-reports': 'Mis informes' };

// La rutina guarda una copia del ejercicio en JSON; el video vive en el
// catálogo. catalogId es lo que une a los dos. Un ejercicio personalizado, o
// uno cuyo ejercicio de catálogo se borró después, simplemente no ofrece video.
// Se usa con dos catálogos distintos: el que recibe el cliente en su portal
// (has_video, tal como llega de la API) y el que tiene la entrenadora en
// memoria (hasVideo, ya mapeado). Por eso se leen las dos formas.
// Piezas comunes de la lista de ejercicios: la ven igual la entrenadora (exerciseRows) y el
// cliente en su portal (portalExerciseRows, con casillas para marcar). Lo que se le explica
// al cliente —bloque, dosis, indicaciones de ejecución y video— sale de aquí para los dos.

// Encabezado del bloque (J-113): dice cuántas rondas y que los ejercicios se hacen seguidos.
function encabezadoDeBloque(exercise, bloqueAnterior) {
  const bloque = exercise.block || null;
  if (bloque === bloqueAnterior) return { bloque, encabezado: '' };
  const rondas = exercise.rounds || exercise.sets || 3;
  if (bloque) return { bloque, encabezado: `<div class="routine-block-title"><b>Bloque ${escapeHtml(String(bloque))}</b> · ${textoRondas(rondas)}<small>Haz estos ejercicios seguidos, en orden, y repite el bloque ${rondas} ${Number(rondas) === 1 ? 'vez' : 'veces'}.</small></div>` };
  return { bloque, encabezado: bloqueAnterior ? '<div class="routine-block-title"><b>Además</b></div>' : '' };
}
// Las rutinas creadas antes de mover el catálogo a la base guardaron el slug del archivo
// estático como catalogId; las nuevas guardan el uuid. Buscar por ambos hace que las
// rutinas viejas también muestren video e indicaciones.
const entradaDeCatalogo = (exercise, catalog) => (catalog || []).find(item => item.id === exercise.catalogId || item.slug === exercise.catalogId);
const dosisDeEjercicio = (exercise, bloque) => [!bloque && exercise.sets && setsLabel(exercise.sets), exercise.reps, exercise.weight && `Peso: ${exercise.weight}`].filter(Boolean).join(' · ');
const indicacionesDeEjecucion = catalogEntry => catalogEntry?.cues ? `<small class="exercise-cues">${escapeHtml(catalogEntry.cues)}</small>` : '';
// Decir "sin video" en vez de no mostrar nada: la ausencia de botón se veía idéntica a que
// la función estuviera rota. El id lleva la posición: una rutina puede repetir el mismo
// ejercicio y dos contenedores con el mismo id harían que el segundo botón abriera el primero.
function videoDeEjercicio(catalogEntry, videoId, textoBoton, textoFueraDeCatalogo) {
  return Boolean(catalogEntry?.has_video ?? catalogEntry?.hasVideo)
    ? `<button type="button" class="secondary session-use exercise-video-toggle" data-play-exercise="${catalogEntry.id}" data-video-target="${videoId}">${textoBoton}</button><div class="exercise-video" id="${videoId}" hidden></div>`
    : `<small class="sin-video">${catalogEntry ? 'Sin video todavía' : textoFueraDeCatalogo}</small>`;
}

// Se usa con dos catálogos distintos: el que recibe el cliente en su portal (has_video, tal
// como llega de la API) y el que tiene la entrenadora en memoria (hasVideo, ya mapeado).
function exerciseRows(exercises, catalog, prefix = 'video') {
  let bloqueActual = null;
  return exercises.map((exercise, position) => {
    if (typeof exercise === 'string') return `<span>${escapeHtml(exercise)}</span>`;
    const { bloque, encabezado } = encabezadoDeBloque(exercise, bloqueActual); bloqueActual = bloque;
    const catalogEntry = entradaDeCatalogo(exercise, catalog);
    const dose = dosisDeEjercicio(exercise, bloque);
    return `${encabezado}<div class="portal-exercise">
      <b>${escapeHtml(exercise.name)}</b>
      ${dose ? `<small>${escapeHtml(dose)}</small>` : ''}
      ${indicacionesDeEjecucion(catalogEntry)}
      ${videoDeEjercicio(catalogEntry, `${prefix}-${catalogEntry?.id}-${position}`, '▶ Ver demostraciones', 'Ejercicio fuera del catálogo · no admite video')}
    </div>`;
  }).join('');
}

function portalExerciseCompleted(routineId, runNumber, exerciseIndex, todayCompletion) {
  const detail = (portalData?.routineExerciseCompletions || []).find(item => item.routine_id === routineId
    && String(item.completed_on).slice(0, 10) === dateKey(today) && Number(item.run_number || 1) === Number(runNumber) && Number(item.exercise_index) === exerciseIndex);
  // Las rutinas terminadas antes de existir el checklist no tienen detalle.
  return detail ? Boolean(detail.completed) : Number(todayCompletion?.completion_percent || 0) >= 100;
}

function portalExerciseRows(exercises, routineId = null, runNumber = 1, todayCompletion = null) {
  if (!routineId) return exerciseRows(exercises, portalData?.exercises || []);
  let bloqueActual = null;
  return exercises.map((exercise, position) => {
    if (typeof exercise === 'string') exercise = { name: exercise };
    const { bloque, encabezado } = encabezadoDeBloque(exercise, bloqueActual); bloqueActual = bloque;
    const catalogEntry = entradaDeCatalogo(exercise, portalData?.exercises);
    const dose = dosisDeEjercicio(exercise, bloque);
    const checked = portalExerciseCompleted(routineId, runNumber, position, todayCompletion);
    const video = videoDeEjercicio(catalogEntry, `portal-${routineId}-${catalogEntry?.id || position}-${position}`, '▶ Ver demostración', 'Ejercicio fuera del catálogo');
    return `${encabezado}<div class="routine-exercise-item"><label class="routine-exercise-check${checked ? ' done' : ''}"><input type="checkbox" data-portal-routine-exercise="${routineId}" data-run-number="${runNumber}" data-exercise-index="${position}" ${checked ? 'checked' : ''}><span><b>${escapeHtml(exercise.name || 'Ejercicio')}</b>${dose ? `<small>${escapeHtml(dose)}</small>` : ''}${indicacionesDeEjecucion(catalogEntry)}</span></label>${video}</div>`;
  }).join('');
}

// La URL firmada se pide al darle reproducir, no al cargar la pantalla: dura
// cinco minutos y pedir cuarenta de golpe las vencería antes de usarlas.
let publicRoutineToken = null;
async function playExerciseVideo(exerciseId, button) {
  // El contenedor se nombra desde el botón: el mismo ejercicio puede aparecer
  // en la rutina del cliente y en la vista de la entrenadora, y dos elementos
  // con el mismo id harían que reproducir uno abriera el otro.
  const container = document.getElementById(button.dataset.videoTarget || `video-${exerciseId}`);
  if (!container) return;
  if (container.dataset.loaded === 'true') {
    const visible = !container.hidden;
    container.hidden = visible;
    if (visible) container.querySelector('video')?.pause();
    button.textContent = visible ? '▶ Ver demostraciones' : 'Ocultar demostraciones';
    return;
  }
  button.disabled = true; button.textContent = 'Cargando…';
  try {
    const source = publicRoutineToken
      ? await api(`/api/public/routine/${publicRoutineToken}/exercises/${exerciseId}/video-urls`, { auth: false })
      : await api(`/api/exercises/${exerciseId}/video-urls`);
    container.innerHTML = source.videos.map(video => `<section class="exercise-video-variant"><b>${escapeHtml(video.label || 'Demostración')}</b><div class="exercise-video"><video controls loop muted autoplay playsinline preload="auto" src="${escapeHtml(video.videoUrl)}"></video></div></section>`).join('');
    container.dataset.loaded = 'true'; container.hidden = false;
    button.textContent = 'Ocultar demostraciones';
    container.querySelectorAll('video').forEach(video => video.play().catch(() => {}));
  } catch (error) {
    toast(error.message, true);
    button.textContent = '▶ Ver demostraciones';
  } finally { button.disabled = false; }
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-play-exercise]');
  if (button) playExerciseVideo(button.dataset.playExercise, button);
});
const portalViewIds = new Set(Object.keys(portalViewTitles));
const portalViewFromHash = () => portalViewIds.has(window.location.hash.slice(1)) ? window.location.hash.slice(1) : 'portal-dashboard';
const portalView = id => {
  document.querySelectorAll('.portal-view').forEach(item => item.classList.toggle('active', item.id === id));
  document.querySelectorAll('[data-portal-view]').forEach(item => item.classList.toggle('active', item.dataset.portalView === id));
  document.getElementById('portal-title').textContent = portalViewTitles[id]; window.scrollTo(0, 0);
};
const portalNavigate = (id, { replace = false } = {}) => {
  const target = portalViewIds.has(id) ? id : 'portal-dashboard'; portalView(target);
  if (window.location.hash !== `#${target}`) window.history[replace ? 'replaceState' : 'pushState'](null, '', `#${target}`);
};
const portalSession = item => ({
  id: item.id,
  startsAt: new Date(item.starts_at),
  status: item.status,
  completionPercent: Number(item.completion_percent || 0),
  routine: item.routine_title || 'Evaluación / seguimiento',
  mode: item.mode,
  cancellationKind: item.cancellation_kind || '',
  cancelledBy: item.cancelled_by || '',
  creditCharge: Boolean(item.credit_charge),
  reprogramada: Boolean(item.reprogramada)
});
const monthLabel = date => new Intl.DateTimeFormat('es-PA', { month: 'short' }).format(date).replace('.', '');
const portalDaysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
const portalCutoffDate = (year, month, cutoff) => `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(cutoff, portalDaysInMonth(year, month))).padStart(2, '0')}`;
const PORTAL_MAX_CUT_HISTORY = 12;
function portalCycle(offset = 0) {
  const cutoff = Math.max(1, Number(portalData?.client?.billing_cutoff_day) || 1);
  const now = hoyPanama(); let year = Number(now.slice(0, 4)); let month = Number(now.slice(5, 7)) - 1;
  if (now < portalCutoffDate(year, month, cutoff)) month -= 1;
  month += offset;
  while (month > 11) { month -= 12; year += 1; }
  while (month < 0) { month += 12; year -= 1; }
  const inicio = portalCutoffDate(year, month, cutoff);
  let nextYear = year; let nextMonth = month + 1;
  if (nextMonth > 11) { nextMonth = 0; nextYear += 1; }
  return { inicio, vence: portalCutoffDate(nextYear, nextMonth, cutoff) };
}
function portalPeriod() {
  if (portalPeriodMode === 'cutoff') {
    const cycle = portalCycle(portalCutOffset);
    const label = portalCutOffset === 0 ? 'Corte actual' : portalCutOffset === -1 ? 'Corte anterior' : `Corte de hace ${Math.abs(portalCutOffset)}`;
    // El resto del portal filtra por `from`/`to`; portalCycle conserva
    // `from` permanece inclusivo para facturas, pagos y paquetes: una factura
    // anticipada puede estar fechada exactamente el día de inicio del ciclo.
    // Las sesiones usan su propia frontera exclusiva y los textos muestran el
    // día siguiente para no prometer un día que no entra en asistencia.
    return { ...cycle, from: cycle.inicio, labelFrom: addDaysIso(cycle.inicio, 1), to: cycle.vence, sessionsFromExclusive: cycle.inicio, label, kind: 'cutoff' };
  }
  const [year, month] = portalPeriodMonth.split('-').map(Number);
  const last = new Date(year, month, 0).getDate();
  return { from: `${portalPeriodMonth}-01`, to: `${portalPeriodMonth}-${String(last).padStart(2, '0')}`, label: attendanceMonthLabel(portalPeriodMonth), kind: 'month' };
}
function portalDateInPeriod(value, period) {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10)
    : panamaDateTimeParts(value).date;
  return date >= period.from && date <= period.to;
}
function portalSessionInPeriod(value, period) {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10)
    : panamaDateTimeParts(value).date;
  return period.sessionsFromExclusive ? date > period.sessionsFromExclusive && date <= period.to : date >= period.from && date <= period.to;
}
function portalPeriodSessions(period = portalPeriod()) {
  return (portalData?.sessions || []).filter(item => {
    return portalSessionInPeriod(item.starts_at, period);
  });
}
function portalPeriodInvoices(period = portalPeriod()) {
  return (portalData?.invoices || []).filter(item => portalDateInPeriod(item.issued_on || item.due_on, period));
}
function portalPeriodControlsMarkup(prefix = 'portal-report-period') {
  const cutoff = portalPeriodMode === 'cutoff';
  const currentMonth = dateKey(today).slice(0, 7);
  const modeLabel = cutoff ? 'Corte seleccionado' : 'Mes seleccionado';
  const cutoffButton = cutoff ? 'Volver al mes' : 'Ver corte actual';
  const previousLabel = cutoff ? '‹ Corte anterior' : '‹ Mes anterior';
  const nextLabel = cutoff ? 'Corte siguiente ›' : 'Mes siguiente ›';
  const currentLabel = cutoff && portalCutOffset === 0 ? 'Corte actual' : cutoff ? 'Volver al corte actual' : 'Mes actual';
  return `<div class="portal-period-controls portal-report-period-controls" id="${prefix}-controls" aria-label="Filtros de período"><div class="portal-period-copy"><p class="eyebrow">CONSULTA TU PERÍODO</p><strong>${modeLabel}</strong><small>Elige mes o corte para actualizar el informe.</small></div><label for="${prefix}-month">Mes<input type="month" id="${prefix}-month" value="${portalPeriodMonth}" max="${currentMonth}"${cutoff ? ' disabled' : ''} /></label><button type="button" class="primary portal-cutoff-button${cutoff ? ' active-filter' : ''}" id="${prefix}-cutoff">${cutoffButton}</button><div class="portal-period-nav" aria-label="Navegar períodos"><button type="button" class="secondary" id="${prefix}-previous" aria-label="${cutoff ? 'Corte anterior' : 'Mes anterior'}"${cutoff && portalCutOffset <= -PORTAL_MAX_CUT_HISTORY ? ' disabled' : ''}>${previousLabel}</button><button type="button" class="secondary" id="${prefix}-current">${currentLabel}</button><button type="button" class="secondary" id="${prefix}-next" aria-label="${cutoff ? 'Corte siguiente' : 'Mes siguiente'}"${cutoff ? (portalCutOffset === 0 ? ' disabled' : '') : (portalPeriodMonth >= currentMonth ? ' disabled' : '')}>${nextLabel}</button></div></div>`;
}
function updatePortalPeriodFromMonth(value) {
  portalPeriodMonth = value || dateKey(today).slice(0, 7);
  portalPeriodMode = 'month';
  portalCutOffset = 0;
  renderPortal();
}
function movePortalPeriod(direction) {
  if (portalPeriodMode === 'cutoff') {
    if ((direction < 0 && portalCutOffset > -PORTAL_MAX_CUT_HISTORY) || (direction > 0 && portalCutOffset < 0)) portalCutOffset += direction;
  } else {
    const [year, month] = portalPeriodMonth.split('-').map(Number);
    const candidate = new Date(year, month - 1 + direction, 1, 12);
    const candidateMonth = `${candidate.getFullYear()}-${String(candidate.getMonth() + 1).padStart(2, '0')}`;
    const currentMonth = dateKey(today).slice(0, 7);
    portalPeriodMonth = direction > 0 && candidateMonth > currentMonth ? currentMonth : candidateMonth;
  }
  renderPortal();
}
function bindPortalPeriodControls(prefix) {
  document.getElementById(`${prefix}-month`)?.addEventListener('change', event => updatePortalPeriodFromMonth(event.target.value));
  document.getElementById(`${prefix}-cutoff`)?.addEventListener('click', () => {
    portalPeriodMode = portalPeriodMode === 'cutoff' ? 'month' : 'cutoff';
    portalCutOffset = 0;
    renderPortal();
  });
  document.getElementById(`${prefix}-previous`)?.addEventListener('click', () => movePortalPeriod(-1));
  document.getElementById(`${prefix}-next`)?.addEventListener('click', () => movePortalPeriod(1));
  document.getElementById(`${prefix}-current`)?.addEventListener('click', () => {
    if (portalPeriodMode === 'cutoff') portalCutOffset = 0;
    else portalPeriodMonth = dateKey(today).slice(0, 7);
    renderPortal();
  });
}
function portalActivities(sessions = null, period = null) {
  const source = sessions || (portalData?.complianceSessions || []).filter(item => !period || portalSessionInPeriod(item.starts_at, period));
  return source.map(item => ({
    date: new Date(item.starts_at),
    percent: item.status === 'completed' ? Number(item.completion_percent || 0) : 0,
    completed: item.status === 'completed',
    measured: true
  }));
}
// Calendario del portal. Antes era una lista corrida de fechas: para saber si
// el miércoles había hueco había que recorrerla entera, y las sesiones propias
// se perdían entre los "Ocupado" de los demás.
//
// El mes se ve de un vistazo y el detalle del día se abre debajo, que es donde
// el cliente marca si cumplió. Se conserva la ficha de siempre para no tocar
// ese formulario.
// Agenda semanal del portal. La semana entera con sus horas: se ve de un
// vistazo qué está ocupado y qué queda libre, que es lo que un cliente
// necesita para pedir un cambio de hora.
//
// La rejilla va al minuto: las sesiones empiezan a y media, a menos cuarto o
// donde haga falta, y encajarlas a marcas fijas las pintaba fuera de su hora.
// La rejilla se mide en unidades de 5 minutos y las bandas visibles son de 30.
// Con filas de media hora, una sesión de 5:45 se encajaba a la fuerza en la
// marca de 5:30 y, al redondear también el final, se estiraba hasta las 7:00:
// sesenta minutos ocupando noventa y comiéndose dos tramos que estaban libres.
// Con la unidad en 5, cualquier hora que se agende cae en una línea exacta.
const PORTAL_UNIDAD_MINUTOS = 5;
const PORTAL_BANDA_MINUTOS = 30;

let portalWeekStart = startOfWeek(today);
let portalSelectedDay = dateKey(today);
let portalWeightUnit = 'kg';

function startOfWeek(fecha) {
  const inicio = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(), 12);
  // Semana de lunes a domingo.
  inicio.setDate(inicio.getDate() - ((inicio.getDay() + 6) % 7));
  return inicio;
}

// Precio por clase a crédito. Vacío para quien no paga su plan: no ve montos.
const precioCreditoPortal = (antes = '') => portalData.client?.covered_by_other ? '' : `${antes}${money.format(Number(portalData.client?.credit_session_price || 25))}`;
function portalSlotCard(slot, ownSessions) {
  const date = new Date(slot.starts_at);
  const own = slot.is_mine ? ownSessions.get(slot.id) : null;
  const isCancelled = own && (own.status === 'cancelled' || own.status === 'no_show');
  const resultLabel = own?.reprogramada
    ? 'Reprogramada'
    : own?.creditCharge
      ? `Cancelación cobrable${precioCreditoPortal(' · ')}`
      : own?.status === 'no_show'
        ? 'No asistió · cuenta como cancelada'
        : own?.cancelledBy === 'client'
          ? 'Cancelada por el cliente · sin cobro'
          : 'Cancelada por la entrenadora';
  const form = own && !isCancelled
    ? `<form data-portal-session="${own.id}" class="portal-session-form"><label class="completion-check"><input name="completed" type="checkbox" ${own.status === 'completed' ? 'checked' : ''} /><span>Cumplí</span></label><label class="completion-percent"><input name="completionPercent" type="number" min="0" max="100" value="${own.status === 'completed' ? own.completionPercent || 100 : 0}" /><span>%</span></label><button class="secondary">Guardar</button></form>`
    : isCancelled ? `<small class="portal-session-status ${own.reprogramada ? 'reprogramada' : own.creditCharge ? 'cobrada' : ''}">${escapeHtml(resultLabel)}</small>` : '';
  return `<article class="portal-slot ${own ? 'mine' : 'busy'}"><time><b>${new Intl.DateTimeFormat('es-PA', { weekday: 'short', day: 'numeric', month: 'short' }).format(date)}</b><span>${new Intl.DateTimeFormat('es-PA', { hour: 'numeric', minute: '2-digit' }).format(date)}</span></time><div><b>${own ? escapeHtml(own.routine) : 'Ocupado'}</b><span>${own ? escapeHtml(own.mode) : 'Horario no disponible'}</span></div>${form}</article>`;
}

function renderPortalCalendar(ownSessions) {
  const contenedor = document.getElementById('portal-calendar-list');
  if (!contenedor) return;

  const dias = Array.from({ length: 7 }, (_, n) => {
    const fecha = new Date(portalWeekStart);
    fecha.setDate(fecha.getDate() + n);
    return fecha;
  });
  const clavesSemana = dias.map(dateKey);

  // Cada hueco ocupado, con su minuto de inicio y fin dentro del día.
  const ocupados = portalData.busySlots.map(slot => {
    const inicio = new Date(slot.starts_at);
    const minutos = inicio.getHours() * 60 + inicio.getMinutes();
    const duracion = Number(slot.duration_minutes) || 60;
    return { slot, dia: dateKey(inicio), desde: minutos, hasta: minutos + duracion, mia: Boolean(slot.is_mine) };
  }).filter(item => clavesSemana.includes(item.dia));

  // El rango de horas sale de lo que hay: mostrar de 0 a 24 llenaría la
  // pantalla de filas vacías a las tres de la mañana. Si la semana está libre
  // se usa una franja razonable de mañana y tarde. Los bordes se alinean a la
  // banda de media hora para que las etiquetas queden en su sitio.
  const conAlgo = ocupados.length;
  const primero = conAlgo ? Math.min(...ocupados.map(o => o.desde)) : 6 * 60;
  const ultimo = conAlgo ? Math.max(...ocupados.map(o => o.hasta)) : 19 * 60;
  const desde = Math.max(0, Math.floor((primero - 30) / PORTAL_BANDA_MINUTOS) * PORTAL_BANDA_MINUTOS);
  const hasta = Math.min(24 * 60, Math.ceil((ultimo + 30) / PORTAL_BANDA_MINUTOS) * PORTAL_BANDA_MINUTOS);
  const unidades = Math.max(1, (hasta - desde) / PORTAL_UNIDAD_MINUTOS);
  const unidadesPorBanda = PORTAL_BANDA_MINUTOS / PORTAL_UNIDAD_MINUTOS;

  const comoHora = minutos => {
    const h = Math.floor(minutos / 60); const m = minutos % 60;
    const sufijo = h < 12 ? 'a' : 'p';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')}${sufijo}`;
  };

  const hoyClave = dateKey(today);
  const cabecera = dias.map(fecha => {
    const clave = dateKey(fecha);
    return `<button type="button" class="portal-col-dia ${clave === hoyClave ? 'hoy' : ''} ${viajeDeFecha(clave) ? 'viaje' : ''}" style="grid-row:1;grid-column:${clavesSemana.indexOf(clave) + 2}" data-portal-dia="${clave}" ${viajeDeFecha(clave) ? 'title="Día de viaje"' : ''}>
      <b>${['L', 'M', 'X', 'J', 'V', 'S', 'D'][(fecha.getDay() + 6) % 7]}</b>
      <i>${fecha.getDate()}</i>${viajeDeFecha(clave) ? '<em class="portal-avion" aria-label="De viaje">✈</em>' : ''}
    </button>`;
  }).join('');

  // El fondo va en bandas de media hora: son las que llevan etiqueta y las que
  // dan la retícula. Sólo los bloques necesitan precisión al minuto.
  const bandas = [];
  for (let minuto = desde; minuto < hasta; minuto += PORTAL_BANDA_MINUTOS) bandas.push(minuto);
  const fondo = bandas.map((minuto, banda) => {
    const filaInicio = banda * unidadesPorBanda + 2;
    const celdas = clavesSemana.map((clave, columna) => {
      const yaPaso = new Date(`${clave}T00:00:00`).getTime() + (minuto + PORTAL_BANDA_MINUTOS) * 60_000 < Date.now();
      return `<span class="portal-tramo ${yaPaso ? 'pasado' : 'libre'} ${viajeDeFecha(clave) ? 'viaje' : ''}" style="grid-row:${filaInicio} / span ${unidadesPorBanda};grid-column:${columna + 2}" title="${yaPaso ? 'Ya pasó' : 'Disponible'}"></span>`;
    }).join('');
    const etiqueta = `<span class="portal-hora" style="grid-row:${filaInicio} / span ${unidadesPorBanda};grid-column:1">${minuto % 60 === 0 ? comoHora(minuto) : ''}</span>`;
    return etiqueta + celdas;
  }).join('');

  // Y encima, cada sesión en su minuto exacto.
  const bloques = ocupados.map(o => {
    const columna = clavesSemana.indexOf(o.dia);
    if (columna < 0) return '';
    const inicio = Math.max(o.desde, desde);
    const fin = Math.min(o.hasta, hasta);
    if (fin <= inicio) return '';
    const filaInicio = Math.round((inicio - desde) / PORTAL_UNIDAD_MINUTOS) + 2;
    const cuantas = Math.max(1, Math.round((fin - inicio) / PORTAL_UNIDAD_MINUTOS));
    return `<button type="button" class="portal-bloque ${o.mia ? 'mia' : 'ocupada'}"
      style="grid-row:${filaInicio} / span ${cuantas};grid-column:${columna + 2}"
      data-portal-dia="${o.dia}" title="${o.mia ? 'Tu sesión' : 'Ocupado'} · ${comoHora(o.desde)} a ${comoHora(o.hasta)}">${o.mia ? '●' : ''}</button>`;
  }).join('');

  const rango = `${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short' }).format(dias[0])} – ${new Intl.DateTimeFormat('es-PA', { day: 'numeric', month: 'short' }).format(dias[6])}`;
  const delDia = ocupados.filter(o => o.dia === portalSelectedDay).sort((a, b) => a.desde - b.desde);
  const fechaElegida = new Date(`${portalSelectedDay}T12:00:00`);

  contenedor.innerHTML = `
    <div class="portal-mes">
      <button type="button" class="portal-mes-nav" data-portal-semana="-1" aria-label="Semana anterior">‹</button>
      <b>${rango}</b>
      <button type="button" class="portal-mes-nav" data-portal-semana="1" aria-label="Semana siguiente">›</button>
    </div>
    <div class="portal-semana-rejilla" style="grid-template-rows:auto repeat(${unidades}, 3px)">
      ${cabecera}
      ${fondo}
      ${bloques}
    </div>
    <p class="portal-leyenda"><span class="marca-mia">●</span> Tu sesión &nbsp; <span class="marca-ocupada">▪</span> Ocupado &nbsp; <span class="marca-libre">▫</span> Disponible &nbsp; <span class="marca-pasada">▫</span> Ya pasó &nbsp; <span class="marca-viaje">✈</span> Día de viaje</p>
    <h4 class="portal-dia-titulo">${new Intl.DateTimeFormat('es-PA', { weekday: 'long', day: 'numeric', month: 'long' }).format(fechaElegida)}</h4>
    ${viajeDeFecha(portalSelectedDay) ? '<p class="portal-viaje-dia">✈ Estás de viaje este día. Si tienes clase, confirma tu rutina ese mismo día para que cuente.</p>' : ''}
    ${delDia.length ? delDia.map(o => portalSlotCard(o.slot, ownSessions)).join('') : '<p class="empty">Sin horarios ocupados este día.</p>'}`;

  // Fuera de la ventana que envía el servidor todo saldría vacío, y una semana
  // entera en blanco se lee como "todo libre" cuando en realidad es "no lo sé".
  const limiteAtras = new Date(today); limiteAtras.setDate(limiteAtras.getDate() - 60);
  const limiteAdelante = new Date(today); limiteAdelante.setDate(limiteAdelante.getDate() + 90);
  contenedor.querySelectorAll('[data-portal-semana]').forEach(boton => {
    const salto = Number(boton.dataset.portalSemana);
    const destino = new Date(portalWeekStart); destino.setDate(destino.getDate() + 7 * salto);
    if (destino < startOfWeek(limiteAtras) || destino > startOfWeek(limiteAdelante)) { boton.disabled = true; return; }
    boton.onclick = () => {
      portalWeekStart = destino;
      renderPortalCalendar(ownSessions);
    };
  });
  contenedor.querySelectorAll('[data-portal-dia]').forEach(boton => {
    boton.onclick = () => { portalSelectedDay = boton.dataset.portalDia; renderPortalCalendar(ownSessions); };
  });
}

const portalWeightValue = (entry, unit = portalWeightUnit) => {
  const kg = Number(entry.weight_kg);
  return Number.isFinite(kg) ? (unit === 'lb' ? kg * LIBRAS_POR_KG : kg) : null;
};
const portalWeightLabel = (entry, unit = portalWeightUnit) => {
  const value = portalWeightValue(entry, unit);
  return value === null ? '—' : `${value.toFixed(1)} ${unit}`;
};
function portalWeightLineChart(entries) {
  const points = entries.slice().sort((a, b) => new Date(a.measured_at) - new Date(b.measured_at));
  if (points.length < 2) return `<p class="empty">Registra al menos dos pesos para ver tu evolución.</p>`;
  const width = 640; const height = 190; const pad = 28;
  const values = points.map(item => portalWeightValue(item));
  const min = Math.min(...values); const max = Math.max(...values); const span = Math.max(0.1, max - min);
  const x = index => pad + (index * (width - pad * 2) / Math.max(1, points.length - 1));
  const y = value => height - pad - ((value - min) / span) * (height - pad * 2);
  const line = points.map((item, index) => `${x(index).toFixed(1)},${y(portalWeightValue(item)).toFixed(1)}`).join(' ');
  const dots = points.map((item, index) => `<circle cx="${x(index).toFixed(1)}" cy="${y(portalWeightValue(item)).toFixed(1)}" r="4" fill="#b86e8d"><title>${fechaHoraPanama(item.measured_at, false)} · ${portalWeightLabel(item)}</title></circle>`).join('');
  const labels = points.map((item, index) => index === 0 || index === points.length - 1 ? `<text x="${x(index).toFixed(1)}" y="${height - 7}" text-anchor="middle">${String(item.measured_at).slice(5, 10)}</text>` : '').join('');
  return `<svg class="portal-weight-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Evolución de peso en ${portalWeightUnit}"><line x1="${pad}" y1="${pad}" x2="${pad}" y2="${height - pad}"/><line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}"/><polyline points="${line}" fill="none" stroke="#b86e8d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}
function portalWeightModal() {
  const box = document.createElement('div');
  box.innerHTML = `<form id="portal-weight-form"><p class="eyebrow">SEGUIMIENTO PERSONAL</p><h2>Registrar peso</h2><p class="form-summary">Es voluntario. Puedes registrar tu peso cuando quieras.</p><div class="form-row"><label>Peso<input name="weight" type="number" min="1" max="1100" step="0.1" required placeholder="Ej. 72.5" /></label><label>Unidad<select name="unit"><option value="kg" ${portalWeightUnit === 'kg' ? 'selected' : ''}>Kilogramos (kg)</option><option value="lb" ${portalWeightUnit === 'lb' ? 'selected' : ''}>Libras (lb)</option></select></label></div><label>Fecha<input name="date" type="date" value="${dateKey(today)}" max="${dateKey(today)}" required /></label><label>Nota (opcional)<textarea name="note" rows="2" maxlength="300" placeholder="Ej. medición en ayunas"></textarea></label><button class="primary wide-button">Guardar peso</button></form>`;
  openModal(box);
  box.querySelector('#portal-weight-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(event.target); const unit = String(form.get('unit')); const value = Number(form.get('weight'));
    try {
      event.target.classList.add('loading-state');
      await api('/api/portal/weight-logs', { method: 'POST', body: { weight: value, unit, measuredAt: new Date(`${form.get('date')}T12:00:00-05:00`).toISOString(), note: String(form.get('note') || '').trim() || undefined } });
      modal.close(); await loadPortalData(); portalNavigate('portal-reports'); toast('Peso registrado');
    } catch (error) { toast(error.message, true); event.target.classList.remove('loading-state'); }
  });
}
function portalAttendanceReport(sessions = portalPeriodSessions()) {
  const period = portalPeriod();
  const past = sessions.filter(item => new Date(item.starts_at) <= today);
  const measuredIds = new Set((portalData?.complianceSessions || [])
    .filter(item => portalSessionInPeriod(item.starts_at, period)).map(item => item.id));
  const measured = past.filter(item => measuredIds.has(item.id));
  const completed = measured.filter(item => item.status === 'completed').length;
  // Para el cliente, una inasistencia tiene el mismo resultado operativo que
  // una cancelación: la sesión no se cumple y cuenta dentro de las clases
  // perdidas. Se presenta como una sola categoría para no duplicar el dato.
  const cancelled = measured.filter(item => item.status === 'no_show'
    || (item.status === 'cancelled' && item.cancellation_kind === 'not_rescheduled' && (item.cancelled_by || 'client') === 'client')).length;
  const reprogrammed = past.filter(item => item.reprogramada).length;
  // "Pendientes" mantiene el significado operativo de la tabla: son sesiones
  // pasadas que vencieron sin marcar. Las futuras permanecen agendadas y no se
  // mezclan en este contador.
  const pending = past.filter(item => item.status === 'scheduled').length;
  const denominator = measured.length;
  const points = measured.reduce((sum, item) => sum + (item.status === 'completed' ? Number(item.completion_percent || 0) : 0), 0);
  const percent = denominator ? Math.round(points / denominator) : 0;
  const cancelledPercent = denominator ? Math.round(cancelled / denominator * 100) : 0;
  const rows = past.slice().sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at)).slice(0, 30).map(item => {
    const estado = item.reprogramada ? 'Reprogramada' : item.credit_charge ? 'Cancelación cobrada' : item.status === 'completed' ? 'Asistió' : item.status === 'cancelled' || item.status === 'no_show' ? 'Cancelada' : 'Pendiente';
    const detalle = item.credit_charge ? precioCreditoPortal(' · ') : '';
    return `<tr><td data-label="Fecha">${fechaHoraPanama(item.starts_at, false)}</td><td data-label="Hora">${horaPanama(item.starts_at)}</td><td data-label="Sesión">${escapeHtml(item.routine_title || 'Entrenamiento')}</td><td data-label="Estado"><span class="payment-status ${item.status}">${estado}${detalle}</span></td></tr>`;
  }).join('');
  return `<section class="portal-report-section"><div class="card-head"><div><h3>Asistencia y cancelaciones</h3><p>${period.label} · ${fechaCorta(period.labelFrom || period.from)} al ${fechaCorta(period.to)}</p></div><span class="portal-report-period"><b>${completed}/${denominator || 0} · ${percent}% cumplimiento</b><small>${cancelled}/${denominator || 0} · ${cancelledPercent}% cancelaciones</small></span></div><div class="portal-report-stats"><article><strong>${completed}</strong><span>Asistencias</span></article><article><strong>${cancelled}</strong><span>Cancelaciones cliente</span></article><article><strong>${reprogrammed}</strong><span>Reprogramadas</span></article><article><strong>${pending}</strong><span>Pendientes</span></article></div><div class="table-wrap"><table class="stack-mobile portal-attendance-table"><thead><tr><th>Fecha</th><th>Hora</th><th>Sesión</th><th>Estado</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="empty">Todavía no hay sesiones registradas en este período.</td></tr>'}</tbody></table></div></section>`;
}
// Una sola preferencia para todo su portal, también para el PDF.
async function elegirUnidadPortal(unit) {
  try { portalWeightUnit = (await api('/api/portal/weight-unit', { method: 'PUT', body: { unit } })).weight_unit; portalData.client.weight_unit = portalWeightUnit; }
  catch (error) { toast(error.message, true); }
  renderPortal();
}
// «Ver PDF» es su evolución al día y está siempre. Los informes compartidos de
// mediciones anteriores se conservan aparte, con sus notas; si hay dos del mismo
// día, llevan la hora para distinguirlos.
const botonPdfInbody = '<div class="portal-informes"><button type="button" class="secondary" data-portal-pdf>Ver PDF</button></div>';
function informesAnteriores() {
  const ultima = new Date(portalData.assessments.at(-1).tested_at).getTime(); const anteriores = (portalData.bodyReports || []).filter(informe => new Date(informe.tested_at).getTime() !== ultima);
  const dia = informe => fechaHoraPanama(informe.tested_at, false); const repetido = informe => anteriores.filter(otro => dia(otro) === dia(informe)).length > 1;
  return anteriores.length ? `<p>Informes anteriores, con sus notas:</p><div class="portal-informes">${anteriores.map(informe => `<button type="button" class="secondary" data-portal-informe="${informe.id}">Informe del ${repetido(informe) ? fechaMedicion(informe.tested_at) : dia(informe)}</button>`).join('')}</div>` : '';
}
function bindPortalInformes(caja) {
  const abrir = (ruta, medicion) => previewProtectedPdf(`/api/portal/body-composition/${ruta}`, 'Composición corporal', `composicion-corporal-${fechaHoraPanama(medicion.tested_at, false)}.pdf`);
  caja.querySelector('[data-portal-pdf]')?.addEventListener('click', () => abrir('pdf', portalData.assessments.at(-1)));
  caja.querySelectorAll('[data-portal-informe]').forEach(boton => boton.addEventListener('click', () => abrir(`reports/${boton.dataset.portalInforme}/pdf`, portalData.bodyReports.find(item => item.id === boton.dataset.portalInforme))));
}
function renderPortalReports() {
  const informes = document.getElementById('portal-reports-list'); if (!informes) return;
  const weights = Array.isArray(portalData.weightLogs) ? portalData.weightLogs : [];
  const history = weights.slice().sort((a, b) => new Date(b.measured_at) - new Date(a.measured_at));
  const weightRows = history.slice(0, 20).map(item => `<tr><td data-label="Fecha">${fechaHoraPanama(item.measured_at, false)}</td><td data-label="Peso">${portalWeightLabel(item)}</td><td data-label="Origen">Registro personal</td><td data-label="Acciones"><button type="button" class="secondary" data-delete-weight="${item.id}">Eliminar</button></td></tr>`).join('');
  informes.innerHTML = `${portalPeriodControlsMarkup()}${portalAttendanceReport()}<section class="portal-report-section"><div class="card-head"><div><h3>Evolución de peso</h3><p>Registros personales, separados de tus InBody.</p></div><label class="portal-unit-select">Mostrar en<select id="portal-weight-unit"><option value="kg" ${portalWeightUnit === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${portalWeightUnit === 'lb' ? 'selected' : ''}>lb</option></select></label></div>${portalWeightLineChart(weights)}${history.length ? `<div class="table-wrap"><table class="stack-mobile portal-weight-table"><thead><tr><th>Fecha</th><th>Peso</th><th>Origen</th><th>Acciones</th></tr></thead><tbody>${weightRows}</tbody></table></div>` : '<p class="empty">Aún no tienes registros de peso.</p>'}</section><section class="portal-report-downloads">${portalData.assessments?.length ? `<article class="card portal-report" id="portal-informes-corporales"><div><h3>Composición corporal</h3><p>La evolución de tus InBody en PDF, para ver o descargar.</p></div><div class="portal-informes-grupo">${botonPdfInbody}${informesAnteriores()}</div></article>` : ''}<article class="card portal-report"><div><h3>Mi cumplimiento</h3><p>Descarga un PDF con tu avance.</p></div><button class="secondary" data-portal-report="compliance">Descargar PDF</button></article><article class="card portal-report"><div><h3>Estado de cuenta</h3><p>Lo facturado, pagado y pendiente.</p></div><button class="secondary" data-portal-report="statement">Descargar PDF</button></article></section>${portalData?.client?.service_type === 'rutinas' ? `<section class="portal-report-section" id="portal-routine-report"><div class="card-head"><div><h3>Mis rutinas</h3><p>Rutinas enviadas y hechas por ciclo, con repeticiones y avance.</p></div></div>${routineReportActions({ portal: true })}</section>` : ''}`;
  bindPortalPeriodControls('portal-report-period');
  const bloqueRutinasPortal = document.getElementById('portal-routine-report'); if (bloqueRutinasPortal) bindRoutineReportActions(bloqueRutinasPortal, { portal: true });
  bindPortalInformes(informes);
  document.getElementById('portal-weight-unit').onchange = event => elegirUnidadPortal(event.target.value);
  informes.querySelectorAll('[data-delete-weight]').forEach(button => button.onclick = async () => { if (!confirm('¿Eliminar este registro de peso?')) return; try { await api(`/api/portal/weight-logs/${button.dataset.deleteWeight}`, { method: 'DELETE' }); await loadPortalData(); toast('Registro eliminado'); } catch (error) { toast(error.message, true); } });
  informes.querySelectorAll('[data-portal-report]').forEach(button => button.onclick = async () => {
    const cual = button.dataset.portalReport; const ruta = cual === 'compliance' ? '/api/portal/reports/compliance.pdf' : '/api/portal/reports/account-statement.pdf'; const texto = button.textContent; button.disabled = true; button.textContent = 'Preparando…';
    try { downloadBlob(await protectedBlob(ruta, 'No se pudo generar el informe'), cual === 'compliance' ? 'mi-cumplimiento.pdf' : 'mi-estado-de-cuenta.pdf'); } catch (error) { toast(error.message, true); } finally { button.disabled = false; button.textContent = texto; }
  });
}
function clientWeightLogsSection(target, clientId) {
  if (!target) return;
  api(`/api/clients/${clientId}/weight-logs`).then(entries => {
    const rows = entries.slice(0, 30).map(item => `<tr><td>${fechaHoraPanama(item.measured_at, false)}</td><td>${Number(item.weight_value).toFixed(1)} ${item.unit === 'lb' ? 'lb' : 'kg'}</td><td>Registro personal</td><td>${item.note ? escapeHtml(item.note) : '—'}</td></tr>`).join('');
    target.innerHTML = entries.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Peso</th><th>Origen</th><th>Nota</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">El cliente todavía no ha registrado su peso voluntariamente.</p>';
  }).catch(error => { target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`; });
}

// ── Rutina ofrecida y cronómetro (J-102) ────────────────────────────────────────
const duracionLegible = segundos => {
  const total = Math.max(0, Math.round(segundos));
  const horas = Math.floor(total / 3600); const minutos = Math.floor((total % 3600) / 60);
  return horas ? `${horas} h ${minutos} min` : `${Math.max(1, minutos)} min`;
};
const relojTexto = segundos => {
  const total = Math.max(0, Math.floor(segundos));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
const ofertaDeRutina = routineId => (portalData?.routineOffers || []).find(item => item.routine_id === routineId);

// ── Días de viaje en el portal del cliente (J-114) ───────────────────────────────────────────────
const viajeDeFecha = clave => (portalData?.travel || []).find(item => item.starts_on <= clave && (!item.ends_on || item.ends_on >= clave));
const diasDeViaje = viaje => viaje.ends_on ? Math.round((new Date(`${viaje.ends_on}T12:00:00`) - new Date(`${viaje.starts_on}T12:00:00`)) / 86400000) + 1 : null;
function renderViajePortal() {
  const raiz = document.getElementById('portal-dashboard'); if (!raiz) return;
  let contenedor = document.getElementById('portal-travel-dashboard');
  if (!contenedor) { contenedor = document.createElement('div'); contenedor.id = 'portal-travel-dashboard'; const ofertas = document.getElementById('portal-offers-dashboard'); if (ofertas) ofertas.after(contenedor); else raiz.prepend(contenedor); }
  const hoy = dateKey(today);
  const viajes = (portalData?.travel || []).filter(item => !item.ends_on || item.ends_on >= hoy).sort((x, y) => x.starts_on.localeCompare(y.starts_on)).slice(0, 2);
  contenedor.innerHTML = viajes.map(viaje => {
    const enCurso = viaje.starts_on <= hoy; const dias = diasDeViaje(viaje);
    return `<article class="portal-viaje-card"><span class="portal-offer-tag portal-viaje-tag">✈ ${enCurso ? 'Estás de viaje' : 'Tu próximo viaje'}</span>
      <h3>${fechaViaje(viaje.starts_on)} → ${viaje.ends_on ? fechaViaje(viaje.ends_on) : 'regreso por definir'}${viaje.destination ? ` · ${escapeHtml(viaje.destination)}` : ''}</h3>
      <p>${dias ? `${dias} ${dias === 1 ? 'día' : 'días'} de viaje. ` : ''}Tu plan sigue igual. Si tienes clase durante el viaje, <b>termina tu rutina ese mismo día</b>, aquí o por el enlace que te envíe Eileen, para que cuente; si no, esa clase se cancela.</p></article>`;
  }).join('');
}

// Tarjeta de cada rutina en el portal del cliente. Volvió a ser una función propia porque la versión 286 llamaba a `portalRoutineCard` sin que existiera: renderPortal se caía y a todos los clientes
// les salía "La sesión venció". Lleva el cronómetro con su aviso de rutina ofrecida, los bloques con sus rondas, los pesos y las demostraciones.
function portalRoutineRunNumber(routineId) {
  const todayRuns = (portalData?.routineCompletions || []).filter(item => item.routine_id === routineId && String(item.completed_on).slice(0, 10) === dateKey(today));
  if (!todayRuns.length) return 1;
  const latest = todayRuns.reduce((current, item) => Number(item.run_number || 1) > Number(current.run_number || 1) ? item : current);
  return (latest.completed_at || Number(latest.completion_percent || 0) >= 100) ? Number(latest.run_number || 1) + 1 : Number(latest.run_number || 1);
}
const portalRoutineCompletion = (routineId, runNumber = portalRoutineRunNumber(routineId)) => (portalData?.routineCompletions || []).find(item => item.routine_id === routineId && String(item.completed_on).slice(0, 10) === dateKey(today) && Number(item.run_number || 1) === Number(runNumber));
function portalRoutineHistoryMarkup() {
  const target = document.getElementById('portal-routine-history'); if (!target) return;
  const history = Array.isArray(portalData?.routineHistory) ? portalData.routineHistory : [];
  const statusText = { active: 'Activa', completed: 'Cumplida', expired: 'Expirada' };
  const cards = history.map(item => {
    const status = item.delivery_status || 'active';
    // La hora de una asignación reconstruida (relleno) es inventada: solo se muestra el día.
    const sentAt = fechaHoraPanama(item.sent_at, !item.sent_approx);
    const due = item.due_on ? fechaCorta(item.due_on) : null;
    let detail = '';
    if (status === 'active') {
      detail = item.days_remaining === 0
        ? `Último día para completarla${due ? ` · vence el ${due}` : ''}.`
        : item.days_remaining == null
          ? 'Disponible mientras esté asignada.'
          : `Te quedan ${item.days_remaining} días para completarla${due ? ` · vence el ${due}` : ''}.`;
    } else if (status === 'completed') {
      detail = `Cumplida${item.completed_on ? ` el ${fechaCorta(item.completed_on)}` : ''}.`;
    } else {
      detail = item.expiration_billing === 'credit'
        ? `Esta clase expiró${due ? ` el ${due}` : ''}. Cuenta como no cumplida y se cobra como clase en tu plan a crédito.`
        : item.expiration_billing === 'monthly'
          ? `Esta clase expiró${due ? ` el ${due}` : ''}. Cuenta como no cumplida: la clase se perdió.`
          : `Esta rutina expiró${due ? ` el ${due}` : ''} y quedó registrada como no cumplida.`;
    }
    return `<article class="portal-routine-history-item ${status}"><div class="portal-routine-history-main"><div class="portal-routine-history-title"><strong>${escapeHtml(item.routine_title || 'Rutina')}</strong><span class="routine-history-status ${status}">${statusText[status] || status}</span></div><small>Enviada ${escapeHtml(sentAt)}</small><p>${detail}</p></div></article>`;
  }).join('');
  target.innerHTML = `<section class="portal-routine-history card"><div class="card-head"><div><h3>Historial de rutinas enviadas</h3><p>Consulta cuándo recibiste cada rutina y qué pasó con ella.</p></div></div>${cards || '<p class="empty">Todavía no tienes rutinas enviadas.</p>'}</section>`;
}
function renderPortalContracts() {
  const shell = document.getElementById('portal-shell'); if (!shell) return;
  let target = document.getElementById('portal-contracts'); if (!target) { target = document.createElement('div'); target.id = 'portal-contracts'; shell.querySelector('.portal-header').after(target); }
  const contracts = Array.isArray(portalData?.contracts) ? portalData.contracts : [];
  target.innerHTML = contracts.length ? `<section class="portal-contracts card"><p class="eyebrow">CONTRATOS</p>${contracts.map(contract => `<article class="portal-contract-item"><div><b>${contract.status === 'firmado' ? 'Contrato firmado' : 'Tienes un contrato por aceptar'}</b><small>${contract.template_key} · ${contract.sent_at ? fechaHoraPanama(contract.sent_at, false) : ''}</small></div>${contract.status === 'enviado' ? `<button type="button" class="primary" data-portal-sign-contract="${contract.id}">Leer y aceptar</button>` : `<button type="button" class="secondary" data-portal-download-contract="${contract.id}">Descargar PDF</button>`}</article>`).join('')}</section>` : '';
  target.querySelectorAll('[data-portal-sign-contract]').forEach(button => { button.onclick = () => portalSignContract(button.dataset.portalSignContract); });
  target.querySelectorAll('[data-portal-download-contract]').forEach(button => { button.onclick = () => downloadContract(button.dataset.portalDownloadContract).catch(error => toast(error.message, true)); });
}
function portalSignContract(contractId) {
  const box = document.createElement('div'); box.innerHTML = '<form id="portal-sign-contract"><p class="eyebrow">CONTRATO</p><h2>Tienes un contrato por aceptar</h2><p class="section-note">Lee hasta el final para habilitar la aceptación. Después dibujarás tu firma con el dedo, Apple Pencil o ratón.</p><pre class="contract-text" tabindex="0">Cargando contrato…</pre><label class="checkbox-line"><input name="accept" type="checkbox" required disabled /> He leído y acepto este contrato</label><label>Escribe tu nombre completo<input name="signedName" required /></label><div id="contract-guardian" hidden><label>Nombre del representante legal<input name="guardianName" /></label><label>Identificación del representante<input name="guardianId" /></label><small>La firma manuscrita debe ser la del representante legal.</small></div><span class="contract-sign-state">La firma todavía no se ha capturado.</span><button class="primary wide-button" disabled>Continuar a firmar</button></form>'; openModal(box);
  const form = box.querySelector('form'); const text = box.querySelector('pre'); const submit = form.querySelector('button');
  let loaded = false; let read = false;
  const update = () => { if (loaded && text.scrollTop + text.clientHeight >= text.scrollHeight - 2) read = true; form.elements.accept.disabled = !read; submit.disabled = !read || !form.elements.accept.checked; };
  text.addEventListener('scroll', update); form.elements.accept.addEventListener('change', update);
  api(`/api/contracts/${contractId}/download`).then(result => {
    text.textContent = result.bodyText; loaded = true;
    box.querySelector('#contract-guardian').hidden = !result.requiresGuardian;
    form.elements.guardianName.required = result.requiresGuardian; form.elements.guardianId.required = result.requiresGuardian;
    requestAnimationFrame(update);
  }).catch(error => { text.textContent = error.message; });
  form.onsubmit = async event => {
    event.preventDefault(); if (!read || !form.elements.accept.checked) return;
    const signature = await openSignatureCapture({ title: form.elements.guardianName.required ? 'Firma del representante legal' : 'Firma del cliente' });
    if (!signature) return;
    try {
      form.classList.add('loading-state'); const values = new FormData(form);
      await api(`/api/contracts/${contractId}/sign`, { method: 'POST', body: { accepted: true, signedName: values.get('signedName'), signaturePng: signature.imageData, signatureStrokes: signature.strokes,
        ...(form.elements.guardianName.required ? { guardianName: values.get('guardianName'), guardianId: values.get('guardianId') } : {}) } });
      modal.close(); await loadPortalData(); toast('Contrato firmado');
    } catch (error) { toast(error.message, true); } finally { form.classList.remove('loading-state'); }
  };
}
function portalRoutineCard(routine) {
  const todayRuns = (portalData?.routineCompletions || []).filter(item => item.routine_id === routine.id && String(item.completed_on).slice(0, 10) === dateKey(today));
  const latestRun = todayRuns.length ? todayRuns.reduce((current, item) => Number(item.run_number || 1) > Number(current.run_number || 1) ? item : current) : null;
  const latestClosed = Boolean(latestRun?.completed_at) || Number(latestRun?.completion_percent || 0) >= 100;
  // Después de cerrar una ejecución mantenemos su tarjeta visible (resultado y
  // feedback) y ofrecemos la repetición por separado. Al iniciarla se vuelve a
  // dibujar como ejecución nueva, sin esconder lo que acaba de completar.
  const nextRunNumber = portalRoutineRunNumber(routine.id);
  const runNumber = latestClosed ? Number(latestRun.run_number || 1) : nextRunNumber;
  const todayCompletion = portalRoutineCompletion(routine.id, runNumber);
  const oferta = ofertaDeRutina(routine.id);
  const exercises = Array.isArray(routine.exercises) ? routine.exercises : [];
  const uses = routine.uses; const total = routine.exercise_count;
  const repeatable = portalData?.client?.service_type === 'rutinas' || Boolean(routine.entitlement_id);
  const elapsedBase = Number(todayCompletion?.elapsed_seconds || 0);
  const timer = routineTimerState(routine.id, runNumber, elapsedBase);
  const elapsed = routineElapsed(routine.id, runNumber, elapsedBase);
  const started = Boolean(timer) || elapsed > 0;
  const completed = Number(todayCompletion?.completion_percent || 0) >= 100;
  const completedCount = exercises.reduce((total, _, index) => total + (portalExerciseCompleted(routine.id, runNumber, index, todayCompletion) ? 1 : 0), 0);
  const hoyIso = dateKey(today);
  const demoPosition = portalData?.demo ? `<span class="demo-routine-position">Rutina ${routine.demo_routine_index} de ${routine.demo_routine_total}</span>` : '';
  const repetition = runNumber > 1 ? `<span class="routine-run-label">Repetición n.º ${runNumber}</span>` : '';
  const feedback = completed ? `<form data-portal-routine-feedback="${routine.id}" data-run-number="${runNumber}" class="routine-feedback-form"><strong>¿Cómo te sentiste?</strong><div class="routine-feedback-options"><label>Sensación<select name="feeling"><option value="">Selecciona</option><option value="excelente" ${todayCompletion?.feeling === 'excelente' ? 'selected' : ''}>Excelente</option><option value="bien" ${todayCompletion?.feeling === 'bien' ? 'selected' : ''}>Bien</option><option value="dificil" ${todayCompletion?.feeling === 'dificil' ? 'selected' : ''}>Difícil</option><option value="muy_dificil" ${todayCompletion?.feeling === 'muy_dificil' ? 'selected' : ''}>Muy difícil</option></select></label><label>Dificultad<select name="difficulty"><option value="">Selecciona</option><option value="facil" ${todayCompletion?.difficulty === 'facil' ? 'selected' : ''}>Fácil</option><option value="bien" ${todayCompletion?.difficulty === 'bien' ? 'selected' : ''}>Bien</option><option value="dificil" ${todayCompletion?.difficulty === 'dificil' ? 'selected' : ''}>Difícil</option></select></label></div><label>Comentario <textarea name="feedback" maxlength="500" placeholder="Cuéntale a Eileen cómo fue tu entrenamiento">${escapeHtml(todayCompletion?.feedback || '')}</textarea></label><button type="submit" class="secondary">${todayCompletion?.feedback || todayCompletion?.feeling || todayCompletion?.difficulty ? 'Actualizar feedback' : 'Enviar feedback (opcional)'}</button></form>` : '';
  const startLabel = timer && !timer.paused ? 'Cronómetro activo' : uses.active && !timer ? '▶ Continuar entrenamiento' : started ? '▶ Reanudar entrenamiento' : '▶ Iniciar entrenamiento';
  const repeat = completed && uses.left !== 0 && (uses.max == null || repeatable) ? `${usosAviso(uses)}<button type="button" class="secondary routine-repeat-button" data-start-routine-timer="${routine.id}" data-run-number="${nextRunNumber}" data-repeat-routine="true">▶ Repetir hoy</button><p class="section-note">Inicia una nueva ejecución sin alterar la que ya completaste.</p>` : '';
  const pendiente = pendienteMarkup(uses, `data-finish-pending-routine="${routine.id}"`);
  if (usosAgotados(uses) && !completed) return `<article class="card portal-routine-card" data-portal-routine-card="${routine.id}"><div class="card-head"><div>${demoPosition}<h3>${escapeHtml(routine.title)}</h3></div></div>${pendiente}<p class="routine-uses-note">${usosAgotadosTexto(uses)}</p></article>`;
  return `<article class="card portal-routine-card" data-portal-routine-card="${routine.id}" data-routine-run="${runNumber}"><div class="card-head"><div>${demoPosition}${repetition}<h3>${escapeHtml(routine.title)}</h3><p>${routine.description ? `<span class="routine-descripcion">${escapeHtml(routine.description)}</span> · ` : ''}${routine.sessions_per_week} veces por semana</p>${routine.due_on ? `<p class="routine-due${dateOnly(routine.due_on) < hoyIso ? ' overdue' : ''}">${dateOnly(routine.due_on) < hoyIso ? 'Venció el' : 'Para cumplirla antes del'} ${fechaCorta(routine.due_on)}</p>` : ''}</div></div>${oferta ? `<p class="portal-offer-inline">Rutina de hoy en lugar de tu clase: si la cumples hoy, cuenta como clase${oferta.origin === 'client' ? '; si no, la clase se da por perdida' : ''}.</p>` : ''}<div class="routine-round-summary"><strong>${completed && !exercises.length ? total : completedCount} de ${total} ejercicios</strong><span>${completed ? 'Rutina completada hoy' : 'Marca cada ejercicio al terminarlo'}</span></div>${pendiente}${completed ? '' : usosAviso(uses)}<div class="routine-timer-row${timer && !timer.paused && timer.startedAt ? ' is-running' : ''}" data-routine-timer="${routine.id}"><span>Tiempo activo <b class="routine-timer-clock" data-timer-display>${formatRoutineElapsed(elapsed)}</b></span><div class="routine-timer-actions"><button type="button" class="primary routine-timer-button${!started && !completed ? ' routine-start-cta' : ''}" data-start-routine-timer="${routine.id}" data-run-number="${runNumber}" data-timer-toggle ${completed ? 'disabled' : ''}>${startLabel}</button><button type="button" class="secondary" data-pause-routine-timer="${routine.id}" data-run-number="${runNumber}" ${timer && !timer.paused ? '' : 'hidden'}>⏸ Pausar</button></div></div><div class="routine-countdown" hidden><span>Prepárate</span><strong>3</strong><small>El cronómetro comenzará después de la cuenta regresiva</small></div><div class="routine-gate${started || completed ? ' routine-gate--open' : ''}"><div class="routine-gate-cta">Toca el botón para iniciar tu entrenamiento y desbloquear los ejercicios</div>${exercises.length ? `<div class="exercise-preview routine-exercise-checks">${portalExerciseRows(exercises, routine.id, runNumber, todayCompletion)}</div>` : ''}<button type="button" class="primary routine-complete-button" data-complete-routine="${routine.id}" data-run-number="${runNumber}" data-completed="${completed}" ${!started || completed ? 'disabled' : ''}>${completed ? 'Rutina completada' : 'Completar rutina'}</button></div>${repeat}${completed && usosAgotados(uses) ? `<p class="routine-uses-note">${usosAgotadosTexto(uses)}</p>` : ''}${runNumber > 1 && !completed ? '<p class="section-note">Esta es una nueva repetición de hoy.</p>' : ''}${feedback}</article>`;
}

function renderOfertasRutina() {
  const ofertas = portalData?.routineOffers || [];
  // Un solo contenedor por vista: encima de las tarjetas del Progreso y encima de la lista de rutinas.
  // Arriba de todo en el Progreso (es lo primero que debe ver); en Rutinas la propia tarjeta de la rutina lo dice.
  for (const [destino, ancla, alInicio] of [['portal-offers-dashboard', document.getElementById('portal-dashboard'), true]]) {
    if (!ancla) continue;
    let contenedor = document.getElementById(destino);
    if (!contenedor) { contenedor = document.createElement('div'); contenedor.id = destino; if (alInicio) ancla.prepend(contenedor); else ancla.before(contenedor); }
    contenedor.innerHTML = ofertas.map(oferta => {
      const hora = new Intl.DateTimeFormat('es-PA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Panama' }).format(new Date(oferta.starts_at));
            return `<article class="portal-offer-card"><span class="portal-offer-tag">Eileen te dejó una rutina</span><h3>${escapeHtml(oferta.routine_title)}</h3><p>${oferta.origin === 'client' ? `Cancelaste tu clase de hoy (${hora}). Si haces esta rutina <b>hoy</b>, cuenta como tu clase; si no, <b>la clase se da por perdida</b>.` : `En lugar de tu clase de hoy (${hora}), que Eileen no pudo dar. Si la cumples <b>hoy</b>, cuenta como tu clase; mañana ya no vale.`}</p><button type="button" class="primary" data-ir-rutina="${oferta.routine_id}">Ver la rutina e iniciar</button></article>`;
    }).join('');
  }
}

document.addEventListener('click', async event => {
  const ir = event.target.closest('[data-ir-rutina]');
  if (ir) { location.hash = '#portal-routines'; setTimeout(() => document.querySelector(`[data-routine-timer="${ir.dataset.irRutina}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250); return; }
});

function renderPortalDemo() {
  const client = portalData.client;
  document.querySelectorAll('[data-portal-view]').forEach(link => { link.hidden = link.dataset.portalView !== 'portal-routines'; link.classList.toggle('active', link.dataset.portalView === 'portal-routines'); });
  document.querySelectorAll('.portal-view').forEach(view => { view.hidden = !['portal-routines'].includes(view.id); view.classList.toggle('active', view.id === 'portal-routines'); });
  document.getElementById('portal-title').textContent = 'Mis rutinas';
  document.getElementById('portal-demo-banner')?.remove();
  document.getElementById('portal-routines-list').insertAdjacentHTML('beforebegin', `<div class="portal-demo-banner${client.demo_ended ? ' ended' : ''}" id="portal-demo-banner">${client.demo_ended ? '<strong>Tu demostración terminó</strong><span>Tus rutinas quedan disponibles para que consultes tu historial.</span>' : `<strong>Tu demostración termina el ${fechaCorta(client.demo_ends_on)}</strong><span>${({ 0: 'Hoy es tu último día para entrenar.', 1: 'Te queda 1 día para entrenar.' })[client.demo_days_remaining ?? 0] || `Te quedan ${client.demo_days_remaining} días para entrenar.`}</span>`}<a class="secondary demo-whatsapp-link" ${client.whatsapp_url ? `href="${escapeHtml(client.whatsapp_url)}" target="_blank" rel="noopener"` : 'hidden'}>Hablar con Eileen</a></div>`);
  document.getElementById('portal-routines-list').innerHTML = portalData.routines.length ? portalData.routines.map(portalRoutineCard).join('') : '<p class="empty">Todavía no tienes rutinas de demostración.</p>';
  portalRoutineHistoryMarkup();
  document.querySelectorAll('#portal-dashboard, #portal-calendar, #portal-billing, #portal-reports').forEach(view => { view.hidden = true; });
}

function portalRoutineEntitlementsSection() {
  const list = document.getElementById('portal-routines-list'); if (!list) return;
  api('/api/portal/routine-entitlements').then(items => {
    let target = document.getElementById('portal-routine-entitlements');
    if (!Array.isArray(items) || !items.length) { target?.remove(); return; }
    if (!target) { list.insertAdjacentHTML('beforebegin', '<section class="card portal-routine-entitlements" id="portal-routine-entitlements"></section>'); target = document.getElementById('portal-routine-entitlements'); }
    target.innerHTML = `<p class="eyebrow">MIS RUTINAS SUELTAS</p>${items.map(item => routineEntitlementCard(item, 'client')).join('')}`;
  }).catch(() => {});
}
function portalRoutineCycleSection(client) {
  if (client?.service_type !== 'rutinas') return;
  const list = document.getElementById('portal-routines-list'); if (!list) return;
  let target = document.getElementById('portal-routine-cycle');
  if (!target) { list.insertAdjacentHTML('beforebegin', '<section class="card portal-routine-cycle" id="portal-routine-cycle"></section>'); target = document.getElementById('portal-routine-cycle'); }
  let offset = 0;
  const load = () => {
    api(`/api/portal/routine-cycle?offset=${offset}`).then(report => {
      target.innerHTML = `<p class="eyebrow">MI CICLO DE RUTINAS</p>${routineCycleMarkup(report, 'client')}`;
      target.querySelectorAll('[data-cycle-step]').forEach(button => button.onclick = () => { offset = Math.min(0, Math.max(-24, offset + Number(button.dataset.cycleStep))); load(); });
    }).catch(error => { target.innerHTML = `<p class="empty">${escapeHtml(error.message || 'No se pudo cargar tu ciclo.')}</p>`; });
  };
  load();
}
function renderPortal() {
  renderPortalContracts();
  if (portalData?.demo || portalData?.client?.service_mode === 'demo') { renderPortalDemo(); return; }
  const client = portalData.client;
  document.querySelectorAll('[data-portal-view], .portal-view').forEach(item => { item.hidden = false; });
  const period = portalPeriod();
  const billingPeriodControls = document.getElementById('portal-billing-period');
  if (billingPeriodControls) {
    billingPeriodControls.innerHTML = portalPeriodControlsMarkup('portal-billing-period');
    bindPortalPeriodControls('portal-billing-period');
  }
  const periodMonthInput = document.getElementById('portal-period-month');
  const periodLabel = document.getElementById('portal-period-label');
  const periodDates = document.getElementById('portal-period-dates');
  const periodCutoffButton = document.getElementById('portal-period-cutoff');
  const periodPrevious = document.getElementById('portal-period-previous');
  const periodCurrent = document.getElementById('portal-period-current');
  const periodNext = document.getElementById('portal-period-next');
  if (periodMonthInput) periodMonthInput.value = portalPeriodMonth;
  if (periodLabel) periodLabel.textContent = period.kind === 'cutoff' ? `${period.label} · día ${client.billing_cutoff_day}` : period.label;
  if (periodDates) periodDates.textContent = `${fechaCorta(period.labelFrom || period.from)} al ${fechaCorta(period.to)}`;
  if (periodCutoffButton) {
    periodCutoffButton.textContent = portalPeriodMode === 'cutoff' ? 'Volver al mes' : 'Ver corte actual';
    periodCutoffButton.classList.toggle('active-filter', portalPeriodMode === 'cutoff');
  }
  if (periodPrevious) periodPrevious.textContent = portalPeriodMode === 'cutoff' ? '‹ Corte anterior' : '‹ Mes anterior';
  if (periodNext) {
    periodNext.textContent = portalPeriodMode === 'cutoff' ? 'Corte siguiente ›' : 'Mes siguiente ›';
    periodNext.disabled = portalPeriodMode === 'cutoff' ? portalCutOffset === 0 : portalPeriodMonth >= dateKey(today).slice(0, 7);
  }
  if (periodCurrent) periodCurrent.textContent = portalPeriodMode === 'cutoff' && portalCutOffset === 0 ? 'Corte actual' : 'Período actual';
  const periodSessions = portalPeriodSessions(period);
  const periodComplianceSessions = (portalData.complianceSessions || []).filter(item => portalSessionInPeriod(item.starts_at, period));
  const activities = portalActivities(periodComplianceSessions, period);
  const overall = activities.length ? Math.round(activities.reduce((sum, item) => sum + item.percent, 0) / activities.length) : 0;
  // La tarjeta de saludo sigue el período elegido (mes o corte): antes quedaba fija en "Hola" y 0% porque nada la actualizaba.
  const welcomeName = String(portalData.client?.full_name || '').trim().split(/\s+/)[0];
  const welcomeTitle = document.getElementById('portal-welcome'); if (welcomeTitle) welcomeTitle.textContent = welcomeName ? `Hola, ${welcomeName}` : 'Hola';
  const complianceHero = document.getElementById('portal-compliance'); if (complianceHero) complianceHero.textContent = `${overall}%`;
  const periodMeasured = periodComplianceSessions.filter(item => new Date(item.starts_at) <= today);
  const periodClientCancellations = periodMeasured.filter(item => item.status === 'cancelled' || item.status === 'no_show').length;
  const periodCancellationPercent = periodMeasured.length ? Math.round(periodClientCancellations / periodMeasured.length * 100) : 0;
  const periodReprogrammed = periodSessions.filter(item => item.reprogramada).length;
  const upcoming = periodSessions.filter(item => new Date(item.starts_at) >= today && item.status === 'scheduled').length;
  // Lo que se debe no depende del mes que se mire: se suman todas las facturas con saldo, igual que en Pagos.
  const pendingInvoices = (portalData.invoices || []).filter(item => item.status === 'pending' && Number(item.balance) > 0);
  const pending = pendingInvoices.reduce((sum, item) => sum + Math.round(Number(item.balance) * 100), 0) / 100;
  // Quien no paga su plan no ve montos: solo si está cubierto o si hay un pago pendiente.
  const avisoPagador = pendingInvoices.length ? null : portalData.billingNotice;
  const tarjetas = [];
  tarjetas.push(`<article><span>Próximas sesiones</span><strong>${upcoming}</strong><small>en tu agenda</small></article>`);
  tarjetas.push(`<article class="portal-cancel-card${periodClientCancellations ? ' con-aviso' : ''}"><span>Cancelaciones cliente</span><strong>${periodClientCancellations}<em> de ${periodMeasured.length}</em></strong><small>${periodCancellationPercent}% de las sesiones medidas</small></article>`);
  tarjetas.push(`<article class="portal-reprogram-card"><span>Reprogramadas</span><strong>${periodReprogrammed}</strong><small>${period.kind === 'cutoff' ? 'en este corte' : 'en este mes'}</small></article>`);
  if (portalData.routines.length) tarjetas.push(`<article><span>Rutinas activas</span><strong>${portalData.routines.length}</strong><small>asignadas</small></article>`);
  // Rutinas cumplidas en el período elegido (mes o corte), con el tiempo que entrenó cuando usó el cronómetro.
  const rutinasDelPeriodo = (portalData.routineCompletions || []).filter(item => Number(item.completion_percent) > 0 && portalSessionInPeriod(`${String(item.completed_on).slice(0, 10)}T12:00:00-05:00`, period));
  const segundosRutinas = rutinasDelPeriodo.reduce((total, item) => total + Number(item.duration_seconds || 0), 0);
  tarjetas.push(`<article class="portal-routines-done-card"><span>Rutinas cumplidas</span><strong>${rutinasDelPeriodo.length}</strong><small>${period.kind === 'cutoff' ? 'en este corte' : 'en este mes'}${segundosRutinas ? ` · ${duracionLegible(segundosRutinas)} entrenando` : ''}</small></article>`);
  tarjetas.push(avisoPagador
    ? `<article class="portal-debt-card${avisoPagador.kind === 'pago_pendiente' ? ' pendiente' : ' pagado'}"><span>Tu plan</span><strong>${avisoPagador.kind === 'pago_pendiente' ? 'Pago pendiente' : 'Cubierto'}</strong><small>lo paga otra persona</small></article>`
    : `<article class="portal-debt-card${pending > 0 ? ' pendiente' : ' pagado'}"><span>Saldo pendiente</span><strong>${money.format(pending)}</strong><small>${pending > 0 ? plural(pendingInvoices.length, 'factura por pagar', 'facturas por pagar') : 'estás al día'}</small></article>`);
  document.getElementById('portal-metrics').innerHTML = tarjetas.join('');
  renderOfertasRutina();
  renderViajePortal();

  renderPortalReports();
  const allActivities = portalActivities();
  const buckets = Array.from({ length: 6 }, (_, index) => { const date = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1, 12); return { key: `${date.getFullYear()}-${date.getMonth()}`, date, values: [] }; });
  allActivities.forEach(item => buckets.find(bucket => bucket.key === `${item.date.getFullYear()}-${item.date.getMonth()}`)?.values.push(item));
  document.getElementById('portal-chart').innerHTML = buckets.map(bucket => {
    const measured = bucket.values.length;
    const completed = bucket.values.filter(item => item.completed).length;
    const percent = measured ? Math.round(bucket.values.reduce((sum, value) => sum + value.percent, 0) / measured) : null;
    const label = measured ? `<b>${percent}%</b><small>${completed}/${measured} cumplidas</small>` : '<b>—</b><small>sin datos</small>';
    return `<div class="chart-column" title="${completed} de ${measured} sesiones medibles · ${percent === null ? 'sin datos' : `${percent}% promedio`}"><span>${label}</span><i style="height:${Math.max(4, percent || 0)}%"></i><small>${monthLabel(bucket.date)}</small></div>`;
  }).join('');
  const perfil = portalData.client;
  document.getElementById('portal-inbody').innerHTML = portalData.assessments.length ? `<div class="cc">${panelInbody({ sex: perfil.sex, birthDate: perfil.birth_date, heightCm: perfil.height_cm, weightUnit: perfil.weight_unit }, historialInbody(portalData.assessments), true)}<p class="inbody-review-note">Referencias generales para adultos; no son un diagnóstico médico.</p></div>` : '<p class="empty">Todavía no hay evaluaciones confirmadas.</p>';
  document.querySelectorAll('#portal-inbody [data-unidad]').forEach(boton => boton.addEventListener('click', () => elegirUnidadPortal(boton.dataset.unidad)));
  bindPortalInformes(document.getElementById('portal-inbody'));
  document.getElementById('portal-routines-list').innerHTML = portalData.routines.length ? portalData.routines.map(portalRoutineCard).join('') : '<p class="empty">La entrenadora todavía no te ha asignado una rutina.</p>';
  portalRoutineHistoryMarkup();
  portalRoutineCycleSection(client);
  portalRoutineEntitlementsSection();
  portalGuideSection();
  const ownSessions = new Map(portalData.sessions.map(item => [item.id, portalSession(item)]));
  renderPortalCalendar(ownSessions);
  const modalidad = client.payment_mode === 'no_anticipado' ? 'Crédito por sesión' : modalidadPlan(client.billing_model);
  const corte = `corte día ${client.billing_cutoff_day}`;
  const detallePlan = client.covered_by_other ? 'Tu plan lo paga otra persona'
    : client.payment_mode === 'no_anticipado' ? `${precioCreditoPortal()} por sesión · ${corte}`
    : client.billing_model === 'package' ? `${money.format(Number(client.standard_price))} · ${client.sessions_included || 0} sesiones`
    : client.billing_model === 'single' ? 'Pagas cada sesión por separado'
    : `${money.format(Number(client.standard_price))} · ${corte}`;
  document.getElementById('portal-plan').innerHTML = `<span class="commercial-label ${client.billing_model === 'package' ? 'package-label' : ''}">${modalidad}</span><div><h3>${escapeHtml(client.plan_name || 'Plan personalizado')}</h3><p>${detallePlan}</p></div>`;
  // Pagos usa el mismo período elegido en el portal. En modo corte, la fecha
  // de inicio es inclusiva: una factura emitida exactamente en el corte
  // pertenece a ese ciclo, igual que los demás datos de facturación.
  const historyInvoices = portalPeriodInvoices(period).sort((a, b) => new Date(b.issued_on || b.due_on) - new Date(a.issued_on || a.due_on));
  document.getElementById('portal-pending-payment').innerHTML = pendingInvoices.length ? `<div class="portal-payment-alert"><strong>Pago pendiente</strong><span>${pendingInvoices.length === 1 ? `Tienes 1 factura pendiente por ${money.format(pending)}.` : `Tienes ${pendingInvoices.length} facturas pendientes por ${money.format(pending)}.`}</span></div>` : '<div class="portal-payment-ok">No tienes pagos pendientes.</div>';
  // Beneficiario que no paga (módulo nuevo, tras el corte): solo ve si su plan está cubierto o si hay un pago pendiente de quien lo paga;
  // nunca montos, saldos ni el nombre del pagador.
  if (portalData.billingNotice) {
    const pendiente = portalData.billingNotice.kind === 'pago_pendiente';
    const card = `<div class="${pendiente ? 'portal-payment-alert' : 'portal-payment-ok'}">${pendiente ? '<strong>Pago pendiente</strong><span>' : '<span>'}${escapeHtml(portalData.billingNotice.message)}</span></div>`;
    // Sin facturas propias, el aviso REEMPLAZA el "No tienes pagos pendientes" (dos mensajes seguidos se contradecirían).
    if (pendingInvoices.length) document.getElementById('portal-pending-payment').insertAdjacentHTML('beforeend', `<div style="margin-top:10px">${card}</div>`);
    else document.getElementById('portal-pending-payment').innerHTML = card;
  }
  const invoicesSorted = historyInvoices;
  const invoiceDate = invoice => { const raw = invoice.issued_on || invoice.due_on; return raw ? fechaCorta(raw) : '—'; };
  document.getElementById('portal-invoices').innerHTML = invoicesSorted.length ? invoicesSorted.map(invoice => { const lines = (invoice.line_items || invoice.lineItems || []).map(line => `${escapeHtml(line.name || 'Sesión')} · ${money.format(Number(line.item_total || line.amount || 0))}`).join('<br>'); const estadoFactura = estadoDeFactura(invoice.status, invoice.paid_amount); const estado = Number(invoice.amount) === 0 ? 'Sin cargo' : estadoFactura.texto; return `<tr><td data-label="Concepto"><b>${escapeHtml(invoice.concept)}</b>${lines ? `<br><small class="invoice-line-detail">${lines}</small>` : ''}${invoice.invoice_number ? `<br><small>${escapeHtml(invoice.invoice_number)}</small>` : ''}</td><td data-label="Fecha">${invoiceDate(invoice)}</td><td data-label="Monto">${money.format(Number(invoice.amount))}</td><td data-label="Estado"><span class="estado-chip ${Number(invoice.amount) === 0 ? 'anulada' : estadoFactura.clase}">${estado}</span></td><td data-label="Comprobante"><button class="secondary session-use" data-invoice-pdf="${invoice.id}" data-invoice-number="${escapeHtml(invoice.invoice_number || invoice.id.slice(0, 8))}">Ver PDF</button></td></tr>`; }).join('') : '<tr><td colspan="5" class="empty">No hay facturas en este período.</td></tr>';
  const portalCount = document.getElementById('portal-notification-count'); portalCount.textContent = portalData.notifications.length; portalCount.hidden = !portalData.notifications.length;
}
async function loadPortalData() {
  const [summary, notifications, routineOffers] = await Promise.all([api('/api/portal/summary'), api('/api/notifications'), api('/api/portal/routine-offers').catch(() => [])]);
  portalData = { ...summary, notifications, routineOffers };
  portalWeightUnit = portalData.client?.weight_unit === 'lb' ? 'lb' : 'kg';
  if (portalData.heroPhotoUrl) applyHeroPhoto(portalData.heroPhotoUrl);
  // El expediente es la fuente de verdad del nombre. El usuario del portal
  // puede conservar un nombre antiguo, por eso se actualiza también el menú y
  // el avatar después de leer el expediente.
  if (currentUser && portalData.client?.full_name) {
    currentUser.fullName = portalData.client.full_name;
    currentUser.full_name = portalData.client.full_name;
    document.getElementById('portal-account-button').textContent = initials(portalData.client.full_name);
  }
  renderPortal(); showPendingBrowserNotification(notifications);
}
async function enterPortal(user) {
  const restoredView = portalViewFromHash(); currentUser = user; portalView(restoredView);
  document.getElementById('auth-screen').hidden = true; document.getElementById('app-shell').hidden = true; document.getElementById('portal-shell').hidden = false;
  document.getElementById('portal-account-button').textContent = initials(user.fullName || user.full_name || user.email);
  await loadPortalData(); portalNavigate(portalData?.demo ? 'portal-routines' : restoredView, { replace: true });
}
document.querySelectorAll('[data-portal-view]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); portalNavigate(link.dataset.portalView); }));
document.querySelectorAll('[data-portal-view-go]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); portalNavigate(link.dataset.portalViewGo); }));
document.getElementById('portal-notification-button').addEventListener('click', () => notificationCenter(true));
document.getElementById('portal-add-weight').addEventListener('click', portalWeightModal);
bindPortalPeriodControls('portal-period');
async function savePortalRoutineExercise(card, routineId, runNumber, exerciseIndex, completed, completeAll = false) {
  const completion = portalRoutineCompletion(routineId, runNumber);
  const elapsedBase = Number(completion?.elapsed_seconds || 0);
  const boxes = [...card.querySelectorAll('[data-portal-routine-exercise]')];
  const willComplete = completeAll || (completed && boxes.length > 0 && boxes.every(box => box.checked));
  const timerStarted = Boolean(routineTimerState(routineId, runNumber, elapsedBase)) || elapsedBase > 0;
  if (willComplete && !timerStarted) {
    toast('Inicia el cronómetro antes de completar esta rutina', true);
    return;
  }
  const elapsedSeconds = routineElapsed(routineId, runNumber, elapsedBase);
  card.classList.add('loading-state');
  try {
    const resultado = await api('/api/portal/routine-exercise-completions', { method: 'POST', body: {
      routineId, runNumber, completedOn: dateKey(today), exerciseIndex, completed, completeAll, elapsedSeconds
    } });
    if (resultado.routineCompleted) stopRoutineTimer(routineId, runNumber, elapsedSeconds);
    await loadPortalData();
    if (resultado.routineCompleted) showRoutineCelebration(card.querySelector('h3')?.textContent || 'Rutina', resultado.completedCount, resultado.totalExercises, elapsedSeconds);
    toast(resultado.routineCompleted ? `Ronda completada · ${formatRoutineElapsed(elapsedSeconds)}` : 'Ejercicio guardado');
  } catch (error) {
    card.classList.remove('loading-state');
    toast(error.message, true);
  }
}
async function iniciarRutinaPortal(start, card, routine, requestedRun) {
  if (start.disabled) return; start.disabled = true;
  try {
    const paused = routineTimerState(routine.id, requestedRun);
    const runNumber = paused ? requestedRun : await registrarInicio(routine, requestedRun);
    if (runNumber == null) return;
    // Los ejercicios llegan mientras corre la cuenta regresiva; la tarjeta se vuelve a dibujar con ellos.
    if (await runRoutineCountdown(card, routine.id, runNumber)) await loadPortalData();
  } catch (error) { toast(error.message, true); }
  finally { start.disabled = false; }
}
document.addEventListener('click', event => {
  const start = event.target.closest('[data-start-routine-timer]');
  if (start) {
    const card = start.closest('[data-portal-routine-card]');
    const runNumber = Number(start.dataset.runNumber || 1);
    const routine = (portalData?.routines || []).find(item => item.id === start.dataset.startRoutineTimer);
    if (card && routine) void iniciarRutinaPortal(start, card, routine, runNumber);
    return;
  }
  const finishPending = event.target.closest('[data-finish-pending-routine]');
  if (finishPending) {
    finishPending.disabled = true;
    void api('/api/portal/routine-finish-pending', { method: 'POST', body: { routineId: finishPending.dataset.finishPendingRoutine } })
      .then(async () => { await loadPortalData(); toast('Rutina marcada como completada'); })
      .catch(error => { toast(error.message, true); finishPending.disabled = false; });
    return;
  }
  const pause = event.target.closest('[data-pause-routine-timer]');
  if (pause) {
    const routineId = pause.dataset.pauseRoutineTimer; const runNumber = Number(pause.dataset.runNumber || 1); pause.disabled = true;
    pauseRoutineTimer(routineId, runNumber, Number(portalRoutineCompletion(routineId, runNumber)?.elapsed_seconds || 0));
    void loadPortalData();
    return;
  }
  const complete = event.target.closest('[data-complete-routine]');
  if (complete && !complete.disabled) {
    const card = complete.closest('[data-portal-routine-card]');
    if (card) void savePortalRoutineExercise(card, complete.dataset.completeRoutine, Number(complete.dataset.runNumber || 1), undefined, true, true);
  }
});
document.addEventListener('change', event => {
  const checkbox = event.target.closest('[data-portal-routine-exercise]');
  if (!checkbox) return;
  const card = checkbox.closest('[data-portal-routine-card]');
  if (!card) return;
  const routineId = checkbox.dataset.portalRoutineExercise;
  const runNumber = Number(checkbox.dataset.runNumber || 1); const completion = portalRoutineCompletion(routineId, runNumber);
  if (checkbox.checked && !routineTimerState(routineId, runNumber, completion?.elapsed_seconds || 0) && !(Number(completion?.elapsed_seconds) > 0)) {
    checkbox.checked = false;
    toast('Inicia el cronómetro antes de marcar ejercicios', true);
    return;
  }
  void savePortalRoutineExercise(card, routineId, runNumber, Number(checkbox.dataset.exerciseIndex), checkbox.checked);
});
document.addEventListener('submit', async event => {
  const feedbackForm = event.target.closest('[data-portal-routine-feedback]');
  if (feedbackForm) {
    event.preventDefault(); const form = new FormData(feedbackForm);
    try {
      feedbackForm.classList.add('loading-state');
      await api('/api/portal/routine-feedback', { method: 'POST', body: { routineId: feedbackForm.dataset.portalRoutineFeedback, runNumber: Number(feedbackForm.dataset.runNumber || 1), completedOn: dateKey(today), feeling: form.get('feeling') || null, difficulty: form.get('difficulty') || null, feedback: form.get('feedback').trim() || null } });
      await loadPortalData(); toast('Feedback enviado a Eileen');
    } catch (error) { toast(error.message, true); feedbackForm.classList.remove('loading-state'); }
    return;
  }
  const sessionForm = event.target.closest('[data-portal-session]'); if (!sessionForm) return;
  event.preventDefault(); const form = sessionForm; const completed = form.elements.completed.checked; const completionPercent = completed ? Number(form.elements.completionPercent.value) : 0;
  try {
    form.classList.add('loading-state');
    await api(`/api/portal/sessions/${sessionForm.dataset.portalSession}/compliance`, { method: 'PATCH', body: { completed, completionPercent } });
    await loadPortalData(); toast('Cumplimiento actualizado');
  } catch (error) { toast(error.message, true); form.classList.remove('loading-state'); }
});
window.addEventListener('popstate', () => { if (currentUser?.role === 'client') portalView(portalViewFromHash()); });
window.addEventListener('hashchange', () => { if (currentUser?.role === 'client') portalView(portalViewFromHash()); });

const lastEmailKey = 'eileen-lifestyle-ultimo-correo';
const rememberEmail = email => { try { if (email) localStorage.setItem(lastEmailKey, String(email).toLowerCase()); } catch { /* sin almacenamiento: no pasa nada */ } };
const rememberedEmail = () => { try { return localStorage.getItem(lastEmailKey) || ''; } catch { return ''; } };
function showAuth(setupRequired) {
  document.getElementById('auth-screen').hidden = false; document.getElementById('app-shell').hidden = true; document.getElementById('portal-shell').hidden = true;
  document.getElementById('setup-form').hidden = !setupRequired; document.getElementById('login-form').hidden = setupRequired; document.getElementById('reset-form').hidden = true;
  document.getElementById('access-link-form').hidden = true;
  document.getElementById('auth-title').textContent = setupRequired ? 'Preparemos tu espacio' : 'Bienvenida de nuevo';
  document.getElementById('auth-copy').textContent = setupRequired ? 'Crea la primera cuenta administradora de Eileen Lifestyle.' : 'Accede al centro de control de clientes, sesiones y facturación.';
  // Quien ya entró alguna vez en este aparato no vuelve a escribir su correo: solo la contraseña.
  const loginEmail = document.querySelector('#login-form [name="email"]'); const recordado = rememberedEmail();
  if (loginEmail && recordado && !loginEmail.value) { loginEmail.value = recordado; document.querySelector('#login-form [name="password"]')?.focus(); }
}
async function enterApp(user) {
  if (user.role === 'client') return enterPortal(user);
  const restoredView = viewFromHash();
  currentUser = user; view(restoredView); document.getElementById('auth-screen').hidden = true; document.getElementById('portal-shell').hidden = true; document.getElementById('app-shell').hidden = false;
  document.querySelectorAll('.superadmin-only').forEach(el => { el.hidden = user.role !== 'superadmin'; });
  document.getElementById('account-button').textContent = initials(user.fullName || user.full_name || user.email);
  await loadData(); renderAll(); navigate(restoredView, { replace: true }); showGoogleCalendarReturn(); startCalendarSynchronization();
  if (typeof maybeShowWhatsNew === 'function') maybeShowWhatsNew();
}
document.getElementById('login-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = new FormData(event.target); const errorBox = document.getElementById('login-error'); errorBox.textContent = '';
  try {
    event.target.classList.add('loading-state');
    const result = await api('/api/auth/login', { method: 'POST', auth: false, body: { email: form.get('email'), password: form.get('password') } });
    authToken = result.token; localStorage.setItem(authKey, authToken); rememberEmail(form.get('email')); await enterApp(result.user);
  } catch (error) { errorBox.textContent = error.message; } finally { event.target.classList.remove('loading-state'); }
});
document.getElementById('show-reset').addEventListener('click', () => {
  document.getElementById('login-form').hidden = true; document.getElementById('reset-form').hidden = false;
  document.getElementById('auth-title').textContent = 'Restablecer acceso'; document.getElementById('auth-copy').textContent = 'Define una contraseña nueva usando el token privado guardado en Railway.';
});
document.getElementById('cancel-reset').addEventListener('click', () => showAuth(false));
document.getElementById('reset-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = new FormData(event.target); const errorBox = document.getElementById('reset-error'); errorBox.textContent = '';
  try {
    event.target.classList.add('loading-state');
    const result = await api('/api/auth/reset-password', { method: 'POST', auth: false, headers: { 'x-setup-token': form.get('setupToken') }, body: { email: form.get('email'), password: form.get('password') } });
    authToken = result.token; localStorage.setItem(authKey, authToken); await enterApp(result.user); toast('Contraseña actualizada');
  } catch (error) { errorBox.textContent = error.message; } finally { event.target.classList.remove('loading-state'); }
});
document.getElementById('setup-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = new FormData(event.target); const errorBox = document.getElementById('setup-error'); errorBox.textContent = '';
  try {
    event.target.classList.add('loading-state');
    const result = await api('/api/auth/setup', { method: 'POST', auth: false, headers: { 'x-setup-token': form.get('setupToken') }, body: { fullName: form.get('fullName'), email: form.get('email'), password: form.get('password') } });
    authToken = result.token; localStorage.setItem(authKey, authToken); await enterApp(result.user); toast('Cuenta administradora creada');
  } catch (error) { errorBox.textContent = error.message; } finally { event.target.classList.remove('loading-state'); }
});
const logout = () => {
  stopCalendarSynchronization(); borradoresDeRutina.borrarTodos();
  localStorage.removeItem(authKey); localStorage.removeItem(legacyAuthKey); authToken = null; currentUser = null; portalData = null;
  data = { clients: [], invoices: [], sessions: [], routines: [], plans: [], compliance: { compliancePercent: 0, activities: 0, clients: [] }, demoSummary: null, contractSummary: { contracts: [] }, notifications: [], googleCalendar: { configured: false, connected: false, sessions: { synced: 0, pending: 0, failed: 0 } } }; showAuth(false);
};
// El avatar cerraba la sesión de un toque, sin aviso: un roce al buscar el
// menú te sacaba de la aplicación. Ahora abre la cuenta y salir es explícito.
function accountMenu() {
  const nombre = currentUser?.fullName || currentUser?.full_name || '';
  const rol = currentUser?.role === 'client' ? 'Cliente' : currentUser?.role === 'superadmin' ? 'Superadmin' : currentUser?.role === 'admin' ? 'Administradora' : 'Entrenadora';
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">TU CUENTA</p><h2>${escapeHtml(nombre || 'Sesión activa')}</h2>
    <div class="account-card"><div><b>${escapeHtml(currentUser?.email || '')}</b><small>${rol}</small></div><span class="initials">${initials(nombre || currentUser?.email || '')}</span></div>
    <button class="secondary wide-button" id="account-change-email">Cambiar correo</button>
    <button class="secondary wide-button" id="account-change-password">Cambiar contraseña</button>
    ${currentUser?.role !== 'client' ? '<button class="secondary wide-button" id="account-help">💡 Centro de ayuda</button><button class="secondary wide-button" id="account-news">✨ Novedades</button><button class="secondary wide-button" id="demo-contact-settings">Ajustes de la cuenta</button>' : ''}<button class="secondary wide-button" id="account-logout">Cerrar sesión</button>`;
  openModal(box);
  document.getElementById('account-change-email')?.addEventListener('click', accountChangeEmail);
  document.getElementById('account-change-password')?.addEventListener('click', accountChangePassword);
  document.getElementById('demo-contact-settings')?.addEventListener('click', accountDemoSettings);
  document.getElementById('account-help')?.addEventListener('click', () => openHelp());
  document.getElementById('account-news')?.addEventListener('click', () => openWhatsNew());
  document.getElementById('account-logout').onclick = () => { modal.close(); logout(); };
}
function accountChangeEmail() {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">CAMBIAR CORREO</p><h2>Nuevo correo electrónico</h2>
    <form id="change-email-form">
      <label>Contraseña actual<input name="currentPassword" type="password" required autocomplete="current-password" /></label>
      <label>Nuevo correo<input name="newEmail" type="email" required autocomplete="email" /></label>
      <p class="form-error" id="change-email-error"></p>
      <button class="primary wide-button">Guardar nuevo correo</button>
      <button type="button" class="secondary wide-button" id="change-email-back">← Volver</button>
    </form>`;
  openModal(box);
  box.querySelector('#change-email-back').onclick = () => { modal.close(); accountMenu(); };
  box.querySelector('#change-email-form').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target); const errEl = box.querySelector('#change-email-error'); errEl.textContent = '';
    try {
      e.target.classList.add('loading-state');
      const result = await api('/api/auth/change-email', { method: 'POST', body: { currentPassword: fd.get('currentPassword'), newEmail: fd.get('newEmail') } });
      authToken = result.token; localStorage.setItem(authKey, authToken); currentUser = result.user;
      modal.close(); toast('Correo actualizado');
    } catch (err) { errEl.textContent = err.message; } finally { e.target.classList.remove('loading-state'); }
  };
}
function accountChangePassword() {
  const box = document.createElement('div');
  box.innerHTML = `<p class="eyebrow">CAMBIAR CONTRASEÑA</p><h2>Nueva contraseña</h2>
    <form id="change-password-form">
      <label>Contraseña actual<input name="currentPassword" type="password" required autocomplete="current-password" /></label>
      <label>Nueva contraseña (mín. 10 caracteres)<input name="newPassword" type="password" required minlength="10" autocomplete="new-password" /></label>
      <label>Confirmar nueva contraseña<input name="confirmPassword" type="password" required minlength="10" autocomplete="new-password" /></label>
      <p class="form-error" id="change-password-error"></p>
      <button class="primary wide-button">Guardar nueva contraseña</button>
      <button type="button" class="secondary wide-button" id="change-password-back">← Volver</button>
    </form>`;
  openModal(box);
  box.querySelector('#change-password-back').onclick = () => { modal.close(); accountMenu(); };
  box.querySelector('#change-password-form').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target); const errEl = box.querySelector('#change-password-error'); errEl.textContent = '';
    if (fd.get('newPassword') !== fd.get('confirmPassword')) { errEl.textContent = 'Las contraseñas no coinciden'; return; }
    try {
      e.target.classList.add('loading-state');
      const result = await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword') } });
      authToken = result.token; localStorage.setItem(authKey, authToken);
      modal.close(); toast('Contraseña actualizada. Se cerró la sesión en los demás aparatos.');
    } catch (err) { errEl.textContent = err.message; } finally { e.target.classList.remove('loading-state'); }
  };
}
function renderAudit() {
  const root = document.getElementById('audit-root');
  root.innerHTML = '<div class="section-heading"><p class="eyebrow">REGISTRO DE CAMBIOS</p></div><div class="toolbar"><select id="audit-type-filter" aria-label="Tipo"><option value="all">Todos</option><option value="access">Accesos</option><option value="destructive">Borrados</option><option value="billing">Facturación</option><option value="routine">Rutinas</option></select><input id="audit-email-filter" type="search" placeholder="Filtrar por correo…" /><input id="audit-since-filter" type="date" /></div><div id="audit-table-wrap" class="table-wrap"><p class="empty">Cargando…</p></div>';
  const typeFilter = root.querySelector('#audit-type-filter');
  const emailFilter = root.querySelector('#audit-email-filter');
  const sinceFilter = root.querySelector('#audit-since-filter');
  let allEntries = [];
  const renderTable = () => {
    const type = typeFilter.value;
    const email = emailFilter.value.trim().toLowerCase();
    const since = sinceFilter.value;
    let filtered = allEntries;
    if (type !== 'all') filtered = filtered.filter(e => e._source === type);
    if (email) filtered = filtered.filter(e => (e.email || e.user_email || '').toLowerCase().includes(email));
    if (since) filtered = filtered.filter(e => e._at >= since);
    const wrap = root.querySelector('#audit-table-wrap');
    if (!filtered.length) { wrap.innerHTML = '<p class="empty">Sin registros para estos filtros.</p>'; return; }
    wrap.innerHTML = `<table class="stack-mobile"><thead><tr><th>Fecha</th><th>Tipo</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>${filtered.slice(0, 200).map(e => `<tr><td>${fechaHoraPanama(e._at)}</td><td><span class="badge badge-${e._source}">${e._source === 'access' ? 'Acceso' : e._source === 'destructive' ? 'Cambio' : e._source === 'routine' ? 'Rutina' : 'Facturación'}</span></td><td>${escapeHtml(e.email || e.user_email || '—')}</td><td>${escapeHtml(e._action)}</td><td class="audit-detail">${escapeHtml(e._detail)}</td></tr>`).join('')}</tbody></table>`;
  };
  typeFilter.onchange = renderTable; emailFilter.oninput = renderTable; sinceFilter.onchange = renderTable;
  Promise.all([
    api('/api/auth-attempts?limit=300').catch(() => []),
    api('/api/audit-log?limit=200').catch(() => []),
    api('/api/billing/audit?limit=200').catch(() => ({ entries: [] }))
  ]).then(([attempts, auditLog, billingAudit]) => {
    const entries = [];
    for (const a of attempts) entries.push({ _source: 'access', _at: a.created_at, email: a.email, _action: a.succeeded ? 'Login exitoso' : 'Login fallido', _detail: `desde ${a.ip || '?'}` });
    const auditActionLabel = { DELETE: 'Eliminó', PATCH: 'Actualizó', POST: 'Creó', PUT: 'Actualizó',
      CREATE_BILLING_SUBSCRIPTION: 'Creó suscripción', UPDATE_BILLING_SUBSCRIPTION: 'Actualizó suscripción', CLOSE_BILLING_SUBSCRIPTION: 'Cerró suscripción',
      REPLACE_BILLING_SUBSCRIPTION: 'Reemplazó suscripción', CORRECT_BILLING_SUBSCRIPTION_PRICE: 'Corrigió monto de suscripción',
      UPDATE_CLIENT_MONTHLY_AMOUNT: 'Cambió monto mensual',
      'routine_delivery.send': 'Envió rutina', 'routine_delivery.retract': 'Retiró rutina',
      'routine.completed': 'Completó rutina', 'routine.completed_by_admin': 'Completó rutina (admin)',
      CORRECT_ROUTINE_DURATION: 'Corrigió duración de rutina' };
    const auditRouteLabel = { '/api/sessions/:id': 'sesión', '/api/clients/:id': 'cliente', '/api/routines/:id': 'rutina',
      '/api/billing-subscriptions/:id': 'suscripción', '/api/clients/:id/billing-subscriptions': 'suscripción', '/api/invoices/:id': 'factura' };
    const extractName = d => d?.next?.beneficiaryName || d?.next?.payerName || d?.previous?.beneficiaryName || d?.clientName || d?.full_name || d?.name || null;
    for (const a of (Array.isArray(auditLog) ? auditLog : [])) {
      const d = typeof a.detail === 'string' ? (() => { try { return JSON.parse(a.detail); } catch { return null; } })() : (a.detail || null);
      const verb = auditActionLabel[a.action] || a.action;
      const isRoutine = a.action?.startsWith('routine');
      const entity = isRoutine ? '' : (auditRouteLabel[a.route] || a.route?.split('/').pop()?.replace(/:id$/, '') || '');
      const nombre = isRoutine ? (d?.clientName || null) : (extractName(d) || a.target_name || null);
      let action;
      if (isRoutine) {
        const titulo = d?.routineTitle || '';
        action = nombre && titulo ? `${verb} "${titulo}" · ${nombre}` : nombre ? `${verb} · ${nombre}` : titulo ? `${verb} "${titulo}"` : verb;
      } else {
        action = nombre ? `${verb} ${entity} de ${nombre}` : `${verb} ${entity}`;
      }
      const detailParts = [];
      if (isRoutine) {
        if (d?.exerciseCount != null) detailParts.push(`${d.exerciseCount} ejercicio${d.exerciseCount > 1 ? 's' : ''}`);
        if (d?.exercises != null) detailParts.push(`${d.exercises} ejercicio${d.exercises > 1 ? 's' : ''}`);
        if (d?.kind) detailParts.push(d.kind);
        if (d?.elapsedSeconds != null) { const m = Math.round(d.elapsedSeconds / 60); detailParts.push(`${m} min`); }
        if (d?.countsAsClass) detailParts.push('cuenta como clase');
        if (d?.completedOn) detailParts.push(billingDateText(d.completedOn));
      } else {
        if (d?.next?.price != null) detailParts.push(`$${Number(d.next.price).toFixed(2)}`);
        if (d?.next?.startsOn) detailParts.push(`desde ${billingDateText(d.next.startsOn)}`);
        if (d?.next?.endsOn) detailParts.push(`hasta ${billingDateText(d.next.endsOn)}`);
        if (d?.previous?.price != null && d?.next?.price != null && d.previous.price !== d.next.price) detailParts.unshift(`$${Number(d.previous.price).toFixed(2)} → $${Number(d.next.price).toFixed(2)}`);
      }
      entries.push({ _source: isRoutine ? 'routine' : 'destructive', _at: a.created_at, user_email: a.user_email, _action: action, _detail: detailParts.length ? detailParts.join(' · ') : '' });
    }
    const bEntries = billingAudit.entries || billingAudit;
    const billingActionLabel = { CREATE_INVOICE: 'Creó factura', VOID_INVOICE: 'Anuló factura', CREATE_PAYMENT: 'Registró pago', VOID_PAYMENT: 'Anuló pago',
      APPLY_PAYMENT: 'Aplicó pago', REVERSE_APPLICATION: 'Reversó aplicación', REDISTRIBUTE_INVOICE: 'Redistribuyó factura',
      CREATE_BILLING_SUBSCRIPTION: 'Creó suscripción', CLOSE_BILLING_SUBSCRIPTION: 'Cerró suscripción', UPDATE_BILLING_SUBSCRIPTION: 'Actualizó suscripción',
      REPLACE_BILLING_SUBSCRIPTION: 'Reemplazó suscripción', CORRECT_BILLING_SUBSCRIPTION_PRICE: 'Corrigió monto' };
    for (const a of (Array.isArray(bEntries) ? bEntries : [])) {
      const d = typeof a.detail === 'string' ? (() => { try { return JSON.parse(a.detail); } catch { return null; } })() : (a.detail || null);
      const verb = billingActionLabel[a.action] || a.action;
      const code = d?.code || '';
      const nombre = a.payerName || d?.payerName || extractName(d) || '';
      const action = code && nombre ? `${verb} ${code} · ${nombre}` : code ? `${verb} ${code}` : nombre ? `${verb} · ${nombre}` : verb;
      const detailParts = [];
      if (d?.amount != null) detailParts.push(`$${Number(d.amount).toFixed(2)}`);
      else if (d?.total != null) detailParts.push(`$${Number(d.total).toFixed(2)}`);
      if (d?.method) detailParts.push(d.method);
      if (d?.kind) detailParts.push(d.kind);
      if (d?.reason) detailParts.push(d.reason);
      if (d?.lines) detailParts.push(`${d.lines} línea${d.lines > 1 ? 's' : ''}`);
      entries.push({ _source: 'billing', _at: a.at, user_email: a.user, _action: action, _detail: detailParts.join(' · ') });
    }
    entries.sort((a, b) => new Date(b._at) - new Date(a._at));
    allEntries = entries;
    renderTable();
  });
}
function renderDiagnostics() {
  const root = document.getElementById('diagnostics-root');
  root.innerHTML = '<div class="section-heading"><p class="eyebrow">ESTADO DEL SISTEMA</p></div><div id="diag-health" class="metrics"></div><div class="dashboard-grid" id="diag-panels"></div>';
  api('/api/superadmin/diagnostics').then(d => {
    const h = d.health;
    const dot = status => status === 'ok' || status === 'ready' || status === 'configured' ? '<span class="online-dot"></span>' : '<span class="online-dot offline"></span>';
    root.querySelector('#diag-health').innerHTML = `
      <article>${dot(h.database)}<span>Base de datos</span><strong>${h.database}</strong><small>${h.databaseTime ? fechaHoraPanama(h.databaseTime) : ''}</small></article>
      <article>${dot(h.storage)}<span>Almacenamiento</span><strong>${h.storage}</strong></article>
      <article>${dot(h.push)}<span>Push</span><strong>${h.push}</strong></article>
      <article>${dot(h.googleCalendar)}<span>Google Calendar</span><strong>${h.googleCalendar}</strong></article>`;
    const be = d.billingEngine;
    const auth = d.auth;
    const srv = d.server;
    root.querySelector('#diag-panels').innerHTML = `
      <article class="card"><div class="card-head"><div><h3>Motor de facturación</h3></div></div>
        <div class="diag-kv"><b>Estado:</b> <span class="badge">${be.state}</span></div>
        <div class="diag-kv"><b>Genera facturas:</b> ${be.newWrites ? 'Sí' : 'No'}</div>
        <div class="diag-kv"><b>Intervalo:</b> cada ${be.intervalMinutes} min</div>
      </article>
      <article class="card"><div class="card-head"><div><h3>Autenticación</h3></div></div>
        <div class="diag-kv"><b>Fallos (última hora):</b> ${auth.recent_failures}</div>
        <div class="diag-kv"><b>Correos bloqueados:</b> ${auth.blocked_emails}</div>
        <div class="diag-kv"><b>IPs bloqueadas:</b> ${auth.blocked_ips}</div>
        <button class="secondary" id="diag-clear-blocks">Limpiar bloqueos</button>
      </article>
      <article class="card"><div class="card-head"><div><h3>Servidor</h3></div></div>
        <div class="diag-kv"><b>Uptime:</b> ${Math.floor(srv.uptime / 3600)}h ${Math.floor((srv.uptime % 3600) / 60)}m</div>
        <div class="diag-kv"><b>Node:</b> ${srv.nodeVersion}</div>
        <div class="diag-kv"><b>Inicio:</b> ${fechaHoraPanama(srv.startedAt)}</div>
      </article>
      <article class="card wide"><div class="card-head"><div><h3>Herramientas</h3></div></div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px">
          <button class="primary" id="diag-trigger-billing">Generar facturación ahora</button>
          <button class="secondary" id="diag-show-candidates">Ver candidatos pendientes</button>
          <button class="secondary" id="diag-show-pending-timers">Cronómetros pendientes</button>
          <button class="secondary" id="diag-reset-password">Restablecer contraseña</button>
        </div>
        <div id="diag-candidates" style="margin-top:12px"></div>
        <div id="diag-pending-timers" style="margin-top:12px"></div>
        <div id="diag-reset-form" style="margin-top:12px" hidden></div>
      </article>`;
    root.querySelector('#diag-clear-blocks')?.addEventListener('click', async () => {
      const email = prompt('Correo a desbloquear (vacío = todos):');
      if (email === null) return;
      try {
        const result = await api('/api/superadmin/clear-auth-blocks', { method: 'POST', body: { email: email || undefined } });
        toast(`Bloqueos eliminados: ${result.deleted}`); renderDiagnostics();
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#diag-trigger-billing')?.addEventListener('click', async () => {
      try {
        const result = await api('/api/superadmin/trigger-billing', { method: 'POST' });
        toast(`Facturación ejecutada: ${result.generated} generadas`); renderDiagnostics();
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#diag-show-candidates')?.addEventListener('click', async () => {
      const div = root.querySelector('#diag-candidates');
      div.innerHTML = '<p class="empty">Cargando candidatos…</p>';
      try {
        const candidates = await api('/api/superadmin/billing-candidates');
        if (!candidates.length) { div.innerHTML = '<p class="empty">No hay candidatos pendientes.</p>'; return; }
          const statusLabel = { emitir: 'Emitir', programada: 'Programada', omitida: 'Omitida', sin_cargo: 'Sin cargo', sin_referencia: 'Sin referencia' };
          div.innerHTML = `<table class="stack-mobile"><thead><tr><th>Pagador</th><th>Total</th><th>Ciclo</th><th>Estado</th></tr></thead><tbody>${candidates.map(c => `<tr><td>${escapeHtml(c.payerName)}</td><td>$${Number(c.total).toFixed(2)}</td><td>${billingDateText(c.cycleStart)}</td><td>${statusLabel[c.status] || c.status}${c.reason ? `<br><small>${escapeHtml(c.reason)}</small>` : ''}</td></tr>`).join('')}</tbody></table>`;
      } catch (err) { div.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`; }
    });
    root.querySelector('#diag-show-pending-timers')?.addEventListener('click', async () => {
      const div = root.querySelector('#diag-pending-timers');
      div.innerHTML = '<p class="empty">Cargando cronómetros…</p>';
      try {
        const timers = await api('/api/routines/pending-timers');
        if (!timers.length) { div.innerHTML = '<p class="empty">No hay cronómetros pendientes.</p>'; return; }
        const formatDuration = s => { const m = Math.floor(s / 60); const sec = s % 60; return `${m}m ${sec}s`; };
        div.innerHTML = `<table class="stack-mobile"><thead><tr><th>Cliente</th><th>Rutina</th><th>Fecha</th><th>Tiempo</th><th>Ejercicios</th><th></th></tr></thead><tbody>${timers.map(t => `<tr><td>${escapeHtml(t.client_name)}</td><td>${escapeHtml(t.routine_title)}</td><td>${billingDateText(t.completed_on)}</td><td>${formatDuration(t.elapsed_seconds)}</td><td>${t.exercises_done || 0}/${t.total_exercises || '?'}</td><td><button class="primary small" data-complete-timer="${t.id}">Completar</button></td></tr>`).join('')}</tbody></table>`;
        div.querySelectorAll('[data-complete-timer]').forEach(btn => btn.onclick = async () => {
          if (!confirm('¿Completar esta rutina con el tiempo registrado?')) return;
          try { await api('/api/routines/complete-pending', { method: 'POST', body: { timerSessionId: btn.dataset.completeTimer } }); toast('Rutina completada'); root.querySelector('#diag-show-pending-timers').click(); } catch (err) { toast(err.message, true); }
        });
      } catch (err) { div.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`; }
    });
    root.querySelector('#diag-reset-password')?.addEventListener('click', async () => {
      const div = root.querySelector('#diag-reset-form');
      if (!div.hidden) { div.hidden = true; return; }
      div.hidden = false;
      try {
        const users = await api('/api/superadmin/users');
        div.innerHTML = `<form id="diag-reset-pw-form"><label>Usuario<select name="userId">${users.map(u => `<option value="${u.id}">${escapeHtml(u.full_name || u.email)} (${u.role})</option>`).join('')}</select></label><label>Nueva contraseña (mín. 10)<input name="newPassword" type="password" minlength="10" required /></label><button class="primary">Restablecer</button></form>`;
        div.querySelector('#diag-reset-pw-form').onsubmit = async e => {
          e.preventDefault(); const fd = new FormData(e.target);
          try {
            const result = await api('/api/superadmin/reset-user-password', { method: 'POST', body: { userId: fd.get('userId'), newPassword: fd.get('newPassword') } });
            toast(`Contraseña restablecida para ${result.email}`); div.hidden = true;
          } catch (err) { toast(err.message, true); }
        };
      } catch (err) { div.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`; }
    });
  }).catch(err => {
    root.querySelector('#diag-panels').innerHTML = `<p class="form-error">Error cargando diagnósticos: ${escapeHtml(err.message)}</p>`;
  });
}
async function accountDemoSettings() {
  const box = document.createElement('div'); box.innerHTML = '<p class="eyebrow">AJUSTES DE LA CUENTA</p><h2>Ajustes de la cuenta</h2><form id="demo-settings-form"><label>WhatsApp de Eileen<input name="contactWhatsapp" inputmode="numeric" placeholder="Código de país + número" /></label><small>Solo dígitos con código de país. Déjalo vacío para ocultar "Hablar con Eileen".</small><p class="eyebrow" style="margin-top:20px">DATOS PARA CONTRATOS</p><label>Nombre legal<input name="legalName" /></label><label>Identificación legal<input name="legalId" /></label><label>Domicilio legal<textarea name="legalAddress" rows="2"></textarea></label><label>Ciudad del contrato<input name="contractCity" /></label><small>Estos datos se guardan en Ajustes de la cuenta y no se incluyen en el código de la aplicación.</small><section class="signature-preview"><b>Firma de Eileen para contratos</b><div id="owner-signature-preview"><span class="signature-status">Sin firma guardada. Los contratos se pueden enviar y mostrarán el espacio pendiente.</span></div><button type="button" class="secondary wide-button" id="owner-signature-edit">Dibujar o subir firma</button></section><section class="signature-preview"><b>Foto de portada del sitio</b><small>Aparece en tu panel y en el portal de tus clientes.</small><div id="hero-photo-preview"><span class="signature-status">Usando la foto predeterminada</span></div><label class="secondary wide-button" style="cursor:pointer;display:block;text-align:center;margin-top:8px">Subir foto<input type="file" id="hero-photo-upload" accept="image/jpeg,image/png,image/webp" style="display:none" /></label><button type="button" class="secondary wide-button" id="hero-photo-delete" hidden>Eliminar foto personalizada</button></section><button class="primary wide-button">Guardar ajustes</button></form>';
  openModal(box);
  try {
    const settings = await api('/api/account-settings'); for (const [name, key] of [['contactWhatsapp', 'contact_whatsapp'], ['legalName', 'legal_name'], ['legalId', 'legal_id'], ['legalAddress', 'legal_address'], ['contractCity', 'contract_city']]) box.querySelector(`[name="${name}"]`).value = settings[key] || '';
    if (settings.has_owner_signature) { const signature = await api('/api/account-settings/signature'); box.querySelector('#owner-signature-preview').innerHTML = `<img alt="Firma guardada de Eileen" src="${signature.imageData}" /><span class="signature-status">Firma privada guardada${settings.owner_signature_updated_at ? ` · ${fechaHoraPanama(settings.owner_signature_updated_at)}` : ''}</span>`; }
    if (settings.has_hero_photo) { const heroData = await api('/api/account-settings/hero-photo'); box.querySelector('#hero-photo-preview').innerHTML = `<img src="${escapeHtml(heroData.url)}" alt="Foto de portada actual" style="max-height:120px;width:100%;border-radius:8px;object-fit:cover" /><span class="signature-status">Foto personalizada guardada</span>`; box.querySelector('#hero-photo-delete').hidden = false; }
  } catch (error) { if (error.status !== 404) toast(error.message, true); }
  box.querySelector('#owner-signature-edit').onclick = async () => {
    const signature = await openSignatureCapture({ title: 'Firma de Eileen', allowUpload: true, previewName: box.querySelector('[name="legalName"]').value, previewLegalId: box.querySelector('[name="legalId"]').value }); if (!signature) return;
    try { await api('/api/account-settings/signature', { method: 'POST', body: signature }); box.querySelector('#owner-signature-preview').innerHTML = `<img alt="Firma guardada de Eileen" src="${signature.imageData}" /><span class="signature-status">Firma privada guardada ahora</span>`; toast('Firma de Eileen guardada'); }
    catch (error) { toast(error.message, true); }
  };
  box.querySelector('#hero-photo-upload').addEventListener('change', event => {
    const file = event.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = await api('/api/account-settings/hero-photo', { method: 'POST', body: { imageData: reader.result } });
        box.querySelector('#hero-photo-preview').innerHTML = `<img src="${escapeHtml(result.url)}" alt="Foto de portada actual" style="max-height:120px;width:100%;border-radius:8px;object-fit:cover" /><span class="signature-status">Foto guardada</span>`;
        box.querySelector('#hero-photo-delete').hidden = false;
        applyHeroPhoto(result.url); toast('Foto de portada guardada');
      } catch (error) { toast(error.message, true); }
    };
    reader.readAsDataURL(file);
  });
  box.querySelector('#hero-photo-delete').addEventListener('click', async () => {
    try {
      await api('/api/account-settings/hero-photo', { method: 'DELETE' });
      box.querySelector('#hero-photo-preview').innerHTML = '<span class="signature-status">Usando la foto predeterminada</span>';
      box.querySelector('#hero-photo-delete').hidden = true;
      applyHeroPhoto('./assets/eleen-training.jpg'); toast('Foto de portada eliminada');
    } catch (error) { toast(error.message, true); }
  });
  box.querySelector('form').addEventListener('submit', async event => { event.preventDefault(); const values = new FormData(event.currentTarget); try { await api('/api/account-settings', { method: 'PATCH', body: { contactWhatsapp: values.get('contactWhatsapp'), legalName: values.get('legalName'), legalId: values.get('legalId'), legalAddress: values.get('legalAddress'), contractCity: values.get('contractCity') } }); modal.close(); toast('Ajustes de la cuenta guardados'); } catch (error) { toast(error.message, true); } });
}
document.getElementById('account-button').addEventListener('click', accountMenu);
document.getElementById('portal-account-button').addEventListener('click', accountMenu);
document.getElementById('google-calendar-connect').addEventListener('click', googleCalendarAction);
document.getElementById('google-calendar-disconnect').addEventListener('click', disconnectGoogleCalendar);
// El token viaja en el fragmento y no en la ruta: lo que va después de # no
// llega al servidor ni queda en sus registros.
const accessTokenFromHash = () => (location.hash.match(/^#acceso=([A-Za-z0-9]+)$/) || [])[1] || null;

async function showAccessLink(token) {
  document.getElementById('auth-screen').hidden = false;
  document.getElementById('app-shell').hidden = true; document.getElementById('portal-shell').hidden = true;
  for (const id of ['login-form', 'setup-form', 'reset-form']) document.getElementById(id).hidden = true;
  // El formulario se muestra solo cuando el enlace ya está verificado: antes no tiene a quién enviar la contraseña.
  const form = document.getElementById('access-link-form'); form.hidden = true;
  const errorBox = document.getElementById('access-link-error');

  try {
    const info = await api(`/api/auth/access-link/${token}`, { auth: false });
    document.getElementById('auth-title').textContent = 'Define tu contraseña';
    document.getElementById('auth-copy').textContent = 'Elige una contraseña para entrar a tu portal. Solo tú la conocerás.';
    document.getElementById('access-link-greeting').textContent = `${info.clientName} · ${info.email}`;
    form.hidden = false;
    // La sesión guardada se cierra sólo ahora, con el enlace ya confirmado.
    // Hacerlo antes sacaba de su cuenta a quien tocara un enlace vencido, que
    // suele ser la entrenadora volviendo a un mensaje viejo.
    if (authToken) { localStorage.removeItem(authKey); authToken = null; }
  } catch (error) {
    form.hidden = true;
    showAuth(false);
    // El enlace sirve una sola vez y vence a las 48 horas: quien lo toca de nuevo suele ser alguien que YA creó su contraseña.
    // No se le deja en un callejón: se le dice qué hacer y se le deja a un paso de entrar (con su correo ya escrito).
    document.getElementById('auth-title').textContent = 'Este enlace ya se usó o venció';
    document.getElementById('auth-copy').textContent = error.status && ![400, 404, 410].includes(error.status)
      ? error.message
      : 'No pasa nada. Si ya creaste tu contraseña, entra con tu correo y tu contraseña. Si no la recuerdas o el enlace venció, pídele a tu entrenadora uno nuevo.';
    // El enlace inservible se limpia de la barra para que recargar no repita
    // el error, y quede la pantalla normal de acceso.
    history.replaceState(null, '', location.pathname);
    // Si había sesión, no se perdió: se continúa con ella.
    if (authToken) {
      const actual = await api('/api/me').catch(() => null);
      if (actual) { form.hidden = true; return enterApp(actual.user); }
    }
    return;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault(); errorBox.textContent = '';
    const values = new FormData(event.target);
    if (values.get('password') !== values.get('confirm')) { errorBox.textContent = 'Las dos contraseñas no coinciden.'; return; }
    try {
      event.target.classList.add('loading-state');
      const result = await api(`/api/auth/access-link/${token}`, { method: 'POST', auth: false, body: { password: values.get('password') } });
      authToken = result.token; localStorage.setItem(authKey, authToken); rememberEmail(result.user.email);
      history.replaceState(null, '', location.pathname);
      form.hidden = true;
      await enterApp(result.user);
      // Bienvenida con la dirección del portal y la guía del acceso directo: el enlace ya no sirve, esto es lo que le queda para volver.
      if (typeof portalWelcome === 'function') portalWelcome(); else toast('Contraseña guardada');
    } catch (error) { errorBox.textContent = error.message; event.target.classList.remove('loading-state'); }
  }, { once: false });
}

// ── Usos vistos por el cliente: los mismos textos en el enlace y en el portal ──────────────────────
const usosAviso = uses => uses.max == null || uses.active || !uses.left ? '' : `<p class="routine-uses-note">${uses.left === 1 ? `Te queda <b>1 uso</b>${uses.max > 1 ? ` de ${uses.max}` : ''}` : `Te quedan <b>${uses.left} usos</b>${uses.max > uses.left ? ` de ${uses.max}` : ''}`}. Al tocar «Iniciar» gastas uno: hazlo cuando vayas a entrenar. Si cierras y vuelves hoy, continúas donde ibas.</p>`;
const usosAgotados = uses => uses.max != null && uses.left === 0 && !uses.active;
const usosAgotadosTexto = uses => `Ya usaste ${uses.max === 1 ? 'esta rutina' : `las ${uses.max} veces de esta rutina`}. Si necesitas hacerla otra vez, escríbele a Eileen.`;
const pendienteMarkup = (uses, atributo) => uses.pending ? `<div class="routine-pending"><strong>¿Terminaste esta rutina?</strong><p>La iniciaste el ${fechaCorta(uses.pending.completedOn)} y quedó sin marcar.</p><button type="button" class="primary" ${atributo}>Sí, la terminé</button></div>` : '';
async function confirmarInicio(uses) {
  if (uses.max == null || uses.active) return true;
  return preguntar({ etiqueta: 'ANTES DE INICIAR', titulo: uses.left === 1 ? 'Es tu último uso' : `Te quedan ${uses.left} usos`, texto: `Al iniciar gastas ${uses.left === 1 ? 'el que te queda' : 'uno'}. Hoy puedes cerrar y volver sin gastar otro. Al terminar, márcala como completada.`, si: 'Iniciar ahora', no: 'Todavía no', principal: 'si' });
}
// ── Rutina por enlace (página pública, sin cuenta) ──────────────────────────────────────────────
const rutinaPublicaDelHash = () => (location.hash.match(/^#rutina=([A-Za-z0-9_-]{30,80})$/) || [])[1] || null;
async function mostrarRutinaPublica(token) {
  publicRoutineToken = token;
  for (const id of ['auth-screen', 'app-shell', 'portal-shell']) document.getElementById(id).hidden = true;
  const raiz = document.getElementById('public-routine'); raiz.hidden = false;
  const claveReloj = `eileen-cronometro-enlace-${token.slice(0, 12)}`;
  const marca = '<div class="public-brand"><span class="brand-mark">EL</span><span>Eileen <b>Lifestyle</b></span></div>';
  try {
    const vista = await api(`/api/public/routine/${token}`, { auth: false });
    const rutina = vista.routine; const ejercicios = Array.isArray(rutina.exercises) ? rutina.exercises : [];
    const catalogo = (vista.exercises || []).map(item => ({ ...item, hasVideo: item.has_video }));
    const uses = vista.uses; const agotada = usosAgotados(uses);
    const repite = vista.repeatable || vista.serviceType === 'rutinas';
    // El reloj de este teléfono solo vale para la ejecución en curso: uno viejo no abre un entrenamiento nuevo.
    if (!uses.active) localStorage.removeItem(claveReloj);
    const hecha = (vista.completedToday || uses.completedToday) && !uses.active;
    const hoyClase = (vista.classes || []).find(item => item.dia === vista.today && item.status === 'scheduled');
    const proximas = (vista.classes || []).filter(item => item.status === 'scheduled' && item.dia !== vista.today);
    raiz.innerHTML = `${marca}
      <article class="public-card"><p class="eyebrow">TU RUTINA</p><h1>Hola, ${escapeHtml(vista.clientFirstName)}</h1><h2>${escapeHtml(rutina.title)}</h2>
        ${rutina.description ? `<p class="public-instrucciones routine-descripcion">${escapeHtml(rutina.description)}</p>` : ''}
        ${hoyClase ? `<p class="portal-offer-inline">Hoy tienes clase a las ${escapeHtml(hoyClase.hora)}: <b>si confirmas esta rutina hoy, cuenta como tu clase</b>.</p>`
          : proximas.length ? `<p class="portal-offer-inline">Tus próximas clases durante el viaje: ${proximas.slice(0, 4).map(item => `${fechaCorta(`${item.dia}T12:00:00-05:00`)} ${escapeHtml(item.hora)}`).join(' · ')}. Confirma tu rutina <b>el día de cada clase</b> para que cuente.</p>` : ''}
        ${pendienteMarkup(uses, 'id="public-pendiente"')}
        ${agotada || (hecha && !repite) ? '' : `${usosAviso(uses)}<div class="routine-timer" id="public-timer"><span class="routine-timer-display" id="public-reloj">00:00</span><button type="button" class="primary routine-timer-button routine-start-cta" id="public-toggle"></button></div>`}
        ${agotada || hecha ? '' : `<div class="routine-gate" id="public-gate"><div class="routine-gate-cta">Toca el botón para iniciar tu rutina y desbloquear ${vista.exerciseCount === 1 ? 'su ejercicio' : `sus ${vista.exerciseCount} ejercicios`}</div><div class="exercise-preview">${exerciseRows(ejercicios, catalogo, 'pub')}</div>
          <label class="completion-percent public-porcentaje"><input id="public-pct" type="number" min="1" max="100" value="100" /><span>% completado</span></label>
          <button type="button" class="primary wide-button" id="public-terminar">Terminé mi rutina</button></div>`}
        ${hecha ? `<p class="portal-payment-ok">Ya completaste esta rutina hoy. ${repite && !agotada ? 'Si quieres repetirla, toca «Iniciar rutina».' : '¡Gracias!'}</p>` : ''}
        ${agotada ? `<p class="routine-uses-note">${usosAgotadosTexto(uses)}</p>` : ''}
        <div id="public-final"></div>
        <small class="public-vigencia">Este enlace vale hasta el ${venceTexto(vista.expiresAt)}</small>
      </article>`;
    const reloj = () => { try { return JSON.parse(localStorage.getItem(claveReloj) || 'null'); } catch { return null; } };
    // `antes` son los segundos de los tramos ya detenidos; sin startedAt está en pausa.
    const segundosDe = r => r ? (r.antes || 0) + (r.startedAt ? (Date.now() - r.startedAt) / 1000 : 0) : 0;
    const iniciarReloj = () => localStorage.setItem(claveReloj, JSON.stringify({ startedAt: Date.now(), antes: segundosDe(reloj()) }));
    const detenerReloj = () => localStorage.setItem(claveReloj, JSON.stringify({ startedAt: null, antes: segundosDe(reloj()) }));
    const pintar = () => {
      const r = reloj(); const caja = document.getElementById('public-timer'); if (!caja) return clearInterval(reloj1);
      document.getElementById('public-reloj').textContent = relojTexto(segundosDe(r)); const corre = Boolean(r?.startedAt);
      const boton = document.getElementById('public-toggle'); boton.textContent = corre ? '■ Detener cronómetro' : uses.active ? '▶ Continuar rutina' : '▶ Iniciar rutina';
      boton.classList.toggle('en-marcha', corre); caja.classList.toggle('corriendo', corre);
    };
    const reloj1 = setInterval(pintar, 1000); pintar();
    if (uses.active) { document.getElementById('public-gate').classList.add('routine-gate--open'); document.getElementById('public-toggle').classList.remove('routine-start-cta'); }
    document.getElementById('public-toggle')?.addEventListener('click', async event => {
      if (uses.active) { if (reloj()?.startedAt) detenerReloj(); else iniciarReloj(); pintar(); return; }
      const boton = event.currentTarget; boton.disabled = true;
      try {
        if (!await confirmarInicio(uses)) return;
        await api(`/api/public/routine/${token}/start`, { method: 'POST', auth: false, body: {} });
        iniciarReloj(); clearInterval(reloj1); await mostrarRutinaPublica(token);
      } catch (error) { toast(error.message, true); }
      finally { boton.disabled = false; }
    });
    document.getElementById('public-pendiente')?.addEventListener('click', async event => {
      const boton = event.currentTarget; boton.disabled = true;
      try { await api(`/api/public/routine/${token}/complete`, { method: 'POST', auth: false, body: { finishPending: true } }); clearInterval(reloj1); await mostrarRutinaPublica(token); toast('Rutina marcada como completada'); }
      catch (error) { toast(error.message, true); boton.disabled = false; }
    });
    const terminar = document.getElementById('public-terminar'); if (terminar) terminar.disabled = !uses.active;
    if (terminar) terminar.onclick = async event => {
      const boton = event.currentTarget; boton.disabled = true;
      const r = reloj(); const segundos = r ? Math.min(21600, Math.max(1, Math.floor(segundosDe(r)))) : undefined;
      try {
        const resultado = await api(`/api/public/routine/${token}/complete`, { method: 'POST', auth: false, body: { completionPercent: Number(document.getElementById('public-pct').value) || 100, durationSeconds: segundos, ...(uses.active ? { runNumber: uses.active.runNumber } : {}) } });
        localStorage.removeItem(claveReloj); clearInterval(reloj1);
        document.getElementById('public-timer').hidden = true; document.getElementById('public-gate').hidden = true;
        document.getElementById('public-final').innerHTML = `<p class="portal-payment-ok"><b>¡Listo!</b> Eileen ya sabe que terminaste${segundos ? ` en ${duracionLegible(segundos)}` : ''}.${resultado.sessionCompleted ? ' Cuenta como tu clase de hoy.' : ''}</p>`;
      } catch (error) { toast(error.message, true); clearInterval(reloj1); await mostrarRutinaPublica(token); }
    };
  } catch (error) {
    raiz.innerHTML = `${marca}<article class="public-card"><p class="eyebrow">ENLACE</p><h2>No se puede abrir la rutina</h2><p class="public-instrucciones">${escapeHtml(error.message)}</p></article>`;
  }
}

async function start() {
  const accessToken = accessTokenFromHash();
  // Se atiende antes que la sesión guardada: quien abre un enlace de acceso
  // quiere entrar como el cliente del enlace, no como quien quedó logueado en
  // ese teléfono —que muy probablemente sea la entrenadora.
  if (accessToken) return showAccessLink(accessToken);
  const rutinaPublica = rutinaPublicaDelHash();
  if (rutinaPublica) return mostrarRutinaPublica(rutinaPublica);
  const cotizacionPublica = cotizacionPublicaDelHash();
  if (cotizacionPublica) return mostrarCotizacionPublica(cotizacionPublica);
  try {
    const status = await api('/api/auth/setup-status', { auth: false });
    if (!authToken) return showAuth(status.required);
    const result = await api('/api/me');
    // La sesión se renueva sola al abrir la aplicación: sólo caduca tras 30
    // días sin usarla.
    if (result.token) { authToken = result.token; localStorage.setItem(authKey, authToken); }
    await enterApp(result.user);
  } catch (error) { showAuth(false); if (error.status !== 401) document.getElementById('login-error').textContent = 'No fue posible conectar con el servidor.'; }
}
start();

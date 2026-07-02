// Popup de FocusGate: estado, sesión manual, cancelaciones y cupo de urgencias.

import { fmtDateTime } from '../common/util.js';
import { iconSvg } from '../common/icons.js';
import { initTheme } from '../common/theme.js';

initTheme();

const main = document.getElementById('main');
const badge = document.getElementById('status-badge');
const quotaCount = document.getElementById('quota-count');
const quotaReset = document.getElementById('quota-reset');

let state = null;
let timerInterval = null;

const send = (msg) => chrome.runtime.sendMessage(msg);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

async function refresh() {
  const res = await send({ type: 'getState' });
  if (!res || res.error) {
    main.textContent = res ? res.error : 'Error al cargar el estado.';
    return;
  }
  state = res;
  render();
}

function fmtRemaining(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

async function requestCancel(scope) {
  const res = await send({ type: 'cancel:request', scope });
  if (res && res.error) return showError(res.error);
  if (res.done) {
    await refresh();
  } else {
    // Fricción: se resuelve el desafío en una pestaña propia.
    await chrome.tabs.create({
      url: chrome.runtime.getURL(`challenge/challenge.html?mode=cancel&scope=${scope}`),
    });
    window.close();
  }
}

async function emergencyCancel(scope) {
  const res = await send({ type: 'emergency', mode: 'cancel', scope });
  if (res && res.error) return showError(res.error);
  await refresh();
}

function showError(msg) {
  let err = main.querySelector('.error');
  if (!err) {
    err = el('p', 'error');
    main.append(err);
  }
  err.textContent = msg;
}

function sourceRow(label, scope, friction, quotaLeft) {
  const line = el('div', 'source-line');
  line.append(el('span', null, label));
  const stop = el('button', 'btn-stop', friction ? 'Detener (desafío)' : 'Detener');
  stop.onclick = () => requestCancel(scope);
  line.append(stop);
  const box = el('div');
  box.append(line);
  if (friction && quotaLeft > 0) {
    const em = el('button', 'emergency-link');
    em.innerHTML = `${iconSvg('zap', 11)} Detener con una urgencia (quedan ${quotaLeft})`;
    em.onclick = () => emergencyCancel(scope);
    box.append(em);
  }
  return box;
}

function render() {
  if (timerInterval) clearInterval(timerInterval);
  main.innerHTML = '';
  const s = state;
  const friction = s.effective.cancelFriction === 'friction';

  badge.textContent = s.active ? 'Bloqueo activo' : 'Inactivo';
  badge.className = 'badge' + (s.active ? ' active' : '');

  // --- Estado activo ---
  if (s.active) {
    const card = el('div', 'card');
    card.append(el('h3', null, 'Bloqueo en curso'));

    if (s.sources.manual) {
      const timer = el('div', 'timer');
      card.append(timer);
      const update = () => {
        timer.textContent = fmtRemaining(s.session.endsAt - Date.now());
        if (s.session.endsAt <= Date.now()) refresh();
      };
      update();
      timerInterval = setInterval(update, 500);
      card.append(sourceRow('Sesión manual', 'manual', friction, s.quota.remaining));
    }
    if (s.sources.schedule) {
      const until = s.scheduleWindow ? ` · hasta ${fmtDateTime(s.scheduleWindow.end)}` : '';
      card.append(sourceRow(`Horario programado${until}`, 'schedule', friction, s.quota.remaining));
    }
    if (s.sources.always) {
      card.append(sourceRow('Siempre activo', 'always', friction, s.quota.remaining));
    }
    main.append(card);
  }

  // --- Iniciar sesión manual ---
  if (!s.sources.manual) {
    const card = el('div', 'card');
    card.append(el('h3', null, 'Nueva sesión de foco'));
    const row = el('div', 'row');
    const input = el('input');
    input.type = 'number';
    input.min = '1';
    input.value = String(s.lastSessionMinutes || 25);
    const label = el('span', 'muted', 'min');
    const btn = el('button', 'btn', 'Iniciar');
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await send({ type: 'session:start', minutes: Number(input.value) });
      if (res && res.error) {
        btn.disabled = false;
        return showError(res.error);
      }
      await refresh();
    };
    row.append(input, label, btn);
    card.append(row);
    if (!s.blockedDomains.length) {
      card.append(el('p', 'muted', 'Tu lista de sitios bloqueados está vacía: agregala en Opciones.'));
    }
    main.append(card);
  }

  // Aviso de snooze de horario.
  if (s.scheduleSnoozeUntil > Date.now()) {
    main.append(el('p', 'muted', `Horario pausado hasta ${fmtDateTime(s.scheduleSnoozeUntil)}.`));
  }

  // --- Cupo ---
  quotaCount.textContent = `${s.quota.remaining} / ${s.quota.max}`;
  quotaReset.textContent = s.quota.policy === 'perSession'
    ? 'Se recarga al iniciar una sesión de foco.'
    : `Próxima recarga: ${fmtDateTime(s.quota.nextResetAt)}.`;
}

document.getElementById('open-options').onclick = () => chrome.runtime.openOptionsPage();
document.getElementById('open-stats').onclick = () =>
  chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#stats') });

refresh();

// Página de opciones de FocusGate.
// Toda mutación pasa por mensajes al service worker (único escritor del estado).

import { COGNITIVE } from '../common/challenges.js';
import { fmtDateTime, fmtDuration } from '../common/util.js';
import { iconSvg } from '../common/icons.js';
import { initTheme } from '../common/theme.js';

initTheme();

const send = (msg) => chrome.runtime.sendMessage(msg);
const $ = (id) => document.getElementById(id);

const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // mostrar lunes primero

let state = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function showError(msg) {
  const box = $('global-error');
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(showError._t);
  showError._t = setTimeout(() => box.classList.add('hidden'), 6000);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function act(msg) {
  const res = await send(msg);
  if (res && res.error) {
    showError(res.error);
    await refresh();
    return false;
  }
  await refresh();
  return true;
}

async function refresh() {
  const res = await send({ type: 'getState' });
  if (!res || res.error) {
    showError(res ? res.error : 'No se pudo cargar el estado.');
    return;
  }
  state = res;
  render();
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function renderList(ulId, items, emptyMsg, onEdit, onDelete) {
  const ul = $(ulId);
  ul.innerHTML = '';
  if (!items.length) {
    ul.append(el('li', 'empty', emptyMsg));
    return;
  }
  items.forEach((item, i) => {
    const li = el('li');
    li.append(el('span', null, item));
    const actions = el('div', 'item-actions');
    const edit = el('button', 'mini-btn', 'Editar');
    edit.onclick = () => onEdit(item, i);
    const del = el('button', 'mini-btn del', 'Eliminar');
    del.onclick = () => onDelete(i);
    actions.append(edit, del);
    li.append(actions);
    ul.append(li);
  });
}

function renderSchedules() {
  const ul = $('sched-list');
  ul.innerHTML = '';
  if (!state.schedules.length) {
    ul.append(el('li', 'empty', 'Sin horarios programados.'));
    return;
  }
  state.schedules.forEach((r, i) => {
    const li = el('li');
    const days = DAY_ORDER.filter((d) => r.days.includes(d)).map((d) => DAY_LABELS[d]).join(', ');
    const overnight = r.end <= r.start ? ' (cruza medianoche)' : '';
    li.append(el('span', null, `${days} · ${r.start}–${r.end}${overnight}`));
    const actions = el('div', 'item-actions');
    const del = el('button', 'mini-btn del', 'Eliminar');
    del.onclick = () => {
      const next = state.schedules.filter((_, j) => j !== i);
      act({ type: 'schedules:set', schedules: next });
    };
    actions.append(del);
    li.append(actions);
    ul.append(li);
  });
}

function renderCognitiveList() {
  const box = $('cognitive-list');
  box.innerHTML = '';
  const eff = state.effective.challenge;
  for (const ch of COGNITIVE) {
    const label = el('label');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = eff.cognitiveEnabled.includes(ch.id);
    cb.onchange = () => {
      const current = state.settings.challenge.cognitiveEnabled;
      const next = cb.checked ? [...new Set([...current, ch.id])] : current.filter((x) => x !== ch.id);
      act({ type: 'settings:update', patch: { challenge: { cognitiveEnabled: next } } });
    };
    label.append(cb, el('span', null, ch.name));
    box.append(label);
  }
}

function render() {
  const s = state;
  const hard = s.settings.hardMode;
  const eff = s.effective;

  // Sitios y excepciones.
  renderList(
    'domain-list', s.blockedDomains, 'Sin sitios bloqueados todavía.',
    (item, i) => {
      $('domain-input').value = item;
      $('domain-input').focus();
      act({ type: 'lists:set', blockedDomains: s.blockedDomains.filter((_, j) => j !== i) });
    },
    (i) => act({ type: 'lists:set', blockedDomains: s.blockedDomains.filter((_, j) => j !== i) }),
  );
  renderList(
    'url-list', s.allowedUrls, 'Sin excepciones.',
    (item, i) => {
      $('url-input').value = item;
      $('url-input').focus();
      act({ type: 'lists:set', allowedUrls: s.allowedUrls.filter((_, j) => j !== i) });
    },
    (i) => act({ type: 'lists:set', allowedUrls: s.allowedUrls.filter((_, j) => j !== i) }),
  );

  // Modos.
  $('always-toggle').checked = s.alwaysOn;
  renderSchedules();

  // Desafíos (se muestran los valores efectivos: con hard mode, el preset).
  $('type-wait').checked = eff.challenge.enabledTypes.includes('wait');
  $('type-cognitive').checked = eff.challenge.enabledTypes.includes('cognitive');
  $('type-reflective').checked = eff.challenge.enabledTypes.includes('reflective');
  $('wait-seconds').value = eff.challenge.waitSeconds;
  renderCognitiveList();
  document.querySelectorAll('input[name="difficulty"]').forEach((r) => {
    r.checked = r.value === eff.challenge.difficulty;
  });

  // Acceso.
  document.querySelectorAll('input[name="access-mode"]').forEach((r) => {
    r.checked = r.value === eff.access.mode;
  });
  $('access-minutes').value = eff.access.minutes;

  // Cancelación.
  document.querySelectorAll('input[name="cancel-friction"]').forEach((r) => {
    r.checked = r.value === eff.cancelFriction;
  });

  // Urgencias.
  document.querySelectorAll('input[name="quota-policy"]').forEach((r) => {
    r.checked = r.value === eff.quotaPolicy;
  });

  // Apariencia.
  document.querySelectorAll('input[name="theme"]').forEach((r) => {
    r.checked = r.value === (s.settings.theme || 'light');
  });
  const resetTxt = eff.quotaPolicy === 'perSession'
    ? 'se recarga al iniciar una sesión de foco'
    : `próxima recarga: ${fmtDateTime(s.quota.nextResetAt)}`;
  $('quota-status').textContent = `Usos disponibles: ${s.quota.remaining} de ${s.quota.max} (${resetTxt}).`;

  // Hard mode: bloquea (deshabilita, no oculta) las secciones 3, 4, 5 y 6.
  $('hardmode-toggle').checked = hard;
  for (const fsId of ['fs-challenges', 'fs-access', 'fs-cancel', 'fs-quota']) {
    $(fsId).disabled = hard;
  }
  document.querySelectorAll('.lockable').forEach((sec) => {
    sec.classList.toggle('hardmode-on', hard);
    let note = sec.querySelector('.lock-note');
    if (hard && !note) {
      note = el('p', 'lock-note');
      note.innerHTML = `${iconSvg('lock', 11)} Bloqueado por Hard Mode`;
      sec.querySelector('h2').after(note);
    } else if (!hard && note) {
      note.remove();
    }
  });

  // Estadísticas.
  const grid = $('stats-grid');
  grid.innerHTML = '';
  const stats = [
    [s.stats.sessionsCompleted, 'Sesiones de bloqueo completadas'],
    [s.stats.sessionsCancelled, 'Sesiones canceladas antes de tiempo'],
    [fmtDuration(s.stats.totalFocusMsLive ?? s.stats.totalFocusMs), 'Tiempo total en sesiones de bloqueo'],
    [s.stats.accessAttempts, 'Intentos de acceso a sitios bloqueados'],
    [s.stats.solved.wait, 'Desafíos resueltos: espera forzada'],
    [s.stats.solved.cognitive, 'Desafíos resueltos: esfuerzo cognitivo'],
    [s.stats.solved.reflective, 'Desafíos resueltos: fricción reflexiva'],
    [s.stats.emergenciesUsed, 'Usos de emergencia gastados'],
  ];
  for (const [val, lbl] of stats) {
    const box = el('div', 'stat');
    box.append(el('div', 'val', String(val)), el('div', 'lbl', lbl));
    grid.append(box);
  }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

$('domain-add').onclick = () => {
  const v = $('domain-input').value.trim();
  if (!v) return;
  act({ type: 'lists:set', blockedDomains: [...state.blockedDomains, v] }).then((ok) => {
    if (ok) $('domain-input').value = '';
  });
};
$('domain-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('domain-add').click();
});

$('url-add').onclick = () => {
  const v = $('url-input').value.trim();
  if (!v) return;
  act({ type: 'lists:set', allowedUrls: [...state.allowedUrls, v] }).then((ok) => {
    if (ok) $('url-input').value = '';
  });
};
$('url-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('url-add').click();
});

$('always-toggle').onchange = async () => {
  const on = $('always-toggle').checked;
  if (on) {
    await act({ type: 'always:set', on: true });
    return;
  }
  // Apagarlo es "cancelar un bloqueo activo": aplica la fricción configurada.
  const res = await send({ type: 'cancel:request', scope: 'always' });
  if (res && res.error) {
    showError(res.error);
    await refresh();
    return;
  }
  if (res.done) {
    await refresh();
  } else {
    $('always-toggle').checked = true; // sigue activo hasta resolver el desafío
    chrome.tabs.create({
      url: chrome.runtime.getURL('challenge/challenge.html?mode=cancel&scope=always'),
    });
  }
};

// Formulario de horarios.
(function buildDayBoxes() {
  const box = $('day-boxes');
  for (const d of DAY_ORDER) {
    const label = el('label');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.dataset.day = String(d);
    cb.checked = d >= 1 && d <= 5; // lunes a viernes por defecto
    label.append(cb, el('span', null, DAY_LABELS[d]));
    box.append(label);
  }
})();

$('sched-add').onclick = () => {
  const days = [...document.querySelectorAll('#day-boxes input:checked')].map((cb) => Number(cb.dataset.day));
  const start = $('sched-start').value;
  const end = $('sched-end').value;
  if (!days.length) return showError('Elegí al menos un día.');
  if (!start || !end || start === end) return showError('El horario necesita hora de inicio y fin distintas.');
  act({ type: 'schedules:set', schedules: [...state.schedules, { days, start, end }] });
};

// Desafíos.
function updateChallengeTypes() {
  const types = [];
  if ($('type-wait').checked) types.push('wait');
  if ($('type-cognitive').checked) types.push('cognitive');
  if ($('type-reflective').checked) types.push('reflective');
  act({ type: 'settings:update', patch: { challenge: { enabledTypes: types } } });
}
$('type-wait').onchange = updateChallengeTypes;
$('type-cognitive').onchange = updateChallengeTypes;
$('type-reflective').onchange = updateChallengeTypes;

$('wait-seconds').onchange = () =>
  act({ type: 'settings:update', patch: { challenge: { waitSeconds: Number($('wait-seconds').value) } } });

document.querySelectorAll('input[name="difficulty"]').forEach((r) => {
  r.onchange = () => act({ type: 'settings:update', patch: { challenge: { difficulty: r.value } } });
});

// Acceso.
function updateAccess() {
  const mode = document.querySelector('input[name="access-mode"]:checked')?.value || 'timed';
  act({ type: 'settings:update', patch: { access: { mode, minutes: Number($('access-minutes').value) || 5 } } });
}
document.querySelectorAll('input[name="access-mode"]').forEach((r) => (r.onchange = updateAccess));
$('access-minutes').onchange = updateAccess;

// Cancelación.
document.querySelectorAll('input[name="cancel-friction"]').forEach((r) => {
  r.onchange = () => act({ type: 'settings:update', patch: { cancelFriction: r.value } });
});

// Urgencias.
document.querySelectorAll('input[name="quota-policy"]').forEach((r) => {
  r.onchange = () => act({ type: 'settings:update', patch: { quotaPolicy: r.value } });
});

// Apariencia (initTheme escucha storage.onChanged y repinta todas las páginas).
document.querySelectorAll('input[name="theme"]').forEach((r) => {
  r.onchange = () => act({ type: 'settings:update', patch: { theme: r.value } });
});

// Hard mode.
$('hardmode-toggle').onchange = () => act({ type: 'hardmode:set', on: $('hardmode-toggle').checked });

// Reinicio de estadísticas, con confirmación en dos pasos.
(() => {
  const btn = $('stats-reset');
  let armed = false;
  let timer = null;
  const disarm = () => {
    armed = false;
    btn.textContent = 'Reiniciar estadísticas';
    btn.classList.remove('armed');
  };
  btn.onclick = async () => {
    if (!armed) {
      armed = true;
      btn.textContent = '¿Seguro? Esto vuelve todos los contadores a cero';
      btn.classList.add('armed');
      clearTimeout(timer);
      timer = setTimeout(disarm, 5000);
      return;
    }
    clearTimeout(timer);
    disarm();
    await act({ type: 'stats:reset' });
  };
})();

// Refrescar al volver a la pestaña (ej. tras resolver un desafío de cancelación).
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});

refresh();

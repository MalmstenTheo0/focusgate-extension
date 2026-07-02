# FocusGate

Extensión de Chrome (Manifest V3) para bloquear sitios que distraen durante períodos de foco.
Para entrar a un sitio bloqueado hay que resolver un desafío. Todo se guarda localmente; no hay backend.

## Instalación (modo desarrollador)

1. Abrí `chrome://extensions`.
2. Activá **Modo de desarrollador** (arriba a la derecha).
3. Clic en **Cargar extensión sin empaquetar** y elegí esta carpeta.

## Cómo funciona el bloqueo

- El bloqueo usa **`declarativeNetRequest`**: cada dominio de la lista tiene una regla de
  `redirect` sobre `main_frame` que manda la navegación a la página de desafío de la
  extensión **antes de que el sitio llegue a cargar** (nada de overlays ni content scripts).
- Las **excepciones de URL exacta** son reglas `allow` de prioridad mayor.
- Los **accesos concedidos** tras resolver un desafío son reglas `allow` de sesión:
  - *Por tiempo limitado*: regla por dominio + alarma que la elimina al vencer.
  - *Hasta cerrar la pestaña*: regla por dominio restringida con `tabIds` (se elimina en `tabs.onRemoved`).
- Un **backstop con `tabs.onUpdated`** cubre la navegación SPA (sitios como YouTube cambian
  la URL sin generar un request de red, que DNR no vería) y también redirige pestañas que ya
  estaban abiertas en un sitio bloqueado cuando arranca un bloqueo.
- El service worker es resistente a dormirse: el estado vive en `chrome.storage.local` /
  `storage.session`, los eventos usan `chrome.alarms`, y en cada despertar se reconcilia todo
  (`evaluate()`).

## Estructura

```
manifest.json
background.js          service worker: reglas DNR, sesiones, horarios, cupo, estadísticas
common/
  store.js             esquema de datos, defaults, preset de hard mode
  util.js              normalización de dominios/URLs, cálculo de horarios y reseteos
  challenges.js        catálogo de 7 desafíos cognitivos + 10 frases reflexivas (~300-420 caracteres)
  icons.js             iconos Lucide embebidos como SVG inline
  theme.css / theme.js paleta "Papel & Tinta" en claro y oscuro, aplicada vía data-theme
challenge/             página que reemplaza al sitio bloqueado (y modo "cancelar con fricción")
popup/                 estado, iniciar/cancelar sesión, cupo de urgencias
options/               listas, horarios, desafíos, acceso, cancelación, urgencias, hard mode,
                       estadísticas (con botón de reinicio) y documentación para el usuario
icons/
```

## Decisiones de interpretación (donde la especificación no fija detalle)

- **Cancelar un horario programado** no borra la regla: pausa el bloqueo hasta que termine la
  franja en curso; la regla vuelve a regir en su próxima ocurrencia.
- **Apagar "siempre activo"** cuenta como cancelar un bloqueo en curso, así que pasa por la
  fricción de cancelación configurada (sección 5). No suma a las estadísticas de sesiones
  (no es una "sesión" con fin previsto).
- **Estadísticas de sesiones**: cuentan las sesiones manuales y las franjas de horario
  programado (completadas si llegan a su fin, canceladas si se detienen antes). El tiempo
  total acumula la porción efectivamente transcurrida. El modo siempre activo también suma
  al tiempo total (en tiempo de reloj desde que se enciende, incluso con el navegador
  cerrado), aunque no cuenta como "sesión" completada o cancelada. La vista de estadísticas
  muestra el acumulado en vivo, incluyendo los bloqueos aún en curso.
- **Acceso por tiempo limitado**: el pase vale para el dominio en todas las pestañas durante
  los minutos configurados. Al vencer, las páginas ya cargadas no se expulsan; la próxima
  navegación vuelve a exigir desafío (la espec pide que "el próximo intento" lo exija).
- **Respuesta incorrecta en un desafío cognitivo**: se genera un desafío nuevo (evita
  resolver por prueba y error). No hay límite de reintentos.
- **Hard mode y el cupo**: al activarlo, el remanente se recorta a 1 como máximo; al
  desactivarlo, el remanente se mantiene y se recarga a 3 en el próximo reseteo.
- **Tipo de desafío por defecto**: espera forzada (30 s). Editar listas y horarios durante un
  bloqueo activo sigue permitido: la espec define el bloqueo como fricción, no candado.
- **Dominios**: se normalizan (se quita `www.` y el protocolo) y el bloqueo incluye
  subdominios. Las excepciones se normalizan como URL completa sin fragmento (`#…`).

## Licencia

FocusGate se distribuye bajo la [licencia MIT](LICENSE).

## Créditos a terceros

### [Lucide Icons](https://lucide.dev)

Los iconos de la interfaz son paths SVG de Lucide, embebidos como inline en
`common/icons.js` y en algunos HTML estáticos (`popup/popup.html`, `options/options.html`,
`challenge/challenge.html`). Lucide se distribuye bajo licencia ISC.

Copyright (c) for Lucide contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

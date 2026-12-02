// Keyboard and mouse, translated into the world's input shape. The mouse aims the ship's nose
// (and its guns); W or ArrowUp thrusts along the nose, S or ArrowDown brakes, and the mouse
// button or Space fires. One-shot actions (confirm, pause, restart, mute) are queued as bits
// for main.js to consume once per frame.

import { FIELD } from './config.js';

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_MUTE = 8;

export function createInput(canvas) {
  const held = new Set();
  let actions = 0;
  let mouseDown = false;
  const mouse = { x: FIELD.width / 2, y: FIELD.height / 4 };

  function toField(event) {
    const rect = canvas.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * FIELD.width;
    mouse.y = ((event.clientY - rect.top) / rect.height) * FIELD.height;
  }

  canvas.addEventListener('pointermove', toField);
  canvas.addEventListener('pointerdown', (event) => {
    toField(event);
    mouseDown = true;
    actions |= ACTION_CONFIRM;
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener('pointerup', () => {
    mouseDown = false;
  });
  canvas.addEventListener('pointercancel', () => {
    mouseDown = false;
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    held.add(event.code);
    if (event.code === 'Space' || event.code === 'Enter') {
      actions |= ACTION_CONFIRM;
      event.preventDefault();
    } else if (event.code === 'KeyP' || event.code === 'Escape') actions |= ACTION_PAUSE;
    else if (event.code === 'KeyR') actions |= ACTION_RESTART;
    else if (event.code === 'KeyM') actions |= ACTION_MUTE;
    if (event.code.startsWith('Arrow')) event.preventDefault();
  });
  window.addEventListener('keyup', (event) => {
    held.delete(event.code);
  });
  window.addEventListener('blur', () => {
    held.clear();
    mouseDown = false;
  });

  return {
    /** The continuous input the world consumes each step. */
    read() {
      return {
        aimX: mouse.x,
        aimY: mouse.y,
        thrust: held.has('KeyW') || held.has('ArrowUp'),
        brake: held.has('KeyS') || held.has('ArrowDown'),
        fire: mouseDown || held.has('Space'),
      };
    },
    /** Queued one-shot actions since the last call; reading clears the queue. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
  };
}

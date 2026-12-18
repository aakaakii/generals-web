import { describe, expect, it } from 'vitest';
import {
  focusZoomNotice,
  initialFocusMotion,
  selectionOptionsForMotion,
} from './gameViewCamera.js';

describe('GameView → PixiBoard camera intent', () => {
  it('ordinary selection never asks the board to recentre, only to arm the window clamp', () => {
    expect(selectionOptionsForMotion('navigate')).toEqual({ armSelectionClamp: true, snap: false });
    // A receipt or abandon update keeps an already-armed rule but asks for no
    // camera motion of its own.
    expect(selectionOptionsForMotion('none')).toEqual({ armSelectionClamp: false, snap: false });
  });

  it('only the initial non-preset seed snaps (and therefore arms the rule)', () => {
    expect(selectionOptionsForMotion('snap')).toEqual({ armSelectionClamp: true, snap: true });
    expect(initialFocusMotion(false, true)).toBe('snap');
  });

  it('keeps the preset opening fit untouched by the initial selection seed', () => {
    // Preset + own base: seed the selection without following so the fitted
    // world is not pulled to the capital. No own base (spectator): silent.
    expect(initialFocusMotion(true, true)).toBe('none');
    expect(initialFocusMotion(false, false)).toBe('none');
    expect(initialFocusMotion(true, false)).toBe('none');
  });

  it('reports C as a near/far focus return for both players and spectators', () => {
    expect(focusZoomNotice(false, 'near')).toBe('镜头已回到我方焦点 · 近景');
    expect(focusZoomNotice(false, 'far')).toBe('镜头已回到我方焦点 · 远景');
    expect(focusZoomNotice(true, 'near')).toBe('焦点已回 · 近景');
    expect(focusZoomNotice(true, 'far')).toBe('焦点已回 · 远景');
  });
});

/**
 * Pure helpers shared by GameView and its tests. GameView owns the React
 * keyboard/pointer intent; PixiBoard owns the camera. These functions pin the
 * mapping between the two so the "selection no longer recentres by itself"
 * semantics can be verified without mounting React or WebGL.
 */

/**
 * `navigate`: direct user navigation (click / arrow / planned step). It arms
 * the board's 50%×50% selection-window clamp but never recentres by itself.
 * `snap`: initial non-preset framing only.
 * `none`: silent receipt / abandon / initial preset seed.
 */
export type CameraMotion = 'none' | 'navigate' | 'snap';

export interface SelectionFollowOptions {
  /** Arm the 50%×50% selection-window clamp for this user-driven selection. */
  armSelectionClamp: boolean;
  snap: boolean;
}

/** The exact options GameView passes to PixiBoard.setSelected for a plan. */
export function selectionOptionsForMotion(motion: CameraMotion): SelectionFollowOptions {
  return {
    armSelectionClamp: motion !== 'none',
    snap: motion === 'snap',
  };
}

/**
 * Initial selection seed. A preset map opens on the whole-world fit and must
 * NOT arm the selection-window clamp (the seed is not user navigation). The
 * normal match snaps to the player's base once. A spectator's fallback centre
 * never moves the camera or arms the clamp.
 */
export function initialFocusMotion(preset: boolean, hasOwnBase: boolean): CameraMotion {
  if (!hasOwnBase) return 'none';
  return preset ? 'none' : 'snap';
}

/** Notice text after C; the tier is what PixiBoard.toggleFocusZoom returned. */
export function focusZoomNotice(spectating: boolean, tier: 'far' | 'near'): string {
  const label = tier === 'near' ? '近景' : '远景';
  return spectating ? `焦点已回 · ${label}` : `镜头已回到我方焦点 · ${label}`;
}

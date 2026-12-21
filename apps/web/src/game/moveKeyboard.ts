import {
  CONTINUOUS_MOVE_KEYS,
  SINGLE_STEP_KEYS,
  type ContinuousMoveKey,
  type MoveAxis,
} from './gameViewControls.js';
import { normalizeContinuousMoveRate } from '../quality.js';

/** Result of one directional step, shared by AWSD single presses and IJKL beats. */
export type StepOutcome = 'stepped' | 'ignored' | 'blocked' | 'full' | 'disconnected';

export interface MoveKeyboardDeps {
  /**
   * Execute exactly one tile step. `focusOnly` is true while Shift is held:
   * live players then only refocus (no order, old queue untouched); spectator
   * and replay navigation ignore the flag because they never send orders.
   */
  step: (dx: number, dy: number, focusOnly: boolean) => StepOutcome;
  /** Current local continuous-move rate in steps per second (read on every beat). */
  rate: () => number;
  schedule?: (callback: () => void, delayMs: number) => number;
  cancel?: (handle: number) => void;
  /** Monotonic clock in milliseconds; injectable for deterministic cadence tests. */
  now?: () => number;
  /** Called at most once per continuous hold when the route queue is full. */
  onFull?: () => void;
  /** Called once when a step cannot be sent because the socket is not connected. */
  onDisconnected?: () => void;
}

function defaultSchedule(callback: () => void, delayMs: number): number {
  return Number(globalThis.setTimeout(callback, delayMs));
}

function defaultCancel(handle: number): void {
  globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Two-press G latch. The first press arms it (camera recenters, focus stays);
 * the very next press returns true (focus the own capital) and disarms.
 * Any other keydown, pointerdown, wheel, blur, visibilitychange, room switch
 * or settings-open calls clear() and invalidates the pending first press.
 * Pure hover never touches it.
 */
export class BaseReturnLatch {
  private armed = false;

  get waiting(): boolean {
    return this.armed;
  }

  /** Returns true when this press is the second one and should focus the base. */
  press(): boolean {
    if (!this.armed) {
      this.armed = true;
      return false;
    }
    this.armed = false;
    return true;
  }

  clear(): void {
    this.armed = false;
  }
}

/**
 * Keyboard state machine behind the board shortcuts.
 *
 * - AWSD are single-step keys: one fresh keydown = one step, OS auto-repeat is
 *   ignored, and there is no timer.
 * - IJKL are held keys: a fresh keydown first takes its own immediate step,
 *   then a self-rescheduling timer repeats at the local N steps/second rate.
 *   Each axis keeps a last-pressed-wins stack so releasing a key falls back to
 *   the previous still-held key on that axis. With both axes held the beats
 *   alternate between them, so the total stays N steps/second (never 2N).
 * - Shift is a focus-only modifier for movement keys. Pressing or releasing
 *   Shift at any point cancels the current repeat; the player has to release
 *   and press the movement key again.
 * - `full` pauses orders without releasing the keys; the next beat retries.
 *   `blocked` (map edge or a known blocker) drops only the blocked direction
 *   so other still-held IJKL keys keep the same cadence and keep moving;
 *   `disconnected` stops everything immediately. `ignored` is a rare no-op
 *   and keeps the beat alive. Pressing/releasing an IJKL key never resets a
 *   running timer while at least one key remains held; releasing the last
 *   held key is the normal way to stop.
 *
 * Everything here is DOM-free and timer-injected so the state machine can be
 * driven deterministically in tests. GameView supplies window timers and
 * callbacks that read the latest game/plan/playerId/rate through refs.
 */
export class MoveKeyboardController {
  private heldX: string[] = [];
  private heldY: string[] = [];
  private shiftDown = false;
  private lastAxis: MoveAxis | null = null;
  private timer: number | null = null;
  /** Next beat deadline on the monotonic clock; step execution time is not added. */
  private nextDue: number | null = null;
  private fullNotified = false;
  private disposed = false;
  private readonly schedule: (callback: () => void, delayMs: number) => number;
  private readonly cancel: (handle: number) => void;
  private readonly now: () => number;

  constructor(private readonly deps: MoveKeyboardDeps) {
    this.schedule = deps.schedule ?? defaultSchedule;
    this.cancel = deps.cancel ?? defaultCancel;
    this.now = deps.now ?? defaultNow;
  }

  get shiftHeld(): boolean {
    return this.shiftDown;
  }

  /** True while a continuous timer is armed. */
  get repeating(): boolean {
    return this.timer !== null;
  }

  get heldKeyCount(): number {
    return this.heldX.length + this.heldY.length;
  }

  /** Held keys on one axis, oldest first (exposed for deterministic tests). */
  heldOn(axis: MoveAxis): string[] {
    return [...(axis === 'x' ? this.heldX : this.heldY)];
  }

  keyDown(rawKey: string, modifiers: { shiftKey?: boolean; repeat?: boolean } = {}): void {
    if (this.disposed) return;
    const key = rawKey.toLowerCase();
    if (key === 'shift') {
      this.setShift(true);
      return;
    }
    const single = Object.hasOwn(SINGLE_STEP_KEYS, key) ? SINGLE_STEP_KEYS[key] : null;
    const continuous = Object.hasOwn(CONTINUOUS_MOVE_KEYS, key)
      ? CONTINUOUS_MOVE_KEYS[key]
      : null;
    if (!single && !continuous) return;

    // A Shift state change observed on a movement key has the same effect as
    // a Shift keydown/keyup: cancel the current hold, require a fresh press.
    this.syncShift(Boolean(modifiers.shiftKey));
    if (modifiers.repeat) return;

    if (single) {
      const outcome = this.deps.step(single[0], single[1], this.shiftDown);
      if (outcome === 'full') this.deps.onFull?.();
      else if (outcome === 'disconnected') {
        this.deps.onDisconnected?.();
        this.clearHeld();
      }
      return;
    }

    const direction = continuous as ContinuousMoveKey;
    const startingHold = !this.hasHeld();
    this.pushHeld(key, direction.axis);
    if (startingHold || this.nextDue === null) {
      // The first beat is due one period after the press, not after the
      // immediate step finishes.
      this.nextDue = this.now() + this.periodMs();
    }
    const outcome = this.deps.step(direction.dx, direction.dy, this.shiftDown);
    if (outcome === 'disconnected') {
      this.deps.onDisconnected?.();
      this.clearHeld();
      return;
    }
    if (outcome === 'blocked') {
      // Drop only this newly pressed direction. Other held IJKL keys keep
      // their timer/deadline; a lone blocked key still ends the hold.
      this.removeHeld(key, direction.axis);
      if (!this.hasHeld()) this.clearHeld();
      else this.scheduleNext();
      return;
    }
    if (outcome === 'full' && !this.fullNotified) {
      this.fullNotified = true;
      this.deps.onFull?.();
    }
    if (outcome !== 'full') this.lastAxis = direction.axis;
    this.scheduleNext();
  }

  keyUp(rawKey: string, modifiers: { shiftKey?: boolean } = {}): void {
    if (this.disposed) return;
    const key = rawKey.toLowerCase();
    if (key === 'shift') {
      this.setShift(false);
      return;
    }
    if (!Object.hasOwn(CONTINUOUS_MOVE_KEYS, key)) return;
    this.syncShift(Boolean(modifiers.shiftKey));
    this.removeHeld(key, CONTINUOUS_MOVE_KEYS[key].axis);
    if (!this.hasHeld()) this.clearHeld();
  }

  setShift(down: boolean): void {
    if (this.disposed) return;
    if (this.shiftDown === down) return;
    this.shiftDown = down;
    this.clearHeld();
  }

  /** Stop a continuous hold (used by G) without forgetting Shift. */
  stopRepeat(): void {
    if (this.disposed) return;
    this.clearHeld();
  }

  /**
   * Drop only held keys pointing in one blocked direction (server receipt).
   * Other held IJKL directions continue on the existing cadence.
   */
  blockDirection(dx: number, dy: number): void {
    if (this.disposed) return;
    const keep = (key: string): boolean => {
      const direction = CONTINUOUS_MOVE_KEYS[key];
      return direction.dx !== dx || direction.dy !== dy;
    };
    this.heldX = this.heldX.filter(keep);
    this.heldY = this.heldY.filter(keep);
    if (!this.hasHeld()) this.clearHeld();
  }

  /** Drop every held key and forget the Shift state (blur/menu/room switch). */
  reset(): void {
    if (this.disposed) return;
    this.clearHeld();
    this.shiftDown = false;
  }

  dispose(): void {
    this.clearHeld();
    this.disposed = true;
  }

  private syncShift(shiftKey: boolean): void {
    if (this.shiftDown === shiftKey) return;
    this.shiftDown = shiftKey;
    this.clearHeld();
  }

  private hasHeld(): boolean {
    return this.heldX.length > 0 || this.heldY.length > 0;
  }

  private pushHeld(key: string, axis: MoveAxis): void {
    const stack = axis === 'x' ? this.heldX : this.heldY;
    const existing = stack.indexOf(key);
    if (existing >= 0) stack.splice(existing, 1);
    stack.push(key);
  }

  private removeHeld(key: string, axis: MoveAxis): void {
    const stack = axis === 'x' ? this.heldX : this.heldY;
    const existing = stack.indexOf(key);
    if (existing >= 0) stack.splice(existing, 1);
  }

  private clearHeld(): void {
    this.heldX = [];
    this.heldY = [];
    this.lastAxis = null;
    this.nextDue = null;
    this.fullNotified = false;
    this.stopTimer();
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    this.cancel(this.timer);
    this.timer = null;
  }

  private scheduleNext(): void {
    if (this.disposed || this.timer !== null || !this.hasHeld()) return;
    const period = this.periodMs();
    const now = this.now();
    if (this.nextDue === null) this.nextDue = now + period;
    // A blocked main thread can leave several deadlines in the past. Skip the
    // missed beats instead of firing a burst that would look like > N/s.
    else if (this.nextDue < now - period) this.nextDue = now + period;
    const delay = Math.max(0, Math.round(this.nextDue - now));
    this.timer = this.schedule(() => {
      this.timer = null;
      this.tick();
    }, delay);
  }

  private tick(): void {
    if (this.disposed || !this.hasHeld()) return;
    // Advance the deadline before doing any work so a slow step is deducted
    // from the next delay rather than accumulated as drift.
    this.nextDue = (this.nextDue ?? this.now()) + this.periodMs();
    const chosen = this.peekDirection();
    if (!chosen) return;
    const outcome = this.deps.step(chosen.direction.dx, chosen.direction.dy, this.shiftDown);
    if (outcome === 'disconnected') {
      this.deps.onDisconnected?.();
      this.clearHeld();
      return;
    }
    if (outcome === 'blocked') {
      this.removeHeld(chosen.key, chosen.axis);
      if (this.hasHeld()) this.scheduleNext();
      else this.clearHeld();
      return;
    }
    if (outcome === 'full' && !this.fullNotified) {
      this.fullNotified = true;
      this.deps.onFull?.();
    }
    // A full queue paused this beat without executing a step; freeze the
    // alternation so resuming does not execute the same axis twice in a row.
    if (outcome !== 'full') this.lastAxis = chosen.axis;
    if (this.hasHeld()) this.scheduleNext();
  }

  private periodMs(): number {
    return 1000 / normalizeContinuousMoveRate(this.deps.rate());
  }

  private peekDirection(): {
    key: string;
    direction: ContinuousMoveKey;
    axis: MoveAxis;
  } | null {
    const xKey = this.heldX[this.heldX.length - 1];
    const yKey = this.heldY[this.heldY.length - 1];
    const xDirection = xKey ? CONTINUOUS_MOVE_KEYS[xKey] : null;
    const yDirection = yKey ? CONTINUOUS_MOVE_KEYS[yKey] : null;
    if (xDirection && yDirection) {
      const axis: MoveAxis = this.lastAxis === 'x' ? 'y' : 'x';
      return { key: (axis === 'x' ? xKey : yKey)!, direction: axis === 'x' ? xDirection : yDirection, axis };
    }
    if (xDirection) return { key: xKey!, direction: xDirection, axis: 'x' };
    if (yDirection) return { key: yKey!, direction: yDirection, axis: 'y' };
    return null;
  }
}

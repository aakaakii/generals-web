import { describe, expect, it } from 'vitest';
import { BaseReturnLatch, MoveKeyboardController, type StepOutcome } from './moveKeyboard.js';

interface ClockTimer {
  at: number;
  fn: () => void;
}

function createClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, ClockTimer>();
  return {
    get now() {
      return now;
    },
    schedule(fn: () => void, delayMs: number): number {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + delayMs, fn });
      return id;
    },
    cancel(id: number): void {
      timers.delete(id);
    },
    elapse(ms: number): void {
      now += ms;
    },
    pending(): number {
      return timers.size;
    },
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        let pickedId = -1;
        let picked: ClockTimer | null = null;
        for (const [id, timer] of timers) {
          if (timer.at > end) continue;
          if (picked === null || timer.at < picked.at || (timer.at === picked.at && id < pickedId)) {
            picked = timer;
            pickedId = id;
          }
        }
        if (picked === null) break;
        timers.delete(pickedId);
        now = picked.at;
        picked.fn();
      }
      now = Math.max(now, end);
    },
  };
}

interface StepCall {
  dx: number;
  dy: number;
  focusOnly: boolean;
  at: number;
}

function harness(initialRate = 10, stepDurationMs = 0) {
  const clock = createClock();
  const calls: StepCall[] = [];
  const fullNotices: number[] = [];
  const disconnectedNotices: number[] = [];
  let rate = initialRate;
  let outcome: StepOutcome | ((call: StepCall) => StepOutcome) = 'stepped';
  const controller = new MoveKeyboardController({
    step: (dx, dy, focusOnly) => {
      const call = { dx, dy, focusOnly, at: clock.now };
      calls.push(call);
      if (stepDurationMs > 0) clock.elapse(stepDurationMs);
      return typeof outcome === 'function' ? outcome(call) : outcome;
    },
    rate: () => rate,
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    onFull: () => fullNotices.push(clock.now),
    onDisconnected: () => disconnectedNotices.push(clock.now),
  });
  return {
    clock,
    calls,
    controller,
    fullNotices,
    disconnectedNotices,
    setRate(next: number) {
      rate = next;
    },
    setOutcome(next: StepOutcome | ((call: StepCall) => StepOutcome)) {
      outcome = next;
    },
    directions(): Array<[number, number]> {
      return calls.map((call) => [call.dx, call.dy]);
    },
  };
}

describe('AWSD single-step keys', () => {
  it('walks exactly one tile per fresh keydown, ignores OS repeat and never arms a timer', () => {
    const h = harness();
    h.controller.keyDown('w');
    h.controller.keyDown('w', { repeat: true });
    h.controller.keyDown('w', { repeat: true });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ dx: 0, dy: -1, focusOnly: false, at: 0 });
    h.clock.advance(1000);
    expect(h.calls).toHaveLength(1);
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);

    h.controller.keyUp('w');
    h.controller.keyDown('a');
    h.controller.keyDown('s');
    h.controller.keyDown('d');
    expect(h.directions()).toEqual([[0, -1], [-1, 0], [0, 1], [1, 0]]);
    h.clock.advance(1000);
    expect(h.calls).toHaveLength(4);
  });

  it('supports Shift + AWSD as a focus-only single step without a timer', () => {
    const h = harness();
    h.controller.keyDown('d', { shiftKey: true });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ dx: 1, dy: 0, focusOnly: true });
    expect(h.controller.shiftHeld).toBe(true);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(1);
    expect(h.controller.repeating).toBe(false);

    h.controller.keyDown('d', { shiftKey: true, repeat: true });
    expect(h.calls).toHaveLength(1);
  });

  it('reports full and disconnected for a single press, and treats arrows as AWSD-style single steps', () => {
    const h = harness();
    h.setOutcome('full');
    h.controller.keyDown('d');
    expect(h.fullNotices).toHaveLength(1);
    h.setOutcome('disconnected');
    h.controller.keyDown('d');
    expect(h.disconnectedNotices).toHaveLength(1);

    h.setOutcome('stepped');
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      h.controller.keyDown(key);
      h.controller.keyUp(key);
    }
    expect(h.calls).toHaveLength(6);
    for (const key of [' ', 'g', 'q']) {
      h.controller.keyDown(key);
      h.controller.keyUp(key);
    }
    expect(h.calls).toHaveLength(6);
    expect(h.controller.repeating).toBe(false);
  });
});

describe('IJKL continuous movement', () => {
  it('takes one immediate step, then repeats at N steps per second while held', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ dx: 0, dy: -1, focusOnly: false, at: 0 });
    expect(h.controller.repeating).toBe(true);

    // OS auto-repeat never adds a step or restarts the timer.
    h.controller.keyDown('i', { repeat: true });
    h.controller.keyDown('i', { repeat: true });
    expect(h.calls).toHaveLength(1);

    h.clock.advance(99);
    expect(h.calls).toHaveLength(1);
    h.clock.advance(1);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].at).toBe(100);
    h.clock.advance(900);
    // 1 immediate + 10 scheduled beats in the first second.
    expect(h.calls).toHaveLength(11);
    expect(h.calls[10].at).toBe(1000);
    expect(h.calls.every((call) => call.dx === 0 && call.dy === -1)).toBe(true);

    h.controller.keyUp('i');
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(1000);
    expect(h.calls).toHaveLength(11);
  });

  it('honours rates across 1 to 50 steps per second', () => {
    for (const rate of [1, 3, 10, 20, 50]) {
      const h = harness(rate);
      h.controller.keyDown('l');
      h.clock.advance(1000);
      expect(h.calls).toHaveLength(1 + rate);
      h.controller.keyUp('l');
    }
  });

  it('does not add step execution time to the cadence', () => {
    const h = harness(20, 8);
    h.controller.keyDown('l');
    h.clock.advance(1000);
    // 1 immediate step + one scheduled beat every 50 ms, even though each
    // step itself takes 8 ms.
    expect(h.calls).toHaveLength(21);
    expect(h.calls[20].at).toBe(1000);
    h.controller.keyUp('l');
  });

  it('reads the latest rate on every beat', () => {
    const h = harness(10);
    h.controller.keyDown('k');
    // The first delay was already scheduled at 100 ms; changing the rate now
    // must be picked up when that beat reschedules the next one.
    h.setRate(20);
    h.clock.advance(100);
    expect(h.calls).toHaveLength(2);
    h.clock.advance(50);
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].at).toBe(150);
    h.clock.advance(50);
    expect(h.calls).toHaveLength(4);
    h.controller.keyUp('k');
  });

  it('normalizes a bad live rate instead of spinning or stopping', () => {
    const h = harness(Number.NaN);
    h.controller.keyDown('i');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(2);
    h.controller.keyUp('i');
  });

  it('alternates axes when both are held so the total stays N steps/second', () => {
    const h = harness(10);
    h.controller.keyDown('i'); // immediate up
    h.controller.keyDown('l'); // immediate right
    expect(h.directions()).toEqual([[0, -1], [1, 0]]);

    h.clock.advance(1000);
    expect(h.calls).toHaveLength(12);
    const beats = h.directions().slice(2);
    expect(beats).toHaveLength(10);
    // After the immediate horizontal press, the next beat takes the other axis.
    expect(beats).toEqual(Array.from({ length: 10 }, (_, index) => (
      index % 2 === 0 ? [0, -1] : [1, 0]
    )));

    // One axis released: every remaining beat walks the surviving axis.
    h.controller.keyUp('l');
    h.clock.advance(300);
    expect(h.directions().slice(12)).toEqual([[0, -1], [0, -1], [0, -1]]);
    h.controller.keyUp('i');
  });

  it('freezes the axis alternation across a full-queue beat', () => {
    const h = harness(10);
    h.controller.keyDown('i'); // immediate up
    h.controller.keyDown('l'); // immediate right
    h.setOutcome((call) => (call.at === 300 ? 'full' : 'stepped'));
    h.clock.advance(500);
    expect(h.calls.map((call) => call.at)).toEqual([0, 0, 100, 200, 300, 400, 500]);
    // 300 was only an attempted (refused) up beat; 400 must retry up instead
    // of advancing to right, so the executed sequence stays alternating.
    expect(h.directions()).toEqual([
      [0, -1], [1, 0], [0, -1], [1, 0], [0, -1], [0, -1], [1, 0],
    ]);
    h.controller.keyUp('l');
    h.controller.keyUp('i');
  });

  it('does not advance the axis when a fresh IJKL press is refused as full', () => {
    const h = harness(10);
    h.controller.keyDown('i'); // up, lastAxis y
    h.controller.keyDown('l'); // right, lastAxis x
    h.setOutcome('full');
    h.controller.keyDown('k'); // down immediate beat refused: axis must stay x
    h.setOutcome('stepped');
    h.clock.advance(100);
    // With x last executed, the next beat is the vertical axis; its top key is
    // the freshly pressed down, so the refused press is retried first.
    expect(h.calls[h.calls.length - 1]).toMatchObject({ dx: 0, dy: 1 });
    h.controller.keyUp('k');
    h.controller.keyUp('l');
    h.controller.keyUp('i');
  });

  it('keeps the last pressed direction per axis and falls back on release', () => {
    const h = harness(10);
    h.controller.keyDown('i'); // up
    h.controller.keyDown('k'); // down (wins on the vertical axis)
    expect(h.directions()).toEqual([[0, -1], [0, 1]]);
    expect(h.controller.heldOn('y')).toEqual(['i', 'k']);

    h.clock.advance(200);
    expect(h.directions().slice(2)).toEqual([[0, 1], [0, 1]]);

    h.controller.keyUp('k');
    expect(h.controller.heldOn('y')).toEqual(['i']);
    h.clock.advance(200);
    expect(h.directions().slice(4)).toEqual([[0, -1], [0, -1]]);

    h.controller.keyDown('j'); // left
    h.controller.keyDown('l'); // right wins on the horizontal axis
    expect(h.directions().slice(6)).toEqual([[-1, 0], [1, 0]]);
    h.controller.keyUp('l');
    h.clock.advance(200);
    // Vertical axis was the last scheduled beat's axis? Immediate J then L
    // leaves lastAxis = x, so the first beat after releasing L is vertical,
    // then the surviving horizontal key (j) alternates in.
    expect(h.directions().slice(8)).toEqual([[0, -1], [-1, 0]]);
    h.controller.keyUp('j');
    h.controller.keyUp('i');
    expect(h.controller.repeating).toBe(false);
  });

  it('does not disturb a held repeat when AWSD is tapped', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    h.controller.keyDown('d');
    expect(h.directions()).toEqual([[0, -1], [1, 0]]);
    h.clock.advance(100);
    expect(h.directions()).toEqual([[0, -1], [1, 0], [0, -1]]);
    expect(h.controller.heldOn('y')).toEqual(['i']);
    h.controller.keyUp('i');
  });
});

describe('Shift cancels continuous movement', () => {
  it('cancels the current repeat when Shift goes down or up and requires a fresh press', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    h.clock.advance(200);
    expect(h.calls).toHaveLength(3);
    expect(h.controller.repeating).toBe(true);

    h.controller.setShift(true); // Shift keydown mid-hold
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    expect(h.controller.shiftHeld).toBe(true);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(3);

    // The still-held physical key's OS repeats are ignored: no focus-only
    // repeat starts until the player releases and presses again.
    h.controller.keyDown('i', { shiftKey: true, repeat: true });
    expect(h.calls).toHaveLength(3);
    h.controller.keyUp('i', { shiftKey: true });
    expect(h.calls).toHaveLength(3);

    h.controller.keyDown('i', { shiftKey: true });
    expect(h.calls).toHaveLength(4);
    expect(h.calls[3]).toMatchObject({ dx: 0, dy: -1, focusOnly: true });
    h.clock.advance(200);
    expect(h.calls).toHaveLength(6);
    expect(h.calls[5].focusOnly).toBe(true);

    h.controller.setShift(false); // Shift keyup mid-hold cancels too
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(6);

    // Releasing Shift never flips the still-held key into order mode.
    h.controller.keyDown('i', { repeat: true });
    expect(h.calls).toHaveLength(6);
    h.controller.keyUp('i');
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(7);
    expect(h.calls[6]).toMatchObject({ dx: 0, dy: -1, focusOnly: false });
    h.controller.keyUp('i');
  });

  it('detects a Shift change carried by a movement keydown (Shift pressed while holding I)', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(2);

    // Shift went down and K was pressed before any separate Shift event was
    // observed: the old vertical hold is dropped, K starts focus-only.
    h.controller.keyDown('k', { shiftKey: true });
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2]).toMatchObject({ dx: 0, dy: 1, focusOnly: true });
    expect(h.controller.heldOn('y')).toEqual(['k']);
    h.controller.keyUp('k', { shiftKey: true });
  });
});

describe('continuous movement boundaries and resets', () => {
  it('pauses on a full queue, keeps the hold alive, resumes automatically and notifies once per hold', () => {
    const h = harness(10);
    h.setOutcome('full');
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(1);
    expect(h.fullNotices).toHaveLength(1);
    expect(h.controller.repeating).toBe(true);
    expect(h.controller.heldKeyCount).toBe(1);

    h.clock.advance(300);
    expect(h.calls).toHaveLength(4);
    expect(h.fullNotices).toHaveLength(1);

    h.setOutcome('stepped');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(5);
    expect(h.controller.repeating).toBe(true);

    h.setOutcome('full');
    h.clock.advance(200);
    expect(h.calls).toHaveLength(7);
    expect(h.fullNotices).toHaveLength(1); // still the same hold

    h.controller.keyUp('i');
    h.controller.keyDown('i');
    expect(h.fullNotices).toHaveLength(2); // a fresh hold may notify again
    h.controller.keyUp('i');
  });

  it('keeps the beat alive for a rare ignored no-op', () => {
    const h = harness(10);
    h.setOutcome('ignored');
    h.controller.keyDown('j');
    expect(h.calls).toHaveLength(1);
    expect(h.fullNotices).toHaveLength(0);
    expect(h.disconnectedNotices).toHaveLength(0);
    expect(h.controller.repeating).toBe(true);
    h.clock.advance(200);
    expect(h.calls).toHaveLength(3);
    h.setOutcome('stepped');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(4);
    h.controller.keyUp('j');
  });

  it('stops immediately when the last held direction is blocked (map edge or known mountain)', () => {
    const h = harness(10);
    h.setOutcome('blocked');
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(1);
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(1);

    // A block discovered on a scheduled beat also stops the hold.
    h.setOutcome('stepped');
    h.controller.keyDown('i');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(3);
    h.setOutcome('blocked');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(4);
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(4);
  });

  it('keeps the remaining axis running when one held IJKL direction is blocked', () => {
    const h = harness(10);
    h.setOutcome((call) => (call.at >= 100 && call.dy === -1 ? 'blocked' : 'stepped'));
    h.controller.keyDown('i'); // up at t=0
    h.controller.keyDown('l'); // right at t=0; lastAxis=x, nextDue=100
    h.clock.advance(100);
    // The up beat is blocked and only "i" is dropped. "l" keeps the timer.
    expect(h.calls.map((call) => [call.at, call.dx, call.dy])).toEqual([
      [0, 0, -1], [0, 1, 0], [100, 0, -1],
    ]);
    expect(h.controller.heldOn('y')).toEqual([]);
    expect(h.controller.heldOn('x')).toEqual(['l']);
    expect(h.controller.repeating).toBe(true);

    h.clock.advance(200);
    expect(h.calls.slice(3).map((call) => [call.at, call.dx, call.dy])).toEqual([
      [200, 1, 0], [300, 1, 0],
    ]);
    h.controller.keyUp('l');
    expect(h.controller.repeating).toBe(false);
  });

  it('drops only a newly pressed blocked IJKL key without resetting the held deadline', () => {
    const h = harness(10);
    h.setOutcome((call) => (call.dx === 0 && call.dy === -1 ? 'blocked' : 'stepped'));
    h.controller.keyDown('j'); // left at t=0, nextDue=100
    h.clock.advance(50);
    h.controller.keyDown('i'); // immediate up is blocked at t=50
    expect(h.controller.heldOn('x')).toEqual(['j']);
    expect(h.controller.heldOn('y')).toEqual([]);
    expect(h.controller.repeating).toBe(true);

    h.clock.advance(150);
    expect(h.calls.map((call) => [call.at, call.dx, call.dy])).toEqual([
      [0, -1, 0], [50, 0, -1], [100, -1, 0], [200, -1, 0],
    ]);
    h.controller.keyUp('j');
  });

  it('keeps the same cadence across another IJKL keydown and keyup while one direction stays held', () => {
    const h = harness(10);
    h.controller.keyDown('i'); // up at t=0, nextDue=100
    h.clock.advance(50);
    h.controller.keyDown('l'); // right at t=50; does not move the deadline
    h.controller.keyUp('l'); // releasing it leaves "i" and the timer intact
    expect(h.controller.heldOn('y')).toEqual(['i']);
    expect(h.controller.repeating).toBe(true);

    h.clock.advance(150);
    expect(h.calls.map((call) => [call.at, call.dx, call.dy])).toEqual([
      [0, 0, -1], [50, 1, 0], [100, 0, -1], [200, 0, -1],
    ]);
    h.controller.keyUp('i');
    expect(h.controller.repeating).toBe(false);
  });

  it('drops only the failed direction from a blocked server receipt', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    h.controller.keyDown('l');
    h.controller.blockDirection(0, -1);
    expect(h.controller.heldOn('y')).toEqual([]);
    expect(h.controller.heldOn('x')).toEqual(['l']);
    expect(h.controller.repeating).toBe(true);

    h.clock.advance(200);
    expect(h.calls.slice(2).map((call) => [call.at, call.dx, call.dy])).toEqual([
      [100, 1, 0], [200, 1, 0],
    ]);
    h.controller.blockDirection(1, 0);
    expect(h.controller.heldKeyCount).toBe(0);
    expect(h.controller.repeating).toBe(false);
  });

  it('stops immediately and notifies once when sendMove reports disconnected', () => {
    const h = harness(10);
    h.setOutcome('disconnected');
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(1);
    expect(h.disconnectedNotices).toHaveLength(1);
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(1);

    // A disconnect discovered on a scheduled beat stops the hold as well.
    h.setOutcome('stepped');
    h.controller.keyDown('i');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(3);
    h.setOutcome('disconnected');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(4);
    expect(h.disconnectedNotices).toHaveLength(2);
    expect(h.controller.repeating).toBe(false);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(4);
  });

  it('stopRepeat (G) drops the hold and timer, reset also forgets Shift', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(2);
    h.controller.stopRepeat();
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(2);

    h.controller.setShift(true);
    expect(h.controller.shiftHeld).toBe(true);
    h.controller.keyDown('i', { shiftKey: true });
    expect(h.controller.repeating).toBe(true);
    h.controller.reset();
    expect(h.controller.repeating).toBe(false);
    expect(h.controller.shiftHeld).toBe(false);
    expect(h.controller.heldKeyCount).toBe(0);
    h.clock.advance(500);
    expect(h.calls).toHaveLength(3);
  });

  it('stops a held repeat when the pointer resets the controller and can repeat again after re-press', () => {
    const h = harness(10);
    h.controller.keyDown('l');
    h.clock.advance(100);
    expect(h.calls).toHaveLength(2);
    h.controller.reset(); // pointerdown/blur/visibilitychange/menu-open path
    h.clock.advance(300);
    expect(h.calls).toHaveLength(2);
    h.controller.keyDown('l');
    expect(h.calls).toHaveLength(3);
    h.controller.keyUp('l');
    expect(h.controller.repeating).toBe(false);
  });

  it('ignores keys after dispose and leaves no timer behind', () => {
    const h = harness(10);
    h.controller.keyDown('i');
    expect(h.clock.pending()).toBe(1);
    h.controller.dispose();
    expect(h.clock.pending()).toBe(0);
    h.controller.keyDown('i');
    expect(h.calls).toHaveLength(1);
  });
});

describe('two-press G latch', () => {
  it('first press only arms the latch; the next press focuses and disarms', () => {
    const latch = new BaseReturnLatch();
    expect(latch.waiting).toBe(false);
    expect(latch.press()).toBe(false); // first G: recenter camera only
    expect(latch.waiting).toBe(true);
    expect(latch.press()).toBe(true); // second G: focus the capital
    expect(latch.waiting).toBe(false);
    expect(latch.press()).toBe(false); // a third G starts a new pair
  });

  it('clear() invalidates a pending first press (other key, pointer, wheel, blur, room, menu)', () => {
    const latch = new BaseReturnLatch();
    expect(latch.press()).toBe(false);
    latch.clear();
    expect(latch.waiting).toBe(false);
    expect(latch.press()).toBe(false); // needs two fresh presses again
    expect(latch.waiting).toBe(true);

    latch.clear();
    expect(latch.press()).toBe(false);
    expect(latch.waiting).toBe(true);
    latch.clear();
    latch.clear(); // repeated clears stay harmless
    expect(latch.waiting).toBe(false);
    expect(latch.press()).toBe(false);
    expect(latch.press()).toBe(true);
  });
});

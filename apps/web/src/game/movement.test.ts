import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  abandonMovePlan,
  applyCommandReceipt,
  clearMovePlan,
  createMovePlan,
  isKnownImpassableTerrain,
  MAX_PLANNED_MOVES,
  planCursorMove,
  planMove,
  refocusMovePlan,
  type CommandReceipt,
  type MovePlan,
  type MoveView,
} from './movement.js';

function makeView(): MoveView {
  const width = 5;
  const height = 5;
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const army = new Int32Array(width * height);
  const visible = new Uint8Array(width * height).fill(1);
  terrain[0] = TileType.Mountain; // (0, 0), currently visible
  terrain[1 * width + 3] = TileType.Mountain; // (3, 1), currently visible
  owner[1 * width + 1] = 1; // (1, 1)
  army[1 * width + 1] = 10;
  return { width, height, terrain, owner, army, visible };
}

function openView(width = 10, height = 6): MoveView {
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const army = new Int32Array(width * height);
  owner[1 * width + 1] = 1;
  army[1 * width + 1] = 10;
  return { width, height, terrain, owner, army, visible: new Uint8Array(width * height).fill(1) };
}

function receipt(
  plan: MovePlan,
  stepIndex: number,
  status: CommandReceipt['status'],
  tick = 1,
): CommandReceipt {
  const step = plan.steps[stepIndex];
  return {
    tick,
    routeId: plan.routeId!,
    seq: step.seq,
    status,
    from: { ...step.from },
    to: { ...step.to },
  };
}

describe('directional input truth table', () => {
  it('opens one route and appends commands with a stable id and increasing sequence', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), makeView(), 1, 1, 0);
    expect(first.action).toBe('command');
    expect(first.command).toEqual({ seq: 1, from: { x: 1, y: 1 }, to: { x: 2, y: 1 } });
    expect(first.plan.routeId === null).toBe(false);
    expect(first.plan.selection).toEqual({ x: 2, y: 1 });
    expect(first.plan.steps).toHaveLength(1);

    // (2, 1) is not owned yet in the snapshot. The queued first step will make
    // it ours before step two executes, so route extension must not require it.
    const second = planMove(first.plan, makeView(), 1, 0, 1);
    expect(second.action).toBe('command');
    expect(second.plan.routeId).toBe(first.plan.routeId);
    expect(second.plan.steps).toHaveLength(2);
    expect(second.plan.selection).toEqual({ x: 2, y: 2 });
    expect(second.plan.steps[1]).toEqual({ seq: 2, from: { x: 2, y: 1 }, to: { x: 2, y: 2 } });
  });

  it('caps the local route at 128 outstanding steps without dropping older steps', () => {
    let plan = createMovePlan({ x: 1, y: 1 });
    const view = openView(132, 4);
    for (let step = 1; step <= 128; step += 1) {
      const accepted = planMove(plan, view, 1, 1, 0);
      expect(accepted.action).toBe('command');
      expect(accepted.command?.seq).toBe(step);
      plan = accepted.plan;
    }
    const acceptedSeqs = Array.from({ length: 128 }, (_, index) => index + 1);
    expect(plan.steps).toHaveLength(128);
    expect(plan.steps.map((step) => step.seq)).toEqual(acceptedSeqs);
    expect(plan.selection).toEqual({ x: 129, y: 1 });
    expect(plan.nextSeq).toBe(129);

    // (130,1) is a valid, empty in-bounds tile: only the capacity can stop it.
    const capped = planMove(plan, view, 1, 1, 0);
    expect(capped.action).toBe('full');
    expect(capped.full).toBe(true);
    expect(capped.plan).toBe(plan);
    expect(capped.command).toBeUndefined();
    expect(capped.plan.steps.map((step) => step.seq)).toEqual(acceptedSeqs);
    expect(capped.plan.routeId).toBe(plan.routeId);
    expect(capped.plan.selection).toEqual({ x: 129, y: 1 });
    expect(capped.plan.nextSeq).toBe(129);
    expect(MAX_PLANNED_MOVES).toBe(128);
  });

  it('navigates the cursor only from non-owned, mountain or one-army sources', () => {
    const view = makeView();
    const neutral = planMove(createMovePlan({ x: 2, y: 2 }), view, 1, 1, 0);
    expect(neutral.action).toBe('cursor');
    expect(neutral.command).toBeUndefined();
    expect(neutral.plan).toMatchObject({ selection: { x: 3, y: 2 }, steps: [], routeId: null });

    // Cursor-only navigation may enter and leave known mountains.
    const intoMountain = planMove(createMovePlan({ x: 0, y: 1 }), view, 1, 0, -1);
    expect(intoMountain.action).toBe('cursor');
    expect(intoMountain.plan.selection).toEqual({ x: 0, y: 0 });
    const mountain = planMove(createMovePlan({ x: 0, y: 0 }), view, 1, 0, 1);
    expect(mountain.action).toBe('cursor');
    expect(mountain.plan.selection).toEqual({ x: 0, y: 1 });

    view.army[1 * 5 + 1] = 1;
    const oneArmy = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    expect(oneArmy.action).toBe('cursor');
    expect(oneArmy.command).toBeUndefined();
    expect(oneArmy.plan.selection).toEqual({ x: 2, y: 1 });
    expect(view.army[1 * 5 + 1]).toBe(1);
  });

  it('allows cursor-only movement into unknown fog, even if it hides a mountain', () => {
    const view = makeView();
    view.terrain[2 * 5 + 2] = TileType.Unknown;
    view.visible[2 * 5 + 2] = 0;
    const result = planMove(createMovePlan({ x: 2, y: 2 }), view, 1, 0, 1);
    expect(result.action).toBe('cursor');
    expect(result.plan.selection).toEqual({ x: 2, y: 3 });
  });

  it('ignores map edges and known mountains only for real troop orders or route continuation', () => {
    const view = makeView();
    const edgePlan = createMovePlan({ x: 0, y: 2 });
    const edge = planMove(edgePlan, view, 1, -1, 0);
    expect(edge.action).toBe('ignored');
    expect(edge.plan).toBe(edgePlan);
    expect(edge.blocked).toBeUndefined();

    const queued = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0).plan;
    const intoMountain = planMove(queued, view, 1, 1, 0); // (2,1) -> (3,1)
    expect(intoMountain.action).toBe('ignored');
    expect(intoMountain.plan).toBe(queued);
    expect(intoMountain.plan.steps).toHaveLength(1);
    expect(intoMountain.plan.selection).toEqual({ x: 2, y: 1 });
    expect(intoMountain.blocked).toBeUndefined();

    const queuedToEdge = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, -1, 0).plan;
    const out = planMove(queuedToEdge, view, 1, -1, 0); // (0,1) -> (-1,1)
    expect(out.action).toBe('ignored');
    expect(out.plan).toBe(queuedToEdge);
    expect(out.plan.steps).toHaveLength(1);

    // A non-actionable cursor may inspect the same explored mountain.
    const neutralTowardMountain = planMove(createMovePlan({ x: 2, y: 1 }), view, 1, 1, 0);
    expect(neutralTowardMountain.action).toBe('cursor');
    expect(neutralTowardMountain.plan.selection).toEqual({ x: 3, y: 1 });

    // A launchable own tile is placing a real troop order, so the known
    // mountain remains a blocker there.
    view.terrain[1 * 5 + 2] = TileType.Mountain;
    const ownTowardMountain = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    expect(ownTowardMountain.action).toBe('ignored');
  });

  it('treats remembered-but-out-of-sight mountains as known, not as fog', () => {
    const view = makeView();
    view.visible[1 * 5 + 3] = 0; // known mountain (3,1), no longer in current sight
    const queued = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0).plan;
    const attempt = planMove(queued, view, 1, 1, 0);
    expect(attempt.action).toBe('ignored');
    expect(attempt.plan).toBe(queued);
    expect(attempt.plan.steps).toHaveLength(1);
  });

  it('allows a speculative command into never-explored terrain for server discovery', () => {
    const view = makeView();
    const target = 1 * 5 + 2;
    view.terrain[target] = TileType.Unknown;
    view.visible[target] = 0;
    const result = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    expect(result.action).toBe('command');
    expect(result.plan.selection).toEqual({ x: 2, y: 1 });
    expect(result.command).toEqual({ seq: 1, from: { x: 1, y: 1 }, to: { x: 2, y: 1 } });
  });
});

describe('ocean and neutral are passable destinations', () => {
  it('classifies only mountain as a known static blocker', () => {
    expect(isKnownImpassableTerrain(TileType.Mountain)).toBe(true);
    expect(isKnownImpassableTerrain(TileType.Ocean)).toBe(false);
    expect(isKnownImpassableTerrain(TileType.Neutral)).toBe(false);
    for (const passable of [TileType.Unknown, TileType.Empty, TileType.City, TileType.Base]) {
      expect(isKnownImpassableTerrain(passable)).toBe(false);
    }
  });

  it('extends a planned route into visible and remembered ocean', () => {
    const view = openView();
    const target = 1 * 10 + 3; // (3, 1), the second route step's destination
    const first = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    expect(first.action).toBe('command');
    const queued = first.plan; // selection (2, 1), one pending step

    view.terrain[target] = TileType.Ocean; // visible ocean
    const intoVisibleOcean = planMove(queued, view, 1, 1, 0);
    expect(intoVisibleOcean.action).toBe('command');
    expect(intoVisibleOcean.command?.to).toEqual({ x: 3, y: 1 });
    expect(intoVisibleOcean.plan.selection).toEqual({ x: 3, y: 1 });
    expect(intoVisibleOcean.plan.steps).toHaveLength(2);

    view.visible[target] = 0; // remembered ocean outside current sight
    const intoRememberedOcean = planMove(queued, view, 1, 1, 0);
    expect(intoRememberedOcean.action).toBe('command');
    expect(intoRememberedOcean.command?.to).toEqual({ x: 3, y: 1 });

    // A non-launching cursor may stand on ocean, exactly like open land.
    const cursorTowardOcean = planMove(createMovePlan({ x: 2, y: 1 }), view, 1, 1, 0);
    expect(cursorTowardOcean.action).toBe('cursor');
    expect(cursorTowardOcean.plan.selection).toEqual({ x: 3, y: 1 });

    // Ocean can also launch a queued move when it is owned and holds troops.
    view.terrain[2 * 10 + 1] = TileType.Ocean;
    view.owner[2 * 10 + 1] = 1;
    view.army[2 * 10 + 1] = 5;
    const fromOcean = planMove(createMovePlan({ x: 1, y: 2 }), view, 1, 1, 0);
    expect(fromOcean.action).toBe('command');
    expect(fromOcean.command?.from).toEqual({ x: 1, y: 2 });

    // Never-explored water is indistinguishable from unknown fog: still planned.
    view.terrain[target] = TileType.Unknown;
    const speculative = planMove(queued, view, 1, 1, 0);
    expect(speculative.action).toBe('command');
    expect(speculative.command?.to).toEqual({ x: 3, y: 1 });
  });

  it('treats a visible or remembered Neutral garrison as an ordinary endpoint', () => {
    const view = openView();
    const target = 1 * 10 + 3;
    view.terrain[target] = TileType.Neutral;
    view.army[target] = 12; // stationary neutral guard, owner stays 0
    const first = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    expect(first.action).toBe('command');
    const intoNeutral = planMove(first.plan, view, 1, 1, 0);
    expect(intoNeutral.action).toBe('command');
    expect(intoNeutral.command?.to).toEqual({ x: 3, y: 1 });
    expect(intoNeutral.plan.selection).toEqual({ x: 3, y: 1 });

    view.visible[target] = 0; // remembered neutral outside current sight
    const intoRememberedNeutral = planMove(first.plan, view, 1, 1, 0);
    expect(intoRememberedNeutral.action).toBe('command');
    expect(intoRememberedNeutral.command?.to).toEqual({ x: 3, y: 1 });

    // Negative garrisons are still passable guards, not blockers.
    view.visible[target] = 1;
    view.army[target] = -5;
    expect(planMove(first.plan, view, 1, 1, 0).action).toBe('command');
  });
});

describe('spectator cursor movement', () => {
  it('moves only the focus, drops stale steps/routes, and never yields a command', () => {
    const view = openView();
    const stale: MovePlan = {
      selection: { x: 1, y: 1 },
      steps: [{ seq: 1, from: { x: 1, y: 1 }, to: { x: 2, y: 1 } }],
      routeId: 'r-stale',
      nextSeq: 2,
    };
    const moved = planCursorMove(stale, view, 1, 0);
    expect(moved).toEqual({
      selection: { x: 2, y: 1 },
      steps: [],
      routeId: null,
      nextSeq: 1,
    });
    expect(stale.steps).toHaveLength(1); // input plan untouched
    expect(planCursorMove(createMovePlan(null), view, 1, 0)).toBeNull();
  });

  it('holds only at map edges, while inspecting known mountain, ocean, neutral and unknown fog', () => {
    const view = openView();
    view.terrain[1 * 10 + 2] = TileType.Mountain;
    view.terrain[2 * 10 + 1] = TileType.Ocean;
    view.terrain[3 * 10 + 1] = TileType.Unknown;
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 1, 0)?.selection).toEqual({ x: 2, y: 1 });
    // Ocean and Neutral are no longer blockers: the cursor may inspect them.
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 0, 1)?.selection).toEqual({ x: 1, y: 2 });
    view.terrain[2 * 10 + 1] = TileType.Neutral;
    view.army[2 * 10 + 1] = 7;
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 0, 1)?.selection).toEqual({ x: 1, y: 2 });
    expect(planCursorMove(createMovePlan({ x: 1, y: 0 }), view, 0, -1)).toBeNull(); // top edge
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 0, 2)).toBeNull();
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, -1, 0)?.selection).toEqual({ x: 0, y: 1 });
    // Remembered mountain and ocean outside sight are still inspectable.
    view.visible[1 * 10 + 2] = 0;
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 1, 0)?.selection).toEqual({ x: 2, y: 1 });
    view.terrain[2 * 10 + 1] = TileType.Ocean;
    view.visible[2 * 10 + 1] = 0;
    expect(planCursorMove(createMovePlan({ x: 1, y: 1 }), view, 0, 1)?.selection).toEqual({ x: 1, y: 2 });
    // Unknown fog is not a known blocker; cursor may stand there.
    expect(planCursorMove(createMovePlan({ x: 1, y: 2 }), view, 0, 1)?.selection).toEqual({ x: 1, y: 3 });
    // Stepping off a known blocker toward open land is allowed.
    expect(planCursorMove(createMovePlan({ x: 2, y: 1 }), view, 0, -1)?.selection).toEqual({ x: 2, y: 0 });
  });
});

describe('authoritative route receipts', () => {
  it('pops acknowledged steps only, keeps the speculative tail, and closes on final success', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), makeView(), 1, 1, 0).plan;
    const second = planMove(first, makeView(), 1, 0, 1).plan;
    const resolved = applyCommandReceipt(second, receipt(second, 0, 'ok'));
    expect(resolved.blocked).toBeUndefined();
    expect(resolved.plan.steps).toEqual([{ seq: 2, from: { x: 2, y: 1 }, to: { x: 2, y: 2 } }]);
    expect(resolved.plan.selection).toEqual({ x: 2, y: 2 });
    expect(resolved.plan.routeId).toBe(second.routeId);

    const final = applyCommandReceipt(resolved.plan, receipt(second, 1, 'ok', 2));
    expect(final.plan.selection).toEqual({ x: 2, y: 2 });
    expect(final.plan.steps).toHaveLength(0);
    expect(final.plan.routeId).toBeNull();
    expect(final.plan.nextSeq).toBe(1);
  });

  it('returns to the failed step source, drops its whole route, and reports repelled or blocked', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), makeView(), 1, 1, 0).plan;
    const second = planMove(first, makeView(), 1, 0, 1).plan;
    const afterFirst = applyCommandReceipt(second, receipt(second, 0, 'ok')).plan;
    for (const status of ['repelled', 'blocked'] as const) {
      const resolved = applyCommandReceipt(afterFirst, {
        ...receipt(second, 1, status),
        from: { x: 2, y: 1 },
        to: { x: 2, y: 2 },
      });
      expect(resolved.plan.selection).toEqual({ x: 2, y: 1 });
      expect(resolved.plan.steps).toEqual([]);
      expect(resolved.plan.routeId).toBeNull();
      expect(resolved.blocked?.reason).toBe(status);
      expect(resolved.blocked?.from).toEqual({ x: 2, y: 1 });
    }
  });

  it('ignores stale, mismatched and duplicate receipts without touching the live route', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), makeView(), 1, 1, 0).plan;
    const second = planMove(first, makeView(), 1, 0, 1).plan;

    const otherRoute = applyCommandReceipt(second, {
      ...receipt(second, 0, 'blocked'),
      routeId: 'another-route',
    });
    expect(otherRoute.plan).toBe(second);

    const wrongSeq = applyCommandReceipt(second, { ...receipt(second, 0, 'ok'), seq: 2 });
    expect(wrongSeq.plan).toBe(second);

    const wrongCoordinates = applyCommandReceipt(second, {
      ...receipt(second, 0, 'ok'),
      to: { x: 4, y: 4 },
    });
    expect(wrongCoordinates.plan).toBe(second);

    const okFirst = applyCommandReceipt(second, receipt(second, 0, 'ok')).plan;
    const duplicate = applyCommandReceipt(okFirst, receipt(second, 0, 'ok'));
    expect(duplicate.plan).toBe(okFirst);

    // Cancelling or selecting a new tile abandons the old route identity. A
    // late failure carrying that identity cannot clear the new route.
    const cancelled = clearMovePlan(second);
    expect(cancelled).toMatchObject({ selection: { x: 1, y: 1 }, steps: [], routeId: null });
    const fresh = planMove(cancelled, makeView(), 1, 1, 0).plan;
    expect(fresh.routeId).not.toBe(second.routeId);
    const late = applyCommandReceipt(fresh, receipt(second, 0, 'repelled'));
    expect(late.plan).toBe(fresh);
    expect(late.blocked).toBeUndefined();
  });

  it('opens a new identity at seq 1 after the final success and handles terminal close silently', () => {
    const view = makeView();
    view.owner[1 * 5 + 2] = 1; // the first step's destination is now ours
    view.army[1 * 5 + 2] = 5;
    const first = planMove(createMovePlan({ x: 1, y: 1 }), view, 1, 1, 0);
    const completed = applyCommandReceipt(first.plan, receipt(first.plan, 0, 'ok')).plan;
    const next = planMove(completed, view, 1, 0, 1);
    expect(next.action).toBe('command');
    expect(next.command?.seq).toBe(1);
    expect(next.plan.routeId).not.toBe(first.plan.routeId);

    const queued = planMove(next.plan, view, 1, 1, 0).plan;
    const closed = applyCommandReceipt(queued, {
      ...receipt(queued, 0, 'closed'),
      reason: 'eliminated',
    });
    expect(closed.closed).toBe(true);
    expect(closed.blocked).toBeUndefined();
    expect(closed.plan.selection).toEqual(queued.selection);
    expect(closed.plan.steps).toEqual([]);
    expect(closed.plan.routeId).toBeNull();

    const silent = abandonMovePlan(next.plan);
    expect(silent.selection).toEqual(next.plan.selection);
    expect(silent.steps).toEqual([]);
    expect(silent.routeId).toBeNull();
  });

  it('preserves a focus switched during execution when the old route finishes', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), openView(10, 6), 1, 1, 0).plan;
    const second = planMove(first, openView(10, 6), 1, 0, 1).plan;
    const focused = refocusMovePlan(second, { x: 4, y: 4 });

    expect(focused.steps).toEqual(second.steps);
    expect(focused.routeId).toBe(second.routeId);
    expect(focused.nextSeq).toBe(second.nextSeq);
    expect(focused.selection).toEqual({ x: 4, y: 4 });

    const afterFirst = applyCommandReceipt(focused, receipt(focused, 0, 'ok', 2)).plan;
    expect(afterFirst.selection).toEqual({ x: 4, y: 4 });
    expect(afterFirst.steps).toEqual([{ seq: 2, from: { x: 2, y: 1 }, to: { x: 2, y: 2 } }]);

    const completed = applyCommandReceipt(afterFirst, receipt(focused, 1, 'ok', 3)).plan;
    expect(completed.selection).toEqual({ x: 4, y: 4 });
    expect(completed.steps).toEqual([]);
    expect(completed.routeId).toBeNull();
  });

  it('appends a path planned from the new focus after the pending route in one FIFO queue', () => {
    const first = planMove(createMovePlan({ x: 1, y: 1 }), openView(10, 6), 1, 1, 0).plan;
    const second = planMove(first, openView(10, 6), 1, 0, 1).plan;
    const focused = refocusMovePlan(second, { x: 4, y: 4 });
    const branch = planMove(focused, openView(10, 6), 1, 1, 0);

    expect(branch.action).toBe('command');
    expect(branch.command?.seq).toBe(3);
    expect(branch.command?.from).toEqual({ x: 4, y: 4 });
    expect(branch.command?.to).toEqual({ x: 5, y: 4 });
    expect(branch.plan.routeId).toBe(second.routeId);
    expect(branch.plan.steps).toHaveLength(3);

    const afterFirst = applyCommandReceipt(branch.plan, receipt(branch.plan, 0, 'ok', 2)).plan;
    const afterSecond = applyCommandReceipt(afterFirst, receipt(branch.plan, 1, 'ok', 3)).plan;
    expect(afterSecond.steps).toEqual([
      { seq: 3, from: { x: 4, y: 4 }, to: { x: 5, y: 4 } },
    ]);
    const completed = applyCommandReceipt(afterSecond, receipt(branch.plan, 2, 'ok', 4)).plan;
    expect(completed.selection).toEqual({ x: 5, y: 4 });
    expect(completed.steps).toEqual([]);
    expect(completed.routeId).toBeNull();
  });
});

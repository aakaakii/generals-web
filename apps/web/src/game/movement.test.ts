import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  abandonMovePlan,
  applyCommandReceipt,
  clearMovePlan,
  createMovePlan,
  MAX_PLANNED_MOVES,
  planMove,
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

    // Standing on a mountain is possible after clicking it; it can still be
    // used as an ordinary cursor position to walk off in any open direction.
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

  it('ignores map edges and explored mountains without moving or clearing the route', () => {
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

    // A non-actionable cursor still cannot enter an explored mountain.
    const neutralTowardMountain = planMove(createMovePlan({ x: 2, y: 1 }), view, 1, 1, 0);
    expect(neutralTowardMountain.action).toBe('ignored');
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
});

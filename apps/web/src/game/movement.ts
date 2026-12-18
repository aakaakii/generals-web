import { isImpassableTerrain, type Position } from '@generals/game-core';

export interface MoveStep {
  /** Monotonic command identity inside one route. */
  seq: number;
  from: Position;
  to: Position;
}

export interface MovePlan {
  /**
   * Tile highlighted on the board. It is normally the route tail, but a
   * player may switch focus while steps are executing; new steps then append
   * from this focus after the existing queue.
   */
  selection: Position | null;
  /** Submitted or speculative steps awaiting authoritative command receipts. */
  steps: MoveStep[];
  /** Identity shared by every command in the one open route. */
  routeId: string | null;
  nextSeq: number;
}

export type BlockReason = 'repelled' | 'blocked';
export type PlanAction = 'ignored' | 'cursor' | 'command' | 'full';

export interface BlockedMove {
  from: Position;
  to: Position;
  reason: BlockReason;
}

export interface MovePlanResult {
  plan: MovePlan;
  action: PlanAction;
  command?: MoveStep;
  blocked?: BlockedMove;
  full?: boolean;
  closed?: boolean;
}

export interface MoveView {
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
}

export interface ResolvedMove {
  from: Position;
  to: Position;
  result: 'moved' | 'captured' | 'repelled';
}

// Keep in sync with MAX_PENDING_MOVES in apps/server/src/room.ts.
export const MAX_PLANNED_MOVES = 128;

/**
 * Explored static blockers: Mountain only. Ocean and Neutral garrisons are
 * passable (Ocean drains one troop per tick; Neutral is a stationary guard),
 * so both may be traversed, targeted and used as a launch tile like any other
 * land. This delegates to core's shared helper so client planning and the
 * server's move validation can never disagree. Unknown fog stays
 * `TileType.Unknown` and is still speculative: only the server may reject it
 * at execution time.
 */
export function isKnownImpassableTerrain(terrain: number): boolean {
  return isImpassableTerrain(terrain);
}

export type CommandStatus = 'ok' | 'repelled' | 'blocked' | 'closed';

/** Private outcome for one command, never filtered by fog of war. */
export interface CommandReceipt {
  tick: number;
  routeId: string;
  seq: number;
  status: CommandStatus;
  from: Position;
  to: Position;
  reason?: string;
}

let routeCounter = 0;

function createRouteId(): string {
  routeCounter += 1;
  return `r-${Date.now().toString(36)}-${routeCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clonePosition(position: Position): Position {
  return { x: position.x, y: position.y };
}

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

export function createMovePlan(selection: Position | null = null): MovePlan {
  return {
    selection: selection ? clonePosition(selection) : null,
    steps: [],
    routeId: null,
    nextSeq: 1,
  };
}

/**
 * Change the visual focus without discarding a speculative route. Existing
 * steps stay at the front of the same FIFO route; any new directional input
 * from the new focus is appended after them under the same route identity.
 */
export function refocusMovePlan(plan: MovePlan, selection: Position): MovePlan {
  if (plan.selection && samePosition(plan.selection, selection)) return plan;
  return {
    selection: clonePosition(selection),
    steps: plan.steps.map((step) => ({
      seq: step.seq,
      from: clonePosition(step.from),
      to: clonePosition(step.to),
    })),
    routeId: plan.routeId,
    nextSeq: plan.nextSeq,
  };
}

/**
 * One directional key press has three local meanings:
 *  - an unreachable map edge is always ignored;
 *  - when the cursor is not on a tile that can launch troops (or is merely
 *    inspecting as a spectator), it is ordinary cursor navigation: known
 *    Mountain, Ocean, Neutral and unknown fog may all be inspected, and no
 *    command or failure feedback is produced;
 *  - only when this press really launches troops or extends an existing route
 *    does an explored/known Mountain become a static blocker and the step
 *    become a server-authoritative move command.
 *
 * Unexplored tiles use Unknown terrain, while explored terrain is remembered
 * outside current sight. Thus a genuine maybe-mountain in fog is planned and
 * the server decides when the step is attempted; only a known Mountain blocks
 * an actual troop order. Fogged blockers fail at execution, never at input time.
 */
export function planMove(
  plan: MovePlan,
  view: MoveView,
  playerId: number,
  dx: number,
  dy: number,
): MovePlanResult {
  const from = plan.selection;
  if (!from) return { plan, action: 'ignored' };
  if (Math.abs(dx) + Math.abs(dy) !== 1) return { plan, action: 'ignored' };

  const to = { x: from.x + dx, y: from.y + dy };
  if (to.x < 0 || to.y < 0 || to.x >= view.width || to.y >= view.height) {
    return { plan, action: 'ignored' };
  }
  const toIdx = to.y * view.width + to.x;

  // A queued route's selection is its speculative tail. Extending it must not
  // look at the tail's present owner or army: the preceding steps will change
  // both before this step executes. The server is the judge at that time.
  let hasPendingRoute = plan.steps.length > 0;
  let canLaunchTroops = false;
  if (!hasPendingRoute) {
    const fromIdx = from.y * view.width + from.x;
    canLaunchTroops =
      view.visible[fromIdx] === 1 &&
      view.owner[fromIdx] === playerId &&
      view.army[fromIdx] > 1;
  }

  // Cursor-only navigation may inspect known mountains; only a real troop
  // order or route continuation treats an explored Mountain as impassable.
  if (
    (hasPendingRoute || canLaunchTroops)
    && isKnownImpassableTerrain(view.terrain[toIdx])
  ) {
    return { plan, action: 'ignored' };
  }

  if (!hasPendingRoute && !canLaunchTroops) {
    return {
      plan: {
        selection: clonePosition(to),
        steps: [],
        routeId: plan.routeId,
        nextSeq: plan.nextSeq,
      },
      action: 'cursor',
    };
  }
  if (hasPendingRoute && plan.steps.length >= MAX_PLANNED_MOVES) {
    return { plan, action: 'full', full: true };
  }

  const routeId = plan.routeId ?? createRouteId();
  const step: MoveStep = {
    seq: plan.nextSeq,
    from: clonePosition(from),
    to: clonePosition(to),
  };
  return {
    plan: {
      selection: clonePosition(to),
      steps: [
        ...plan.steps.map((item) => ({
          seq: item.seq,
          from: clonePosition(item.from),
          to: clonePosition(item.to),
        })),
        step,
      ],
      routeId,
      nextSeq: plan.nextSeq + 1,
    },
    action: 'command',
    command: step,
  };
}

/**
 * Spectator navigation for the focus cursor. It mirrors planMove's cursor
 * branch exactly: only map edges stop the cursor, while known Mountain,
 * Ocean, Neutral and unknown fog may all be inspected. It never creates
 * steps, a route or a command, and clears any stale speculative state that
 * could otherwise linger in the returned plan.
 */
export function planCursorMove(
  plan: MovePlan,
  view: MoveView,
  dx: number,
  dy: number,
): MovePlan | null {
  const from = plan.selection;
  if (!from) return null;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;

  const to = { x: from.x + dx, y: from.y + dy };
  if (to.x < 0 || to.y < 0 || to.x >= view.width || to.y >= view.height) return null;
  return {
    selection: clonePosition(to),
    steps: [],
    routeId: null,
    nextSeq: 1,
  };
}

/**
 * Apply a private server receipt. World events never touch the route: only
 * the exact route/sequence that submitted a command can acknowledge or stop
 * it. A late failure from an abandoned route is therefore inert.
 */
export function applyCommandReceipt(plan: MovePlan, receipt: CommandReceipt): MovePlanResult {
  if (!plan.routeId || plan.routeId !== receipt.routeId) {
    return { plan, action: 'ignored' };
  }

  if (receipt.status === 'closed') {
    return {
      plan: {
        selection: plan.selection ? clonePosition(plan.selection) : null,
        steps: [],
        routeId: null,
        nextSeq: 1,
      },
      action: 'ignored',
      closed: true,
    };
  }

  const head = plan.steps[0];
  if (
    !head ||
    head.seq !== receipt.seq ||
    !samePosition(head.from, receipt.from) ||
    !samePosition(head.to, receipt.to)
  ) {
    return { plan, action: 'ignored' };
  }

  if (receipt.status === 'repelled' || receipt.status === 'blocked') {
    return {
      plan: {
        selection: clonePosition(receipt.from),
        steps: [],
        routeId: null,
        nextSeq: 1,
      },
      action: 'ignored',
      blocked: {
        from: clonePosition(receipt.from),
        to: clonePosition(receipt.to),
        reason: receipt.status,
      },
    };
  }

  const remaining = plan.steps.slice(1).map((step) => ({
    seq: step.seq,
    from: clonePosition(step.from),
    to: clonePosition(step.to),
  }));
  return {
    plan: {
      // Keep a focus that the player deliberately switched while the route
      // was still executing. Without a switch, plan.selection is already the
      // final planned target, so the visible result is unchanged.
      selection: plan.selection ? clonePosition(plan.selection) : clonePosition(receipt.to),
      steps: remaining,
      routeId: remaining.length > 0 ? plan.routeId : null,
      nextSeq: remaining.length > 0 ? plan.nextSeq : 1,
    },
    action: 'ignored',
  };
}

export function clearMovePlan(plan: MovePlan): MovePlan {
  if (plan.steps.length === 0) return plan;
  return {
    selection: clonePosition(plan.steps[0].from),
    steps: [],
    routeId: null,
    nextSeq: 1,
  };
}

/** Silence a route after defeat/elimination without a failure bounce. */
export function abandonMovePlan(plan: MovePlan): MovePlan {
  if (plan.steps.length === 0 && plan.routeId === null) return plan;
  return {
    selection: plan.selection ? clonePosition(plan.selection) : null,
    steps: [],
    routeId: null,
    nextSeq: 1,
  };
}

import type { GameEvent, Position } from '@generals/game-core';

type Listener = (events: GameEvent[]) => void;

const listeners = new Set<Listener>();

export function emitGameEvents(events: GameEvent[]): void {
  if (events.length === 0) return;
  for (const listener of listeners) listener(events);
}

export function onGameEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export type ControlEvent =
  | {
      type: 'commandResult';
      tick: number;
      routeId: string;
      seq: number;
      status: 'ok' | 'repelled' | 'blocked' | 'closed';
      from: Position;
      to: Position;
      reason?: string;
    };

type ControlListener = (event: ControlEvent) => void;

const controlListeners = new Set<ControlListener>();

export function emitControlEvent(event: ControlEvent): void {
  for (const listener of controlListeners) listener(event);
}

export function onControlEvents(listener: ControlListener): () => void {
  controlListeners.add(listener);
  return () => controlListeners.delete(listener);
}

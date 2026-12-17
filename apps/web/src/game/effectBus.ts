import type { GameEvent } from '@generals/game-core';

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

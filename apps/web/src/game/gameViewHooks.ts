import { useEffect, useRef, useState } from 'react';
import { projectAuthoritativeTick } from './tickPrediction.js';

/**
 * Display-only turn counter. Resets on every authoritative tick and advances
 * locally at room.tickMs while the server skips unchanged ticks.
 */
export function useProjectedTick(
  authoritativeTick: number | null | undefined,
  tickMs: number | null | undefined,
  paused: boolean,
): number {
  const initial = authoritativeTick ?? 0;
  const [displayTick, setDisplayTick] = useState(initial);
  const anchorRef = useRef({
    tick: initial,
    at: 0,
    tickMs: Number.isFinite(tickMs) && (tickMs ?? 0) > 0 ? (tickMs as number) : 500,
  });

  useEffect(() => {
    if (authoritativeTick == null) {
      anchorRef.current = { tick: 0, at: 0, tickMs: 500 };
      setDisplayTick(0);
      return;
    }
    const validTickMs = Number.isFinite(tickMs) && (tickMs ?? 0) > 0;
    const safeTickMs = validTickMs ? (tickMs as number) : 500;
    anchorRef.current = { tick: authoritativeTick, at: performance.now(), tickMs: safeTickMs };
    setDisplayTick(authoritativeTick);
    if (paused || !validTickMs) return;
    const interval = Math.max(20, Math.min(200, safeTickMs / 4));
    const timer = window.setInterval(() => {
      const anchor = anchorRef.current;
      const next = projectAuthoritativeTick(
        anchor.tick,
        performance.now() - anchor.at,
        anchor.tickMs,
      );
      setDisplayTick((current) => (current === next ? current : next));
    }, interval);
    return () => window.clearInterval(timer);
  }, [authoritativeTick, tickMs, paused]);

  return displayTick;
}
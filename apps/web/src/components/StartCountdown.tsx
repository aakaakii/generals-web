import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from 'react';

export interface StartCountdownProps {
  /** Server-provided milliseconds until the match starts; null hides the overlay. */
  remainingMs: number | null;
  roomId: string;
}

export interface CountdownAnchor {
  totalMs: number;
  startedAt: number;
}

function monotonicNow(): number {
  // performance.now() is a monotonic clock, unaffected by wall-clock changes.
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : 0;
}

export function normalizeCountdownMs(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function countdownRemainingAt(
  anchorMs: number,
  startedAt: number,
  now: number,
): number {
  const elapsed = Math.max(0, now - startedAt);
  return Math.max(0, anchorMs - elapsed);
}

/** Displayed values are strictly 5 -> 1; 0 means the overlay is finished. */
export function countdownSeconds(remainingMs: number): number | null {
  const normalized = normalizeCountdownMs(remainingMs);
  if (normalized === null) return null;
  return Math.max(1, Math.min(5, Math.ceil(normalized / 1000)));
}

/**
 * Full-screen, non-interactive match-start countdown. The incoming remaining
 * value anchors a local monotonic timer; no absolute client deadline or system
 * wall clock is used. At zero or when the server sends null it renders nothing.
 */
export function StartCountdown({ remainingMs, roomId }: StartCountdownProps) {
  const normalized = normalizeCountdownMs(remainingMs);
  const anchor = useMemo<CountdownAnchor | null>(
    () => normalized === null
      ? null
      : { totalMs: normalized, startedAt: monotonicNow() },
    [normalized],
  );
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!anchor) return;
    let timer: number | null = null;
    const update = () => {
      const left = countdownRemainingAt(anchor.totalMs, anchor.startedAt, monotonicNow());
      setTick((value) => (value + 1) % 1_000_000);
      if (left <= 0) return;
      const intoSecond = left % 1000;
      const untilBoundary = intoSecond === 0 ? 1000 : intoSecond;
      timer = window.setTimeout(update, Math.max(16, untilBoundary + 4));
    };
    update();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [anchor]);

  if (!anchor) return null;
  const remaining = countdownRemainingAt(anchor.totalMs, anchor.startedAt, monotonicNow());
  const seconds = countdownSeconds(remaining);
  if (seconds === null) return null;

  const safeRoomId = roomId.trim().toUpperCase() || '——';
  const duration = Math.max(1, Math.round(anchor.totalMs));
  const style = { '--start-countdown-duration': `${duration}ms` } as CSSProperties;

  return (
    <div
      className="start-countdown"
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-countdown-title"
      aria-describedby="start-countdown-hint"
      style={style}
    >
      <div className="start-countdown-atmosphere" aria-hidden="true" />
      <div className="start-countdown-core">
        <span className="start-countdown-kicker" id="start-countdown-title">
          对局即将开始
        </span>
        <div className="start-countdown-dial" key={`dial-${anchor.totalMs}`}>
          <span
            className="start-countdown-number"
            role="timer"
            aria-live="polite"
            aria-atomic="true"
            aria-label={`剩余 ${seconds} 秒`}
          >
            {seconds}
          </span>
        </div>
        <p className="start-countdown-hint" id="start-countdown-hint">
          全体准备<span aria-hidden="true"> · </span>房间 <strong>[{safeRoomId}]</strong>
        </p>
        <div className="start-countdown-progress" aria-hidden="true">
          <span key={`progress-${anchor.totalMs}`} />
        </div>
      </div>
    </div>
  );
}

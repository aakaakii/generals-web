import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatchHistoryItem, PublicUserProfile } from '@generals/protocol';
import { fetchUserMatchesRequest, type MatchHistoryPageResponse } from '../api.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import {
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  getWinRateColor,
} from './ratingColors.js';

/** Matches per profile page; the server sends the same first page. */
export const PROFILE_MATCH_PAGE_SIZE = 10;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatProfileDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知';
  const date = new Date(ts);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatProfileDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
    : `${minutes}:${pad2(seconds)}`;
}

function byNewestFirst(a: MatchHistoryItem, b: MatchHistoryItem): number {
  return b.endedAt - a.endedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

function sortMatches(matches: readonly MatchHistoryItem[]): MatchHistoryItem[] {
  return [...matches].sort(byNewestFirst);
}

/** Newest-first union; incoming entries win so a refresh updates known rows. */
export function mergeProfileMatches(
  existing: readonly MatchHistoryItem[],
  incoming: readonly MatchHistoryItem[],
): MatchHistoryItem[] {
  const byId = new Map<string, MatchHistoryItem>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort(byNewestFirst);
}

function sameMatches(a: readonly MatchHistoryItem[], b: readonly MatchHistoryItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

export interface ProfileHistoryState {
  matches: MatchHistoryItem[];
  total: number;
  hasMore: boolean;
}

/**
 * State for the first page the server attached to a profile. `matchesHasMore`
 * describes only that page, so when the browser has the user's total it uses
 * loaded-vs-total instead of trusting a page-local flag.
 */
export function startProfileHistory(profile: PublicUserProfile): ProfileHistoryState {
  const matches = sortMatches(profile.matches);
  const total = Math.max(profile.matchesTotal ?? matches.length, matches.length);
  const hasMore =
    profile.matchesTotal !== undefined
      ? matches.length < total
      : (profile.matchesHasMore ?? matches.length < total);
  return { matches, total, hasMore };
}

export interface ProfileHistoryRefresh {
  state: ProfileHistoryState;
  /** True when the old pages could not be proven contiguous with the refresh. */
  restarted: boolean;
}

/**
 * Applies a freshly fetched profile. A refresh window that overlaps the loaded
 * pages extends the same contiguous prefix, so an exhausted pager stays
 * exhausted and an active one keeps its pages. If the window jumped past more
 * than a page of new matches there is no overlap, so merging would leave a hole
 * that offset paging could never repair; in that case restart from the window.
 */
export function applyProfileRefresh(
  prev: ProfileHistoryState,
  profile: PublicUserProfile,
): ProfileHistoryRefresh {
  if (prev.matches.length === 0) return { state: startProfileHistory(profile), restarted: false };
  // Matches are never deleted in this app; an empty refresh window keeps the
  // pages already on screen instead of blanking the list.
  if (profile.matches.length === 0) return { state: prev, restarted: false };
  const known = new Set(prev.matches.map((item) => item.id));
  if (!profile.matches.some((item) => known.has(item.id))) {
    return { state: startProfileHistory(profile), restarted: true };
  }
  const matches = mergeProfileMatches(prev.matches, profile.matches);
  const total = Math.max(prev.total, profile.matchesTotal ?? 0, matches.length);
  return {
    state: { matches, total, hasMore: matches.length < total },
    restarted: false,
  };
}

/** Appends one keyset page (strictly older than what is loaded); no offsets. */
export function appendProfileHistoryPage(
  prev: ProfileHistoryState,
  page: Pick<MatchHistoryPageResponse, 'items' | 'total' | 'hasMore'>,
): ProfileHistoryState {
  const matches = mergeProfileMatches(prev.matches, page.items);
  const total = Math.max(prev.total, page.total, matches.length);
  return { matches, total, hasMore: page.hasMore };
}

function sameHistory(a: ProfileHistoryState, b: ProfileHistoryState): boolean {
  return a.total === b.total && a.hasMore === b.hasMore && sameMatches(a.matches, b.matches);
}

export function ProfileStats({ profile }: { profile: PublicUserProfile }) {
  const { stats } = profile;
  const winRate = stats.games > 0 ? `${Math.round((stats.wins / stats.games) * 100)}%` : '—';
  const ratingPalette = getRatingPalette(profile.rating);
  const peakPalette = getRatingPalette(stats.bestRating);
  const winRateColor = getWinRateColor(stats.games, stats.wins);

  return (
    <section className="profile-stats" aria-label="战绩">
      <div className="profile-stat">
        <span>当前 rating</span>
        <strong
          className="profile-stat-colored"
          data-rating-tier={ratingPalette.tier}
          style={{ color: ratingPalette.name }}
        >
          {formatRating(profile.rating)}
        </strong>
      </div>
      <div className="profile-stat">
        <span>场次</span>
        <strong>{stats.games}</strong>
        <small>
          胜 {stats.wins} · 负 {stats.losses}
        </small>
      </div>
      <div className="profile-stat">
        <span>胜率</span>
        <strong
          className="profile-stat-colored"
          data-winrate-band={winRateColor.band}
          style={{ color: winRateColor.color }}
        >
          {winRate}
        </strong>
      </div>
      <div className="profile-stat">
        <span>最高分</span>
        <strong
          className="profile-stat-colored"
          data-rating-tier={peakPalette.tier}
          style={{ color: peakPalette.name }}
        >
          {formatRating(stats.bestRating)}
        </strong>
      </div>
    </section>
  );
}

export function ProfileMatchHistory({ profile }: { profile: PublicUserProfile }) {
  const userId = profile.id;
  const [history, setHistory] = useState<ProfileHistoryState>(() => startProfileHistory(profile));
  const historyRef = useRef<ProfileHistoryState>(history);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastUserId = useRef(userId);
  const requestSeq = useRef(0);
  historyRef.current = history;

  const commitHistory = useCallback((next: ProfileHistoryState) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  useEffect(() => {
    const switched = lastUserId.current !== userId;
    lastUserId.current = userId;
    const prev = historyRef.current;
    const result: ProfileHistoryRefresh = switched
      ? { state: startProfileHistory(profile), restarted: true }
      : applyProfileRefresh(prev, profile);
    // A late page from before a reset must not land in the new list.
    if (result.restarted) {
      requestSeq.current += 1;
      setLoading(false);
      setError(null);
    }
    if (!sameHistory(prev, result.state)) commitHistory(result.state);
  }, [profile, userId]);

  const loadMore = async () => {
    if (loading || !historyRef.current.hasMore) return;
    // Exclusive keyset cursor: the oldest match currently on screen. The next
    // page is strictly older than it, so new matches inserted above never shift
    // or skip rows, and de-duplicated length is never used as an offset.
    const before = historyRef.current.matches[historyRef.current.matches.length - 1]?.id;
    if (!before) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchUserMatchesRequest(userId, PROFILE_MATCH_PAGE_SIZE, before);
      if (seq !== requestSeq.current) return;
      commitHistory(appendProfileHistoryPage(historyRef.current, page));
    } catch (reason) {
      if (seq !== requestSeq.current) return;
      setError(
        reason instanceof Error && reason.message ? reason.message : '加载更多对局失败，请稍后重试',
      );
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const { matches, total, hasMore } = history;

  return (
    <section className="profile-matches-section" aria-label="对战记录">
      <div className="profile-section-head">
        <h2>对战记录</h2>
        <span>{hasMore ? `已显示 ${matches.length} / ${total} 场` : `${total} 场`}</span>
      </div>

      {matches.length === 0 ? (
        <p className="profile-empty">还没有对局记录。</p>
      ) : (
        <ul className="profile-matches">
          {matches.map((match) => {
            const mine = match.participants.find((item) => item.userId === profile.id);
            const delta = mine ? mine.ratingDelta : null;
            const participants = [...match.participants].sort(
              (a, b) => a.rank - b.rank || a.userId - b.userId,
            );
            return (
              <li key={match.id} className="profile-match">
                <span
                  className={`profile-match-result ${mine?.rank === 1 ? 'is-rk1' : ''}`.trim()}
                  aria-label={mine ? `本局名次 rk${mine.rank}` : '本局名次未知'}
                >
                  {mine ? `rk${mine.rank}` : '—'}
                </span>

                <div className="profile-match-main">
                  <div className="profile-match-title">
                    <strong>{match.mapName ?? '随机地图'}</strong>
                    <span className={`profile-match-mode ${match.rated ? 'is-rated' : 'is-casual'}`}>
                      <i aria-hidden="true" />
                      {match.rated ? '计分' : '休闲'}
                    </span>
                    <span className="profile-match-tag">时长 {formatProfileDuration(match.durationMs)}</span>
                    <span className="profile-match-tag">{formatProfileDate(match.startedAt)}</span>
                  </div>
                  <div className="profile-match-participants">
                    {participants.map((item) => (
                      <span className="profile-match-player" key={item.userId}>
                        <span className={`profile-match-rk ${item.rank === 1 ? 'is-rk1' : ''}`.trim()}>
                          rk{item.rank}
                        </span>
                        <PlayerLabel
                          username={item.username}
                          rating={item.ratingAfter}
                          size="xs"
                        />
                      </span>
                    ))}
                  </div>
                </div>

                <div className="profile-match-side">
                  {match.rated && delta !== null ? (
                    <span
                      className={`profile-match-delta ${
                        delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : ''
                      }`.trim()}
                    >
                      {formatRatingDelta(delta)}
                    </span>
                  ) : !match.rated ? (
                    <span className="profile-match-delta is-unrated">不计分</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <button
          type="button"
          className="ap-button profile-matches-more"
          onClick={() => {
            void loadMore();
          }}
          disabled={loading}
        >
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
      {error && (
        <p className="ap-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function ProfileBackButton({ onBack, label = '返回' }: { onBack(): void; label?: string }) {
  return (
    <button type="button" className="ap-button" onClick={onBack}>
      <Icon name="back" size={16} />
      {label}
    </button>
  );
}

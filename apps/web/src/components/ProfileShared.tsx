import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatchHistoryItem, PublicUserProfile } from '@generals/protocol';
import { fetchUserMatchesRequest, type MatchHistoryPageResponse } from '../api.js';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import { getCachedProfileHistory, setCachedProfileHistory } from './profileNavigation.js';
import {
  formatRating,
  formatRatingDelta,
  getRatingPalette,
  getWinRateColor,
} from './ratingColors.js';

/** Matches per profile page; the server sends the same first page. */
export const PROFILE_MATCH_PAGE_SIZE = 10;

/**
 * Who a rank badge belongs to on a profile match history row. The profile owner
 * always wins over the visitor, so on your own profile your badges are blue
 * (never green).
 */
export type RkIdentity = 'owner' | 'viewer' | 'neutral';

export function rkIdentityFor(
  userId: number,
  ownerId: number,
  viewerId: number | null | undefined,
): RkIdentity {
  if (userId === ownerId) return 'owner';
  if (viewerId !== null && viewerId !== undefined && userId === viewerId) return 'viewer';
  return 'neutral';
}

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

/**
 * When a refresh window jumped past the cached pages (more than one page of
 * new matches while the visitor was away), keep the old pages and walk the
 * keyset gap with the same exclusive `before` cursor until the new window
 * overlaps them. The UI keeps the old pages on screen while this runs, so a
 * restored scroll position is not clamped by a temporarily shorter list.
 * Returns null if `isCurrent()` turns false after an await.
 */
export async function fillProfileRefreshGap(
  prev: ProfileHistoryState,
  profile: PublicUserProfile,
  fetchPage: (before: string) => Promise<MatchHistoryPageResponse>,
  isCurrent: () => boolean = () => true,
): Promise<ProfileHistoryState | null> {
  const front = sortMatches(profile.matches);
  if (front.length === 0) return null;
  const known = new Set(prev.matches.map((item) => item.id));
  let accumulated = front;
  let total = Math.max(prev.total, profile.matchesTotal ?? 0, accumulated.length);
  let cursor = front[front.length - 1]?.id;
  let pages = 0;
  while (cursor && !accumulated.some((item) => known.has(item.id))) {
    pages += 1;
    if (pages > 100) return null;
    const page = await fetchPage(cursor);
    if (!isCurrent()) return null;
    if (page.items.length === 0) break;
    accumulated = mergeProfileMatches(accumulated, page.items);
    total = Math.max(total, page.total, accumulated.length);
    if (page.items.some((item) => known.has(item.id))) break;
    if (!page.hasMore) break;
    const next = page.items[page.items.length - 1]?.id;
    if (!next || next === cursor) break;
    cursor = next;
  }
  const matches = mergeProfileMatches(prev.matches, accumulated);
  total = Math.max(total, matches.length);
  return { matches, total, hasMore: prev.hasMore || matches.length < total };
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

export interface ProfileMatchHistoryProps {
  profile: PublicUserProfile;
  /** Opens another participant's profile. Omitted: labels stay plain text. */
  onOpenProfile?: (userId: number) => void;
}

export function ProfileMatchHistory({ profile, onOpenProfile }: ProfileMatchHistoryProps) {
  const userId = profile.id;
  // The visitor is the signed-in account, which may differ from the page owner
  // on a public profile. Signed-out / unknown viewers simply get no green badge.
  const viewerId = useAppStore((state) => state.profile?.id ?? null);
  const viewerIsOwner = viewerId === userId;
  const [history, setHistory] = useState<ProfileHistoryState>(
    () => getCachedProfileHistory(userId) ?? startProfileHistory(profile),
  );
  const historyRef = useRef<ProfileHistoryState>(history);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastUserId = useRef(userId);
  const requestSeq = useRef(0);
  historyRef.current = history;

  // A page request that settles after this view unmounts must never write to
  // React state or the module-level history cache. That includes logout while
  // "load more" is in flight: the next profile instance may already be ahead.
  useEffect(() => () => {
    requestSeq.current += 1;
  }, []);

  const commitHistory = useCallback((forUserId: number, next: ProfileHistoryState) => {
    historyRef.current = next;
    setHistory(next);
    // Keep already-fetched keyset pages when this view unmounts (A -> B -> A).
    setCachedProfileHistory(forUserId, next);
  }, []);

  useEffect(() => {
    const switched = lastUserId.current !== userId;
    lastUserId.current = userId;
    const prev = historyRef.current;
    const result: ProfileHistoryRefresh = switched
      ? { state: getCachedProfileHistory(userId) ?? startProfileHistory(profile), restarted: true }
      : applyProfileRefresh(prev, profile);
    // A late page from before a reset must not land in the new list.
    if (result.restarted) {
      requestSeq.current += 1;
      setLoading(false);
      setError(null);
    }
    if (!switched && result.restarted && prev.matches.length > 0) {
      // More than a page of new matches appeared while we were away. Keep the
      // old keyset pages visible (so a restored scroll position stays valid)
      // and fill only the gap with exclusive cursors before committing.
      const seq = requestSeq.current;
      setLoading(true);
      void fillProfileRefreshGap(
        prev,
        profile,
        (before) => fetchUserMatchesRequest(userId, PROFILE_MATCH_PAGE_SIZE, before),
        () => seq === requestSeq.current,
      )
        .then((next) => {
          if (seq !== requestSeq.current) return;
          if (!next) {
            setLoading(false);
            setError('同步新对局失败，保留已加载记录');
            return;
          }
          commitHistory(userId, next);
          setLoading(false);
        })
        .catch((reason: unknown) => {
          if (seq !== requestSeq.current) return;
          setLoading(false);
          setError(
            reason instanceof Error && reason.message
              ? reason.message
              : '同步新对局失败，保留已加载记录',
          );
        });
      return;
    }
    if (switched || !sameHistory(prev, result.state)) {
      commitHistory(userId, result.state);
    } else {
      setCachedProfileHistory(userId, result.state);
    }
  }, [profile, userId, commitHistory]);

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
      commitHistory(userId, appendProfileHistoryPage(historyRef.current, page));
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
                  className={`profile-match-result ${mine ? 'is-owner' : ''}`.trim()}
                  title={mine ? (viewerIsOwner ? '你的名次（主页主人）' : '主页主人名次') : undefined}
                  aria-label={
                    mine
                      ? `本局名次 rk${mine.rank}${viewerIsOwner ? '，你（主页主人）' : '，主页主人'}`
                      : '本局名次未知'
                  }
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
                    {participants.map((item) => {
                      const identity = rkIdentityFor(item.userId, profile.id, viewerId);
                      const you = viewerId !== null && item.userId === viewerId;
                      const identityLabel =
                        identity === 'owner'
                          ? you
                            ? '你（主页主人）'
                            : '主页主人'
                          : identity === 'viewer'
                            ? '你（当前登录）'
                            : undefined;
                      const label = (
                        <PlayerLabel
                          username={item.username}
                          rating={item.ratingAfter}
                          banned={item.banned}
                          size="xs"
                        />
                      );
                      return (
                        <span className="profile-match-player" key={item.userId}>
                          <span
                            className={`profile-match-rk ${
                              identity === 'owner'
                                ? 'is-owner'
                                : identity === 'viewer'
                                  ? 'is-viewer'
                                  : ''
                            }`.trim()}
                            title={identityLabel}
                            aria-label={
                              identityLabel ? `rk${item.rank}，${identityLabel}` : undefined
                            }
                          >
                            rk{item.rank}
                          </span>
                          {onOpenProfile && item.userId !== profile.id ? (
                            <button
                              type="button"
                              className="profile-match-player-link"
                              onClick={() => onOpenProfile(item.userId)}
                              aria-label={`查看 ${item.username} 的主页`}
                            >
                              {label}
                            </button>
                          ) : (
                            label
                          )}
                        </span>
                      );
                    })}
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

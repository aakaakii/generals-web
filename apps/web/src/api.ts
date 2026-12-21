import type {
  InviteCodeSummary,
  MatchHistoryItem,
  PublicUser,
  PublicUserProfile,
  RatingLeaderboardEntry,
  RatingSettings,
  RatingSettingsInput,
  UserProfile,
} from '@generals/protocol';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', '无法连接服务器，请稍后重试', 0);
  }
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = '请求失败，请稍后重试';
    try {
      const body = (await response.json()) as { code?: unknown; message?: unknown };
      if (typeof body.code === 'string' && body.code) code = body.code;
      if (typeof body.message === 'string' && body.message) message = body.message;
    } catch {
      // Keep the generic message for non-JSON failures.
    }
    throw new ApiError(code, message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function fetchCurrentUser(): Promise<UserProfile | null> {
  try {
    return await request<UserProfile>('/api/me');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function loginRequest(username: string, password: string): Promise<PublicUser> {
  const body = await request<{ user: PublicUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  return body.user;
}

export async function registerRequest(
  username: string,
  password: string,
  inviteCode: string,
): Promise<PublicUser> {
  const body = await request<{ user: PublicUser }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password, inviteCode }),
  });
  return body.user;
}

export async function logoutRequest(): Promise<void> {
  await request<{ ok: true }>('/api/auth/logout', { method: 'POST', body: '{}' });
}

export async function createInviteRequest(expectedPrice: number): Promise<InviteCodeSummary> {
  const body = await request<{ invite: InviteCodeSummary }>('/api/invites', {
    method: 'POST',
    body: JSON.stringify({ expectedPrice }),
  });
  return body.invite;
}

export interface RatingLeaderboardResponse {
  entries: RatingLeaderboardEntry[];
  total: number;
}

export function fetchRatingLeaderboardRequest(): Promise<RatingLeaderboardResponse> {
  return request<RatingLeaderboardResponse>('/api/leaderboard/rating');
}

export function fetchPublicProfileRequest(userId: number): Promise<PublicUserProfile> {
  return request<PublicUserProfile>(`/api/users/${encodeURIComponent(String(userId))}/profile`);
}

/** Admin-only: permanently ban a user and return the refreshed public profile. */
export function banUserRequest(userId: number): Promise<PublicUserProfile> {
  return request<PublicUserProfile>(
    `/api/admin/users/${encodeURIComponent(String(userId))}/ban`,
    { method: 'POST' },
  );
}

export interface MatchHistoryPageResponse {
  items: MatchHistoryItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextBefore: string | null;
}

/**
 * One page of the lobby's ended-match shelf, newest first. `before` is the
 * oldest match id already loaded (exclusive keyset cursor); omit it for the
 * first page.
 */
export function fetchRecentMatchesRequest(
  limit = 10,
  before?: string | null,
): Promise<MatchHistoryPageResponse> {
  let query = `?limit=${encodeURIComponent(String(limit))}`;
  if (before) query += `&before=${encodeURIComponent(before)}`;
  return request<MatchHistoryPageResponse>(`/api/matches/recent${query}`);
}

/** One page of one player's match history, newest first (`before` is exclusive). */
export function fetchUserMatchesRequest(
  userId: number,
  limit = 10,
  before?: string | null,
): Promise<MatchHistoryPageResponse> {
  let query = `?limit=${encodeURIComponent(String(limit))}`;
  if (before) query += `&before=${encodeURIComponent(before)}`;
  return request<MatchHistoryPageResponse>(
    `/api/users/${encodeURIComponent(String(userId))}/matches${query}`,
  );
}

export interface RatingSettingsResponse {
  settings: RatingSettings;
}

export function fetchAdminRatingSettingsRequest(): Promise<RatingSettingsResponse> {
  return request<RatingSettingsResponse>('/api/admin/rating-settings');
}

export function saveAdminRatingSettingsRequest(
  input: RatingSettingsInput,
): Promise<RatingSettingsResponse> {
  return request<RatingSettingsResponse>('/api/admin/rating-settings', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

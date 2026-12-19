import type {
  InviteCodeSummary,
  PublicUser,
  RatingLeaderboardEntry,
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

export async function createInviteRequest(): Promise<InviteCodeSummary> {
  const body = await request<{ invite: InviteCodeSummary }>('/api/invites', {
    method: 'POST',
    body: '{}',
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

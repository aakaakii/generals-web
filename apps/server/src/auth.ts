import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PublicUser as ProtocolPublicUser } from '@generals/protocol';
import type { Persistence, PublicUser as PersistencePublicUser } from './persistence/index.js';
import type { SessionUser } from './session.js';

export const SESSION_COOKIE_NAME = 'generals_session';
export const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const raw = part.slice(separator + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function requestSessionToken(request: FastifyRequest): string | null {
  return readSessionCookie(request.headers.cookie);
}

export function isSecureRequest(request: FastifyRequest): boolean {
  const forwarded = request.headers['x-forwarded-proto'];
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return request.protocol === 'https' || (typeof proto === 'string' && proto.split(',')[0]?.trim() === 'https');
}

export function sessionCookie(token: string, secure: boolean): string {
  return [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearSessionCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  reply.header('Set-Cookie', sessionCookie(token, secure));
}

export function expireSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.header('Set-Cookie', clearSessionCookie(secure));
}

export function toSessionUser(user: PersistencePublicUser): SessionUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    rating: user.rating,
    banned: user.banned,
    createdAt: user.createdAt,
  };
}

export function toProtocolUser(user: PersistencePublicUser | SessionUser): ProtocolPublicUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    rating: user.rating,
    banned: Boolean(user.banned),
    createdAt: user.createdAt,
  };
}

export function sessionUserFromToken(persistence: Persistence, token: string | null): SessionUser | null {
  if (!token) return null;
  const verified = persistence.verifySession(token);
  return verified ? toSessionUser(verified.user) : null;
}

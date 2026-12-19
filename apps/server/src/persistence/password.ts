import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { PersistenceError } from './errors.js';

export const MAX_PASSWORD_BYTES = 256;
export const SCRYPT_SALT_BYTES = 16;
export const SCRYPT_KEY_BYTES = 64;

export const SCRYPT_PARAMS = Object.freeze({
  N: 16_384,
  r: 8,
  p: 1,
  keyLength: SCRYPT_KEY_BYTES,
});

interface ScryptParams {
  N: number;
  r: number;
  p: number;
  keyLength: number;
  maxmem: number;
}

function validatePasswordInput(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new PersistenceError('PASSWORD_REQUIRED', '密码不能为空');
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new PersistenceError('PASSWORD_TOO_LONG', `密码不能超过 ${MAX_PASSWORD_BYTES} 字节`);
  }
}

export function assertValidPassword(password: unknown): asserts password is string {
  validatePasswordInput(password);
}

function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      params.keyLength,
      { N: params.N, r: params.r, p: params.p, maxmem: params.maxmem },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(Buffer.from(derivedKey));
      },
    );
  });
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function parseStoredHash(encoded: unknown): (ScryptParams & { salt: Buffer; key: Buffer }) | null {
  if (typeof encoded !== 'string') return null;
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  if (!/^\d+$/.test(parts[1]!) || !/^\d+$/.test(parts[2]!) || !/^\d+$/.test(parts[3]!)) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(parts[4]!) || !/^[A-Za-z0-9_-]+$/.test(parts[5]!)) return null;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isSafeInteger(N) || !isPowerOfTwo(N) || N < 1_024 || N > 65_536) return null;
  if (!Number.isSafeInteger(r) || r < 1 || r > 16) return null;
  if (!Number.isSafeInteger(p) || p < 1 || p > 8) return null;

  const salt = Buffer.from(parts[4]!, 'base64url');
  const key = Buffer.from(parts[5]!, 'base64url');
  if (salt.length < 8 || salt.length > 64 || key.length < 16 || key.length > 128) return null;

  const maxmem = Math.max(64 * 1024 * 1024, 256 * N * r + 1024 * 1024);
  return { N, r, p, keyLength: key.length, maxmem, salt, key };
}

/** Hashes a password with a fresh random salt and asynchronous scrypt. */
export async function hashPassword(password: string): Promise<string> {
  validatePasswordInput(password);
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveKey(password, salt, {
    ...SCRYPT_PARAMS,
    maxmem: 64 * 1024 * 1024,
  });
  return [
    'scrypt',
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

/** Verifies a password without leaking a timing difference through comparison. */
export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || password.length === 0) return false;
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return false;
  const parsed = parseStoredHash(encodedHash);
  if (!parsed) return false;
  try {
    const actual = await deriveKey(password, parsed.salt, parsed);
    if (actual.length !== parsed.key.length) return false;
    return timingSafeEqual(actual, parsed.key);
  } catch {
    return false;
  }
}
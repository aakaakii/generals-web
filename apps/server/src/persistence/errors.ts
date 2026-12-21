export type PersistenceErrorCode =
  | 'DATABASE_ERROR'
  | 'INVALID_DATABASE_PATH'
  | 'INVALID_INPUT'
  | 'INVALID_USERNAME'
  | 'USERNAME_TAKEN'
  | 'USER_NOT_FOUND'
  | 'PASSWORD_REQUIRED'
  | 'PASSWORD_TOO_LONG'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_BANNED'
  | 'INVALID_INVITE_CODE'
  | 'INVITE_NOT_FOUND'
  | 'INVITE_ALREADY_REDEEMED'
  | 'INVITE_PRICE_CHANGED'
  | 'INSUFFICIENT_RATING'
  | 'INVALID_RANKING_INPUT'
  | 'INVALID_ELO_INPUT'
  | 'INVALID_MATCH_INPUT'
  | 'DUPLICATE_PARTICIPANT'
  | 'MATCH_ALREADY_SETTLED'
  | 'INVALID_PAGINATION';

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;

  constructor(code: PersistenceErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PersistenceError';
    this.code = code;
  }
}

export function isPersistenceError(error: unknown): error is PersistenceError {
  return error instanceof PersistenceError;
}

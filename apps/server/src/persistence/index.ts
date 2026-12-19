export {
  PersistenceError,
  isPersistenceError,
  type PersistenceErrorCode,
} from './errors.js';

export {
  PERSISTENCE_SCHEMA_VERSION,
  PERSISTENCE_MIGRATIONS,
  PersistenceDatabase,
  openPersistenceDatabase,
  type Migration,
  type PersistenceDatabaseOptions,
} from './database.js';

export {
  MAX_PASSWORD_BYTES,
  SCRYPT_KEY_BYTES,
  SCRYPT_PARAMS,
  SCRYPT_SALT_BYTES,
  assertValidPassword,
  hashPassword,
  verifyPassword,
} from './password.js';

export {
  RATING_DECIMAL_PLACES,
  calculateElo,
  rankPlayers,
  roundRating,
  type EloCalculationOptions,
  type EloPlayerInput,
  type EloPlayerResult,
  type PlayerId,
  type RankPlayerInput,
  type RankedPlayer,
} from './ranking.js';

export {
  DEFAULT_RATING_SETTINGS,
  MAX_FIRST_PLACE_BONUS,
  MAX_INVITE_PRICE,
  RATING_SETTINGS_META_KEY,
  decodeRatingSettings,
  encodeRatingSettings,
  normalizeRatingSettingsInput,
} from './ratingSettings.js';

export {
  ADMIN_INVITE_CODE_LENGTH,
  ADMIN_INVITE_CODE_PREFIX,
  BOOTSTRAP_INVITE_COUNT,
  DEFAULT_SESSION_TTL_MS,
  NORMAL_INVITE_CODE_LENGTH,
  Persistence,
  RATING_HISTORY_LIMIT,
  ROOM_CODE_ALPHABET,
  type AuthenticateInput,
  type CreateSessionOptions,
  type CreatedSession,
  type InviteCodeKind,
  type InviteCodeRecord,
  type MatchParticipantInput,
  type PersistenceOptions,
  type PublicUser,
  type RecentMatchPage,
  type RecentMatchQuery,
  type RegisterInput,
  type SettleMatchInput,
  type SettledMatch,
  type SettledParticipant,
  type UserMatchHistoryItem,
  type UserMatchHistoryPage,
  type UserMatchHistoryQuery,
  type UserRatingHistory,
  type UserRatingHistoryPoint,
  type UserRole,
  type VerifiedSession,
} from './store.js';
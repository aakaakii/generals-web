import {
  RATING_OVER_NAME_COLORS,
  formatRating,
  getRatingPalette,
  ratingPaletteDescriptor,
} from './ratingColors.js';
import '../styles/auth-profile.css';

export type PlayerLabelSize = 'xs' | 'sm' | 'md' | 'lg';

export interface PlayerLabelProps {
  username: string;
  rating: number;
  /** Current account ban state; negative rating is also a legacy-safe sentinel. */
  banned?: boolean;
  size?: PlayerLabelSize;
  className?: string;
}

/** 名字 + 紧跟的 `★ 3.70` badge；>16 的每个名字字母单独动画并带独立 delay。 */
export function PlayerLabel({ username, rating, banned = false, size = 'md', className }: PlayerLabelProps) {
  const isBanned = banned || rating < 0;
  const palette = getRatingPalette(rating);
  const text = formatRating(rating);
  const chars = Array.from(username);
  const lead = chars[0] ?? '';
  const rest = chars.slice(1).join('');
  const dynamic = palette.tier === 'over';
  const rootClass = [
    'player-label',
    `player-label-${size}`,
    `player-label-${palette.tier}`,
    isBanned ? 'is-banned' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={rootClass}
      title={`${username} · ${
        isBanned ? `已封禁 ${text}` : `${ratingPaletteDescriptor(palette)} ${text}`
      }`}
    >
      {isBanned ? (
        <span className="player-label-name player-label-name-banned">{username}</span>
      ) : dynamic ? (
        <span className="player-label-name player-label-name-dynamic">
          {chars.map((letter, index) => (
            <span
              key={`${letter}-${index}`}
              className="player-label-letter"
              style={{
                color: RATING_OVER_NAME_COLORS[index % RATING_OVER_NAME_COLORS.length],
                animationDelay: `${-(index * 0.28).toFixed(2)}s`,
              }}
              data-letter-index={index}
            >
              {letter}
            </span>
          ))}
        </span>
      ) : (
        <span className="player-label-name">
          <span className="player-label-lead" style={{ color: palette.nameLead }}>
            {lead}
          </span>
          <span className="player-label-rest" style={{ color: palette.name }}>
            {rest}
          </span>
        </span>
      )}
      <span
        className="player-label-badge"
        style={{
          backgroundColor: palette.badgeBg,
          color: palette.badgeText,
          boxShadow: palette.badgeEdge ? `inset 0 0 0 1px ${palette.badgeEdge}` : undefined,
        }}
      >
        <span className="player-label-star" style={{ color: palette.badgeStar }} aria-hidden="true">
          ★
        </span>
        {text}
      </span>
    </span>
  );
}

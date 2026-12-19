import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '@generals/protocol';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import { formatRating, formatRatingDelta } from './ratingColors.js';
import '../styles/auth-profile.css';

export interface ProfileViewProps {
  profile: UserProfile;
  /** 成功返回新邀请码，失败返回 null */
  onGenerateInvite(): Promise<string | null>;
  onLogout(): void;
  onBack(): void;
  /**
   * 还能生成几个邀请码。协议里暂无该字段：显式传入优先，其次读 profile 上
   * inviteBalance / inviteQuota / inviteRemaining，都读不到时视为未知并允许生成。
   */
  inviteBalance?: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知';
  const date = new Date(ts);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
    : `${minutes}:${pad2(seconds)}`;
}

export function inviteBalanceForRating(rating: number, explicit?: number): number {
  // 每生成一个普通邀请码消耗 1 rating；余额按整数口径 Math.floor(rating) 展示。
  const value =
    typeof explicit === 'number' && Number.isFinite(explicit) ? explicit : rating;
  return Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
}

function readBalance(profile: UserProfile, explicit?: number): number {
  return inviteBalanceForRating(profile.rating, explicit);
}

export function ProfileView({ profile, onGenerateInvite, onLogout, onBack, inviteBalance }: ProfileViewProps) {
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const balance = readBalance(profile, inviteBalance);
  const canGenerate = balance >= 1;
  const freshCodes = [...new Set(newCodes)];

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    setInviteError(null);
    try {
      const code = await onGenerateInvite();
      if (code) {
        setNewCodes((prev) => [code, ...prev.filter((item) => item !== code)]);
        setConfirming(false);
      } else {
        setInviteError('生成失败，请稍后再试');
      }
    } catch (error) {
      setInviteError(error instanceof Error && error.message ? error.message : '生成失败，请稍后再试');
    } finally {
      setGenerating(false);
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setInviteError('复制失败，请手动选中邀请码');
    }
  };

  const stats = profile.stats;
  const winRate = stats.games > 0 ? `${Math.round((stats.wins / stats.games) * 100)}%` : '—';

  return (
    <div className="profile-view">
      <header className="profile-top">
        <button type="button" className="ap-button" onClick={onBack}>
          <Icon name="back" size={16} />
          返回
        </button>

        <div className="profile-identity">
          <h1>
            <PlayerLabel username={profile.username} rating={profile.rating} size="lg" />
          </h1>
          <p className="profile-meta">
            <span>账户类型：{profile.role === 'admin' ? '管理员' : '普通用户'}</span>
            <span>注册于 {formatDate(profile.createdAt)}</span>
          </p>
        </div>

        <button type="button" className="ap-button" onClick={onLogout}>
          退出登录
        </button>
      </header>

      <section className="profile-stats" aria-label="战绩">
        <div className="profile-stat">
          <span>当前 rating</span>
          <strong>{formatRating(profile.rating)}</strong>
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
          <strong>{winRate}</strong>
        </div>
        <div className="profile-stat">
          <span>最高分</span>
          <strong>{formatRating(stats.bestRating)}</strong>
        </div>
      </section>

      <div className="profile-columns">
        <section className="profile-matches-section" aria-label="对战记录">
          <div className="profile-section-head">
            <h2>对战记录</h2>
            <span>{profile.matches.length} 场</span>
          </div>

          {profile.matches.length === 0 ? (
            <p className="profile-empty">还没有对局记录。</p>
          ) : (
            <ul className="profile-matches">
              {profile.matches.map((match) => {
                const mine = match.participants.find((item) => item.userId === profile.id);
                const result =
                  match.winnerUserId === null ? '平' : match.winnerUserId === profile.id ? '胜' : '负';
                const delta = mine ? mine.ratingDelta : null;
                return (
                  <li key={match.id} className="profile-match">
                    <span
                      className={`profile-match-result ${
                        result === '胜' ? 'is-win' : result === '负' ? 'is-loss' : ''
                      }`}
                    >
                      {result}
                    </span>

                    <div className="profile-match-main">
                      <div className="profile-match-title">
                        <strong>{match.mapName ?? '随机地图'}</strong>
                        <span className={`profile-match-mode ${match.rated ? 'is-rated' : 'is-casual'}`}>
                          <i aria-hidden="true" />
                          {match.rated ? '计分' : '休闲'}
                        </span>
                        <span className="profile-match-tag">时长 {formatDuration(match.durationMs)}</span>
                        <span className="profile-match-tag">{formatDate(match.startedAt)}</span>
                      </div>
                      <div className="profile-match-participants">
                        {match.participants.map((item) => (
                          <PlayerLabel
                            key={item.userId}
                            username={item.username}
                            rating={item.ratingAfter}
                            size="xs"
                          />
                        ))}
                      </div>
                    </div>

                    <div className="profile-match-side">
                      {match.rated && delta !== null ? (
                        <span
                          className={`profile-match-delta ${
                            delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : ''
                          }`}
                        >
                          {formatRatingDelta(delta)}
                        </span>
                      ) : !match.rated ? (
                        <span className="profile-match-delta is-unrated">不计分</span>
                      ) : null}
                      {mine && <span className="profile-match-tag">第 {mine.rank} 名</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="profile-invites" aria-label="邀请码">
          <div className="profile-section-head">
            <h2>邀请码</h2>
            <span>可生成 {balance} 个（每码消耗 1 rating）</span>
          </div>

          {freshCodes.length > 0 && (
            <div className="profile-invite-new">
              {freshCodes.map((code) => (
                <div key={code} className="profile-invite-fresh">
                  <code className="profile-invite-code">{code}</code>
                  <button type="button" className="ap-button" onClick={() => copy(code)}>
                    <Icon name={copied === code ? 'check' : 'copy'} size={15} />
                    {copied === code ? '已复制' : '复制'}
                  </button>
                </div>
              ))}
              <span className="profile-invite-note">已生成，可立即复制；下方列表会保留记录。</span>
            </div>
          )}

          {confirming ? (
            <div className="profile-confirm">
              <span>生成一个新邀请码？会消耗 1.00 rating。</span>
              <div className="profile-actions">
                <button
                  type="button"
                  className="ap-button is-primary"
                  onClick={generate}
                  disabled={generating}
                >
                  {generating ? '生成中…' : '确认生成'}
                </button>
                <button
                  type="button"
                  className="ap-button"
                  onClick={() => {
                    setConfirming(false);
                    setInviteError(null);
                  }}
                  disabled={generating}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="ap-button"
              onClick={() => {
                setConfirming(true);
                setInviteError(null);
              }}
              disabled={!canGenerate}
            >
              生成邀请码
            </button>
          )}

          {!canGenerate && (
            <p className="ap-status">
              当前可生成 0 个；生成一个邀请码至少需要 1.00 rating。
            </p>
          )}
          {inviteError && (
            <p className="ap-error" role="alert">
              {inviteError}
            </p>
          )}

          {profile.invites.length === 0 ? (
            <p className="profile-empty">还没有生成过邀请码。</p>
          ) : (
            <ul className="profile-invite-list">
              {profile.invites.map((invite) => (
                <li
                  key={invite.code}
                  className={`profile-invite-row ${invite.consumed ? 'is-consumed' : ''}`}
                >
                  <div className="profile-invite-main">
                    <code className="profile-invite-code">{invite.code}</code>
                    <span className="profile-match-tag">
                      {invite.kind === 'admin' ? '管理员' : '普通用户'}
                    </span>
                  </div>
                  <span className="profile-invite-status">
                    {invite.consumed
                      ? `已使用${invite.consumedAt ? ` · ${formatDate(invite.consumedAt)}` : ''}`
                      : '未使用'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

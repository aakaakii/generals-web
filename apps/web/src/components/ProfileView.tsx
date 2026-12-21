import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '@generals/protocol';
import { Icon } from './Icon.js';
import { PlayerLabel } from './PlayerLabel.js';
import {
  ProfileBackButton,
  ProfileMatchHistory,
  ProfileStats,
  formatProfileDate,
} from './ProfileShared.js';
import { RatingHistoryChart } from './RatingHistoryChart.js';
import '../styles/auth-profile.css';

export interface ProfileViewProps {
  profile: UserProfile;
  /** 成功返回新邀请码，失败返回 null */
  onGenerateInvite(): Promise<string | null>;
  onLogout(): void;
  onBack(): void;
  onOpenAdmin?: () => void;
  /** 打开对战记录里其他参与者的主页 */
  onOpenProfile?: (userId: number) => void;
  /** 从另一主页返回时恢复的 window.scrollY；undefined 表示无需恢复 */
  restoreScrollY?: number;
  onScrollRestored?: () => void;
}

/**
 * How many normal invite codes the current rating can pay for. A zero price is
 * intentionally free (null = unlimited), matching the admin-configurable rule.
 */
export function inviteBalanceForRating(rating: number, invitePrice = 1): number | null {
  if (!Number.isFinite(invitePrice) || invitePrice < 0) return 0;
  if (invitePrice === 0) return null;
  if (!Number.isFinite(rating) || rating <= 0) return 0;
  return Math.max(0, Math.floor((rating + 1e-9) / invitePrice));
}

/**
 * Invite prices keep the admin's 4-decimal precision. Prices with at most two
 * decimals keep the usual 2-decimal rating presentation; finer prices are
 * shown exactly so the confirmation never displays a different number from the
 * one the request sends to the server.
 */
export function formatInvitePrice(invitePrice: number): string {
  if (!Number.isFinite(invitePrice) || invitePrice < 0) return '—';
  const rounded = Math.round(invitePrice * 10_000) / 10_000;
  const cents = rounded * 100;
  return Math.abs(cents - Math.round(cents)) < 1e-9 ? rounded.toFixed(2) : String(rounded);
}

export function ProfileView({
  profile,
  onGenerateInvite,
  onLogout,
  onBack,
  onOpenAdmin,
  onOpenProfile,
  restoreScrollY,
  onScrollRestored,
}: ProfileViewProps) {
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);
  const onScrollRestoredRef = useRef(onScrollRestored);
  onScrollRestoredRef.current = onScrollRestored;

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (restoreScrollY === undefined) return;
    window.scrollTo(0, restoreScrollY);
    onScrollRestoredRef.current?.();
  }, [restoreScrollY]);

  const invitePrice =
    Number.isFinite(profile.invitePrice) && profile.invitePrice >= 0 ? profile.invitePrice : 1;
  const balance = inviteBalanceForRating(profile.rating, invitePrice);
  const canGenerate = balance === null || balance >= 1;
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

  return (
    <div className="profile-view">
      <header className="profile-top">
        <ProfileBackButton onBack={onBack} />

        <div className="profile-identity">
          <h1>
            <PlayerLabel
              username={profile.username}
              rating={profile.rating}
              banned={profile.banned}
              size="lg"
            />
          </h1>
          <p className="profile-meta">
            <span>账户类型：{profile.role === 'admin' ? '管理员' : '普通用户'}</span>
            <span>注册于 {formatProfileDate(profile.createdAt)}</span>
          </p>
        </div>

        <div className="profile-header-actions">
          {profile.role === 'admin' && onOpenAdmin && (
            <button type="button" className="ap-button" onClick={onOpenAdmin}>
              <Icon name="settings" size={15} />
              系统后台
            </button>
          )}
          <button type="button" className="ap-button" onClick={onLogout}>
            退出登录
          </button>
        </div>
      </header>

      <ProfileStats profile={profile} />

      <RatingHistoryChart points={profile.ratingHistory ?? []} total={profile.ratingHistoryTotal} />
      <div className="profile-columns">
        <ProfileMatchHistory profile={profile} onOpenProfile={onOpenProfile} />

        <section className="profile-invites" aria-label="邀请码">
          <div className="profile-section-head">
            <h2>邀请码</h2>
            <span>
              {balance === null
                ? '免费生成（不消耗 rating）'
                : `可生成 ${balance} 个（每码消耗 ${formatInvitePrice(invitePrice)} rating）`}
            </span>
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
              <span>
                {invitePrice > 0
                  ? `生成一个新邀请码？会消耗 ${formatInvitePrice(invitePrice)} rating。`
                  : '生成一个新邀请码？不会消耗 rating。'}
              </span>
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

          {!canGenerate && balance !== null && (
            <p className="ap-status">
              当前可生成 0 个；生成一个邀请码至少需要 {formatInvitePrice(invitePrice)} rating。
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
                  className={`profile-invite-row ${invite.consumed ? 'is-consumed' : ''}`.trim()}
                >
                  <div className="profile-invite-main">
                    <code className="profile-invite-code">{invite.code}</code>
                    <span className="profile-match-tag">
                      {invite.kind === 'admin' ? '管理员' : '普通用户'}
                    </span>
                  </div>
                  <span className="profile-invite-status">
                    {invite.consumed
                      ? `已使用${invite.consumedAt ? ` · ${formatProfileDate(invite.consumedAt)}` : ''}`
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

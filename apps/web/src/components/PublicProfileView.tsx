import { useEffect, useRef, useState } from 'react';
import type { PublicUserProfile } from '@generals/protocol';
import { banUserRequest, fetchPublicProfileRequest } from '../api.js';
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

export interface PublicProfileViewProps {
  userId: number;
  onBack(): void;
  /** 打开对战记录里其他参与者的主页 */
  onOpenProfile?: (userId: number) => void;
  /** Current signed-in viewer, used to gate the admin ban action. */
  viewerRole?: PublicUserProfile['role'];
  viewerUserId?: number;
  /** Called with the refreshed profile after a successful ban. */
  onBanned?: (profile: PublicUserProfile) => void;
  /** 返回本页时在公开资料加载完成后恢复的 window.scrollY */
  restoreScrollY?: number;
  onScrollRestored?: () => void;
}

export function PublicProfileView({
  userId,
  onBack,
  onOpenProfile,
  viewerRole,
  viewerUserId,
  onBanned,
  restoreScrollY,
  onScrollRestored,
}: PublicProfileViewProps) {
  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  // The rendered profile must belong to the requested user; during A -> B the
  // previous render still holds A's data until the effect below starts loading.
  const [loadedUserId, setLoadedUserId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [confirmingBan, setConfirmingBan] = useState(false);
  const [banning, setBanning] = useState(false);
  const [banError, setBanError] = useState<string | null>(null);
  const onScrollRestoredRef = useRef(onScrollRestored);
  onScrollRestoredRef.current = onScrollRestored;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setConfirmingBan(false);
    setBanError(null);
    void fetchPublicProfileRequest(userId)
      .then((result) => {
        if (!active) return;
        setProfile(result);
        setLoadedUserId(userId);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setProfile(null);
        setLoadedUserId(null);
        setError(reason instanceof Error && reason.message ? reason.message : '公开主页加载失败');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId, reloadSeq]);

  const ready = !loading && profile !== null && loadedUserId === userId;
  const isBanned = profile !== null && (profile.banned === true || profile.rating < 0);
  const canBan =
    profile !== null
    && viewerRole === 'admin'
    && viewerUserId !== undefined
    && viewerUserId !== profile.id
    && !isBanned;

  async function handleBan(): Promise<void> {
    if (!profile || banning) return;
    setBanning(true);
    setBanError(null);
    try {
      const updated = await banUserRequest(profile.id);
      if (updated.id !== userId) return;
      setProfile(updated);
      setConfirmingBan(false);
      onBanned?.(updated);
    } catch (reason: unknown) {
      setBanError(reason instanceof Error && reason.message ? reason.message : '封禁失败，请稍后重试');
      setConfirmingBan(false);
    } finally {
      setBanning(false);
    }
  }

  useEffect(() => {
    // Restore only after the requested public profile (and its cached match
    // pages) is on screen; otherwise the page is too short and scrollY clamps.
    if (!ready || restoreScrollY === undefined) return;
    window.scrollTo(0, restoreScrollY);
    onScrollRestoredRef.current?.();
  }, [ready, restoreScrollY]);

  return (
    <div className="profile-view public-profile-view">
      <header className="profile-top">
        <ProfileBackButton onBack={onBack} />

        <div className="profile-identity">
          <h1>
            {profile ? (
              <PlayerLabel
                username={profile.username}
                rating={profile.rating}
                banned={profile.banned}
                size="lg"
              />
            ) : (
              '玩家主页'
            )}
          </h1>
          <p className="profile-meta">
            {profile ? (
              <>
                <span>账户类型：{profile.role === 'admin' ? '管理员' : '普通用户'}</span>
                <span>注册于 {formatProfileDate(profile.createdAt)}</span>
              </>
            ) : (
              <span>查看公开战绩与对战记录</span>
            )}
          </p>
        </div>

        <div className="profile-header-actions profile-admin-actions">
          {profile && isBanned && (
            <span className="profile-banned-badge" role="status">
              已封禁
            </span>
          )}
          {canBan && (
            <button
              type="button"
              className="ap-button is-danger"
              onClick={() => {
                setBanError(null);
                setConfirmingBan(true);
              }}
              disabled={banning}
            >
              封禁用户
            </button>
          )}
          <span className="profile-public-badge">公开主页</span>
        </div>
      </header>

      {canBan && confirmingBan && profile && (
        <section className="profile-ban-confirm" role="alertdialog" aria-label="确认封禁用户">
          <div className="profile-ban-confirm-copy">
            <strong>确认封禁「{profile.username}」？</strong>
            <span>封禁后该用户不能再登录，rating 将变为 -1，名次会排到末尾。</span>
          </div>
          <div className="profile-ban-confirm-actions">
            <button
              type="button"
              className="ap-button is-danger"
              onClick={() => {
                void handleBan();
              }}
              disabled={banning}
            >
              {banning ? '封禁中…' : '确认封禁'}
            </button>
            <button
              type="button"
              className="ap-button"
              onClick={() => {
                setConfirmingBan(false);
                setBanError(null);
              }}
              disabled={banning}
            >
              取消
            </button>
          </div>
        </section>
      )}

      {banError && (
        <p className="profile-ban-error" role="alert">
          {banError}
        </p>
      )}

      {ready && profile ? (
        <>
          <ProfileStats profile={profile} />
          <RatingHistoryChart points={profile.ratingHistory ?? []} total={profile.ratingHistoryTotal} />
          <div className="profile-columns profile-columns-public">
            <ProfileMatchHistory profile={profile} onOpenProfile={onOpenProfile} />
          </div>
        </>
      ) : loading || !error ? (
        <p className="profile-empty" role="status">正在读取玩家主页…</p>
      ) : (
        <div className="profile-public-state" role="alert">
          <span>{error}</span>
          <button type="button" className="ap-button" onClick={() => setReloadSeq((value) => value + 1)}>
            <Icon name="refresh" size={14} />
            重试
          </button>
        </div>
      )}
    </div>
  );
}

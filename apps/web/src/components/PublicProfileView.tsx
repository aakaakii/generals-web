import { useEffect, useRef, useState } from 'react';
import type { PublicUserProfile } from '@generals/protocol';
import { fetchPublicProfileRequest } from '../api.js';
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
  /** 返回本页时在公开资料加载完成后恢复的 window.scrollY */
  restoreScrollY?: number;
  onScrollRestored?: () => void;
}

export function PublicProfileView({
  userId,
  onBack,
  onOpenProfile,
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
  const onScrollRestoredRef = useRef(onScrollRestored);
  onScrollRestoredRef.current = onScrollRestored;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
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
              <PlayerLabel username={profile.username} rating={profile.rating} size="lg" />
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

        <span className="profile-public-badge">公开主页</span>
      </header>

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

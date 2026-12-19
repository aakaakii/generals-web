import { useEffect, useState } from 'react';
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
}

export function PublicProfileView({ userId, onBack }: PublicProfileViewProps) {
  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchPublicProfileRequest(userId)
      .then((result) => {
        if (!active) return;
        setProfile(result);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setProfile(null);
        setError(reason instanceof Error && reason.message ? reason.message : '公开主页加载失败');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId, reloadSeq]);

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

      {loading ? (
        <p className="profile-empty" role="status">正在读取玩家主页…</p>
      ) : error || !profile ? (
        <div className="profile-public-state" role="alert">
          <span>{error ?? '玩家不存在'}</span>
          <button type="button" className="ap-button" onClick={() => setReloadSeq((value) => value + 1)}>
            <Icon name="refresh" size={14} />
            重试
          </button>
        </div>
      ) : (
        <>
          <ProfileStats profile={profile} />
          <RatingHistoryChart points={profile.ratingHistory ?? []} total={profile.ratingHistoryTotal} />
          <div className="profile-columns profile-columns-public">
            <ProfileMatchHistory profile={profile} />
          </div>
        </>
      )}
    </div>
  );
}

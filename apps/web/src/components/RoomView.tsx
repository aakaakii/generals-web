import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store.js';
import { ChatPanel } from './ChatPanel.js';
import { Icon } from './Icon.js';
import {
  ROOM_SETTING_LIMITS,
  PRESET_RANDOM_NOTE,
  allowedRatioPercents,
  describeMapSelection,
  formatPercent,
  formatSpeed,
  formatTickMs,
  mapIdFromSelect,
  mapSelectValue,
  parseRoomDimensionInput,
  percentToRatio,
  roomConfigurationChanged,
  ratioToPercent,
  speedChoices,
  voteHintText,
  type RoomConfigSnapshot,
  type SpeedOption,
} from './roomSettings.js';

export function RoomView() {
  const room = useAppStore((state) => state.room);
  const playerId = useAppStore((state) => state.playerId);
  const chat = useAppStore((state) => state.chat);
  const connection = useAppStore((state) => state.connection);
  const maps = useAppStore((state) => state.maps);
  const setVote = useAppStore((state) => state.setVote);
  const startGame = useAppStore((state) => state.startGame);
  const leaveRoom = useAppStore((state) => state.leaveRoom);
  const sendChat = useAppStore((state) => state.sendChat);
  const requestMaps = useAppStore((state) => state.requestMaps);
  const setRoomMap = useAppStore((state) => state.setRoomMap);
  const updateRoomSettings = useAppStore((state) => state.updateRoomSettings);
  const [copied, setCopied] = useState(false);

  const serverWidth = room?.settings?.width ?? 50;
  const serverHeight = room?.settings?.height ?? 50;
  const [widthDraft, setWidthDraft] = useState(String(serverWidth));
  const [heightDraft, setHeightDraft] = useState(String(serverHeight));
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [configNotice, setConfigNotice] = useState<{ id: number; text: string } | null>(null);
  const configSeqRef = useRef(0);
  const previousConfigRef = useRef<RoomConfigSnapshot | null>(null);

  useEffect(() => {
    setWidthDraft(String(serverWidth));
  }, [serverWidth]);

  useEffect(() => {
    setHeightDraft(String(serverHeight));
  }, [serverHeight]);

  useEffect(() => {
    if (!settingsError) return;
    const timer = window.setTimeout(() => setSettingsError(null), 3200);
    return () => window.clearTimeout(timer);
  }, [settingsError]);

  useEffect(() => {
    if (connection === 'open' && maps.length === 0) requestMaps();
  }, [connection, maps.length, requestMaps]);

  // Any settings / map change on the server calls resetVotes(). That is silent
  // to the player whose "已准备" just disappeared, so announce it non-modally
  // for a few seconds (works for both the host and the guests).
  useEffect(() => {
    if (!room || !room.settings) {
      previousConfigRef.current = null;
      return;
    }
    const next = {
      roomId: room.id,
      mapId: room.mapId,
      speed: room.settings.speed,
      maxPlayers: room.settings.maxPlayers,
      width: room.settings.width,
      height: room.settings.height,
      mountainRatio: room.settings.mountainRatio,
      cityRatio: room.settings.cityRatio,
    };
    const previous = previousConfigRef.current;
    previousConfigRef.current = next;
    if (!roomConfigurationChanged(previous, next)) return;
    configSeqRef.current += 1;
    setConfigNotice({
      id: configSeqRef.current,
      text:
        room.hostId === playerId
          ? '你更新了房间设置/地图，所有准备已重置，请重新投票。'
          : '房主更新了房间设置/地图，所有准备已重置，请重新投票。',
    });
  }, [room, playerId]);

  useEffect(() => {
    if (!configNotice) return;
    const timer = window.setTimeout(() => setConfigNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [configNotice]);

  if (!room || !room.settings) return null;

  const settings = room.settings;
  const myPlayer = room.players.find((player) => player.id === playerId);
  const myVoted = Boolean(myPlayer?.voted);
  const isHost = room.hostId === playerId;
  const connectedPlayers = room.players.filter((player) => player.connected);
  const hostNickname = room.players.find((player) => player.isHost)?.nickname ?? '—';
  const votePercent = room.votes.total > 0 ? (room.votes.voted / room.votes.total) * 100 : 0;
  const canForceStart = isHost && room.canStart;

  const selection = describeMapSelection(room.mapId, room.mapName, maps, settings);
  const sortedMaps = [...maps].sort((a, b) => b.updatedAt - a.updatedAt);
  const mapValue = mapSelectValue(room.mapId);
  const mapMissing = Boolean(room.mapId && !maps.some((map) => map.id === room.mapId));
  // The server reports the unrounded base explicitly. Never multiply the
  // already-rounded effective tickMs back up (167 × 3 would claim a 501 ms base).
  const baseTickMs = room.baseTickMs;
  const speedTiers = speedChoices(baseTickMs);
  const presetLocked = selection.source === 'preset';
  const waitingReconnect = room.players.length - connectedPlayers.length;
  const isCrowded = room.players.length > 8;
  const voteHint = voteHintText({
    totalPlayers: room.players.length,
    connectedPlayers: connectedPlayers.length,
    voted: room.votes.voted,
    voteTotal: room.votes.total,
  });
  const minPlayerOption = Math.max(ROOM_SETTING_LIMITS.minPlayers, room.players.length);
  const playerOptions: number[] = [];
  for (let n = minPlayerOption; n <= ROOM_SETTING_LIMITS.maxPlayers; n += 1) playerOptions.push(n);
  const mountainPercents = allowedRatioPercents(settings.cityRatio, settings.mountainRatio);
  const cityPercents = allowedRatioPercents(settings.mountainRatio, settings.cityRatio);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const handleSpeed = (speed: SpeedOption) => {
    if (!isHost || speed === settings.speed) return;
    updateRoomSettings({ speed });
  };

  const handleMapChange = (value: string) => {
    if (!isHost) return;
    const mapId = mapIdFromSelect(value);
    if (mapId === room.mapId) return;
    setRoomMap(mapId);
  };

  const commitDimension = (which: 'width' | 'height') => {
    if (!isHost || presetLocked) return;
    const raw = which === 'width' ? widthDraft : heightDraft;
    const fallback = which === 'width' ? serverWidth : serverHeight;
    const parsed = parseRoomDimensionInput(raw);
    if (parsed === null) {
      setSettingsError(`地图${which === 'width' ? '宽' : '高'}需为 ${ROOM_SETTING_LIMITS.minDim}–${ROOM_SETTING_LIMITS.maxDim} 的整数`);
      if (which === 'width') setWidthDraft(String(fallback));
      else setHeightDraft(String(fallback));
      return;
    }
    setSettingsError(null);
    if (parsed === settings[which]) return;
    updateRoomSettings(which === 'width' ? { width: parsed } : { height: parsed });
  };

  const currentMapText =
    selection.source === 'random'
      ? `随机生成${selection.width !== null ? ` ${selection.width}×${selection.height}` : ''}`
      : `《${selection.name}》${selection.width !== null ? ` ${selection.width}×${selection.height}` : ''}`;

  return (
    <div className="room-grid">
      <section className={`glass-card lobby-panel ${isCrowded ? 'is-crowded' : ''}`}>
        <div className="room-header">
          <div>
            <span className="eyebrow">等待房间</span>
            <h2>{room.name}</h2>
          </div>
          <div className="room-header-actions">
            <button type="button" className="code-pill" onClick={copyCode} title="复制房间号">
              <span>{room.id}</span>
              <Icon name={copied ? 'spark' : 'copy'} size={16} />
            </button>
            <button type="button" className="ghost-button" onClick={leaveRoom}>
              离开
            </button>
          </div>
        </div>

        <div className="room-meta-row">
          <span className="chip">
            {connectedPlayers.length}/{settings.maxPlayers} 人
          </span>
          <span className="chip">
            {formatSpeed(settings.speed)} · {room.tickMs} 毫秒/回合
          </span>
          <span className="chip">
            {selection.source === 'random' ? '随机地图' : '预定地图'}
            {selection.width !== null ? ` ${selection.width}×${selection.height}` : ''}
          </span>
          <span className="chip">房主 {hostNickname}</span>
        </div>

        <p className={`room-notice ${configNotice ? 'visible' : ''}`} role="status" aria-live="polite">
          {configNotice?.text ?? ''}
        </p>

        <div className={`players-grid ${isCrowded ? 'is-crowded' : ''}`} aria-label="玩家名单">
          {room.players.map((player) => (
            <div key={player.id} className={`player-card ${!player.connected ? 'offline' : ''}`}>
              <div className="player-avatar" style={{ background: player.color }}>
                {player.nickname.slice(0, 1).toUpperCase()}
              </div>
              <div className="player-info">
                <div className="player-name-row">
                  <strong>{player.nickname}</strong>
                  {player.isHost && (
                    <span className="mini-badge host-badge">
                      <Icon name="crown" size={12} />
                      房主
                    </span>
                  )}
                </div>
                <span className="player-status">
                  {player.connected ? '已连接' : '重连中...'}
                </span>
              </div>
              <span className={`vote-mark ${player.voted ? 'voted' : ''}`}>
                {player.voted ? '已准备' : '等待'}
              </span>
            </div>
          ))}
        </div>

        <div className="room-config">
          <div className="config-section">
            <div className="config-heading">
              <span className="config-title">对局地图</span>
              <span className="config-current">{selection.name}{selection.width !== null ? ` · ${selection.width}×${selection.height}` : ''}</span>
            </div>
            {isHost ? (
              <div className="map-select-row">
                <select
                  className="setting-select"
                  value={mapValue}
                  onChange={(event) => handleMapChange(event.target.value)}
                  aria-label="选择对局地图"
                >
                  <option value="">随机生成 · {settings.width}×{settings.height}</option>
                  {sortedMaps.map((map) => (
                    <option key={map.id} value={map.id}>
                      {map.name} · {map.width}×{map.height}
                    </option>
                  ))}
                  {mapMissing && (
                    <option value={room.mapId ?? ''}>
                      {room.mapName ?? '已发布地图'} · 已发布地图
                    </option>
                  )}
                </select>
                <button
                  type="button"
                  className="icon-button small"
                  onClick={requestMaps}
                  disabled={connection !== 'open'}
                  title="刷新已发布地图"
                  aria-label="刷新已发布地图"
                >
                  <Icon name="refresh" size={16} />
                </button>
              </div>
            ) : (
              <p className="config-readonly">由房主选择 · 当前为 {currentMapText}</p>
            )}
          </div>

          <div className="config-divider" />

          <div className="config-section">
            <div className="config-heading">
              <span className="config-title">房间设置</span>
              {isHost ? (
                <span className="config-badge">修改即生效（会清空所有人准备）</span>
              ) : (
                <span className="config-badge readonly">
                  <Icon name="lock" size={11} />
                  仅房主可调
                </span>
              )}
            </div>

            {isHost ? (
              <>
                {presetLocked && <p className="settings-preset-note">{PRESET_RANDOM_NOTE}</p>}
                <div className="settings-grid">
                  <div className="setting-item speed-setting">
                    <span className="setting-label">
                      <Icon name="bolt" size={13} />
                      游戏倍速
                      <span className="setting-value-inline">{formatSpeed(settings.speed)}</span>
                    </span>
                    <div className="speed-options" role="group" aria-label="游戏倍速">
                      {speedTiers.map((tier) => (
                        <button
                          key={tier.value}
                          type="button"
                          className={`speed-option ${tier.value === settings.speed ? 'active' : ''}`}
                          aria-pressed={tier.value === settings.speed}
                          onClick={() => handleSpeed(tier.value)}
                        >
                          <strong>{tier.label}</strong>
                          <small>{tier.tickLabel}</small>
                        </button>
                      ))}
                    </div>
                    <p className="setting-note">
                      相对本服基础 {baseTickMs} ms/回合换算；当前每回合 {room.tickMs} ms。
                    </p>
                  </div>

                  <div className="setting-item">
                    <label className="setting-label" htmlFor="room-max-players">
                      最大玩家数
                    </label>
                    <select
                      id="room-max-players"
                      className="setting-select"
                      value={settings.maxPlayers}
                      onChange={(event) => updateRoomSettings({ maxPlayers: Number(event.target.value) })}
                    >
                      {playerOptions.map((count) => (
                        <option key={count} value={count}>
                          {count} 人
                        </option>
                      ))}
                    </select>
                    <p className="setting-note">
                      {ROOM_SETTING_LIMITS.minPlayers}–{ROOM_SETTING_LIMITS.maxPlayers} 人，不能低于当前 {room.players.length} 人。
                    </p>
                  </div>

                  <div className={`setting-item ${presetLocked ? 'is-inactive' : ''}`}>
                    <span className="setting-label">随机地图尺寸（格）</span>
                    <div className="setting-dim-row">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={ROOM_SETTING_LIMITS.minDim}
                        max={ROOM_SETTING_LIMITS.maxDim}
                        step={1}
                        value={widthDraft}
                        disabled={presetLocked}
                        onChange={(event) => setWidthDraft(event.target.value)}
                        onBlur={() => commitDimension('width')}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        aria-label="随机地图宽度"
                      />
                      <span aria-hidden="true">×</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={ROOM_SETTING_LIMITS.minDim}
                        max={ROOM_SETTING_LIMITS.maxDim}
                        step={1}
                        value={heightDraft}
                        disabled={presetLocked}
                        onChange={(event) => setHeightDraft(event.target.value)}
                        onBlur={() => commitDimension('height')}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        aria-label="随机地图高度"
                      />
                    </div>
                    <p className="setting-note">
                      宽高各 {ROOM_SETTING_LIMITS.minDim}–{ROOM_SETTING_LIMITS.maxDim}，回车或失焦生效；选用已发布地图时以地图尺寸为准。
                    </p>
                  </div>

                  <div className={`setting-item ${presetLocked ? 'is-inactive' : ''}`}>
                    <label className="setting-label" htmlFor="room-mountain-ratio">
                      山密度
                    </label>
                    <select
                      id="room-mountain-ratio"
                      className="setting-select"
                      value={ratioToPercent(settings.mountainRatio)}
                      disabled={presetLocked}
                      onChange={(event) => {
                        if (presetLocked) return;
                        updateRoomSettings({ mountainRatio: percentToRatio(Number(event.target.value)) });
                      }}
                    >
                      {mountainPercents.map((percent) => (
                        <option key={percent} value={percent}>
                          {percent}%
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={`setting-item ${presetLocked ? 'is-inactive' : ''}`}>
                    <label className="setting-label" htmlFor="room-city-ratio">
                      城密度
                    </label>
                    <select
                      id="room-city-ratio"
                      className="setting-select"
                      value={ratioToPercent(settings.cityRatio)}
                      disabled={presetLocked}
                      onChange={(event) => {
                        if (presetLocked) return;
                        updateRoomSettings({ cityRatio: percentToRatio(Number(event.target.value)) });
                      }}
                    >
                      {cityPercents.map((percent) => (
                        <option key={percent} value={percent}>
                          {percent}%
                        </option>
                      ))}
                    </select>
                    <p className="setting-note">山与城合计不超过 60%。</p>
                  </div>
                </div>
                {settingsError && (
                  <p className="settings-error" role="alert">
                    {settingsError}
                  </p>
                )}
              </>
            ) : (
              <>
                {presetLocked && <p className="settings-preset-note">{PRESET_RANDOM_NOTE}</p>}
              <dl className="settings-summary">
                <div className="summary-item">
                  <dt>游戏倍速</dt>
                  <dd>
                    {formatSpeed(settings.speed)} · {formatTickMs(room.tickMs)}
                    <small>相对本服基础 {baseTickMs} ms/回合</small>
                  </dd>
                </div>
                <div className="summary-item">
                  <dt>最大玩家数</dt>
                  <dd>{settings.maxPlayers} 人</dd>
                </div>
                <div className="summary-item">
                  <dt>随机地图尺寸</dt>
                  <dd>
                    {settings.width} × {settings.height}
                    {selection.source === 'preset' && <small>当前使用预定地图，以地图尺寸为准</small>}
                  </dd>
                </div>
                <div className="summary-item">
                  <dt>山密度</dt>
                  <dd>{formatPercent(settings.mountainRatio)}</dd>
                </div>
                <div className="summary-item">
                  <dt>城密度</dt>
                  <dd>{formatPercent(settings.cityRatio)}</dd>
                </div>
              </dl>
              </>
            )}
          </div>
        </div>

        <div className="vote-panel">
          <div className="vote-header">
            <div>
              <span className="eyebrow">开局投票</span>
              <h3 aria-live="polite">
                {room.votes.voted}/{room.votes.total} 已准备
              </h3>
            </div>
            <span className="vote-big">{Math.round(votePercent)}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${votePercent}%` }} />
          </div>
          <p className="vote-hint" aria-live="polite">
            {voteHint}
          </p>
          <div className="vote-actions">
            <button
              type="button"
              className={myVoted ? 'ghost-button large' : 'primary-button large'}
              onClick={() => setVote(!myVoted)}
              disabled={connection !== 'open'}
            >
              {myVoted ? '取消投票' : '投票开局'}
            </button>
            {isHost && (
              <button
                type="button"
                className="secondary-button large"
                onClick={startGame}
                disabled={!canForceStart || connection !== 'open'}
                title={
                  canForceStart
                    ? '开始对局'
                    : waitingReconnect > 0
                      ? '等待玩家重新连接'
                      : room.players.length < 2
                        ? '至少需要两名玩家'
                        : '需要所有玩家先投票'
                }
              >
                开始对局
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="glass-card chat-card">
        <ChatPanel messages={chat} currentPlayerId={playerId} onSend={sendChat} />
      </section>
    </div>
  );
}

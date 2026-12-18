import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store.js';
import { ChatPanel } from './ChatPanel.js';
import { Icon } from './Icon.js';
import { MapPreview, decodeMapPreview } from './MapPreview.js';
import {
  ROOM_SETTING_LIMITS,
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
  const mapDetails = useAppStore((state) => state.mapDetails);
  const setVote = useAppStore((state) => state.setVote);
  const startGame = useAppStore((state) => state.startGame);
  const leaveRoom = useAppStore((state) => state.leaveRoom);
  const sendChat = useAppStore((state) => state.sendChat);
  const requestMaps = useAppStore((state) => state.requestMaps);
  const requestMap = useAppStore((state) => state.requestMap);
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

  const selectedMapId = room?.mapId ?? null;
  const selectedDetail = selectedMapId ? mapDetails[selectedMapId] ?? null : null;
  const selectedDecoded = useMemo(
    () => (selectedDetail ? decodeMapPreview(selectedDetail) : null),
    [selectedDetail],
  );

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

  useEffect(() => {
    if (connection !== 'open' || !selectedMapId) return;
    if (!mapDetails[selectedMapId]) requestMap(selectedMapId);
  }, [connection, selectedMapId, mapDetails, requestMap]);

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
  const mapUnavailable = Boolean(room.mapId && maps.length > 0 && !maps.some((map) => map.id === room.mapId));
  // The server reports the unrounded base explicitly. Never multiply the
  // already-rounded effective tickMs back up (167 × 3 would claim a 501 ms base).
  const baseTickMs = room.baseTickMs;
  const speedTiers = speedChoices(baseTickMs);
  const isPreset = selection.source === 'preset';
  const waitingReconnect = room.players.length - connectedPlayers.length;
  const isCrowded = room.players.length > 8;
  const voteHint = voteHintText({
    totalPlayers: room.players.length,
    connectedPlayers: connectedPlayers.length,
    voted: room.votes.voted,
    voteTotal: room.votes.total,
  });
  const mountainPercents = allowedRatioPercents(settings.cityRatio, settings.mountainRatio);
  const cityPercents = allowedRatioPercents(settings.mountainRatio, settings.cityRatio);

  const mapWidth = selectedDetail?.width ?? selection.width;
  const mapHeight = selectedDetail?.height ?? selection.height;
  const mapName = selectedDetail?.name ?? selection.name;
  const currentMapText = isPreset
    ? `《${mapName}》${mapWidth !== null ? ` ${mapWidth}×${mapHeight}` : ''}`
    : `随机生成${selection.width !== null ? ` ${selection.width}×${selection.height}` : ''}`;
  const publicStats = selectedDecoded?.stats ?? null;
  const mapDecodeFailed = Boolean(selectedDetail && !selectedDecoded);
  const cityArmySummary = publicStats?.cityArmies ?? [];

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
    if (!isHost || isPreset) return;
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

  return (
    <div className="room-grid">
      <div className="room-main-column">
        <section className="glass-card room-header-card">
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
              已连接 {connectedPlayers.length} 人
            </span>
            <span className="chip">
              {formatSpeed(settings.speed)} · {room.tickMs} 毫秒/回合
            </span>
            <span className="chip">
              {isPreset ? '预定地图' : '随机地图'}
              {mapWidth !== null ? ` ${mapWidth}×${mapHeight}` : ''}
            </span>
            <span className="chip">房主 {hostNickname}</span>
          </div>

          <p className={`room-notice ${configNotice ? 'visible' : ''}`} role="status" aria-live="polite">
            {configNotice?.text ?? ''}
          </p>
        </section>

        <section className="glass-card room-map-card" aria-labelledby="room-map-title">
          <div className="room-map-preview">
            {isPreset ? (
              <MapPreview
                detail={selectedDetail}
                projection="public"
                showArmyLabels
                zoomable
                emptyLabel={mapUnavailable ? '地图数据不可用' : mapDecodeFailed ? '地图数据无法解析' : '正在读取公开预览…'}
                ariaLabel={`《${mapName}》公开预览`}
              />
            ) : (
              <div
                className="room-random-preview"
                role="img"
                aria-label={`随机地图 ${settings.width}×${settings.height}`}
              >
                <div className="room-random-preview-grid" aria-hidden="true" />
                <div className="room-random-preview-label">
                  <span className="eyebrow">随机生成</span>
                  <strong>
                    {settings.width}×{settings.height}
                  </strong>
                  <small>开局时生成地形与王城</small>
                </div>
              </div>
            )}
            <span className="room-map-preview-tag">
              {isPreset ? '公开预览 · 隐藏候选王城' : '随机方案'}
            </span>
          </div>

          <div className="room-map-controls">
            <div className="room-map-heading">
              <div>
                <span className="eyebrow">地图方案</span>
                <h3 id="room-map-title">{isPreset ? mapName : '随机生成'}</h3>
              </div>
              <span className="config-current">
                {isPreset
                  ? `${mapWidth ?? '?'}×${mapHeight ?? '?'} · 固定地形`
                  : `${settings.width}×${settings.height} · 随机地形`}
              </span>
            </div>

            {isHost ? (
              <div className="map-select-row room-map-select-row">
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

            {isPreset ? (
              <div className="preset-map-info">
                <p className="preset-map-note">
                  已选预定地图：宽高与密度由地图决定；公开预览将王城候选显示为普通空地。
                </p>
                {selectedDetail && publicStats ? (
                  <>
                    <div className="preset-map-facts" aria-label="公开地形统计">
                      <span className="map-fact-chip">山 {publicStats.mountain}</span>
                      <span className="map-fact-chip">城 {publicStats.city}</span>
                      <span className="map-fact-chip">海洋 {publicStats.ocean}</span>
                      <span className="map-fact-chip">中立 {publicStats.neutral}</span>
                    </div>
                    <div className="preset-army-summary">
                      <span className="setting-label">城初始兵力</span>
                      {cityArmySummary.length > 0 ? (
                        <div className="map-army-chips">
                          {cityArmySummary.map((entry) => (
                            <span className="map-army-chip" key={entry.label}>
                              {entry.label} × {entry.count}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="setting-note">此地图没有城。</span>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="setting-note">
                    {mapUnavailable ? '地图已失效或尚未同步，请刷新地图列表。' : mapDecodeFailed ? '地图数据无法解析。' : '正在读取公开地形预览…'}
                  </p>
                )}
              </div>
            ) : (
              <div className="random-map-settings">
                <div className="config-heading">
                  <span className="config-title">随机地图参数</span>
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
                    <div className="settings-grid random-map-grid">
                      <div className="setting-item random-dim-setting">
                        <span className="setting-label">随机地图尺寸（格）</span>
                        <div className="setting-dim-row">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={ROOM_SETTING_LIMITS.minDim}
                            max={ROOM_SETTING_LIMITS.maxDim}
                            step={1}
                            value={widthDraft}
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
                            onChange={(event) => setHeightDraft(event.target.value)}
                            onBlur={() => commitDimension('height')}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.currentTarget.blur();
                            }}
                            aria-label="随机地图高度"
                          />
                        </div>
                        <p className="setting-note">
                          宽高各 {ROOM_SETTING_LIMITS.minDim}–{ROOM_SETTING_LIMITS.maxDim}，回车或失焦生效。
                        </p>
                      </div>

                      <div className="setting-item">
                        <label className="setting-label" htmlFor="room-mountain-ratio">
                          山密度
                        </label>
                        <select
                          id="room-mountain-ratio"
                          className="setting-select"
                          value={ratioToPercent(settings.mountainRatio)}
                          onChange={(event) =>
                            updateRoomSettings({ mountainRatio: percentToRatio(Number(event.target.value)) })
                          }
                        >
                          {mountainPercents.map((percent) => (
                            <option key={percent} value={percent}>
                              {percent}%
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="setting-item">
                        <label className="setting-label" htmlFor="room-city-ratio">
                          城密度
                        </label>
                        <select
                          id="room-city-ratio"
                          className="setting-select"
                          value={ratioToPercent(settings.cityRatio)}
                          onChange={(event) =>
                            updateRoomSettings({ cityRatio: percentToRatio(Number(event.target.value)) })
                          }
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
                  <dl className="settings-summary random-map-summary">
                    <div className="summary-item">
                      <dt>随机地图尺寸</dt>
                      <dd>
                        {settings.width} × {settings.height}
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
                )}
              </div>
            )}
          </div>
        </section>

        <section className="glass-card room-roster-rules" aria-label="玩家与开局规则">
          <div className="room-section-heading">
            <div>
              <span className="eyebrow">玩家与开局规则</span>
              <h3>名单与节奏</h3>
            </div>
          </div>

          <div className="room-roster-block">
            <div className="room-subheading">
              <span className="config-title">玩家</span>
              <span className="config-badge readonly">{room.players.length} 人</span>
            </div>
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
          </div>

          <div className="config-divider" />

          <div className="room-rules-block">
            <div className="config-heading">
              <span className="config-title">开局规则</span>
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
              <div className="settings-grid room-rules-grid">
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
              </div>
            ) : (
              <dl className="settings-summary room-rules-summary">
                <div className="summary-item">
                  <dt>游戏倍速</dt>
                  <dd>
                    {formatSpeed(settings.speed)} · {formatTickMs(room.tickMs)}
                    <small>相对本服基础 {baseTickMs} ms/回合</small>
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </section>

        <section className="glass-card vote-panel">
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
        </section>
      </div>

      <section className="glass-card chat-card">
        <ChatPanel messages={chat} currentPlayerId={playerId} onSend={sendChat} />
      </section>
    </div>
  );
}
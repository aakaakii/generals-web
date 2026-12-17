import { useEffect, useMemo, useRef, useState } from 'react';
import { TileType } from '@generals/game-core';
import { PixiBoard } from '../game/PixiBoard.js';
import { useAppStore, type ClientGameState } from '../store.js';
import { ChatPanel } from './ChatPanel.js';
import { GameOverModal } from './GameOverModal.js';
import { Icon } from './Icon.js';

interface Point {
  x: number;
  y: number;
}

function findOwnBase(game: ClientGameState, playerId: number): Point | null {
  for (let y = 0; y < game.height; y += 1) {
    for (let x = 0; x < game.width; x += 1) {
      const idx = y * game.width + x;
      if (game.terrain[idx] === TileType.Base && game.owner[idx] === playerId) {
        return { x, y };
      }
    }
  }
  return null;
}

export function GameView() {
  const room = useAppStore((state) => state.room);
  const game = useAppStore((state) => state.game);
  const playerId = useAppStore((state) => state.playerId);
  const gameEnded = useAppStore((state) => state.gameEnded);
  const chat = useAppStore((state) => state.chat);
  const connection = useAppStore((state) => state.connection);
  const sendMove = useAppStore((state) => state.sendMove);
  const sendChat = useAppStore((state) => state.sendChat);
  const leaveRoom = useAppStore((state) => state.leaveRoom);

  const hostRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<PixiBoard | null>(null);
  const [selected, setSelected] = useState<Point | null>(null);
  const eliminated = Boolean(room?.players.find((player) => player.id === playerId)?.eliminated);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !playerId || !game) return;

    const board = new PixiBoard(host, {
      localPlayerId: playerId,
      onTileClick: (x, y) => setSelected({ x, y }),
    });
    boardRef.current = board;
    board.updateState(game);

    return () => {
      board.destroy();
      if (boardRef.current === board) boardRef.current = null;
    };
  }, [playerId, game?.roomId]);

  useEffect(() => {
    if (!game || !playerId) return;
    boardRef.current?.updateState(game);
    if (!selected) {
      const base = findOwnBase(game, playerId);
      if (base) setSelected(base);
    }
  }, [game, playerId, selected]);

  useEffect(() => {
    if (selected) boardRef.current?.setSelected(selected.x, selected.y);
  }, [selected]);

  useEffect(() => {
    if (!game || !selected || gameEnded || eliminated) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const targetElement = event.target as HTMLElement | null;
      if (targetElement && (targetElement.tagName === 'INPUT' || targetElement.tagName === 'TEXTAREA' || targetElement.isContentEditable)) {
        return;
      }
      const key = event.key.toLowerCase();
      let dx = 0;
      let dy = 0;
      if (key === 'w' || key === 'arrowup') dy = -1;
      else if (key === 's' || key === 'arrowdown') dy = 1;
      else if (key === 'a' || key === 'arrowleft') dx = -1;
      else if (key === 'd' || key === 'arrowright') dx = 1;
      else return;

      event.preventDefault();
      const target = { x: selected.x + dx, y: selected.y + dy };
      if (target.x < 0 || target.y < 0 || target.x >= game.width || target.y >= game.height) return;
      sendMove(selected, target);
      setSelected(target);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [game?.width, game?.height, selected, gameEnded, eliminated, sendMove]);

  const roomPlayers = room?.players;
  const leaderboard = useMemo(() => {
    if (!game) return [];
    const connectionById = new Map((roomPlayers ?? []).map((player) => [player.id, player.connected]));
    return game.players
      .map((player) => {
        let tiles = 0;
        let army = 0;
        for (let idx = 0; idx < game.owner.length; idx += 1) {
          if (game.owner[idx] === player.id) {
            tiles += 1;
            army += game.army[idx];
          }
        }
        return { ...player, tiles, army, connected: connectionById.get(player.id) ?? true };
      })
      .sort((a, b) => b.tiles - a.tiles || b.army - a.army);
  }, [game, roomPlayers]);

  if (!room) return null;

  if (!game) {
    return (
      <div className="glass-card loading-card">
        <div className="loading-orb">
          <Icon name="signal" size={28} />
        </div>
        <h2>正在部署迷雾...</h2>
        <p>正在等待服务器发送第一份地图快照。</p>
      </div>
    );
  }

  return (
    <div className="game-layout">
      <section className="board-card glass-card">
        <div className="board-hud top-left">
          <span className="room-code small">{room.id}</span>
          <span className="hud-divider" />
          <span className="hud-label">{room.name}</span>
        </div>
        <div className="board-hud top-right">
          <span className="status-dot" data-state={connection} />
          <span>{connection === 'open' ? '在线' : connection === 'connecting' ? '连接中' : '离线'}</span>
          <span className="hud-divider" />
          <span>回合 {game.tick}</span>
        </div>
        <div className="pixi-host" ref={hostRef} />
        <div className="board-hud bottom-left">
          <span className="legend-dot territory" /> 领地
          <span className="legend-dot mountain" /> 山脉
          <span className="legend-dot city" /> 城市
          <span className="legend-dot fog" /> 迷雾
        </div>
        <div className="board-hud bottom-right">
          <span>{selected ? `目标 ${selected.x},${selected.y}` : '点击选择格子'}</span>
        </div>
      </section>

      <aside className="game-sidebar">
        <section className="glass-card sidebar-card">
          <div className="panel-heading compact-heading">
            <div>
              <span className="eyebrow">战场态势</span>
              <h3>排行榜</h3>
            </div>
            <Icon name="trophy" size={18} />
          </div>
          <div className="leaderboard">
            {leaderboard.map((player, index) => (
              <div key={player.id} className={`leader-row ${player.id === playerId ? 'me' : ''}`}>
                <span className="leader-rank">{index + 1}</span>
                <span className="leader-dot" style={{ background: player.color }} />
                <div className="leader-name">
                  <strong>{player.nickname}</strong>
                  <small>
                    {player.tiles} 格 · {player.army} 兵力
                    {!player.connected ? ' · 重连中' : ''}
                  </small>
                </div>
                {!player.connected && <span className="mini-badge offline-badge">离线</span>}
                {player.id === playerId && <span className="mini-badge">你</span>}
              </div>
            ))}
          </div>
        </section>

        <section className="glass-card sidebar-card chat-side-card">
          <ChatPanel messages={chat} currentPlayerId={playerId} onSend={sendChat} compact />
        </section>

        <section className="glass-card sidebar-card controls-card">
          <span className="eyebrow">操作</span>
          <div className="control-row">
            <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>
            <span>移动目标</span>
          </div>
          <div className="control-row">
            <kbd>点击</kbd>
            <span>选择格子</span>
          </div>
          <div className="control-row">
            <kbd>滚轮</kbd>
            <span>缩放地图</span>
          </div>
        </section>
      </aside>

      {gameEnded && (
        <GameOverModal
          ended={gameEnded}
          players={game.players}
          localPlayerId={playerId}
          onBack={leaveRoom}
        />
      )}

      {eliminated && !gameEnded && (
        <div className="modal-backdrop">
          <div className="game-over-card glass-card">
            <div className="trophy-orb">
              <Icon name="signal" size={34} />
            </div>
            <span className="eyebrow">信号中断</span>
            <h2>已被淘汰</h2>
            <p className="winner-empty">你在这局对战中已失去全部领地。</p>
            <button type="button" className="primary-button large" onClick={leaveRoom}>
              返回大厅
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

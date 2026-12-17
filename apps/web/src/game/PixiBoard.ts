import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import { TileType, type GamePlayer } from '@generals/game-core';
import { onGameEvents } from './effectBus.js';
import { EffectScheduler } from './effects.js';

export interface BoardGameState {
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
  players: GamePlayer[];
}

export interface PixiBoardOptions {
  localPlayerId: number;
  onTileClick?: (x: number, y: number) => void;
}

const TILE_SIZE = 48;

export class PixiBoard {
  private readonly app: Application;
  private readonly world = new Container();
  private readonly terrainLayer = new Graphics();
  private readonly territoryLayer = new Graphics();
  private readonly highlightLayer = new Graphics();
  private readonly effectsLayer = new Graphics();
  private readonly numbersLayer = new Container();
  private readonly numberPool = new Map<number, Text>();
  private readonly scheduler = new EffectScheduler();
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeEffects: () => void;
  private readonly normalNumberStyle: TextStyle;
  private readonly smallNumberStyle: TextStyle;

  private state: BoardGameState | null = null;
  private localPlayerId: number;
  private onTileClick?: (x: number, y: number) => void;
  private selected: { x: number; y: number } | null = null;
  private zoom = 0.9;
  private userMovedCamera = false;
  private dragging = false;
  private dragMoved = false;
  private pointerStart = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };

  constructor(
    private readonly container: HTMLElement,
    options: PixiBoardOptions,
  ) {
    this.localPlayerId = options.localPlayerId;
    this.onTileClick = options.onTileClick;

    this.app = new Application({
      resizeTo: container,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    const view = this.app.view as HTMLCanvasElement;
    view.style.display = 'block';
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.touchAction = 'none';
    container.appendChild(view);

    this.normalNumberStyle = new TextStyle({
      fontFamily: 'Inter, "Segoe UI", sans-serif',
      fontSize: 15,
      fontWeight: '700',
      fill: 0xffffff,
      stroke: 0x0f172a,
      strokeThickness: 3,
      align: 'center',
    });
    this.smallNumberStyle = new TextStyle({
      fontFamily: 'Inter, "Segoe UI", sans-serif',
      fontSize: 11,
      fontWeight: '700',
      fill: 0xffffff,
      stroke: 0x0f172a,
      strokeThickness: 2.5,
      align: 'center',
    });

    this.world.addChild(
      this.terrainLayer,
      this.territoryLayer,
      this.highlightLayer,
      this.numbersLayer,
      this.effectsLayer,
    );
    this.app.stage.addChild(this.world);

    this.app.ticker.add(this.onFrame);
    this.unsubscribeEffects = onGameEvents((events) => {
      this.scheduler.enqueue(events, {
        colorForPlayer: (playerId) => this.getPlayerColorNumber(playerId),
      });
    });

    view.addEventListener('pointerdown', this.handlePointerDown);
    view.addEventListener('pointermove', this.handlePointerMove);
    view.addEventListener('pointerup', this.handlePointerUp);
    view.addEventListener('pointercancel', this.handlePointerCancel);
    view.addEventListener('wheel', this.handleWheel, { passive: false });

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.userMovedCamera) this.centerOnBase();
    });
    this.resizeObserver.observe(container);
  }

  updateState(state: BoardGameState): void {
    const firstState = this.state === null;
    this.state = state;
    this.redraw();
    if (firstState || !this.userMovedCamera) {
      this.centerOnBase();
    }
  }

  setLocalPlayerId(playerId: number): void {
    this.localPlayerId = playerId;
    this.centerOnBase();
  }

  setSelected(x: number, y: number): void {
    this.selected = { x, y };
    this.redrawHighlight();
  }

  private getPlayerColorNumber(playerId: number): number {
    const player = this.state?.players.find((item) => item.id === playerId);
    if (!player) return 0x19c7e6;
    const normalized = player.color.replace('#', '');
    const parsed = Number.parseInt(normalized, 16);
    return Number.isFinite(parsed) ? parsed : 0x19c7e6;
  }

  private redraw(): void {
    if (!this.state) return;
    const { width, height, terrain, owner, army, visible } = this.state;

    this.terrainLayer.clear();
    this.territoryLayer.clear();
    this.highlightLayer.clear();

    const activeNumbers = new Set<number>();

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        const isVisible = visible[idx] === 1;
        const tileType = terrain[idx];
        const tileOwner = owner[idx];
        const tileArmy = army[idx];

        if (!isVisible || tileType === TileType.Unknown) {
          this.terrainLayer.beginFill(0x142033, 0.97);
          this.terrainLayer.drawRoundedRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2, 8);
          this.terrainLayer.endFill();
          this.terrainLayer.beginFill(0x425570, 0.55);
          this.terrainLayer.drawCircle(px + TILE_SIZE / 2, py + TILE_SIZE / 2, 1.7);
          this.terrainLayer.endFill();
          continue;
        }

        const ownerColor = this.getPlayerColorNumber(tileOwner);

        if (tileType === TileType.Mountain) {
          this.terrainLayer.beginFill(0xb6c4d5, 1);
          this.terrainLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 10);
          this.terrainLayer.endFill();
          this.terrainLayer.beginFill(0x94a6bc, 1);
          this.terrainLayer.drawRoundedRect(px + 10, py + 10, TILE_SIZE - 20, TILE_SIZE - 20, 7);
          this.terrainLayer.endFill();
        } else if (tileType === TileType.City) {
          this.terrainLayer.beginFill(0xf1f6fb, 1);
          this.terrainLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 9);
          this.terrainLayer.endFill();
          this.terrainLayer.lineStyle({ width: 1.5, color: 0xc2d2e4, alpha: 1 });
          this.terrainLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 9);
          this.terrainLayer.lineStyle(0);
          this.terrainLayer.beginFill(0xdce7f3, 1);
          this.terrainLayer.drawCircle(px + TILE_SIZE / 2, py + TILE_SIZE / 2, TILE_SIZE * 0.27);
          this.terrainLayer.endFill();
        } else if (tileType === TileType.Base) {
          this.terrainLayer.beginFill(0xf8fbff, 1);
          this.terrainLayer.drawRoundedRect(px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 6, 11);
          this.terrainLayer.endFill();
          this.terrainLayer.beginFill(ownerColor, 0.95);
          this.terrainLayer.drawRoundedRect(px + 8, py + 8, TILE_SIZE - 16, TILE_SIZE - 16, 8);
          this.terrainLayer.endFill();
        } else {
          this.terrainLayer.beginFill(tileOwner > 0 ? 0xe9f0f8 : 0xe4edf6, 0.92);
          this.terrainLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 8);
          this.terrainLayer.endFill();
        }

        if (tileOwner > 0) {
          const alpha = tileType === TileType.Base ? 0.9 : 0.34;
          this.territoryLayer.beginFill(ownerColor, alpha);
          this.territoryLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 8);
          this.territoryLayer.endFill();
          this.territoryLayer.lineStyle({ width: 2, color: ownerColor, alpha: 0.95 });
          this.territoryLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 8);
          this.territoryLayer.lineStyle(0);
        }

        if (tileArmy > 0) {
          activeNumbers.add(idx);
          let label = this.numberPool.get(idx);
          if (!label) {
            label = new Text('', this.normalNumberStyle);
            label.anchor.set(0.5);
            this.numbersLayer.addChild(label);
            this.numberPool.set(idx, label);
          }
          label.style = tileArmy >= 1000 ? this.smallNumberStyle : this.normalNumberStyle;
          label.text = tileArmy >= 1000 ? `${(tileArmy / 1000).toFixed(1)}K` : String(tileArmy);
          label.position.set(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
          label.visible = true;
        }
      }
    }

    for (const [idx, label] of this.numberPool) {
      if (!activeNumbers.has(idx)) label.visible = false;
    }

    this.redrawHighlight();
  }

  private redrawHighlight(): void {
    this.highlightLayer.clear();
    if (!this.selected) return;
    const px = this.selected.x * TILE_SIZE;
    const py = this.selected.y * TILE_SIZE;
    this.highlightLayer.lineStyle({ width: 3, color: 0x19c7e6, alpha: 0.95 });
    this.highlightLayer.drawRoundedRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4, 9);
    this.highlightLayer.lineStyle({ width: 1.5, color: 0xffffff, alpha: 0.9 });
    this.highlightLayer.drawRoundedRect(px + 5, py + 5, TILE_SIZE - 10, TILE_SIZE - 10, 7);
    this.highlightLayer.lineStyle(0);
  }

  private centerOnBase(): void {
    if (!this.state) return;
    const { width, height, terrain, owner } = this.state;
    let targetX = width / 2;
    let targetY = height / 2;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        if (terrain[idx] === TileType.Base && owner[idx] === this.localPlayerId) {
          targetX = x + 0.5;
          targetY = y + 0.5;
        }
      }
    }

    const screenWidth = this.app.screen.width;
    const screenHeight = this.app.screen.height;
    const fit = Math.min(
      screenWidth / (width * TILE_SIZE),
      screenHeight / (height * TILE_SIZE),
    );
    this.zoom = Math.min(1.05, Math.max(0.62, fit * 3.2));
    this.world.scale.set(this.zoom);
    this.world.x = screenWidth / 2 - targetX * TILE_SIZE * this.zoom;
    this.world.y = screenHeight / 2 - targetY * TILE_SIZE * this.zoom;
    this.userMovedCamera = false;
  }

  private readonly onFrame = (): void => {
    this.scheduler.render(this.effectsLayer, performance.now(), TILE_SIZE);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.dragging = true;
    this.dragMoved = false;
    this.pointerStart = { x: event.clientX, y: event.clientY };
    this.lastPointer = { x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    const totalX = event.clientX - this.pointerStart.x;
    const totalY = event.clientY - this.pointerStart.y;
    if (Math.abs(totalX) + Math.abs(totalY) > 4) this.dragMoved = true;
    this.world.x += dx;
    this.world.y += dy;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.userMovedCamera = true;
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.dragMoved || !this.state) return;

    const view = this.app.view as HTMLCanvasElement;
    const rect = view.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const localY = event.clientY - rect.top;
    const worldX = (localX - this.world.x) / this.world.scale.x;
    const worldY = (localY - this.world.y) / this.world.scale.y;
    const tileX = Math.floor(worldX / TILE_SIZE);
    const tileY = Math.floor(worldY / TILE_SIZE);
    if (tileX >= 0 && tileY >= 0 && tileX < this.state.width && tileY < this.state.height) {
      this.onTileClick?.(tileX, tileY);
    }
  };

  private readonly handlePointerCancel = (): void => {
    this.dragging = false;
    this.dragMoved = true;
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const view = this.app.view as HTMLCanvasElement;
    const rect = view.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const mouseY = event.clientY - rect.top;
    const oldZoom = this.zoom;
    const factor = event.deltaY < 0 ? 1.1 : 0.9;
    const newZoom = Math.min(2.4, Math.max(0.45, oldZoom * factor));
    const worldX = (mouseX - this.world.x) / oldZoom;
    const worldY = (mouseY - this.world.y) / oldZoom;
    this.zoom = newZoom;
    this.world.scale.set(newZoom);
    this.world.x = mouseX - worldX * newZoom;
    this.world.y = mouseY - worldY * newZoom;
    this.userMovedCamera = true;
  };

  destroy(): void {
    this.unsubscribeEffects();
    this.resizeObserver.disconnect();
    const view = this.app.view as HTMLCanvasElement;
    view.removeEventListener('pointerdown', this.handlePointerDown);
    view.removeEventListener('pointermove', this.handlePointerMove);
    view.removeEventListener('pointerup', this.handlePointerUp);
    view.removeEventListener('pointercancel', this.handlePointerCancel);
    view.removeEventListener('wheel', this.handleWheel);
    this.scheduler.clear();
    this.app.destroy(true, { children: true, texture: true, baseTexture: true });
  }
}

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { MapSummary } from '@generals/protocol';
import {
  EDITOR_BRUSHES,
  EDITOR_ZOOM,
  MAP_LIMITS,
  armyInputError,
  brushForKey,
  buildPublishPayload,
  canvasBackingScale,
  clampZoom,
  clearDraft,
  countDiscardedCells,
  createEmptyDraft,
  draftFromDetail,
  editorCellSize,
  isDraftEmpty,
  isValidDimension,
  makeCopyName,
  paintLine,
  parseCityArmyInput,
  parseNeutralArmyInput,
  resizeDraft,
  shouldConfirmLeave,
  shouldConfirmResize,
  tileStats,
  zoomAfterStep,
  zoomAfterWheel,
  type EditorBrush,
  type GridPoint,
  type MapDraft,
  type MapTileStats,
} from '../editor/mapEditor.js';
import { TILE_COLORS, drawDraftCanvas } from '../editor/mapEditorRenderer.js';
import '../editor/editor.css';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';

interface MapEditorViewProps {
  onBack: () => void;
}

interface DragState {
  pointerId: number;
  brush: EditorBrush;
  army: number;
  last: GridPoint;
}

interface Feedback {
  tone: 'error' | 'info';
  text: string;
}

interface PublishedSnapshot {
  name: string;
  width: number;
  height: number;
  stats: MapTileStats;
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
}

interface ZoomAnchor {
  /** Fraction of the canvas under the cursor before the zoom. */
  fx: number;
  fy: number;
  clientX: number;
  clientY: number;
}

function formatUpdatedAt(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Desktop map workbench: the map is the central work surface and every tool
 * floats on a light island around it. All durable editing rules live in
 * `editor/mapEditor.ts`; this component only wires pointer/keyboard editing,
 * wheel zoom, middle-button panning, canvas sizing and store actions. Styling
 * is self-contained in `editor/editor.css` under `.editor-workbench`.
 */
export function MapEditorView({ onBack }: MapEditorViewProps) {
  const connection = useAppStore((state) => state.connection);
  const maps = useAppStore((state) => state.maps);
  const mapDetail = useAppStore((state) => state.mapDetail);
  const publishedMap = useAppStore((state) => state.publishedMap);
  const error = useAppStore((state) => state.error);
  const requestMaps = useAppStore((state) => state.requestMaps);
  const requestMap = useAppStore((state) => state.requestMap);
  const clearMapDetail = useAppStore((state) => state.clearMapDetail);
  const publishMap = useAppStore((state) => state.publishMap);
  const clearPublishedMap = useAppStore((state) => state.clearPublishedMap);
  const reportError = useAppStore((state) => state.reportError);
  const clearError = useAppStore((state) => state.clearError);

  const [draft, setDraft] = useState<MapDraft>(() => createEmptyDraft());
  const draftRef = useRef(draft);
  const commitDraft = useCallback((next: MapDraft) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const [name, setName] = useState('');
  const [brush, setBrush] = useState<EditorBrush>('empty');
  const [cityArmyText, setCityArmyText] = useState(String(MAP_LIMITS.defaultCityArmy));
  const [neutralArmyText, setNeutralArmyText] = useState(String(MAP_LIMITS.defaultNeutralArmy));
  const [widthText, setWidthText] = useState(String(draft.width));
  const [heightText, setHeightText] = useState(String(draft.height));
  const [sizeMessage, setSizeMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const [loadingMapId, setLoadingMapId] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<GridPoint | null>(null);
  const [dirtySincePublish, setDirtySincePublish] = useState(false);
  const [lastPublished, setLastPublished] = useState<PublishedSnapshot | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [kbdCell, setKbdCell] = useState<GridPoint>({ x: 0, y: 0 });
  const [kbdFocused, setKbdFocused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pendingPublishRef = useRef<{ revision: number; stats: MapTileStats } | null>(null);
  /** Bumped by every draft/name edit so a publish receipt can detect edits made while it was in flight. */
  const editRevisionRef = useRef(0);
  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const zoomRef = useRef(1);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const pendingResetViewRef = useRef(false);
  const drawerToggleRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerWasOpenRef = useRef(false);
  const markEdited = useCallback(() => {
    editRevisionRef.current += 1;
    setDirtySincePublish(true);
  }, []);

  const sortedMaps = useMemo(() => [...maps].sort((a, b) => b.updatedAt - a.updatedAt), [maps]);
  const stats = useMemo(() => tileStats(draft), [draft]);
  const cityArmyError = armyInputError(cityArmyText);
  const neutralArmyError = armyInputError(neutralArmyText, { allowZero: true });

  // Fit-to-stage cell size: small maps grow (up to 72 px cells) to fill the
  // central workbench stage in both directions, dense maps keep a workable
  // 8 px floor and scroll inside the stage instead of overflowing. Zoom is a
  // multiplier on top of this fit size (1 = 100%), so a 12×9 map whose fit
  // already hits the 72 px cap can still be zoomed in.
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ width: 1154, height: 756 });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () =>
      setStageSize((prev) =>
        prev.width === stage.clientWidth && prev.height === stage.clientHeight
          ? prev
          : { width: stage.clientWidth, height: stage.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const fitCellPx = editorCellSize(stageSize.width, stageSize.height, draft.width, draft.height);
  const cellPx = fitCellPx * zoom;
  const canvasW = draft.width * cellPx;
  const canvasH = draft.height * cellPx;
  const zoomPercent = Math.round(zoom * 100);

  /** Apply a zoom factor, keeping the content point under (clientX, clientY) pinned there. */
  const zoomAtPoint = useCallback((next: number, clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || dragRef.current || panRef.current) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const target = clampZoom(next);
    if (Math.abs(target - zoomRef.current) < 1e-6) return;
    const anchorX = Math.max(rect.left, Math.min(rect.right, clientX));
    const anchorY = Math.max(rect.top, Math.min(rect.bottom, clientY));
    zoomAnchorRef.current = {
      fx: (anchorX - rect.left) / rect.width,
      fy: (anchorY - rect.top) / rect.height,
      clientX: anchorX,
      clientY: anchorY,
    };
    zoomRef.current = target;
    setZoom(target);
  }, []);

  /** Back to the fit size (100%) with the stage scrolled to the top-left. */
  const resetView = useCallback(() => {
    const stage = stageRef.current;
    if (stage) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    }
    if (zoomRef.current === 1) return;
    pendingResetViewRef.current = true;
    zoomRef.current = 1;
    setZoom(1);
  }, []);

  const zoomByStep = useCallback(
    (direction: 1 | -1) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      zoomAtPoint(zoomAfterStep(zoomRef.current, direction), rect.left + rect.width / 2, rect.top + rect.height / 2);
    },
    [zoomAtPoint],
  );

  // After the canvas has been re-laid out at the new zoom, scroll the stage so
  // the pre-zoom anchor cell stays under the same screen point. Runs before
  // paint, so there is no one-frame jump.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (pendingResetViewRef.current) {
      pendingResetViewRef.current = false;
      zoomAnchorRef.current = null;
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      return;
    }
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    stage.scrollLeft += rect.left + anchor.fx * rect.width - anchor.clientX;
    stage.scrollTop += rect.top + anchor.fy * rect.height - anchor.clientY;
  }, [zoom, draft.width, draft.height]);

  // Wheel on the canvas or the stage always zooms (never scrolls the old way).
  // Events are coalesced to one zoom per animation frame so large maps do not
  // redraw the capped backing store on every wheel tick.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let raf = 0;
    let pendingDelta = 0;
    let pointerX = 0;
    let pointerY = 0;
    const flush = () => {
      raf = 0;
      const delta = pendingDelta;
      pendingDelta = 0;
      if (delta === 0) return;
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      let clientX = pointerX;
      let clientY = pointerY;
      if (rect) {
        const inside =
          clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
        if (!inside) {
          clientX = stageRect.left + stageRect.width / 2;
          clientY = stageRect.top + stageRect.height / 2;
        }
      }
      zoomAtPoint(zoomAfterWheel(zoomRef.current, delta), clientX, clientY);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const perUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
      const pixels = event.deltaY * perUnit;
      if (!Number.isFinite(pixels) || pixels === 0) return;
      pendingDelta += pixels;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!raf) raf = requestAnimationFrame(flush);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stage.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [zoomAtPoint]);

  // Digit keys 1–6 switch the brush from anywhere that is not a text field
  // (including the canvas and buttons), without disturbing arrow/space editing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const nextBrush = brushForKey(event.key);
      if (!nextBrush) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      }
      event.preventDefault();
      setBrush(nextBrush);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // One-time cleanup of stale one-shot telemetry when entering/leaving.
  useEffect(() => {
    pendingPublishRef.current = null;
    clearPublishedMap();
    clearMapDetail();
    return () => {
      pendingPublishRef.current = null;
      clearPublishedMap();
      clearMapDetail();
    };
  }, [clearPublishedMap, clearMapDetail]);

  useEffect(() => {
    if (connection === 'open' && maps.length === 0) requestMaps();
  }, [connection, maps.length, requestMaps]);

  // Consume the publish receipt exactly once and remember the snapshot that was
  // actually published. Any later edit turns the green success strip into a
  // "有未发布修改" strip until the next successful publish.
  useEffect(() => {
    if (!publishedMap) return;
    setPublishing(false);
    const pending = pendingPublishRef.current;
    pendingPublishRef.current = null;
    if (!pending) {
      // A receipt from before this editor session: the consuming effect below
      // must not surface it as a fresh "published" success banner.
      clearPublishedMap();
      return;
    }
    setLastPublished({
      name: publishedMap.name,
      width: publishedMap.width,
      height: publishedMap.height,
      stats: pending.stats,
    });
    setFeedback(null);
    setDirtySincePublish(editRevisionRef.current !== pending.revision);
    clearPublishedMap();
  }, [publishedMap, clearPublishedMap]);

  // Consume a requested published map into the canvas.
  useEffect(() => {
    if (!mapDetail) return;
    if (!loadingMapId || mapDetail.id !== loadingMapId) {
      // Leftover/stale detail that this edit session did not ask for.
      clearMapDetail();
      return;
    }
    const loaded = draftFromDetail(mapDetail);
    if (loaded) {
      commitDraft(loaded);
      setWidthText(String(loaded.width));
      setHeightText(String(loaded.height));
      setName(makeCopyName(mapDetail.name));
      setSizeMessage(null);
      setClearArmed(false);
      setLastPublished(null);
      setDirtySincePublish(false);
      setKbdCell({ x: 0, y: 0 });
      resetView();
      editRevisionRef.current += 1;
      pendingPublishRef.current = null;
      setFeedback({
        tone: 'info',
        text: `已载入《${mapDetail.name}》 · ${mapDetail.width}×${mapDetail.height}，可继续修改后发布`,
      });
    } else {
      setFeedback({ tone: 'error', text: '地图数据无法解析，未载入' });
    }
    setDrawerOpen(false);
    setLoadingMapId(null);
    clearMapDetail();
  }, [mapDetail, loadingMapId, commitDraft, clearMapDetail, resetView]);

  useEffect(() => {
    if (error) {
      setLoadingMapId(null);
      setPublishing(false);
      pendingPublishRef.current = null;
      setDrawerOpen(false);
    }
  }, [error]);

  useEffect(() => {
    if (!clearArmed) return;
    const timer = window.setTimeout(() => setClearArmed(false), 3200);
    return () => window.clearTimeout(timer);
  }, [clearArmed]);

  // Escape closes whichever transient surface is open (help layer or map drawer).
  useEffect(() => {
    if (!helpOpen && !drawerOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (helpOpen) setHelpOpen(false);
      if (drawerOpen) setDrawerOpen(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [helpOpen, drawerOpen]);

  // Move focus into the drawer when it opens and back to its edge tab on close.
  useEffect(() => {
    if (drawerOpen) {
      drawerWasOpenRef.current = true;
      const timer = window.setTimeout(() => drawerCloseRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
    if (drawerWasOpenRef.current) {
      drawerWasOpenRef.current = false;
      drawerToggleRef.current?.focus();
    }
  }, [drawerOpen]);

  // Keep the keyboard cursor inside the draft after a resize/load.
  useEffect(() => {
    setKbdCell((prev) =>
      prev.x < draft.width && prev.y < draft.height
        ? prev
        : { x: Math.min(prev.x, draft.width - 1), y: Math.min(prev.y, draft.height - 1) },
    );
  }, [draft.width, draft.height]);

  // Losing unpublished work to a tab close/refresh should warn too.
  const hasUnsavedDraft = dirtySincePublish && !isDraftEmpty(draft);
  useEffect(() => {
    if (!hasUnsavedDraft) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedDraft]);

  // Canvas backing store: CSS size × device pixel ratio, capped by
  // `canvasBackingScale` so a zoomed 128×128 map cannot allocate a huge bitmap.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = canvasBackingScale(canvasW, canvasH, dpr);
    const backingW = Math.max(1, Math.round(canvasW * scale));
    const backingH = Math.max(1, Math.round(canvasH * scale));
    if (canvas.width !== backingW) canvas.width = backingW;
    if (canvas.height !== backingH) canvas.height = backingH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(backingW / canvasW, 0, 0, backingH / canvasH, 0, 0);
    drawDraftCanvas(ctx, draft, cellPx);
  }, [draft, cellPx, canvasW, canvasH]);

  const updateHover = useCallback((cell: GridPoint | null) => {
    setHoverCell((prev) => {
      if (prev === cell) return prev;
      if (prev && cell && prev.x === cell.x && prev.y === cell.y) return prev;
      return cell;
    });
  }, []);

  const cellAt = useCallback((clientX: number, clientY: number, clampToGrid: boolean): GridPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const { width, height } = draftRef.current;
    // Always map through the rendered rect: the canvas may be zoomed, so the
    // cell size is rect.width / width rather than the base fit size.
    const rawX = Math.floor(((clientX - rect.left) / rect.width) * width);
    const rawY = Math.floor(((clientY - rect.top) / rect.height) * height);
    if (rawX < 0 || rawY < 0 || rawX >= width || rawY >= height) {
      if (!clampToGrid) return null;
      return {
        x: Math.max(0, Math.min(width - 1, rawX)),
        y: Math.max(0, Math.min(height - 1, rawY)),
      };
    }
    return { x: rawX, y: rawY };
  }, []);

  const applyStroke = useCallback((from: GridPoint, to: GridPoint, strokeBrush: EditorBrush, army: number) => {
    const next = paintLine(draftRef.current, from, to, strokeBrush, army);
    if (next !== draftRef.current) {
      draftRef.current = next;
      setDraft(next);
      markEdited();
    }
  }, [markEdited]);

  /** Starting army that goes with the current brush (plain terrain uses 0). */
  const armyForBrush = (activeBrush: EditorBrush): number => {
    if (activeBrush === 'city') {
      return parseCityArmyInput(cityArmyText) ?? MAP_LIMITS.defaultCityArmy;
    }
    if (activeBrush === 'neutral') {
      return parseNeutralArmyInput(neutralArmyText) ?? MAP_LIMITS.defaultNeutralArmy;
    }
    return 0;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    // Middle-button panning is handled by the stage (this event bubbles there).
    if (event.button !== 0 && event.button !== 2) return;
    if (panRef.current) return;
    const cell = cellAt(event.clientX, event.clientY, false);
    if (!cell) return;
    event.preventDefault();
    // Pointerdown's preventDefault also suppresses the browser's click-to-focus.
    // Focus the canvas explicitly so arrow/space editing and 1–6 brush keys work
    // immediately after picking up the brush from a text field.
    event.currentTarget.focus({ preventScroll: true });
    const erase = event.button === 2;
    const activeBrush: EditorBrush = erase ? 'empty' : brush;
    const army = erase ? 0 : armyForBrush(activeBrush);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events (tests) may not support capture; drawing still works.
    }
    dragRef.current = { pointerId: event.pointerId, brush: activeBrush, army, last: cell };
    updateHover(cell);
    applyStroke(cell, cell, activeBrush, army);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) return;
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const cell = cellAt(event.clientX, event.clientY, true);
      if (!cell) return;
      if (cell.x !== drag.last.x || cell.y !== drag.last.y) {
        applyStroke(drag.last, cell, drag.brush, drag.army);
        drag.last = cell;
      }
      updateHover(cell);
      return;
    }
    updateHover(cellAt(event.clientX, event.clientY, false));
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: capture may already be released.
    }
    updateHover(cellAt(event.clientX, event.clientY, false));
  };

  const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 1) return;
    if (panRef.current || dragRef.current) return;
    const stage = stageRef.current;
    if (!stage) return;
    event.preventDefault();
    // A middle drag takes focus away from any text field so 1–6 switch brushes
    // again afterwards without requiring a separate click on the canvas.
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
    ) {
      active.blur();
    }
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
    };
    setPanning(true);
    updateHover(null);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is optional: the pan still follows the pointer while inside the stage.
    }
  };

  const onStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    event.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    stage.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
    stage.scrollTop = pan.scrollTop - (event.clientY - pan.startY);
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: capture may already be released.
    }
    updateHover(cellAt(event.clientX, event.clientY, false));
  };

  /** Scroll the stage just enough to keep the keyboard cursor cell visible. */
  const revealKbdCell = useCallback((cell: GridPoint) => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const sr = stage.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    const left = cr.left + cell.x * cellPx;
    const top = cr.top + cell.y * cellPx;
    const margin = 10;
    if (left < sr.left + margin) stage.scrollLeft -= sr.left + margin - left;
    else if (left + cellPx > sr.right - margin) stage.scrollLeft += left + cellPx - (sr.right - margin);
    if (top < sr.top + margin) stage.scrollTop -= sr.top + margin - top;
    else if (top + cellPx > sr.bottom - margin) stage.scrollTop += top + cellPx - (sr.bottom - margin);
  }, [cellPx]);

  const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const delta = move[event.key];
    if (delta) {
      event.preventDefault();
      const next = {
        x: Math.max(0, Math.min(draftRef.current.width - 1, kbdCell.x + delta[0])),
        y: Math.max(0, Math.min(draftRef.current.height - 1, kbdCell.y + delta[1])),
      };
      if (next.x === kbdCell.x && next.y === kbdCell.y) return;
      setKbdCell(next);
      revealKbdCell(next);
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      applyStroke(kbdCell, kbdCell, brush, armyForBrush(brush));
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      applyStroke(kbdCell, kbdCell, 'empty', 0);
    }
  };

  const handleApplySize = () => {
    const w = Number(widthText.trim());
    const h = Number(heightText.trim());
    if (
      widthText.trim() === '' ||
      heightText.trim() === '' ||
      !isValidDimension(w) ||
      !isValidDimension(h)
    ) {
      setSizeMessage(`宽高需为 ${MAP_LIMITS.minDim}–${MAP_LIMITS.maxDim} 的整数`);
      return;
    }
    setSizeMessage(null);
    const current = draftRef.current;
    const resized = resizeDraft(current, w, h);
    if (resized === current) {
      setWidthText(String(current.width));
      setHeightText(String(current.height));
      return;
    }
    if (shouldConfirmResize(current, w, h, dirtySincePublish)) {
      const discarded = countDiscardedCells(current, w, h);
      if (
        !window.confirm(
          `当前草稿有未发布的修改；缩小到 ${resized.width}×${resized.height} 会裁掉 ${discarded} 个非空格。仍要调整吗？`,
        )
      ) {
        setWidthText(String(current.width));
        setHeightText(String(current.height));
        return;
      }
    }
    dragRef.current = null;
    panRef.current = null;
    setPanning(false);
    setHoverCell(null);
    commitDraft(resized);
    markEdited();
    setWidthText(String(resized.width));
    setHeightText(String(resized.height));
    resetView();
  };

  const handleClear = () => {
    if (!clearArmed) {
      setClearArmed(true);
      return;
    }
    setClearArmed(false);
    const current = draftRef.current;
    if (isDraftEmpty(current)) return;
    dragRef.current = null;
    panRef.current = null;
    setPanning(false);
    setHoverCell(null);
    commitDraft(clearDraft(current));
    markEdited();
  };

  const normalizeCityArmyText = () => {
    setCityArmyText(String(parseCityArmyInput(cityArmyText) ?? MAP_LIMITS.defaultCityArmy));
  };

  const normalizeNeutralArmyText = () => {
    setNeutralArmyText(String(parseNeutralArmyInput(neutralArmyText) ?? MAP_LIMITS.defaultNeutralArmy));
  };

  const handlePublish = () => {
    if (publishing) return;
    const result = buildPublishPayload(name, draftRef.current);
    if (!result.ok) {
      setFeedback(null);
      reportError(result.error);
      return;
    }
    if (connection !== 'open') {
      setFeedback(null);
      reportError('尚未连接到服务器');
      return;
    }
    setFeedback(null);
    if (!publishMap(result.payload)) {
      pendingPublishRef.current = null;
      reportError('尚未连接到服务器');
      return;
    }
    pendingPublishRef.current = {
      revision: editRevisionRef.current,
      stats: tileStats(draftRef.current),
    };
    setPublishing(true);
  };

  const handleLoadMap = (map: MapSummary) => {
    if (connection !== 'open') {
      setFeedback({ tone: 'error', text: '尚未连接到服务器' });
      return;
    }
    if (shouldConfirmLeave(draftRef.current, dirtySincePublish)) {
      if (!window.confirm(`当前草稿有未发布的修改，载入《${map.name}》会覆盖它。仍要载入吗？`)) return;
    }
    setLoadingMapId(map.id);
    setFeedback(null);
    requestMap(map.id);
  };

  const handleBack = () => {
    if (
      shouldConfirmLeave(draftRef.current, dirtySincePublish) &&
      !window.confirm('当前草稿有未发布的修改，返回大厅后将丢失。仍要返回大厅吗？')
    ) {
      return;
    }
    onBack();
  };

  const activeBrushInfo = EDITOR_BRUSHES.find((entry) => entry.id === brush);
  const publishClean = lastPublished !== null && !dirtySincePublish;
  const publishLabel = publishing
    ? '发布中…'
    : publishClean
      ? '已发布 ✓'
      : lastPublished
        ? '发布为新地图'
        : '发布地图';

  const countByBrush: Record<EditorBrush, number> = {
    empty: stats.empty,
    mountain: stats.mountain,
    city: stats.city,
    base: stats.base,
    ocean: stats.ocean,
    neutral: stats.neutral,
  };
  const wrapStyle = {
    width: canvasW,
    height: canvasH,
    '--ew-cell': `${cellPx}px`,
  } as CSSProperties;

  return (
    <div className={`editor-workbench editor-grid${panning ? ' is-panning' : ''}`}>
      <div
        className="editor-stage"
        ref={stageRef}
        role="region"
        aria-label="地图画布工作区"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onLostPointerCapture={(event) => {
          if (panRef.current?.pointerId === event.pointerId) {
            panRef.current = null;
            setPanning(false);
          }
        }}
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
      >
        <div className="editor-canvas-wrap" style={wrapStyle}>
          <div className="ew-world-frame" aria-hidden="true" />
          <canvas
            ref={canvasRef}
            className={`editor-canvas${panning ? ' is-panning' : ''}`}
            style={{ width: canvasW, height: canvasH }}
            tabIndex={0}
            role="application"
            aria-describedby="editor-keyboard-hint"
            aria-label={`地图画布，${draft.width}×${draft.height} 格`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={handleCanvasKeyDown}
            onFocus={() => setKbdFocused(true)}
            onBlur={() => {
              setKbdFocused(false);
              dragRef.current = null;
            }}
            onLostPointerCapture={(event) => {
              if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
            }}
            onPointerLeave={() => {
              if (!dragRef.current && !panRef.current) updateHover(null);
            }}
            onContextMenu={(event) => event.preventDefault()}
          />
          {hoverCell && !panning && (
            <div
              className="editor-hover"
              aria-hidden="true"
              style={{
                left: hoverCell.x * cellPx,
                top: hoverCell.y * cellPx,
                width: cellPx,
                height: cellPx,
              }}
            />
          )}
          {kbdFocused && (
            <div
              className="editor-kbd-cursor"
              aria-hidden="true"
              style={{
                left: kbdCell.x * cellPx,
                top: kbdCell.y * cellPx,
                width: cellPx,
                height: cellPx,
              }}
            />
          )}
        </div>
      </div>

      <header className="ew-island ew-topbar-left" aria-label="编辑器与地图名称">
        <button
          type="button"
          className="ew-btn ew-back"
          onClick={handleBack}
          title="返回大厅（有未发布修改会先确认）"
        >
          <Icon name="back" size={15} />
          大厅
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <h1 className="ew-kicker">地图编辑器</h1>
        <label className="ew-name-field">
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              markEdited();
            }}
            maxLength={MAP_LIMITS.maxName}
            placeholder="给地图起个名字"
            aria-label="地图名称"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </header>

      <div className="ew-island ew-topbar-right" role="group" aria-label="地图尺寸与发布">
        <div className="ew-dim-field">
          <span className="ew-dim-label">尺寸</span>
          <input
            className="ew-num"
            type="number"
            min={MAP_LIMITS.minDim}
            max={MAP_LIMITS.maxDim}
            step={1}
            inputMode="numeric"
            value={widthText}
            onChange={(event) => {
              setWidthText(event.target.value);
              setSizeMessage(null);
            }}
            aria-label="地图宽度"
            title={`地图宽度 ${MAP_LIMITS.minDim}–${MAP_LIMITS.maxDim}`}
          />
          <span className="ew-times" aria-hidden="true">
            ×
          </span>
          <input
            className="ew-num"
            type="number"
            min={MAP_LIMITS.minDim}
            max={MAP_LIMITS.maxDim}
            step={1}
            inputMode="numeric"
            value={heightText}
            onChange={(event) => {
              setHeightText(event.target.value);
              setSizeMessage(null);
            }}
            aria-label="地图高度"
            title={`地图高度 ${MAP_LIMITS.minDim}–${MAP_LIMITS.maxDim}`}
          />
        </div>
        <button type="button" className="ew-btn ew-apply" onClick={handleApplySize}>
          应用
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <button
          type="button"
          className={`ew-publish editor-publish ${publishClean ? 'published' : ''}`}
          onClick={handlePublish}
          disabled={connection !== 'open' || publishing || publishClean}
          title={
            connection !== 'open'
              ? '连接服务器后才能发布'
              : publishing
                ? '正在发布…'
                : publishClean
                  ? '当前内容已发布；修改后可再次发布'
                  : lastPublished
                    ? '另存为新地图；同名会被拒绝，可改名后重试'
                    : '发布到已发布地图'
          }
        >
          {publishLabel}
        </button>
      </div>

      <aside className="ew-island ew-palette" aria-label="画笔与规则">
        <div className="ew-palette-head">
          <span className="ew-kicker">画笔</span>
          <span className="ew-palette-tip">按 1–6 切换</span>
        </div>
        <div className="ew-brush-group" role="group" aria-label="画笔">
          {EDITOR_BRUSHES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`ew-brush ${brush === entry.id ? 'active' : ''}`}
              aria-pressed={brush === entry.id}
              aria-keyshortcuts={entry.key}
              title={`${entry.key} · ${entry.hint}`}
              onClick={() => setBrush(entry.id)}
            >
              <kbd className="ew-keycap" aria-hidden="true">
                {entry.key}
              </kbd>
              <span
                className="ew-swatch"
                data-brush={entry.id}
                style={{ backgroundColor: TILE_COLORS[entry.tile] }}
                aria-hidden="true"
              >
                {entry.id === 'base' && <Icon name="crown" size={14} />}
              </span>
              <span className="ew-brush-name">{entry.label}</span>
              <span className="ew-brush-count">
                {countByBrush[entry.id]}
                <small>格</small>
              </span>
            </button>
          ))}
        </div>
        {brush === 'city' && (
          <label className="ew-army-field">
            <span>初始兵力</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              value={cityArmyText}
              onChange={(event) => setCityArmyText(event.target.value)}
              onBlur={normalizeCityArmyText}
              className={cityArmyError ? 'invalid' : ''}
              aria-label="城的初始兵力"
              aria-invalid={cityArmyError ? true : undefined}
              aria-describedby="editor-army-hint"
              title={`-9999 到 9999，可为负，不能为 0；默认 ${MAP_LIMITS.defaultCityArmy}`}
            />
            <small
              id="editor-army-hint"
              className={cityArmyError ? 'invalid' : ''}
              role={cityArmyError ? 'alert' : undefined}
            >
              {cityArmyError ?? `-9999 到 9999，可为负，不能为 0 · 默认 ${MAP_LIMITS.defaultCityArmy}`}
            </small>
          </label>
        )}
        {brush === 'neutral' && (
          <label className="ew-army-field">
            <span>中立兵力</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              value={neutralArmyText}
              onChange={(event) => setNeutralArmyText(event.target.value)}
              onBlur={normalizeNeutralArmyText}
              className={neutralArmyError ? 'invalid' : ''}
              aria-label="中立兵力"
              aria-invalid={neutralArmyError ? true : undefined}
              aria-describedby="editor-army-hint"
              title={`-9999 到 9999，可为负或 0；默认 ${MAP_LIMITS.defaultNeutralArmy}`}
            />
            <small
              id="editor-army-hint"
              className={neutralArmyError ? 'invalid' : ''}
              role={neutralArmyError ? 'alert' : undefined}
            >
              {neutralArmyError ?? `-9999 到 9999，可为负或 0 · 默认 ${MAP_LIMITS.defaultNeutralArmy}`}
            </small>
          </label>
        )}
        <p className="editor-brush-rule ew-brush-rule" aria-live="polite">
          <strong>{activeBrushInfo?.label}</strong>
          <span>{activeBrushInfo?.hint}</span>
        </p>
      </aside>

      <div className="ew-feedback-stack" aria-label="编辑反馈">
        {error && (
          <div className="toast error-toast ew-global-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={clearError} aria-label="关闭错误提示">
              ×
            </button>
          </div>
        )}
        {sizeMessage && (
          <div className="editor-inline-error" role="alert">
            {sizeMessage}
          </div>
        )}
        {lastPublished && !dirtySincePublish && (
          <div className="editor-feedback success" role="status">
            <Icon name="check" size={15} />
            <span>
              已发布《{lastPublished.name}》 · {lastPublished.width}×{lastPublished.height} · 城{' '}
              {lastPublished.stats.city} · 王城 {lastPublished.stats.base} · 山 {lastPublished.stats.mountain} · 海洋{' '}
              {lastPublished.stats.ocean} · 中立 {lastPublished.stats.neutral} · 空地 {lastPublished.stats.empty}
            </span>
          </div>
        )}
        {lastPublished && dirtySincePublish && (
          <div className="editor-feedback pending" role="status">
            <span>有未发布修改 · 重新发布会另存为新地图（同名会被拒绝，可改名）</span>
          </div>
        )}
        {feedback && (
          <div
            className={`editor-feedback ${feedback.tone}`}
            role={feedback.tone === 'error' ? 'alert' : 'status'}
          >
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      <button
        ref={drawerToggleRef}
        type="button"
        className="ew-drawer-toggle"
        aria-expanded={drawerOpen}
        aria-controls="editor-map-drawer"
        onClick={() => {
          setHelpOpen(false);
          setDrawerOpen((open) => !open);
        }}
        title="已发布地图"
      >
        <Icon name="map" size={16} />
        <span className="ew-drawer-toggle-label">已发布地图</span>
        <span className="ew-badge" aria-label={`${sortedMaps.length} 张已发布地图`}>
          {sortedMaps.length}
        </span>
      </button>

      <div className="ew-bottom-dock">
        {helpOpen && (
          <div className="ew-help-scrim" aria-hidden="true" onClick={() => setHelpOpen(false)} />
        )}
        <div className="ew-bottom-bar" role="group" aria-label="画布工具">
          <div className="ew-zoom" role="group" aria-label="画布缩放">
            <button
              type="button"
              className="ew-zoom-btn"
              aria-label="缩小画布"
              title="缩小（最低 25%）"
              onClick={() => zoomByStep(-1)}
              disabled={zoom <= EDITOR_ZOOM.min + 1e-4}
            >
              −
            </button>
            <span className="ew-zoom-value">{zoomPercent}%</span>
            <button
              type="button"
              className="ew-zoom-btn"
              aria-label="放大画布"
              title="放大（最高 800%）"
              onClick={() => zoomByStep(1)}
              disabled={zoom >= EDITOR_ZOOM.max - 1e-4}
            >
              ＋
            </button>
          </div>
          <button
            type="button"
            className="ew-btn ew-fit"
            onClick={resetView}
            title="适应窗口：回到 100% 并滚回起点"
          >
            适应窗口
          </button>
          <span className="ew-vrule" aria-hidden="true" />
          <span className="ew-mode-note" aria-live="polite">
            {panning ? '平移画布中…' : '左键绘制 · 右键擦除 · 中键平移 · 滚轮缩放'}
          </span>
          <span className="ew-vrule" aria-hidden="true" />
          <button
            type="button"
            className={`ew-btn ew-clear editor-clear ${clearArmed ? 'armed' : ''}`}
            onClick={handleClear}
          >
            <Icon name="trash" size={14} />
            {clearArmed ? '再点一次清空' : '清空'}
          </button>
          <button
            type="button"
            className="ew-btn ew-help-toggle"
            aria-expanded={helpOpen}
            aria-controls="editor-keyboard-hint"
            onClick={() => {
              setDrawerOpen(false);
              setHelpOpen((open) => !open);
            }}
            title="操作说明（Esc 关闭）"
          >
            <Icon name="help" size={15} />
            操作说明
          </button>
          <div
            className={`ew-help-popover editor-hint ${helpOpen ? 'is-open' : 'is-sr'}`}
            id="editor-keyboard-hint"
          >
            <div className="ew-help-head">
              <strong>操作说明</strong>
              <span>Esc 关闭</span>
            </div>
            <dl className="ew-help-list">
              <div>
                <dt>鼠标</dt>
                <dd>左键落笔，拖动连续绘制（使用当前画笔与初始兵力）；右键擦除；悬停会标出落笔格。</dd>
              </div>
              <div>
                <dt>数字键</dt>
                <dd>
                  按 1–6 切换画笔：1 空地、2 山、3 城、4 王城、5 海洋、6 中立兵力。在名称、尺寸或兵力输入框里打数字不会触发。
                </dd>
              </div>
              <div>
                <dt>缩放</dt>
                <dd>
                  在画布或舞台上滚动滚轮，以鼠标位置为锚点缩放（25%–800%，100% 即适应窗口）；底部 −/＋ 也可缩放，「适应窗口」回到 100%。
                </dd>
              </div>
              <div>
                <dt>平移</dt>
                <dd>
                  按住鼠标中键在画布或舞台上拖动即可平移视野（拖动中光标变为抓取，且不会落笔）；放大后也可用滚动条查看各处。
                </dd>
              </div>
              <div>
                <dt>键盘</dt>
                <dd>
                  聚焦画布后方向键移动笔位（视野会跟随），空格/Enter 用当前画笔落笔，退格/Delete 擦除。
                </dd>
              </div>
              <div>
                <dt>兵力</dt>
                <dd>
                  城与中立兵力都支持 -9999 到 9999 的负数：城兵不能为 0；中立兵力 0 表示无守军。中立守军不自然增长、不产兵或收入、无泛光，被攻占后变普通空地。
                </dd>
              </div>
              <div>
                <dt>尺寸</dt>
                <dd>
                  宽高各 4–128 格，应用尺寸保留左上重叠区域并回到 100%；有未发布修改且缩小会裁掉非空格时会先确认。
                </dd>
              </div>
              <div>
                <dt>草稿与发布</dt>
                <dd>
                  有未发布修改时返回大厅、载入其他地图或关闭页面会先确认。同名发布会另存为新地图且会被服务端拒绝，需改名；发布成功后继续编辑，再次发布也不会覆盖原图。
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      {drawerOpen && (
        <>
          <div
            className="ew-drawer-scrim"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            id="editor-map-drawer"
            className="ew-drawer"
            role="dialog"
            aria-label="已发布地图"
          >
            <div className="ew-drawer-head">
              <div>
                <span className="ew-kicker">地图库</span>
                <h2 className="ew-drawer-title">
                  已发布地图
                  <span className="ew-badge">{sortedMaps.length}</span>
                </h2>
              </div>
              <div className="ew-drawer-actions">
                <button
                  type="button"
                  className="ew-icon-btn"
                  onClick={requestMaps}
                  disabled={connection !== 'open'}
                  title="刷新地图列表"
                  aria-label="刷新地图列表"
                >
                  <Icon name="refresh" size={17} />
                </button>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  className="ew-icon-btn"
                  onClick={() => setDrawerOpen(false)}
                  title="关闭已发布地图"
                  aria-label="关闭已发布地图"
                >
                  <Icon name="close" size={17} />
                </button>
              </div>
            </div>
            <p className="ew-drawer-sub">
              可载入参考或继续修改后发布；载入会复制一份并默认改名，不覆盖原图。
            </p>
            {sortedMaps.length === 0 ? (
              <div className="editor-empty">
                <strong>还没有发布地图</strong>
                <span>画好并发布后，会出现在这里，也可以被房主选进房间。</span>
              </div>
            ) : (
              <ul className="editor-map-list">
                {sortedMaps.map((map) => (
                  <li key={map.id} className="editor-map-row">
                    <div className="editor-map-info">
                      <strong>{map.name}</strong>
                      <small>
                        {map.width}×{map.height}
                        {map.updatedAt ? ` · ${formatUpdatedAt(map.updatedAt)}` : ''}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="ew-btn"
                      onClick={() => handleLoadMap(map)}
                      disabled={connection !== 'open' || loadingMapId !== null}
                      title={`载入《${map.name}》到画布（另存为副本，不覆盖原图）`}
                    >
                      {loadingMapId === map.id ? '载入中' : '载入'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </>
      )}
    </div>
  );
}

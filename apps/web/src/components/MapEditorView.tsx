import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { MapSummary } from '@generals/protocol';
import {
  MAP_LIMITS,
  brushForKey,
  buildPublishPayload,
  canvasBackingScale,
  clearDraft,
  countDiscardedCells,
  draftFromDetail,
  floodFill,
  isDraftEmpty,
  isValidDimension,
  makeCopyName,
  paintCell,
  paintLine,
  parseCityArmyInput,
  parseNeutralArmyInput,
  resizeDraft,
  shouldConfirmLeave,
  shouldConfirmResize,
  tileStats,
  type EditorBrush,
  type GridPoint,
  type MapDraft,
  type MapTileStats,
} from '../editor/mapEditor.js';
import { drawDraftCanvas } from '../editor/mapEditorRenderer.js';
import { exportMapDocument } from '../editor/mapTransfer.js';
import {
  cloneEditorSnapshot,
  createEditorSnapshot,
  editorSnapshotsEqual,
  useEditorHistory,
  type EditorSnapshot,
  type MapEditorInitial,
} from '../editor/useEditorHistory.js';
import { useEditorViewport } from '../editor/useEditorViewport.js';
import { MapEditorTopBar } from '../editor/MapEditorTopBar.js';
import { MapEditorPalette } from '../editor/MapEditorPalette.js';
import { MapEditorDock } from '../editor/MapEditorDock.js';
import { MapEditorDrawer } from '../editor/MapEditorDrawer.js';
import { MapImportDialog } from '../editor/MapEditorOverlays.js';
import '../editor/editor.css';
import { useAppStore } from '../store.js';
import { Icon } from './Icon.js';

interface MapEditorViewProps {
  onBack: () => void;
  initial?: MapEditorInitial | null;
}

interface DragState {
  pointerId: number;
  brush: EditorBrush;
  army: number;
  baseColor: number;
  last: GridPoint;
  before: EditorSnapshot;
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

interface PendingPublish {
  snapshot: EditorSnapshot;
  stats: MapTileStats;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Desktop map workbench controller. Durable editing rules live in the
 * `editor/` pure modules; this view wires the canvas, history, viewport,
 * transfer dialogs, floating islands, and store actions together.
 */
export function MapEditorView({ onBack, initial }: MapEditorViewProps) {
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

  const history = useEditorHistory(initial);
  const {
    draft,
    name,
    snapshotRef,
    dirty,
    isDirty,
    canUndo,
    canRedo,
    commitDraft,
    commitSnapshot,
    replaceName,
    previewDraft,
    finishPreview,
    undo,
    redo,
    markClean,
    reset,
  } = history;

  const [brush, setBrush] = useState<EditorBrush>('empty');
  const [fillMode, setFillMode] = useState(false);
  const [cityArmyText, setCityArmyText] = useState(String(MAP_LIMITS.defaultCityArmy));
  const [neutralArmyText, setNeutralArmyText] = useState(String(MAP_LIMITS.defaultNeutralArmy));
  const [baseColor, setBaseColor] = useState(0);
  const [widthText, setWidthText] = useState(String(draft.width));
  const [heightText, setHeightText] = useState(String(draft.height));
  const [sizeMessage, setSizeMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const [loadingMapId, setLoadingMapId] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<GridPoint | null>(null);
  const [lastPublished, setLastPublished] = useState<PublishedSnapshot | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [kbdCell, setKbdCell] = useState<GridPoint>({ x: 0, y: 0 });
  const [kbdFocused, setKbdFocused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const dragRef = useRef<DragState | null>(null);
  const pendingPublishRef = useRef<PendingPublish | null>(null);
  const appliedInitialRef = useRef<EditorSnapshot>(createEditorSnapshot(initial));

  const isDrawing = useCallback(() => dragRef.current !== null, []);
  const viewport = useEditorViewport({
    draftWidth: draft.width,
    draftHeight: draft.height,
    isDrawing,
  });
  const {
    stageRef,
    canvasRef,
    zoom,
    zoomPercent,
    panning,
    panningRef,
    cellPx,
    canvasW,
    canvasH,
    resetView,
    zoomByStep,
    cellAt,
    revealCell,
    startPan,
    movePan,
    endPan,
    cancelPan,
  } = viewport;

  const sortedMaps = useMemo(() => [...maps].sort((a, b) => b.updatedAt - a.updatedAt), [maps]);
  const stats = useMemo(() => tileStats(draft), [draft]);

  const updateHover = useCallback((cell: GridPoint | null) => {
    setHoverCell((prev) => {
      if (prev === cell) return prev;
      if (prev && cell && prev.x === cell.x && prev.y === cell.y) return prev;
      return cell;
    });
  }, []);

  const armyForBrush = useCallback(
    (activeBrush: EditorBrush): number => {
      if (activeBrush === 'city') {
        return parseCityArmyInput(cityArmyText) ?? MAP_LIMITS.defaultCityArmy;
      }
      if (activeBrush === 'neutral') {
        return parseNeutralArmyInput(neutralArmyText) ?? MAP_LIMITS.defaultNeutralArmy;
      }
      return 0;
    },
    [cityArmyText, neutralArmyText],
  );

  const baseColorForBrush = useCallback(
    (activeBrush: EditorBrush): number => (activeBrush === 'base' ? baseColor : 0),
    [baseColor],
  );

  const finishDrag = useCallback(
    (pointerId?: number): boolean => {
      const drag = dragRef.current;
      if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return false;
      dragRef.current = null;
      finishPreview(drag.before);
      return true;
    },
    [finishPreview],
  );

  const previewStroke = useCallback(
    (from: GridPoint, to: GridPoint, strokeBrush: EditorBrush, army: number, strokeBaseColor: number) => {
      const current = snapshotRef.current.draft;
      const next = paintLine(current, from, to, strokeBrush, army, strokeBaseColor);
      if (next !== current) previewDraft(next);
    },
    [previewDraft, snapshotRef],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.button !== 2) return;
    if (panningRef.current) return;
    const cell = cellAt(event.clientX, event.clientY, false);
    if (!cell) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    updateHover(cell);

    if (event.button === 2) {
      commitDraft(paintCell(snapshotRef.current.draft, cell.x, cell.y, 'empty', 0));
      return;
    }

    const activeBrush = brush;
    const army = armyForBrush(activeBrush);
    const activeBaseColor = baseColorForBrush(activeBrush);
    if (fillMode) {
      commitDraft(floodFill(snapshotRef.current.draft, cell.x, cell.y, activeBrush, army, activeBaseColor));
      return;
    }

    const before = snapshotRef.current;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events (tests) may not support capture; drawing still works.
    }
    dragRef.current = {
      pointerId: event.pointerId,
      brush: activeBrush,
      army,
      baseColor: activeBaseColor,
      last: cell,
      before,
    };
    previewStroke(cell, cell, activeBrush, army, activeBaseColor);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panningRef.current) return;
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const cell = cellAt(event.clientX, event.clientY, true);
      if (!cell) return;
      if (cell.x !== drag.last.x || cell.y !== drag.last.y) {
        previewStroke(drag.last, cell, drag.brush, drag.army, drag.baseColor);
        drag.last = cell;
      }
      updateHover(cell);
      return;
    }
    updateHover(cellAt(event.clientX, event.clientY, false));
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!finishDrag(event.pointerId)) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: capture may already be released.
    }
    updateHover(cellAt(event.clientX, event.clientY, false));
  };

  const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (startPan(event)) updateHover(null);
  };

  const onStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    movePan(event);
  };

  const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (endPan(event)) updateHover(cellAt(event.clientX, event.clientY, false));
  };

  const onStagePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (endPan(event)) updateHover(null);
  };

  const onStageLostPointerCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (cancelPan(event.pointerId)) updateHover(null);
  };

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
        x: Math.max(0, Math.min(snapshotRef.current.draft.width - 1, kbdCell.x + delta[0])),
        y: Math.max(0, Math.min(snapshotRef.current.draft.height - 1, kbdCell.y + delta[1])),
      };
      if (next.x === kbdCell.x && next.y === kbdCell.y) return;
      setKbdCell(next);
      revealCell(next);
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      const current = snapshotRef.current.draft;
      const army = armyForBrush(brush);
      const activeBaseColor = baseColorForBrush(brush);
      const next = fillMode
        ? floodFill(current, kbdCell.x, kbdCell.y, brush, army, activeBaseColor)
        : paintCell(current, kbdCell.x, kbdCell.y, brush, army, activeBaseColor);
      commitDraft(next);
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      commitDraft(paintCell(snapshotRef.current.draft, kbdCell.x, kbdCell.y, 'empty', 0, 0));
    }
  };

  // Keep dimension inputs in sync with resize, load, import, undo and redo.
  useEffect(() => {
    setWidthText(String(draft.width));
    setHeightText(String(draft.height));
    setSizeMessage(null);
  }, [draft.width, draft.height]);

  // A caller-provided initial document resets the editor and clears history.
  // Ignore fresh object identities carrying the same initial content so an
  // inline prop cannot wipe user edits on an unrelated parent render.
  useEffect(() => {
    const nextInitial = createEditorSnapshot(initial);
    if (editorSnapshotsEqual(nextInitial, appliedInitialRef.current)) return;
    appliedInitialRef.current = nextInitial;
    finishDrag();
    reset(initial);
    setBrush('empty');
    setFillMode(false);
    setBaseColor(0);
    setClearArmed(false);
    setLastPublished(null);
    setFeedback(null);
    setKbdCell({ x: 0, y: 0 });
    resetView();
  }, [initial, reset, finishDrag, resetView]);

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
  // actually published. Dirty state is then derived by comparing the current
  // history snapshot with this published baseline.
  useEffect(() => {
    if (!publishedMap) return;
    setPublishing(false);
    const pending = pendingPublishRef.current;
    pendingPublishRef.current = null;
    if (!pending) {
      clearPublishedMap();
      return;
    }
    markClean(pending.snapshot);
    setLastPublished({
      name: publishedMap.name,
      width: publishedMap.width,
      height: publishedMap.height,
      stats: pending.stats,
    });
    setFeedback(null);
    clearPublishedMap();
  }, [publishedMap, clearPublishedMap, markClean]);

  // Consume a requested published map into the canvas as one history step.
  useEffect(() => {
    if (!mapDetail) return;
    if (!loadingMapId || mapDetail.id !== loadingMapId) {
      clearMapDetail();
      return;
    }
    const loaded = draftFromDetail(mapDetail);
    if (loaded) {
      finishDrag();
      commitSnapshot({ name: makeCopyName(mapDetail.name), draft: loaded }, { clean: true });
      setWidthText(String(loaded.width));
      setHeightText(String(loaded.height));
      setSizeMessage(null);
      setBaseColor(0);
      setClearArmed(false);
      setLastPublished(null);
      setKbdCell({ x: 0, y: 0 });
      resetView();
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
  }, [mapDetail, loadingMapId, commitSnapshot, finishDrag, resetView, clearMapDetail]);

  useEffect(() => {
    if (!error) return;
    setLoadingMapId(null);
    setPublishing(false);
    pendingPublishRef.current = null;
    setDrawerOpen(false);
  }, [error]);

  useEffect(() => {
    if (!clearArmed) return;
    const timer = window.setTimeout(() => setClearArmed(false), 3200);
    return () => window.clearTimeout(timer);
  }, [clearArmed]);

  // Escape closes transient surfaces. The fill shortcut also exits bucket mode.
  useEffect(() => {
    if (!helpOpen && !drawerOpen && !importOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (importOpen) setImportOpen(false);
      else if (drawerOpen) setDrawerOpen(false);
      else setHelpOpen(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [helpOpen, drawerOpen, importOpen]);

  // Global shortcuts: history, bucket, and 1–6 brushes. Editable fields keep
  // native text undo and digit input.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        if (fillMode) setFillMode(false);
        return;
      }
      if (helpOpen || drawerOpen || importOpen) return;
      if (isEditableTarget(event.target)) return;

      if (event.ctrlKey || event.metaKey) {
        if (event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          if (dragRef.current) return;
          if (event.shiftKey) redo();
          else undo();
          return;
        }
        if (key === 'y' && !event.shiftKey) {
          event.preventDefault();
          if (dragRef.current) return;
          redo();
        }
        return;
      }
      if (event.altKey) return;

      const nextBrush = brushForKey(event.key);
      if (nextBrush) {
        event.preventDefault();
        setBrush(nextBrush);
        setFillMode(false);
        return;
      }
      if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setFillMode((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fillMode, helpOpen, drawerOpen, importOpen, undo, redo]);

  // Keep the keyboard cursor inside the draft after a resize/load/import/undo.
  useEffect(() => {
    setKbdCell((prev) =>
      prev.x < draft.width && prev.y < draft.height
        ? prev
        : { x: Math.min(prev.x, draft.width - 1), y: Math.min(prev.y, draft.height - 1) },
    );
  }, [draft.width, draft.height]);

  // Losing unpublished work to a tab close/refresh should warn too.
  const hasUnsavedDraft = dirty && !isDraftEmpty(draft);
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
  }, [draft, cellPx, canvasW, canvasH, canvasRef]);

  const handleApplySize = () => {
    finishDrag();
    const w = Number(widthText.trim());
    const h = Number(heightText.trim());
    if (
      widthText.trim() === '' ||
      heightText.trim() === '' ||
      !isValidDimension(w) ||
      !isValidDimension(h)
    ) {
      setSizeMessage(`宽高需为 ${MAP_LIMITS.minDim} 到 ${MAP_LIMITS.maxDim} 的整数`);
      return;
    }
    setSizeMessage(null);
    const current = snapshotRef.current.draft;
    const resized = resizeDraft(current, w, h);
    if (resized === current) {
      setWidthText(String(current.width));
      setHeightText(String(current.height));
      return;
    }
    if (shouldConfirmResize(current, w, h, isDirty())) {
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
    setHoverCell(null);
    commitDraft(resized);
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
    finishDrag();
    const current = snapshotRef.current.draft;
    if (isDraftEmpty(current)) return;
    setHoverCell(null);
    commitDraft(clearDraft(current));
  };

  const normalizeCityArmyText = () => {
    setCityArmyText(String(parseCityArmyInput(cityArmyText) ?? MAP_LIMITS.defaultCityArmy));
  };

  const normalizeNeutralArmyText = () => {
    setNeutralArmyText(String(parseNeutralArmyInput(neutralArmyText) ?? MAP_LIMITS.defaultNeutralArmy));
  };

  const handlePublish = () => {
    if (publishing) return;
    finishDrag();
    const current = snapshotRef.current;
    const result = buildPublishPayload(current.name, current.draft);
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
      snapshot: cloneEditorSnapshot(current),
      stats: tileStats(current.draft),
    };
    setPublishing(true);
  };

  const handleLoadMap = (map: MapSummary) => {
    if (connection !== 'open') {
      setFeedback({ tone: 'error', text: '尚未连接到服务器' });
      return;
    }
    if (shouldConfirmLeave(snapshotRef.current.draft, isDirty())) {
      if (!window.confirm(`当前草稿有未发布的修改，载入《${map.name}》会覆盖它。仍要载入吗？`)) return;
    }
    setLoadingMapId(map.id);
    setFeedback(null);
    requestMap(map.id);
  };

  const handleBack = () => {
    finishDrag();
    if (
      shouldConfirmLeave(snapshotRef.current.draft, isDirty()) &&
      !window.confirm('当前草稿有未发布的修改，返回地图库后将丢失。仍要返回地图库吗？')
    ) {
      return;
    }
    onBack();
  };

  const handleExport = () => {
    finishDrag();
    const current = snapshotRef.current;
    const json = exportMapDocument(current.name, current.draft);
    const base = (current.name.trim() || '未命名地图').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
    const fileName = `${base}.generals-map.json`;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setFeedback({ tone: 'info', text: `已导出 ${fileName}` });
  };

  const handleOpenImport = () => {
    finishDrag();
    setHelpOpen(false);
    setDrawerOpen(false);
    setImportOpen(true);
  };

  const handleImportParsed = (parsed: { name: string; draft: MapDraft }): string | null => {
    const current = snapshotRef.current;
    if (shouldConfirmLeave(current.draft, isDirty())) {
      const displayName = parsed.name.trim() || '未命名地图';
      if (!window.confirm(`当前草稿有未发布的修改，导入《${displayName}》会覆盖它。仍要导入吗？`)) {
        return null;
      }
    }
    finishDrag();
    commitSnapshot({ name: parsed.name, draft: parsed.draft }, { clean: true });
    setWidthText(String(parsed.draft.width));
    setHeightText(String(parsed.draft.height));
    setSizeMessage(null);
    setBaseColor(0);
    setClearArmed(false);
    setLastPublished(null);
    setKbdCell({ x: 0, y: 0 });
    resetView();
    setImportOpen(false);
    setFeedback({
      tone: 'info',
      text: `已导入《${parsed.name.trim() || '未命名地图'}》 · ${parsed.draft.width}×${parsed.draft.height}，可继续修改或撤销`,
    });
    return null;
  };

  const handleSelectBrush = (next: EditorBrush) => {
    setBrush(next);
    setFillMode(false);
  };

  const publishClean = lastPublished !== null && !dirty;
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
    <div
      className={`editor-workbench editor-grid${panning ? ' is-panning' : ''}${fillMode ? ' is-fill-mode' : ''}`}
    >
      <div
        className="editor-stage"
        ref={stageRef}
        role="region"
        aria-label="地图画布工作区"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerCancel}
        onLostPointerCapture={onStageLostPointerCapture}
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
            className={`editor-canvas${panning ? ' is-panning' : ''}${fillMode ? ' is-fill' : ''}`}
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
              finishDrag();
            }}
            onLostPointerCapture={(event) => {
              finishDrag(event.pointerId);
            }}
            onPointerLeave={() => {
              if (!dragRef.current && !panningRef.current) updateHover(null);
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

      <MapEditorTopBar
        name={name}
        onNameChange={replaceName}
        widthText={widthText}
        heightText={heightText}
        onWidthTextChange={(value) => {
          setWidthText(value);
          setSizeMessage(null);
        }}
        onHeightTextChange={(value) => {
          setHeightText(value);
          setSizeMessage(null);
        }}
        onApplySize={handleApplySize}
        connectionOpen={connection === 'open'}
        publishing={publishing}
        publishClean={publishClean}
        hasLastPublished={lastPublished !== null}
        publishLabel={publishLabel}
        onPublish={handlePublish}
        onImport={handleOpenImport}
        onExport={handleExport}
        onBack={handleBack}
      />

      <MapEditorPalette
        brush={brush}
        fillMode={fillMode}
        onBrushSelect={handleSelectBrush}
        onToggleFill={() => setFillMode((open) => !open)}
        countByBrush={countByBrush}
        cityArmyText={cityArmyText}
        cityArmyTextChange={setCityArmyText}
        normalizeCityArmyText={normalizeCityArmyText}
        neutralArmyText={neutralArmyText}
        neutralArmyTextChange={setNeutralArmyText}
        normalizeNeutralArmyText={normalizeNeutralArmyText}
        baseColor={baseColor}
        onBaseColorSelect={setBaseColor}
      />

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
        {lastPublished && !dirty && (
          <div className="editor-feedback success" role="status">
            <Icon name="check" size={15} />
            <span>
              已发布《{lastPublished.name}》 · {lastPublished.width}×{lastPublished.height} · 城{' '}
              {lastPublished.stats.city} · 王城 {lastPublished.stats.base} · 山 {lastPublished.stats.mountain} · 海洋{' '}
              {lastPublished.stats.ocean} · 中立 {lastPublished.stats.neutral} · 空地 {lastPublished.stats.empty}
            </span>
          </div>
        )}
        {lastPublished && dirty && (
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

      <MapEditorDock
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => {
          finishDrag();
          undo();
        }}
        onRedo={() => {
          finishDrag();
          redo();
        }}
        zoom={zoom}
        zoomPercent={zoomPercent}
        onZoomOut={() => zoomByStep(-1)}
        onZoomIn={() => zoomByStep(1)}
        onResetView={resetView}
        panning={panning}
        fillMode={fillMode}
        clearArmed={clearArmed}
        onClear={handleClear}
        helpOpen={helpOpen}
        onToggleHelp={() => {
          setDrawerOpen(false);
          setHelpOpen((open) => !open);
        }}
        onCloseHelp={() => setHelpOpen(false)}
      />

      {drawerOpen && (
        <MapEditorDrawer
          maps={sortedMaps}
          connectionOpen={connection === 'open'}
          loadingMapId={loadingMapId}
          onRefresh={requestMaps}
          onClose={() => setDrawerOpen(false)}
          onLoadMap={handleLoadMap}
        />
      )}

      {importOpen && (
        <MapImportDialog onClose={() => setImportOpen(false)} onImport={handleImportParsed} />
      )}

    </div>
  );
}

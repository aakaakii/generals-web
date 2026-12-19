import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapSummary } from '@generals/protocol';
import {
  MAP_LIMITS,
  buildPublishPayload,
  clearDraft,
  countDiscardedCells,
  draftFromDetail,
  isDraftEmpty,
  isValidDimension,
  makeCopyName,
  resizeDraft,
  shouldConfirmLeave,
  shouldConfirmResize,
  tileStats,
  type EditorBrush,
  type MapDraft,
  type MapTileStats,
} from './mapEditor.js';
import { exportMapDocument } from './mapTransfer.js';
import {
  cloneEditorSnapshot,
  createEditorSnapshot,
  editorSnapshotsEqual,
  type EditorSnapshot,
  type MapEditorInitial,
  type useEditorHistory,
} from './useEditorHistory.js';
import type { EditorInteractions } from './useEditorInteractions.js';
import { useAppStore } from '../store.js';

type EditorHistoryController = ReturnType<typeof useEditorHistory>;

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

interface ParsedMapDocument {
  name: string;
  draft: MapDraft;
}

interface UseEditorDocumentActionsOptions {
  initial?: MapEditorInitial | null;
  history: EditorHistoryController;
  interactions: EditorInteractions;
  onBack: () => void;
}

export function useEditorDocumentActions({
  initial,
  history,
  interactions,
  onBack,
}: UseEditorDocumentActionsOptions) {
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

  const {
    draft,
    snapshotRef,
    dirty,
    isDirty,
    commitDraft,
    commitSnapshot,
    markClean,
    reset,
    undo,
    redo,
  } = history;
  const {
    finishDrag,
    clearHover,
    resetView,
    zoom,
    zoomPercent,
    zoomByStep,
    resetInteractionsForInitial,
    resetInteractionsForDocument,
    helpOpen,
    drawerOpen,
    importOpen,
    setHelpOpen,
    setDrawerOpen,
    setImportOpen,
  } = interactions;

  const [widthText, setWidthText] = useState(String(draft.width));
  const [heightText, setHeightText] = useState(String(draft.height));
  const [sizeMessage, setSizeMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const [loadingMapId, setLoadingMapId] = useState<string | null>(null);
  const [lastPublished, setLastPublished] = useState<PublishedSnapshot | null>(null);
  const [publishing, setPublishing] = useState(false);

  const pendingPublishRef = useRef<PendingPublish | null>(null);
  const appliedInitialRef = useRef<EditorSnapshot>(createEditorSnapshot(initial));

  const sortedMaps = useMemo(() => [...maps].sort((a, b) => b.updatedAt - a.updatedAt), [maps]);
  const stats = useMemo(() => tileStats(draft), [draft]);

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
    resetInteractionsForInitial();
    setClearArmed(false);
    setLastPublished(null);
    setFeedback(null);
    resetView();
  }, [initial, reset, finishDrag, resetView, resetInteractionsForInitial]);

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
      resetInteractionsForDocument();
      setClearArmed(false);
      setLastPublished(null);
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
  }, [
    mapDetail,
    loadingMapId,
    commitSnapshot,
    finishDrag,
    resetView,
    resetInteractionsForDocument,
    clearMapDetail,
  ]);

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

  const handleWidthTextChange = (value: string) => {
    setWidthText(value);
    setSizeMessage(null);
  };

  const handleHeightTextChange = (value: string) => {
    setHeightText(value);
    setSizeMessage(null);
  };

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
    clearHover();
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
    clearHover();
    commitDraft(clearDraft(current));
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

  const handleImportParsed = (parsed: ParsedMapDocument): string | null => {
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
    resetInteractionsForDocument();
    setClearArmed(false);
    setLastPublished(null);
    resetView();
    setImportOpen(false);
    setFeedback({
      tone: 'info',
      text: `已导入《${parsed.name.trim() || '未命名地图'}》 · ${parsed.draft.width}×${parsed.draft.height}，可继续修改或撤销`,
    });
    return null;
  };

  const handleUndo = () => {
    finishDrag();
    undo();
  };

  const handleRedo = () => {
    finishDrag();
    redo();
  };

  const handleZoomOut = () => {
    zoomByStep(-1);
  };

  const handleZoomIn = () => {
    zoomByStep(1);
  };

  const toggleDrawer = () => {
    setHelpOpen(false);
    setDrawerOpen((open) => !open);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
  };

  const toggleHelp = () => {
    setDrawerOpen(false);
    setHelpOpen((open) => !open);
  };

  const closeHelp = () => {
    setHelpOpen(false);
  };

  const closeImport = () => {
    setImportOpen(false);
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

  return {
    connectionOpen: connection === 'open',
    error,
    clearError,
    requestMaps,
    sortedMaps,
    countByBrush,
    widthText,
    heightText,
    onWidthTextChange: handleWidthTextChange,
    onHeightTextChange: handleHeightTextChange,
    sizeMessage,
    feedback,
    clearArmed,
    loadingMapId,
    lastPublished,
    publishing,
    publishClean,
    publishLabel,
    helpOpen,
    drawerOpen,
    importOpen,
    onApplySize: handleApplySize,
    onClear: handleClear,
    onPublish: handlePublish,
    onLoadMap: handleLoadMap,
    onBack: handleBack,
    onExport: handleExport,
    onOpenImport: handleOpenImport,
    onImportParsed: handleImportParsed,
    onUndo: handleUndo,
    onRedo: handleRedo,
    zoom,
    zoomPercent,
    onZoomOut: handleZoomOut,
    onZoomIn: handleZoomIn,
    onResetView: resetView,
    onToggleDrawer: toggleDrawer,
    onCloseDrawer: closeDrawer,
    onToggleHelp: toggleHelp,
    onCloseHelp: closeHelp,
    onCloseImport: closeImport,
  };
}
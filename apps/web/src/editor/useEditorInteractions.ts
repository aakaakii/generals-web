import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  MAP_LIMITS,
  brushForKey,
  canvasBackingScale,
  floodFill,
  paintCell,
  paintLine,
  parseCityArmyInput,
  parseNeutralArmyInput,
  type EditorBrush,
  type GridPoint,
} from './mapEditor.js';
import { drawDraftCanvas } from './mapEditorRenderer.js';
import type { EditorSnapshot, useEditorHistory } from './useEditorHistory.js';
import { useEditorViewport } from './useEditorViewport.js';

type EditorHistoryController = ReturnType<typeof useEditorHistory>;

interface DragState {
  pointerId: number;
  brush: EditorBrush;
  army: number;
  baseColor: number;
  last: GridPoint;
  before: EditorSnapshot;
}

interface UseEditorInteractionsOptions {
  history: EditorHistoryController;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function useEditorInteractions({ history }: UseEditorInteractionsOptions) {
  const { draft, snapshotRef, commitDraft, previewDraft, finishPreview, undo, redo } = history;

  const [brush, setBrush] = useState<EditorBrush>('empty');
  const [fillMode, setFillMode] = useState(false);
  const [cityArmyText, setCityArmyText] = useState(String(MAP_LIMITS.defaultCityArmy));
  const [neutralArmyText, setNeutralArmyText] = useState(String(MAP_LIMITS.defaultNeutralArmy));
  const [baseColor, setBaseColor] = useState(0);
  const [hoverCell, setHoverCell] = useState<GridPoint | null>(null);
  const [kbdCell, setKbdCell] = useState<GridPoint>({ x: 0, y: 0 });
  const [kbdFocused, setKbdFocused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const dragRef = useRef<DragState | null>(null);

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

  const updateHover = useCallback((cell: GridPoint | null) => {
    setHoverCell((prev) => {
      if (prev === cell) return prev;
      if (prev && cell && prev.x === cell.x && prev.y === cell.y) return prev;
      return cell;
    });
  }, []);

  const clearHover = useCallback(() => {
    setHoverCell(null);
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

  const handleStageMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button === 1) event.preventDefault();
  };

  const handleStageAuxClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button === 1) event.preventDefault();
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

  const handleCanvasFocus = () => {
    setKbdFocused(true);
  };

  const handleCanvasBlur = () => {
    setKbdFocused(false);
    finishDrag();
  };

  const handleCanvasLostPointerCapture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    finishDrag(event.pointerId);
  };

  const handleCanvasPointerLeave = () => {
    if (!dragRef.current && !panningRef.current) updateHover(null);
  };

  const normalizeCityArmyText = () => {
    setCityArmyText(String(parseCityArmyInput(cityArmyText) ?? MAP_LIMITS.defaultCityArmy));
  };

  const normalizeNeutralArmyText = () => {
    setNeutralArmyText(String(parseNeutralArmyInput(neutralArmyText) ?? MAP_LIMITS.defaultNeutralArmy));
  };

  const handleSelectBrush = (next: EditorBrush) => {
    setBrush(next);
    setFillMode(false);
  };

  const toggleFill = () => {
    setFillMode((open) => !open);
  };

  const resetInteractionsForInitial = useCallback(() => {
    setBrush('empty');
    setFillMode(false);
    setBaseColor(0);
    setKbdCell({ x: 0, y: 0 });
  }, []);

  const resetInteractionsForDocument = useCallback(() => {
    setBaseColor(0);
    setKbdCell({ x: 0, y: 0 });
  }, []);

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

  return {
    stageRef,
    canvasRef,
    zoom,
    zoomPercent,
    panning,
    cellPx,
    canvasW,
    canvasH,
    resetView,
    zoomByStep,
    brush,
    fillMode,
    cityArmyText,
    setCityArmyText,
    neutralArmyText,
    setNeutralArmyText,
    baseColor,
    setBaseColor,
    hoverCell,
    kbdCell,
    kbdFocused,
    helpOpen,
    setHelpOpen,
    drawerOpen,
    setDrawerOpen,
    importOpen,
    setImportOpen,
    finishDrag,
    clearHover,
    toggleFill,
    handleSelectBrush,
    normalizeCityArmyText,
    normalizeNeutralArmyText,
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onCanvasFocus: handleCanvasFocus,
    onCanvasBlur: handleCanvasBlur,
    onCanvasLostPointerCapture: handleCanvasLostPointerCapture,
    onCanvasPointerLeave: handleCanvasPointerLeave,
    handleCanvasKeyDown,
    onStagePointerDown,
    onStagePointerMove,
    onStagePointerUp,
    onStagePointerCancel,
    onStageLostPointerCapture,
    onStageMouseDown: handleStageMouseDown,
    onStageAuxClick: handleStageAuxClick,
    resetInteractionsForInitial,
    resetInteractionsForDocument,
  };
}

export type EditorInteractions = ReturnType<typeof useEditorInteractions>;
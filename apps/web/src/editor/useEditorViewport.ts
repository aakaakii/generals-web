import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  clampZoom,
  editorCellSize,
  zoomAfterStep,
  zoomAfterWheel,
  type GridPoint,
} from './mapEditor.js';

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
}

interface ZoomAnchor {
  fx: number;
  fy: number;
  clientX: number;
  clientY: number;
}

interface UseEditorViewportOptions {
  draftWidth: number;
  draftHeight: number;
  isDrawing: () => boolean;
}

export function useEditorViewport({ draftWidth, draftHeight, isDrawing }: UseEditorViewportOptions) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ width: 1154, height: 756 });
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const panRef = useRef<PanState | null>(null);
  const zoomRef = useRef(1);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const pendingResetViewRef = useRef(false);
  const isDrawingRef = useRef(isDrawing);
  isDrawingRef.current = isDrawing;
  const sizeRef = useRef({ width: draftWidth, height: draftHeight });
  sizeRef.current = { width: draftWidth, height: draftHeight };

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

  const fitCellPx = editorCellSize(stageSize.width, stageSize.height, draftWidth, draftHeight);
  const cellPx = fitCellPx * zoom;
  const cellPxRef = useRef(cellPx);
  cellPxRef.current = cellPx;
  const canvasW = draftWidth * cellPx;
  const canvasH = draftHeight * cellPx;
  const zoomPercent = Math.round(zoom * 100);

  const zoomAtPoint = useCallback((next: number, clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || isDrawingRef.current() || panRef.current) return;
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
      zoomAtPoint(
        zoomAfterStep(zoomRef.current, direction),
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
    },
    [zoomAtPoint],
  );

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
  }, [zoom, draftWidth, draftHeight]);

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

  const cellAt = useCallback((clientX: number, clientY: number, clampToGrid: boolean): GridPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const { width, height } = sizeRef.current;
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

  const revealCell = useCallback((cell: GridPoint) => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const size = cellPxRef.current;
    const sr = stage.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    const left = cr.left + cell.x * size;
    const top = cr.top + cell.y * size;
    const margin = 10;
    if (left < sr.left + margin) stage.scrollLeft -= sr.left + margin - left;
    else if (left + size > sr.right - margin) stage.scrollLeft += left + size - (sr.right - margin);
    if (top < sr.top + margin) stage.scrollTop -= sr.top + margin - top;
    else if (top + size > sr.bottom - margin) stage.scrollTop += top + size - (sr.bottom - margin);
  }, []);

  const startPan = useCallback((event: ReactPointerEvent<HTMLDivElement>): boolean => {
    if (event.button !== 1) return false;
    if (panRef.current || isDrawingRef.current()) return false;
    const stage = stageRef.current;
    if (!stage) return false;
    event.preventDefault();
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
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is optional: the pan still follows the pointer while inside the stage.
    }
    return true;
  }, []);

  const movePan = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    event.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    stage.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
    stage.scrollTop = pan.scrollTop - (event.clientY - pan.startY);
  }, []);

  const endPan = useCallback((event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return false;
    panRef.current = null;
    setPanning(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: capture may already be released.
    }
    return true;
  }, []);

  const cancelPan = useCallback((pointerId: number): boolean => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== pointerId) return false;
    panRef.current = null;
    setPanning(false);
    return true;
  }, []);

  return {
    stageRef,
    canvasRef,
    zoom,
    zoomPercent,
    panning,
    panningRef: panRef,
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
  };
}


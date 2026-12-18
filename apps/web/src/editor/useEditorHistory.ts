import { useCallback, useRef, useState } from 'react';
import { createEmptyDraft, type MapDraft } from './mapEditor.js';
import {
  canRedoHistory,
  canUndoHistory,
  commitHistory,
  createHistory,
  finishTransactionHistory,
  isHistoryDirty,
  previewHistory,
  redoHistory,
  undoHistory,
  type HistoryState,
} from './mapHistory.js';

export interface EditorSnapshot {
  name: string;
  draft: MapDraft;
}

export interface MapEditorInitial {
  draft: MapDraft;
  name: string;
}

export function cloneMapDraft(draft: MapDraft): MapDraft {
  return {
    width: draft.width,
    height: draft.height,
    tiles: draft.tiles.slice(),
    cityArmies: draft.cityArmies.slice(),
    baseColors: draft.baseColors.slice(),
  };
}

export function cloneEditorSnapshot(snapshot: EditorSnapshot): EditorSnapshot {
  return { name: snapshot.name, draft: cloneMapDraft(snapshot.draft) };
}

export function editorSnapshotsEqual(a: EditorSnapshot, b: EditorSnapshot): boolean {
  if (a.name !== b.name) return false;
  const ad = a.draft;
  const bd = b.draft;
  if (ad.width !== bd.width || ad.height !== bd.height) return false;
  if (
    ad.tiles.length !== bd.tiles.length ||
    ad.cityArmies.length !== bd.cityArmies.length ||
    ad.baseColors.length !== bd.baseColors.length
  ) {
    return false;
  }
  for (let i = 0; i < ad.tiles.length; i += 1) {
    if (
      ad.tiles[i] !== bd.tiles[i] ||
      ad.cityArmies[i] !== bd.cityArmies[i] ||
      ad.baseColors[i] !== bd.baseColors[i]
    ) {
      return false;
    }
  }
  return true;
}

export function createEditorSnapshot(initial?: MapEditorInitial | null): EditorSnapshot {
  if (!initial) return { name: '', draft: createEmptyDraft() };
  return { name: initial.name, draft: cloneMapDraft(initial.draft) };
}

export function useEditorHistory(initial?: MapEditorInitial | null) {
  const initialRef = useRef<EditorSnapshot | null>(null);
  if (initialRef.current === null) initialRef.current = createEditorSnapshot(initial);

  const [history, setHistoryState] = useState<HistoryState<EditorSnapshot>>(() =>
    createHistory(initialRef.current as EditorSnapshot),
  );
  const historyRef = useRef(history);
  const snapshotRef = useRef(history.present);
  const [baseline, setBaselineState] = useState<EditorSnapshot>(initialRef.current);
  const baselineRef = useRef(baseline);

  const apply = useCallback((next: HistoryState<EditorSnapshot>) => {
    historyRef.current = next;
    snapshotRef.current = next.present;
    setHistoryState(next);
  }, []);

  const commitDraft = useCallback(
    (nextDraft: MapDraft): boolean => {
      const current = historyRef.current;
      if (nextDraft === current.present.draft) return false;
      const next = commitHistory(
        current,
        { ...current.present, draft: nextDraft },
        editorSnapshotsEqual,
      );
      if (next === current) return false;
      apply(next);
      return true;
    },
    [apply],
  );

  const commitSnapshot = useCallback(
    (snapshot: EditorSnapshot, options?: { clean?: boolean }): boolean => {
      const current = historyRef.current;
      const normalized = { name: snapshot.name, draft: snapshot.draft };
      const next = commitHistory(current, normalized, editorSnapshotsEqual);
      if (next !== current) apply(next);
      if (options?.clean) {
        baselineRef.current = normalized;
        setBaselineState(normalized);
      }
      return next !== current;
    },
    [apply],
  );

  const replaceName = useCallback(
    (name: string): boolean => {
      const current = historyRef.current;
      if (current.present.name === name) return false;
      // A typed name is not a separate undo step, but it is a new edit that
      // clears redo. Keep it attached to every snapshot so undoing an earlier
      // paint does not unexpectedly revert a name typed afterwards.
      const next = {
        past: current.past.map((snapshot) => ({ ...snapshot, name })),
        present: { ...current.present, name },
        future: [],
      };
      apply(next);
      return true;
    },
    [apply],
  );

  const previewDraft = useCallback(
    (nextDraft: MapDraft): boolean => {
      const current = historyRef.current;
      if (nextDraft === current.present.draft) return false;
      const next = previewHistory(
        current,
        { ...current.present, draft: nextDraft },
        editorSnapshotsEqual,
      );
      if (next === current) return false;
      apply(next);
      return true;
    },
    [apply],
  );

  const finishPreview = useCallback(
    (before: EditorSnapshot): boolean => {
      const current = historyRef.current;
      const changed = !editorSnapshotsEqual(before, current.present);
      const next = finishTransactionHistory(current, before, editorSnapshotsEqual);
      apply(next);
      return changed;
    },
    [apply],
  );

  const undo = useCallback((): boolean => {
    const current = historyRef.current;
    const next = undoHistory(current);
    if (next === current) return false;
    apply(next);
    return true;
  }, [apply]);

  const redo = useCallback((): boolean => {
    const current = historyRef.current;
    const next = redoHistory(current);
    if (next === current) return false;
    apply(next);
    return true;
  }, [apply]);

  const markClean = useCallback((snapshot?: EditorSnapshot) => {
    const next = snapshot ?? historyRef.current.present;
    baselineRef.current = next;
    setBaselineState(next);
  }, []);

  const isDirty = useCallback(
    () => isHistoryDirty(historyRef.current.present, baselineRef.current, editorSnapshotsEqual),
    [],
  );

  const reset = useCallback(
    (nextInitial?: MapEditorInitial | null) => {
      const snapshot = createEditorSnapshot(nextInitial);
      const nextHistory = createHistory(snapshot);
      apply(nextHistory);
      baselineRef.current = snapshot;
      setBaselineState(snapshot);
    },
    [apply],
  );

  return {
    draft: history.present.draft,
    name: history.present.name,
    snapshotRef,
    dirty: isHistoryDirty(history.present, baseline, editorSnapshotsEqual),
    isDirty,
    canUndo: canUndoHistory(history),
    canRedo: canRedoHistory(history),
    commitDraft,
    commitSnapshot,
    replaceName,
    previewDraft,
    finishPreview,
    undo,
    redo,
    markClean,
    reset,
  };
}




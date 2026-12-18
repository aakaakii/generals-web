import { BASE_COLOR_COUNT } from '@generals/game-core';

export interface BaseColorOption {
  id: number;
  label: string;
  color: string;
}

/** 0 = ungrouped legacy yellow; 1..BASE_COLOR_COUNT = mutually exclusive color groups. */
export const BASE_COLOR_OPTIONS: readonly BaseColorOption[] = [
  { id: 0, label: '不分组', color: '#f1cf69' },
  { id: 1, label: '红', color: '#d95d68' },
  { id: 2, label: '橙', color: '#e38e43' },
  { id: 3, label: '绿', color: '#55a16c' },
  { id: 4, label: '青', color: '#329da0' },
  { id: 5, label: '蓝', color: '#4f7bd1' },
  { id: 6, label: '靛', color: '#7564c8' },
  { id: 7, label: '紫', color: '#ae5aa8' },
  { id: 8, label: '玫', color: '#cf6297' },
];

export function clampBaseColor(color: number): number {
  if (!Number.isFinite(color)) return 0;
  return Math.max(0, Math.min(BASE_COLOR_COUNT, Math.trunc(color)));
}

export function baseColorHex(color: number): string {
  return BASE_COLOR_OPTIONS[clampBaseColor(color)]?.color ?? BASE_COLOR_OPTIONS[0]!.color;
}

export function baseColorLabel(color: number): string {
  return BASE_COLOR_OPTIONS[clampBaseColor(color)]?.label ?? '不分组';
}

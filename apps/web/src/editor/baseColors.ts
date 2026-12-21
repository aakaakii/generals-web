import { BASE_COLOR_COUNT } from '@generals/game-core';

export interface BaseColorOption {
  id: number;
  /** Hue family kept from the original grouping labels (红 / 橙 / …). */
  label: string;
  /** Muted ink/mineral name shown next to the swatch. */
  name: string;
  color: string;
}

/**
 * Candidate spawn-group colors: a muted ink/mineral palette, deliberately
 * darker and less saturated than the 16 player/tower colors in PLAYER_COLORS
 * (@generals/game-core). They are a grouping key for Base candidates only and
 * never indicate a player, tower or ownership.
 *
 * 0 = ungrouped legacy yellow/gold; 1..BASE_COLOR_COUNT = mutually exclusive
 * color groups. The distance/contrast contract is checked in baseColors.test.ts.
 */
export const BASE_COLOR_OPTIONS: readonly BaseColorOption[] = [
  { id: 0, label: '不分组', name: '古金', color: '#72622f' },
  { id: 1, label: '红', name: '朱砂', color: '#86423a' },
  { id: 2, label: '橙', name: '赭石', color: '#8d5a36' },
  { id: 3, label: '绿', name: '苔绿', color: '#566f4e' },
  { id: 4, label: '青', name: '石青', color: '#326a70' },
  { id: 5, label: '蓝', name: '黛蓝', color: '#35628c' },
  { id: 6, label: '靛', name: '靛青', color: '#3a3f70' },
  { id: 7, label: '紫', name: '紫檀', color: '#5c3764' },
  { id: 8, label: '玫', name: '胭脂', color: '#8f5068' },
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

export function baseColorName(color: number): string {
  return BASE_COLOR_OPTIONS[clampBaseColor(color)]?.name ?? BASE_COLOR_OPTIONS[0]!.name;
}

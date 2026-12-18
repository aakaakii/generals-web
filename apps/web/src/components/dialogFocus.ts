/**
 * Next stop for Tab / Shift+Tab inside a modal's focus cycle.
 * `currentIndex` is -1 when focus is outside the cycle (e.g. on <body>):
 * Tab then enters at the first control and Shift+Tab at the last. Any stale
 * index outside the cycle is treated the same way. Returns -1 for count <= 0.
 */
export function nextDialogFocusIndex(currentIndex: number, shiftKey: boolean, count: number): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) return shiftKey ? count - 1 : 0;
  return shiftKey ? (currentIndex + count - 1) % count : (currentIndex + 1) % count;
}

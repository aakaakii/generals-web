export const SESSION_REPLACED_CLOSE_CODE = 4000;

export function shouldAutoReconnect(closeCode: number): boolean {
  return closeCode !== SESSION_REPLACED_CLOSE_CODE;
}

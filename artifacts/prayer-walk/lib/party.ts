export const MIN_PARTY_SIZE = 1;
export const MAX_PARTY_SIZE = 100;
export const PARTY_PRESETS = [1, 2, 3, 4, 6];

export function clampPartySize(n: number): number {
  if (!Number.isFinite(n)) return MIN_PARTY_SIZE;
  return Math.max(MIN_PARTY_SIZE, Math.min(MAX_PARTY_SIZE, Math.round(n)));
}

export function describeParty(size: number): string {
  const n = clampPartySize(size);
  if (n === 1) return 'Just me';
  if (n === 2) return 'Me and 1 other person';
  return `Me and ${n - 1} other people`;
}

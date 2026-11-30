declare module '*/tgcloud/lib/game.js' {
  export const BASE_POT: number;
  export const FUSE_MS: { readonly fast: number; readonly async: number };
  export const PUZZLE_TYPES: readonly string[];
  export const SHOP_ITEMS: Record<
    string,
    {
      id: string;
      name: string;
      stars: number;
      kind: 'modifier' | 'passive' | 'cosmetic';
      emoji: string;
      shortDesc: string;
    }
  >;
  export const ROAST_CARDS: Record<
    string,
    {
      id: string;
      name: string;
      premium: boolean;
      badge: string;
      headline: (victim: string, killer: string) => string;
      footer: string;
    }
  >;
  export function generateId(len?: number): string;
  export function generateSeed(): string;
  export function nextPot(currentPot: number): number;
  export function detonationBounty(pot: number): number;
  export function normalizeUsername(raw: string | null | undefined): string | null;
  export function evalFrequencyWave(
    stage: { freq: number; phase: number },
    tMs: number,
  ): number;
  export function generatePuzzleInternal(
    seed: string,
    puzzleType: string,
    opts?: { passCount?: number; action?: string; modifier?: string | null },
  ): {
    publicSpec: Record<string, unknown>;
    solution: Record<string, unknown>;
  };
  export function verifyAttemptSubmission(
    puzzleInternal: { publicSpec: Record<string, unknown>; solution: Record<string, unknown> },
    submission: Record<string, unknown>,
    nowMs: number,
    attemptStartedAt: number,
  ): { ok: boolean; reason?: string; elapsedMs: number };
}

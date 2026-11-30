export type PuzzleType = 'wire_cut' | 'grid_surge' | 'frequency_lock' | 'steady_hands';
export type ModifierId = 'scrambled_wires' | 'silent_fuse' | 'fakeout';

export interface UserProfile {
  id: number;
  username: string | null;
  firstName: string;
  score: number;
  streak: number;
  bestStreak: number;
  kills: number;
  deaths: number;
  equippedCard: string;
  isTopDefuser?: boolean;
}

export interface BombRecord {
  id: string;
  chatId: number | null;
  inlineMessageId: string | null;
  messageId: number | null;
  creatorId: number;
  senderId: number;
  senderName: string;
  holderId: number | null;
  holderUsername: string | null;
  pot: number;
  passCount: number;
  mode: 'fast' | 'async';
  status: 'active' | 'defused' | 'detonated';
  modifier: ModifierId | null;
  puzzleSeed: string;
  puzzleType: PuzzleType;
  attemptAction: 'pass' | 'defuse' | null;
  attemptStartedAt: number | null;
  attemptClearedAt: number | null;
  expiresAt: number;
  createdAt: number;
  isHolder?: boolean;
  awaitingPassTarget?: boolean;
}

export interface ShopItem {
  id: string;
  name: string;
  stars: number;
  kind: 'modifier' | 'passive' | 'cosmetic';
  emoji: string;
  shortDesc: string;
  owned: number;
  equipped?: string;
}

export interface RoastCardInfo {
  id: string;
  name: string;
  badge: string;
  premium: boolean;
  unlocked: boolean;
  equipped: boolean;
}

export interface RecentTarget {
  id: number;
  username: string;
  firstName: string;
}

export interface AppStateResponse {
  serverNow: number;
  botUsername: string;
  startParam: string;
  user: UserProfile;
  inventory: Record<string, number>;
  shop: ShopItem[];
  roastCards: RoastCardInfo[];
  activeBomb: BombRecord | null;
  myBombs: BombRecord[];
  recentTargets: RecentTarget[];
  deflectedNotice: boolean;
}

export interface WireCutSpec {
  type: 'wire_cut';
  wires: string[];
  serial: string;
  rules: string[];
  requiredCuts: number;
  decoyIndex: number | null;
  timeLimitMs: number;
  speedScale: number;
  isHard: boolean;
  modifier: ModifierId | null;
}

export interface GridSurgeSpec {
  type: 'grid_surge';
  gridSize: number;
  sequence: number[];
  flashMs: number;
  decoyStep: number | null;
  decoyCell: number | null;
  timeLimitMs: number;
  speedScale: number;
  isHard: boolean;
  modifier: ModifierId | null;
}

export interface FrequencyStage {
  stageIndex: number;
  targetCenter: number;
  halfWidth: number;
  freq: number;
  phase: number;
  decoyCenter: number | null;
}

export interface FrequencyLockSpec {
  type: 'frequency_lock';
  stages: FrequencyStage[];
  locksRequired: number;
  timeLimitMs: number;
  speedScale: number;
  isHard: boolean;
  modifier: ModifierId | null;
}

export interface SteadyHandsSpec {
  type: 'steady_hands';
  holdDurationMs: number;
  safeRadius: number;
  jitterAmp: number;
  jitterSeed: number;
  spikeAtMs: number | null;
  spikeAngle: number | null;
  timeLimitMs: number;
  speedScale: number;
  isHard: boolean;
  modifier: ModifierId | null;
}

export type PuzzleSpec = WireCutSpec | GridSurgeSpec | FrequencyLockSpec | SteadyHandsSpec;

export interface StartAttemptResponse {
  bombId: string;
  action: 'pass' | 'defuse';
  attemptStartedAt: number;
  serverNow: number;
  expiresAt: number;
  pot: number;
  passCount: number;
  puzzle: PuzzleSpec;
}

export interface SubmitAttemptResponse {
  outcome: 'defused' | 'pass_ready' | 'detonated';
  bombId?: string;
  reason?: string;
  banked?: number;
  newStreak?: number;
  bestStreak?: number;
  isFirstDefusal?: boolean;
  nextPot?: number;
  nextPassCount?: number;
  elapsedMs?: number;
  detonation?: {
    bounty?: number;
    brokenStreak?: number;
    templateId?: string;
    victimLabel?: string;
    killerLabel?: string;
  };
}

export interface PassBombResponse {
  action: 'passed' | 'dropped';
  bomb: BombRecord;
  deflected: boolean;
  preparedMessageId: string | null;
}

export interface LeaderboardResponse {
  scope: 'global' | 'chat';
  entries: UserProfile[];
  callerRank: number | null;
  topUserId: number | null;
}

export interface ClientPrefs {
  audio: boolean;
  haptics: boolean;
}

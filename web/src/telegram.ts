// Telegram Mini Apps 2.0+ native bridge with automatic browser dev fallback.

import { mockServerlessCall } from './mock';
import type { ClientPrefs } from './types';

interface TgSafeArea {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface TgWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: { id: number; first_name?: string; username?: string };
    chat?: { id: number };
    start_param?: string;
  };
  isFullscreen?: boolean;
  safeAreaInset?: TgSafeArea;
  contentSafeAreaInset?: TgSafeArea;
  ready?: () => void;
  expand?: () => void;
  requestFullscreen?: () => void;
  lockOrientation?: () => void;
  unlockOrientation?: () => void;
  disableVerticalSwipes?: () => void;
  enableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  onEvent?: (event: string, cb: () => void) => void;
  offEvent?: (event: string, cb: () => void) => void;
  openInvoice?: (url: string, cb?: (status: string) => void) => void;
  shareMessage?: (msgId: string, cb?: (sent: boolean) => void) => void;
  shareToStory?: (mediaUrl: string, params?: Record<string, unknown>) => void;
  addToHomeScreen?: () => void;
  setEmojiStatus?: (customEmojiId: string, params?: Record<string, unknown>, cb?: (ok: boolean) => void) => void;
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
    selectionChanged?: () => void;
  };
  Accelerometer?: {
    isStarted?: boolean;
    x: number;
    y: number;
    z: number;
    start?: (params: { refresh_rate?: number }, cb?: (started: boolean) => void) => void;
    stop?: (cb?: () => void) => void;
  };
  Gyroscope?: {
    isStarted?: boolean;
    x: number;
    y: number;
    z: number;
    start?: (params: { refresh_rate?: number }, cb?: (started: boolean) => void) => void;
    stop?: (cb?: () => void) => void;
  };
  DeviceStorage?: {
    getItem?: (key: string, cb: (err: unknown, val: string | null) => void) => void;
    setItem?: (key: string, val: string, cb?: (err: unknown) => void) => void;
  };
  CloudStorage?: {
    getItem?: (key: string, cb: (err: unknown, val: string | null) => void) => void;
    setItem?: (key: string, val: string, cb?: (err: unknown) => void) => void;
  };
  Serverless?: {
    call: (
      endpoint: string,
      payload: Record<string, unknown>,
      cb: (err: { message?: string; type?: string; parameters?: Record<string, unknown> } | null, res?: unknown) => void,
    ) => void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

let hapticsEnabled = true;

export function getWebApp(): TgWebApp | null {
  return window.Telegram?.WebApp || null;
}

export function isTelegramRuntime(): boolean {
  const wa = getWebApp();
  return Boolean(wa && wa.initData && wa.initData.length > 0 && wa.Serverless?.call);
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabled = enabled;
}

function applySafeAreas(wa: TgWebApp): void {
  const root = document.documentElement;
  const sys = wa.safeAreaInset || {};
  const content = wa.contentSafeAreaInset || {};
  const top = (sys.top || 0) + (content.top || 0);
  const bottom = Math.max(sys.bottom || 0, content.bottom || 0);
  root.style.setProperty('--tg-safe-top', `${top}px`);
  root.style.setProperty('--tg-safe-bottom', `${bottom}px`);
}

export function initTelegramApp(): void {
  const wa = getWebApp();
  if (!wa) return;
  try {
    wa.ready?.();
    wa.expand?.();
    wa.setHeaderColor?.('#090b10');
    wa.setBackgroundColor?.('#090b10');
    wa.lockOrientation?.();
    wa.requestFullscreen?.();
    applySafeAreas(wa);
    const onResize = () => applySafeAreas(wa);
    wa.onEvent?.('safeAreaChanged', onResize);
    wa.onEvent?.('contentSafeAreaChanged', onResize);
    wa.onEvent?.('fullscreenChanged', onResize);
  } catch {
    // Graceful no-op on older clients
  }
}

export function setPuzzleInteractionLock(locked: boolean): void {
  const wa = getWebApp();
  if (!wa) return;
  try {
    if (locked) {
      wa.disableVerticalSwipes?.();
    } else {
      wa.enableVerticalSwipes?.();
    }
  } catch {
    // Ignore on unsupported clients
  }
}

export const haptic = {
  impact(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft' = 'light'): void {
    if (!hapticsEnabled) return;
    try {
      getWebApp()?.HapticFeedback?.impactOccurred?.(style);
    } catch {
      // Ignore
    }
  },
  notify(type: 'success' | 'error' | 'warning'): void {
    if (!hapticsEnabled) return;
    try {
      getWebApp()?.HapticFeedback?.notificationOccurred?.(type);
    } catch {
      // Ignore
    }
  },
  select(): void {
    if (!hapticsEnabled) return;
    try {
      getWebApp()?.HapticFeedback?.selectionChanged?.();
    } catch {
      // Ignore
    }
  },
};

export interface EndpointCallError extends Error {
  type?: string;
  parameters?: Record<string, unknown>;
}

export function callEndpoint<T>(endpoint: string, payload: Record<string, unknown> = {}): Promise<T> {
  const wa = getWebApp();
  if (isTelegramRuntime() && wa?.Serverless?.call) {
    return new Promise<T>((resolve, reject) => {
      wa.Serverless!.call(endpoint, payload, (err, result) => {
        if (err) {
          const e = new Error(err.message || 'Serverless call failed') as EndpointCallError;
          e.type = err.type;
          e.parameters = err.parameters;
          reject(e);
          return;
        }
        resolve(result as T);
      });
    });
  }
  return mockServerlessCall<T>(endpoint, payload);
}

const PREFS_KEY = 'defusalbot_prefs_v1';
const DEFAULT_PREFS: ClientPrefs = { audio: true, haptics: true };

export function loadPrefs(): Promise<ClientPrefs> {
  const wa = getWebApp();
  const storage = wa?.DeviceStorage?.getItem ? wa.DeviceStorage : wa?.CloudStorage?.getItem ? wa.CloudStorage : null;

  if (storage?.getItem && isTelegramRuntime()) {
    return new Promise((resolve) => {
      try {
        storage.getItem!(PREFS_KEY, (_err, raw) => {
          if (!raw) return resolve({ ...DEFAULT_PREFS });
          try {
            const parsed = JSON.parse(raw);
            resolve({
              audio: parsed.audio !== false,
              haptics: parsed.haptics !== false,
            });
          } catch {
            resolve({ ...DEFAULT_PREFS });
          }
        });
      } catch {
        resolve({ ...DEFAULT_PREFS });
      }
    });
  }

  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return Promise.resolve({ ...DEFAULT_PREFS });
    const parsed = JSON.parse(raw);
    return Promise.resolve({
      audio: parsed.audio !== false,
      haptics: parsed.haptics !== false,
    });
  } catch {
    return Promise.resolve({ ...DEFAULT_PREFS });
  }
}

export function savePrefs(prefs: ClientPrefs): void {
  const serialized = JSON.stringify(prefs);
  try {
    localStorage.setItem(PREFS_KEY, serialized);
  } catch {
    // Ignore
  }
  const wa = getWebApp();
  if (!isTelegramRuntime() || !wa) return;
  try {
    if (wa.DeviceStorage?.setItem) {
      wa.DeviceStorage.setItem(PREFS_KEY, serialized);
    } else if (wa.CloudStorage?.setItem) {
      wa.CloudStorage.setItem(PREFS_KEY, serialized);
    }
  } catch {
    // Ignore
  }
}

export function openStarsInvoice(url: string): Promise<'paid' | 'cancelled' | 'failed'> {
  if (url.startsWith('mock://')) {
    return Promise.resolve('paid');
  }
  const wa = getWebApp();
  if (!wa?.openInvoice) {
    return Promise.resolve('failed');
  }
  return new Promise((resolve) => {
    wa.openInvoice!(url, (status) => {
      if (status === 'paid') resolve('paid');
      else if (status === 'cancelled') resolve('cancelled');
      else resolve('failed');
    });
  });
}

export function sharePreparedMessage(preparedMessageId: string): Promise<boolean> {
  if (preparedMessageId.startsWith('mock_')) {
    return Promise.resolve(true);
  }
  const wa = getWebApp();
  if (!wa?.shareMessage) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      wa.shareMessage!(preparedMessageId, (sent) => resolve(Boolean(sent)));
    } catch {
      resolve(false);
    }
  });
}

export function shareStreakStory(banked: number, streak: number, botUsername: string): boolean {
  const wa = getWebApp();
  if (!wa?.shareToStory) return false;
  try {
    // Render crisp SVG data URI card for Story background
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#090b10"/>
          <stop offset="100%" stop-color="#13222b"/>
        </linearGradient>
      </defs>
      <rect width="720" height="1280" fill="url(#bg)"/>
      <rect x="48" y="340" width="624" height="540" rx="28" fill="#101722" stroke="#00f5a0" stroke-width="6"/>
      <text x="360" y="455" text-anchor="middle" fill="#00f5a0" font-family="monospace" font-size="42" font-weight="bold">BOMB DEFUSED</text>
      <text x="360" y="590" text-anchor="middle" fill="#ffffff" font-family="monospace" font-size="92" font-weight="bold">+${banked} PTS</text>
      <text x="360" y="695" text-anchor="middle" fill="#ffb703" font-family="monospace" font-size="48" font-weight="bold">${streak} DEFUSAL STREAK</text>
      <text x="360" y="810" text-anchor="middle" fill="#8b9ab2" font-family="monospace" font-size="30">@${botUsername}</text>
    </svg>`;
    const url = `data:image/svg+xml;base64,${btoa(svg)}`;
    wa.shareToStory(url, {
      text: `Defused a ${banked} pt bomb on @${botUsername} (${streak} streak)! Think you can survive 15s?`,
      widget_link: {
        url: `https://t.me/${botUsername}?startapp=drop`,
        name: 'Play DefusalBot',
      },
    });
    return true;
  } catch {
    return false;
  }
}

export function promptAddToHomeScreen(): boolean {
  const wa = getWebApp();
  if (!wa?.addToHomeScreen) return false;
  try {
    wa.addToHomeScreen();
    return true;
  } catch {
    return false;
  }
}

export function claimBombSquadBadge(): Promise<boolean> {
  const wa = getWebApp();
  if (!wa?.setEmojiStatus) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      // Standard Telegram bomb/shield custom emoji status ID placeholder (Telegram validates user premium)
      wa.setEmojiStatus!('5368324170671202286', { duration: 86400 }, (ok) => resolve(Boolean(ok)));
    } catch {
      resolve(false);
    }
  });
}

export interface MotionHandle {
  mode: 'accelerometer' | 'touch';
  readTilt: () => { x: number; y: number };
  stop: () => void;
}

export function startTiltSensor(): Promise<MotionHandle> {
  const wa = getWebApp();
  const accel = wa?.Accelerometer;
  if (accel?.start && isTelegramRuntime()) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ mode: 'touch', readTilt: () => ({ x: 0, y: 0 }), stop: () => {} });
        }
      }, 450);

      try {
        accel.start!({ refresh_rate: 40 }, (started) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!started) {
            resolve({ mode: 'touch', readTilt: () => ({ x: 0, y: 0 }), stop: () => {} });
            return;
          }
          resolve({
            mode: 'accelerometer',
            readTilt: () => ({
              x: Number(accel.x) || 0,
              y: Number(accel.y) || 0,
            }),
            stop: () => {
              try {
                accel.stop?.();
              } catch {
                // Ignore
              }
            },
          });
        });
      } catch {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ mode: 'touch', readTilt: () => ({ x: 0, y: 0 }), stop: () => {} });
        }
      }
    });
  }
  return Promise.resolve({ mode: 'touch', readTilt: () => ({ x: 0, y: 0 }), stop: () => {} });
}

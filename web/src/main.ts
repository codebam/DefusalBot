import './styles.css';
import { bindAudioUnlock, setAudioEnabled, sfx } from './audio';
import { mockSpawnTestBomb } from './mock';
import { mountPuzzle, type MountedPuzzle } from './puzzles';
import {
  callEndpoint,
  claimBombSquadBadge,
  haptic,
  initTelegramApp,
  isTelegramRuntime,
  loadPrefs,
  openStarsInvoice,
  promptAddToHomeScreen,
  savePrefs,
  setHapticsEnabled,
  setPuzzleInteractionLock,
  sharePreparedMessage,
  shareStreakStory,
} from './telegram';
import type {
  AppStateResponse,
  BombRecord,
  ClientPrefs,
  LeaderboardResponse,
  ModifierId,
  PassBombResponse,
  PuzzleType,
  StartAttemptResponse,
  SubmitAttemptResponse,
} from './types';

type TabId = 'bomb' | 'drop' | 'shop' | 'ranks';

interface ResultState {
  kind: 'defused' | 'detonated' | 'passed' | 'dropped';
  title: string;
  subtitle: string;
  stats: Array<[string, string]>;
  canShareStory?: boolean;
  banked?: number;
  streak?: number;
  promptHomeScreen?: boolean;
}

const root = document.getElementById('app') as HTMLElement;

let state: AppStateResponse | null = null;
let prefs: ClientPrefs = { audio: true, haptics: true };
let activeTab: TabId = 'bomb';
let lbScope: 'chat' | 'global' = 'global';
let leaderboard: LeaderboardResponse | null = null;
let lbLoading = false;
let clockSkewMs = 0;

let toastMsg: { text: string; kind: 'info' | 'error' | 'success' } | null = null;
let toastTimer: number | null = null;

// Active puzzle session
let currentAttempt: StartAttemptResponse | null = null;
let activePuzzleHandle: MountedPuzzle | null = null;
let puzzleTimerId: number | null = null;
let fuseIntervalId: number | null = null;
let resolvingExpired = false;

// Pass / Drop form state
let selectedTarget = '';
let selectedModifier: ModifierId | null = null;
let selectedMode: 'fast' | 'async' = 'fast';
let pendingPassBombId: string | null = null;

// Outcome modal view
let resultState: ResultState | null = null;

function nowServer(): number {
  return Date.now() + clockSkewMs;
}

function showToast(text: string, kind: 'info' | 'error' | 'success' = 'info'): void {
  toastMsg = { text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg = null;
    if (!currentAttempt) render();
  }, 3800);
  if (!currentAttempt) render();
}

function formatFuseClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.floor(clamped / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanupPuzzle(): void {
  if (activePuzzleHandle) {
    activePuzzleHandle.destroy();
    activePuzzleHandle = null;
  }
  if (puzzleTimerId) {
    clearInterval(puzzleTimerId);
    puzzleTimerId = null;
  }
  currentAttempt = null;
  setPuzzleInteractionLock(false);
}

async function refreshState(bombId?: string): Promise<void> {
  try {
    const res = await callEndpoint<AppStateResponse>('getState', bombId ? { bombId } : {});
    state = res;
    clockSkewMs = res.serverNow - Date.now();
    if (res.deflectedNotice) {
      sfx.deflect();
      showToast('🦺 Your Kevlar Vest auto-deflected that bomb back to sender!', 'success');
    }
    if (res.activeBomb?.awaitingPassTarget) {
      pendingPassBombId = res.activeBomb.id;
    } else {
      pendingPassBombId = null;
    }
    if (res.startParam === 'drop' && !res.activeBomb) {
      activeTab = 'drop';
    } else if (res.startParam === 'ranks') {
      activeTab = 'ranks';
      refreshLeaderboard();
    }
    startFuseLoop();
    render();
  } catch (err) {
    showToast((err as Error).message || 'Failed to sync state', 'error');
  }
}

async function refreshLeaderboard(): Promise<void> {
  lbLoading = true;
  render();
  try {
    leaderboard = await callEndpoint<LeaderboardResponse>('getLeaderboard', { scope: lbScope });
  } catch (err) {
    showToast((err as Error).message || 'Failed to load leaderboard', 'error');
  } finally {
    lbLoading = false;
    render();
  }
}

function startFuseLoop(): void {
  if (fuseIntervalId) clearInterval(fuseIntervalId);
  let lastWholeSec = -1;

  fuseIntervalId = window.setInterval(async () => {
    const bomb = state?.activeBomb;
    if (!bomb || bomb.status !== 'active' || currentAttempt) return;
    const rem = bomb.expiresAt - nowServer();
    const clockEl = document.getElementById('hud-fuse-clock');
    if (clockEl) {
      clockEl.textContent = formatFuseClock(rem);
      clockEl.classList.toggle('is-calm', rem > 20_000);
    }
    const wholeSec = Math.ceil(rem / 1000);
    if (wholeSec !== lastWholeSec && wholeSec > 0 && wholeSec <= 10) {
      lastWholeSec = wholeSec;
      sfx.tick(true);
      haptic.impact('light');
    }
    if (rem <= 0 && !resolvingExpired) {
      resolvingExpired = true;
      try {
        const res = await callEndpoint<{ resolved: boolean; status: string }>('resolveExpired', {
          bombId: bomb.id,
        });
        if (res.resolved) {
          sfx.boom();
          haptic.impact('heavy');
          haptic.notify('error');
          await refreshState(bomb.id);
        }
      } catch {
        // Retry next cycle
      } finally {
        resolvingExpired = false;
      }
    }
  }, 100);
}

async function beginAttempt(action: 'pass' | 'defuse'): Promise<void> {
  const bomb = state?.activeBomb;
  if (!bomb) return;
  try {
    haptic.impact('medium');
    const attempt = await callEndpoint<StartAttemptResponse>('startAttempt', {
      bombId: bomb.id,
      action,
    });
    clockSkewMs = attempt.serverNow - Date.now();
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastMsg = null;
    currentAttempt = attempt;
    resultState = null;
    sfx.arm();
    setPuzzleInteractionLock(true);
    render();
    mountActivePuzzle();
  } catch (err) {
    showToast((err as Error).message || 'Could not start puzzle', 'error');
    await refreshState(bomb.id);
  }
}

function mountActivePuzzle(): void {
  if (!currentAttempt) return;
  const host = document.getElementById('puzzle-host');
  if (!host) return;
  const attempt = currentAttempt;
  const localStart = Date.now();
  const limitMs = attempt.puzzle.timeLimitMs || 15_000;
  let submitted = false;

  const submit = async (submission: Record<string, unknown>) => {
    if (submitted) return;
    submitted = true;
    cleanupPuzzle();
    try {
      const res = await callEndpoint<SubmitAttemptResponse>('submitAttempt', {
        bombId: attempt.bombId,
        submission,
      });

      if (res.outcome === 'defused') {
        sfx.success();
        haptic.notify('success');
        resultState = {
          kind: 'defused',
          title: 'BOMB DEFUSED!',
          subtitle: `You banked 100% of the pot and kept your nerve.`,
          stats: [
            ['BANKED', `+${(res.banked || 0).toLocaleString()} pts`],
            ['STREAK', `${res.newStreak || 1} 🔥`],
            ['SOLVE TIME', `${((res.elapsedMs || 0) / 1000).toFixed(2)}s`],
          ],
          canShareStory: true,
          banked: res.banked || 0,
          streak: res.newStreak || 1,
          promptHomeScreen: Boolean(res.isFirstDefusal),
        };
        await refreshState();
      } else if (res.outcome === 'pass_ready') {
        sfx.success();
        haptic.notify('success');
        pendingPassBombId = attempt.bombId;
        selectedModifier = null;
        showToast(
          `⚡ Puzzle cleared! Pot doubled to ${(res.nextPot || 0).toLocaleString()} pts — pick your victim!`,
          'success',
        );
        await refreshState(attempt.bombId);
      } else {
        sfx.boom();
        haptic.impact('heavy');
        haptic.notify('error');
        resultState = {
          kind: 'detonated',
          title: 'BOOM! DETONATED',
          subtitle: `Reason: ${(res.reason || 'FAILED').replace(/_/g, ' ')}`,
          stats: [
            ['BOUNTY LOST', `+${(res.detonation?.bounty || 0).toLocaleString()} pts to ${res.detonation?.killerLabel || 'Sender'}`],
            ['STREAK BROKEN', `${res.detonation?.brokenStreak || 0} → 0 💀`],
          ],
        };
        await refreshState();
      }
    } catch (err) {
      showToast((err as Error).message || 'Submission failed', 'error');
      await refreshState();
    }
  };

  activePuzzleHandle = mountPuzzle(host, attempt.puzzle, localStart, {
    onComplete: (sub) => submit(sub),
    onFail: (sub) => submit(sub),
  });

  // 15s countdown bar (hidden when silent_fuse is active)
  let lastSec = 15;
  puzzleTimerId = window.setInterval(() => {
    const elapsed = Date.now() - localStart;
    const rem = Math.max(0, limitMs - elapsed);
    const sec = Math.ceil(rem / 1000);
    if (sec !== lastSec && sec > 0) {
      lastSec = sec;
      if (attempt.puzzle.modifier !== 'silent_fuse') {
        sfx.tick(sec <= 4);
        if (sec <= 4) haptic.impact('light');
      }
    }
    const bar = document.getElementById('puzzle-timer-fill');
    const lbl = document.getElementById('puzzle-timer-label');
    if (bar && attempt.puzzle.modifier !== 'silent_fuse') {
      bar.style.width = `${(rem / limitMs) * 100}%`;
    }
    if (lbl && attempt.puzzle.modifier !== 'silent_fuse') {
      lbl.textContent = `${(rem / 1000).toFixed(1)}s`;
    }
    if (rem <= 0) {
      submit({ timedOut: true, elapsedMs: elapsed });
    }
  }, 60);
}

async function handlePassOrDrop(createNew: boolean, useShare: boolean): Promise<void> {
  try {
    haptic.impact('medium');
    const res = await callEndpoint<PassBombResponse>('passBomb', {
      createNew,
      bombId: createNew ? undefined : pendingPassBombId || state?.activeBomb?.id,
      targetUsername: selectedTarget.trim() || undefined,
      modifier: selectedModifier || undefined,
      mode: selectedMode,
      useShareMessage: useShare,
    });

    if (res.deflected) {
      sfx.deflect();
      haptic.notify('warning');
      showToast('🦺 BOOMERANG! Target had a Kevlar Vest — bomb bounced back with half fuse!', 'error');
      pendingPassBombId = null;
      selectedModifier = null;
      activeTab = 'bomb';
      await refreshState(res.bomb.id);
      return;
    }

    let sharedNative = false;
    if (useShare && res.preparedMessageId) {
      sharedNative = await sharePreparedMessage(res.preparedMessageId);
    }

    sfx.passWhoosh();
    haptic.notify('success');
    pendingPassBombId = null;
    selectedModifier = null;
    selectedTarget = '';
    resultState = {
      kind: createNew ? 'dropped' : 'passed',
      title: createNew ? 'BOMB ARMED & DROPPED!' : 'HOT POTATO PASSED!',
      subtitle: sharedNative
        ? 'Shared via Telegram! Watch the fuse burn in chat.'
        : `Bomb is live on ${res.bomb.holderUsername ? `@${res.bomb.holderUsername}` : 'the chat'}!`,
      stats: [
        ['POT', `${res.bomb.pot.toLocaleString()} pts`],
        ['PASSES', `${res.bomb.passCount}`],
        ['SABOTAGE', res.bomb.modifier ? res.bomb.modifier.replace('_', ' ').toUpperCase() : 'NONE'],
      ],
    };
    activeTab = 'bomb';
    await refreshState(res.bomb.id);
  } catch (err) {
    showToast((err as Error).message || 'Could not send bomb', 'error');
  }
}

async function buyShopItem(itemId: string): Promise<void> {
  try {
    haptic.impact('light');
    const res = await callEndpoint<{ invoiceUrl: string }>('createStarInvoice', { itemId });
    const status = await openStarsInvoice(res.invoiceUrl);
    if (status === 'paid') {
      sfx.starBuy();
      haptic.notify('success');
      showToast('⭐ Purchase confirmed! Added to your sabotage kit.', 'success');
      // Slight delay so Telegram webhook processes successful_payment in prod
      setTimeout(() => refreshState(), isTelegramRuntime() ? 1100 : 120);
    } else if (status === 'cancelled') {
      showToast('Payment cancelled.', 'info');
    } else {
      showToast('Invoice could not be opened on this client.', 'error');
    }
  } catch (err) {
    showToast((err as Error).message || 'Purchase error', 'error');
  }
}

async function equipRoastCard(cardId: string): Promise<void> {
  try {
    await callEndpoint('createStarInvoice', { action: 'equip_card', cardId });
    haptic.select();
    showToast('🃏 Equipped roast scorecard template!', 'success');
    await refreshState();
  } catch (err) {
    showToast((err as Error).message || 'Could not equip card', 'error');
  }
}

function renderPassTargetPanel(bomb: BombRecord | null, isNewDrop: boolean): string {
  const inv = state?.inventory || {};
  const recent = state?.recentTargets || [];
  const mods: Array<{ id: ModifierId; label: string; emoji: string }> = [
    { id: 'scrambled_wires', label: 'Scrambled', emoji: '🙃' },
    { id: 'silent_fuse', label: 'Silent Fuse', emoji: '🔇' },
    { id: 'fakeout', label: 'Fakeout', emoji: '🎭' },
  ];

  return `
    <div class="panel">
      <div class="hud-row" style="margin-bottom:10px">
        <h3>${isNewDrop ? '💣 Drop New Bomb' : '🔥 Pass Escalated Bomb'}</h3>
        <span class="pill pill-amber">${isNewDrop ? '100 PTS BASE' : `${((bomb?.pot || 100) * 2).toLocaleString()} PTS NEXT`}</span>
      </div>

      ${
        isNewDrop
          ? `
        <div class="seg-bar">
          <button type="button" class="seg-btn ${selectedMode === 'fast' ? 'is-active' : ''}" data-mode="fast">⚡ Fast (2m)</button>
          <button type="button" class="seg-btn ${selectedMode === 'async' ? 'is-active' : ''}" data-mode="async">🕒 Async (2h)</button>
        </div>`
          : ''
      }

      <label class="field-label" for="target-user-input">Target @username (optional if sharing to chat)</label>
      <input
        id="target-user-input"
        class="text-input"
        type="text"
        placeholder="@friend_handle"
        value="${escapeHtml(selectedTarget)}"
        autocomplete="off"
        autocapitalize="none"
      />

      ${
        recent.length > 0
          ? `<div class="chip-row">
              ${recent
                .map(
                  (r) => `<button type="button" class="chip ${selectedTarget.replace(/^@/, '').toLowerCase() === r.username ? 'is-selected' : ''}" data-pick-target="${escapeHtml(r.username)}">@${escapeHtml(r.username)}</button>`,
                )
                .join('')}
            </div>`
          : ''
      }

      <div style="margin-top:14px">
        <span class="field-label">Attach Sabotage Dirty Trick (optional)</span>
        <div class="chip-row">
          <button type="button" class="chip ${selectedModifier === null ? 'is-selected' : ''}" data-pick-mod="">None</button>
          ${mods
            .map((m) => {
              const qty = inv[m.id] || 0;
              return `<button type="button" class="chip ${selectedModifier === m.id ? 'is-selected' : ''}" data-pick-mod="${m.id}" ${qty <= 0 ? 'disabled' : ''}>${m.emoji} ${m.label} (${qty})</button>`;
            })
            .join('')}
        </div>
      </div>

      <div class="action-stack">
        <button type="button" class="btn-primary" id="btn-share-send">
          📤 ${isNewDrop ? 'DROP & SHARE TO CHAT' : 'PASS & SHARE TO CHAT'}
          <span class="btn-sub">Opens native Telegram chat/friend picker</span>
        </button>
        <button type="button" class="btn-secondary" id="btn-direct-send">
          🎯 ${
            isNewDrop
              ? 'Drop Directly to @Target'
              : selectedTarget.trim()
                ? `Pass Directly to ${escapeHtml(selectedTarget.trim())}`
                : bomb && bomb.senderId !== state?.user.id && bomb.senderName
                  ? `Pass Back to ${escapeHtml(bomb.senderName)}`
                  : 'Pass Directly in Current Chat'
          }
        </button>
      </div>
    </div>
  `;
}

function renderBombTab(): string {
  const bomb = state?.activeBomb;

  if (resultState) {
    return `
      <div class="panel ${resultState.kind === 'detonated' ? 'bomb-hero' : 'bomb-hero is-safe'}">
        <div class="result-hero">
          <div class="result-icon">${resultState.kind === 'detonated' ? '💥' : resultState.kind === 'defused' ? '🦾' : '🔥'}</div>
          <h2 class="result-title">${escapeHtml(resultState.title)}</h2>
          <p class="result-sub">${escapeHtml(resultState.subtitle)}</p>
        </div>
        <div class="meta-grid">
          ${resultState.stats
            .map(
              ([k, v]) => `<div class="meta-cell"><div class="meta-label">${escapeHtml(k)}</div><div class="meta-val">${escapeHtml(v)}</div></div>`,
            )
            .join('')}
        </div>
        <div class="action-stack">
          ${
            resultState.canShareStory
              ? `<button type="button" class="btn-defuse" id="btn-share-story">📸 Share Streak to Telegram Story</button>`
              : ''
          }
          ${
            resultState.promptHomeScreen
              ? `<button type="button" class="btn-secondary" id="btn-home-screen">📲 Add DefusalBot to Home Screen</button>`
              : ''
          }
          <button type="button" class="btn-primary" id="btn-dismiss-result">💣 Back to HQ / Drop Again</button>
        </div>
      </div>
    `;
  }

  if (pendingPassBombId && bomb && bomb.id === pendingPassBombId) {
    return renderPassTargetPanel(bomb, false);
  }

  if (!bomb || bomb.status !== 'active') {
    return `
      <div class="panel">
        <div class="result-hero">
          <div class="result-icon">💣</div>
          <h2 class="result-title">NO ACTIVE BOMB</h2>
          <p class="result-sub">All clear in your hands. Drop a live bomb into any group chat or DM to start the fuse!</p>
        </div>
        <div class="action-stack">
          <button type="button" class="btn-primary" id="btn-go-drop">⚡ Drop a Bomb Now</button>
        </div>
      </div>
    `;
  }

  const rem = Math.max(0, bomb.expiresAt - nowServer());
  const mult = Math.pow(2, bomb.passCount);
  const holderText = bomb.isHolder
    ? 'YOU (HOT POTATO!)'
    : bomb.holderUsername
      ? `@${bomb.holderUsername}`
      : 'Unclaimed';

  return `
    <div class="panel bomb-hero">
      <div class="hud-row">
        <span class="pill pill-hot">${bomb.mode === 'async' ? 'ASYNC · 2H' : 'FAST · 2M'}</span>
        <span class="pill pill-amber">${mult}x MULTIPLIER · ${bomb.passCount} PASSES</span>
      </div>

      <div class="fuse-display">
        <div class="fuse-clock ${rem > 20_000 ? 'is-calm' : ''}" id="hud-fuse-clock">${formatFuseClock(rem)}</div>
        <div class="pot-callout">POT: <strong>${bomb.pot.toLocaleString()} pts</strong></div>
      </div>

      <div class="meta-grid">
        <div class="meta-cell">
          <div class="meta-label">Holder</div>
          <div class="meta-val">${escapeHtml(holderText)}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-label">Sent By</div>
          <div class="meta-val">${escapeHtml(bomb.senderName || 'Agent')}</div>
        </div>
      </div>

      ${
        bomb.modifier
          ? `<div class="sabotage-alert">⚠️ DIRTY TRICK DETECTED: ${escapeHtml(bomb.modifier.replace('_', ' ').toUpperCase())}</div>`
          : ''
      }

      ${
        bomb.isHolder
          ? `
        <div class="action-stack">
          <button type="button" class="btn-primary" id="btn-start-pass">
            🔥 PASS IT (STANDARD 15s)
            <span class="btn-sub">Double pot to ${(bomb.pot * 2).toLocaleString()} pts · +15% faster</span>
          </button>
          <button type="button" class="btn-defuse" id="btn-start-defuse">
            ✂️ DEFUSE IT (HARD 15s)
            <span class="btn-sub">Bank ${bomb.pot.toLocaleString()} pts · +1 Streak 🔥</span>
          </button>
        </div>`
          : `
        <div class="action-stack">
          <button type="button" class="btn-secondary" id="btn-refresh-bomb">🔄 Refresh Spectator View</button>
        </div>`
      }
    </div>

    ${
      (state?.myBombs.length || 0) > 1
        ? `
      <div class="panel">
        <span class="field-label">Other Live Bombs (${state!.myBombs.length})</span>
        <div class="bomb-list">
          ${state!.myBombs
            .filter((b) => b.id !== bomb.id)
            .map(
              (b) => `
            <button type="button" class="bomb-mini" data-switch-bomb="${escapeHtml(b.id)}">
              <span>💣 <strong>${b.pot} pts</strong> · ${escapeHtml(b.holderUsername ? `@${b.holderUsername}` : 'Open')}</span>
              <span class="pill">${formatFuseClock(b.expiresAt - nowServer())}</span>
            </button>`,
            )
            .join('')}
        </div>
      </div>`
        : ''
    }
  `;
}

function renderShopTab(): string {
  const shop = state?.shop || [];
  const cards = state?.roastCards || [];
  return `
    <div class="panel">
      <div class="hud-row" style="margin-bottom:10px">
        <h3>⭐ Sabotage Armory</h3>
        <span class="pill pill-amber">TELEGRAM STARS (XTR)</span>
      </div>
      <div class="shop-list">
        ${shop
          .map(
            (item) => `
          <div class="shop-item">
            <div class="shop-info">
              <div class="shop-name">${item.emoji} ${escapeHtml(item.name)} ${item.owned > 0 ? `<span class="pill pill-emerald">x${item.owned}</span>` : ''}</div>
              <div class="shop-desc">${escapeHtml(item.shortDesc)}</div>
            </div>
            <button type="button" class="btn-star" data-buy-item="${escapeHtml(item.id)}">⭐ ${item.stars}</button>
          </div>`,
          )
          .join('')}
      </div>
    </div>

    <div class="panel">
      <div class="hud-row" style="margin-bottom:10px">
        <h3>🃏 Detonation Roast Cards</h3>
        <span class="pill">${cards.filter((c) => c.unlocked).length}/${cards.length} UNLOCKED</span>
      </div>
      <div class="shop-list">
        ${cards
          .map(
            (c) => `
          <div class="shop-item">
            <div class="shop-info">
              <div class="shop-name">${escapeHtml(c.name)}</div>
              <div class="shop-desc">${escapeHtml(c.badge)}</div>
            </div>
            <button
              type="button"
              class="btn-secondary"
              data-equip-card="${escapeHtml(c.id)}"
              ${!c.unlocked || c.equipped ? 'disabled' : ''}
            >${c.equipped ? '✓ Equipped' : c.unlocked ? 'Equip' : '🔒 30⭐'}</button>
          </div>`,
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderRanksTab(): string {
  const entries = leaderboard?.entries || [];
  const isTop = state?.user.isTopDefuser;
  return `
    <div class="panel">
      <div class="hud-row" style="margin-bottom:10px">
        <h3>🏆 Bomb Squad Rankings</h3>
        ${leaderboard?.callerRank ? `<span class="pill pill-emerald">YOU: #${leaderboard.callerRank}</span>` : ''}
      </div>

      <div class="seg-bar">
        <button type="button" class="seg-btn ${lbScope === 'global' ? 'is-active' : ''}" data-lb-scope="global">🌍 Global</button>
        <button type="button" class="seg-btn ${lbScope === 'chat' ? 'is-active' : ''}" data-lb-scope="chat">💬 This Group</button>
      </div>

      ${
        isTop
          ? `<button type="button" class="btn-defuse" id="btn-claim-badge" style="width:100%;margin-bottom:12px">🛡️ Claim #1 "Bomb Squad" Emoji Status</button>`
          : ''
      }

      <div class="lb-list">
        ${
          lbLoading && entries.length === 0
            ? `<p style="color:var(--muted);text-align:center;padding:16px">Loading Bomb Squad rankings...</p>`
            : entries.length === 0
              ? `<p style="color:var(--muted);text-align:center;padding:16px">No defusals recorded here yet.</p>`
              : entries
                .map((u, i) => {
                  const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
                  const label = u.username ? `@${u.username}` : u.firstName;
                  return `
                  <div class="lb-row">
                    <span class="lb-rank">${medal}</span>
                    <div class="lb-main">
                      <div class="shop-name">${escapeHtml(label)}</div>
                      <div class="shop-desc">K/D: ${u.kills}/${u.deaths} · Best Streak: ${u.bestStreak} 🔥</div>
                    </div>
                    <div class="lb-score">${u.score.toLocaleString()}<div class="shop-desc">pts</div></div>
                  </div>`;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function render(): void {
  const u = state?.user;
  const isDev = !isTelegramRuntime();

  // Active Puzzle Mode takes over full viewport
  if (currentAttempt) {
    const isFlipped = currentAttempt.puzzle.modifier === 'scrambled_wires';
    const isSilent = currentAttempt.puzzle.modifier === 'silent_fuse';
    root.innerHTML = `
      <div class="app-shell">
        <div class="puzzle-arena ${isFlipped ? 'is-flipped' : ''}">
          <div class="timer-header">
            <span class="pill ${currentAttempt.action === 'defuse' ? 'pill-emerald' : 'pill-amber'}">
              ${currentAttempt.action === 'defuse' ? '✂️ DEFUSE (HARD)' : '🔥 PASS (STANDARD)'}
            </span>
            <span id="puzzle-timer-label">${isSilent ? '🔇 SILENT FUSE' : '15.0s'}</span>
          </div>
          ${
            isSilent
              ? `<div class="sabotage-alert" style="margin-top:0">🔇 SILENT FUSE ACTIVE — Countdown hidden!</div>`
              : `<div class="timer-track"><div class="timer-fill" id="puzzle-timer-fill"></div></div>`
          }
          <div id="puzzle-host"></div>
        </div>
      </div>
    `;
    return;
  }

  let bodyHtml = '';
  if (!state) {
    bodyHtml = `<div class="panel"><p style="text-align:center;padding:24px;color:var(--muted)">Linking to DefusalBot Serverless...</p></div>`;
  } else if (activeTab === 'bomb') {
    bodyHtml = renderBombTab();
  } else if (activeTab === 'drop') {
    bodyHtml = renderPassTargetPanel(null, true);
  } else if (activeTab === 'shop') {
    bodyHtml = renderShopTab();
  } else {
    bodyHtml = renderRanksTab();
  }

  root.innerHTML = `
    <div class="app-shell">
      <header class="top-bar">
        <div class="brand-wrap">
          <span class="brand-title">💣 DEFUSALBOT</span>
          <span class="brand-stats">
            ${u ? `<strong>${u.score.toLocaleString()}</strong> pts · <strong>${u.streak}</strong> 🔥 · 🦺 ${state?.inventory.kevlar_vest || 0}` : 'Connecting...'}
          </span>
        </div>
        <div class="pref-actions">
          <button type="button" class="icon-btn ${prefs.audio ? '' : 'is-off'}" id="toggle-audio" aria-label="Toggle Sound">🔊</button>
          <button type="button" class="icon-btn ${prefs.haptics ? '' : 'is-off'}" id="toggle-haptics" aria-label="Toggle Haptics">📳</button>
        </div>
      </header>

      ${
        isDev
          ? `
        <div class="dev-bar">
          <span>DEV MOCK:</span>
          <select id="dev-puzzle-select" aria-label="Test Puzzle Type">
            <option value="wire_cut">Wire Cut</option>
            <option value="grid_surge">Grid Surge</option>
            <option value="frequency_lock">Frequency Lock</option>
            <option value="steady_hands">Steady Hands</option>
          </select>
          <select id="dev-mod-select" aria-label="Test Modifier">
            <option value="">No Trick</option>
            <option value="scrambled_wires">Scrambled</option>
            <option value="silent_fuse">Silent Fuse</option>
            <option value="fakeout">Fakeout</option>
          </select>
          <button type="button" id="dev-spawn-btn">Spawn</button>
        </div>`
          : ''
      }

      ${toastMsg ? `<div class="toast ${toastMsg.kind === 'error' ? 'is-error' : toastMsg.kind === 'success' ? 'is-success' : ''}">${escapeHtml(toastMsg.text)}</div>` : ''}

      <main>${bodyHtml}</main>
    </div>

    <nav class="bottom-nav" aria-label="Primary Navigation">
      <div class="bottom-nav-inner">
        <button type="button" class="nav-tab ${activeTab === 'bomb' ? 'is-active' : ''}" data-tab="bomb"><span class="tab-ico">💣</span>BOMB</button>
        <button type="button" class="nav-tab ${activeTab === 'drop' ? 'is-active' : ''}" data-tab="drop"><span class="tab-ico">🎯</span>DROP</button>
        <button type="button" class="nav-tab ${activeTab === 'shop' ? 'is-active' : ''}" data-tab="shop"><span class="tab-ico">⭐</span>SHOP</button>
        <button type="button" class="nav-tab ${activeTab === 'ranks' ? 'is-active' : ''}" data-tab="ranks"><span class="tab-ico">🏆</span>RANKS</button>
      </div>
    </nav>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.getElementById('toggle-audio')?.addEventListener('click', () => {
    prefs = { ...prefs, audio: !prefs.audio };
    setAudioEnabled(prefs.audio);
    savePrefs(prefs);
    if (prefs.audio) sfx.click();
    render();
  });

  document.getElementById('toggle-haptics')?.addEventListener('click', () => {
    prefs = { ...prefs, haptics: !prefs.haptics };
    setHapticsEnabled(prefs.haptics);
    savePrefs(prefs);
    render();
  });

  document.getElementById('dev-spawn-btn')?.addEventListener('click', () => {
    const pSel = document.getElementById('dev-puzzle-select') as HTMLSelectElement;
    const mSel = document.getElementById('dev-mod-select') as HTMLSelectElement;
    mockSpawnTestBomb(pSel.value as PuzzleType, (mSel.value || null) as ModifierId | null);
    resultState = null;
    pendingPassBombId = null;
    activeTab = 'bomb';
    refreshState();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sfx.click();
      haptic.select();
      activeTab = btn.dataset.tab as TabId;
      resultState = null;
      if (activeTab === 'ranks') refreshLeaderboard();
      render();
    });
  });

  document.getElementById('btn-start-pass')?.addEventListener('click', () => beginAttempt('pass'));
  document.getElementById('btn-start-defuse')?.addEventListener('click', () => beginAttempt('defuse'));
  document.getElementById('btn-refresh-bomb')?.addEventListener('click', () => refreshState(state?.activeBomb?.id));
  document.getElementById('btn-go-drop')?.addEventListener('click', () => {
    activeTab = 'drop';
    render();
  });
  document.getElementById('btn-dismiss-result')?.addEventListener('click', () => {
    resultState = null;
    render();
  });

  document.getElementById('btn-share-story')?.addEventListener('click', () => {
    const ok = shareStreakStory(
      resultState?.banked || 0,
      resultState?.streak || 1,
      state?.botUsername || 'DefusalBot',
    );
    if (!ok) showToast('Story sharing is available inside the Telegram mobile app.', 'info');
  });

  document.getElementById('btn-home-screen')?.addEventListener('click', () => {
    const ok = promptAddToHomeScreen();
    if (!ok) showToast('Add to Home Screen is available inside Telegram mobile.', 'info');
  });

  document.getElementById('btn-claim-badge')?.addEventListener('click', async () => {
    const ok = await claimBombSquadBadge();
    showToast(ok ? '🛡️ Bomb Squad emoji status applied!' : 'Emoji status requires Telegram Premium on mobile.', ok ? 'success' : 'info');
  });

  document.querySelectorAll<HTMLButtonElement>('[data-switch-bomb]').forEach((btn) => {
    btn.addEventListener('click', () => refreshState(btn.dataset.switchBomb));
  });

  // Pass / Drop form bindings
  const targetInput = document.getElementById('target-user-input') as HTMLInputElement | null;
  targetInput?.addEventListener('input', () => {
    selectedTarget = targetInput.value;
  });

  document.querySelectorAll<HTMLButtonElement>('[data-pick-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic.select();
      selectedTarget = `@${btn.dataset.pickTarget || ''}`;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-pick-mod]').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic.select();
      selectedModifier = (btn.dataset.pickMod || null) as ModifierId | null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic.select();
      selectedMode = btn.dataset.mode === 'async' ? 'async' : 'fast';
      render();
    });
  });

  const isNewDrop = activeTab === 'drop' && !pendingPassBombId;
  document.getElementById('btn-share-send')?.addEventListener('click', () => handlePassOrDrop(isNewDrop, true));
  document.getElementById('btn-direct-send')?.addEventListener('click', () => handlePassOrDrop(isNewDrop, false));

  // Shop bindings
  document.querySelectorAll<HTMLButtonElement>('[data-buy-item]').forEach((btn) => {
    btn.addEventListener('click', () => buyShopItem(btn.dataset.buyItem || ''));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-equip-card]').forEach((btn) => {
    btn.addEventListener('click', () => equipRoastCard(btn.dataset.equipCard || ''));
  });

  // Leaderboard scope bindings
  document.querySelectorAll<HTMLButtonElement>('[data-lb-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lbScope = btn.dataset.lbScope === 'chat' ? 'chat' : 'global';
      refreshLeaderboard();
    });
  });
}

async function bootstrap(): Promise<void> {
  initTelegramApp();
  bindAudioUnlock();
  prefs = await loadPrefs();
  setAudioEnabled(prefs.audio);
  setHapticsEnabled(prefs.haptics);
  render();
  await refreshState();
}

bootstrap();

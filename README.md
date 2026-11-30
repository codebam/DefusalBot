<p align="center">
  <img src="assets/welcome_photo.png" alt="DefusalBot — Pass · Defuse · Survive" width="640" />
</p>

<h1 align="center">💣 DefusalBot (<code>@DefusalBot</code>)</h1>

<p align="center">
  <strong>Asynchronous, group-chat-native hot-potato game deployed 100% on Telegram Serverless.</strong><br/>
  Drop ticking bombs on friends in any group or DM — beat a 15-second micro-puzzle to <b>Pass</b> (2x pot) or <b>Defuse</b> (bank 100%), or get publicly roasted when the fuse hits zero.
</p>

<p align="center">
  <a href="https://t.me/DefusalBot"><strong>▶ Play @DefusalBot on Telegram</strong></a>
  ·
  <a href="assets/demo.mp4"><strong>🎬 Watch HD MP4 Demo</strong></a>
</p>

---

## 🎬 Gameplay Demo

<p align="center">
  <img src="assets/demo.gif" alt="DefusalBot Gameplay Demo — Wire Cut, Frequency Lock, Grid Surge, Steady Hands, Stars Shop & Leaderboard" width="320" />
</p>

> Full 30fps H.264 video: [`assets/demo.mp4`](assets/demo.mp4)

---

## ⚡ Features

- **4 Deterministic 15s Micro-Puzzles** (server-seeded & anti-cheat verified):
  - **Wire Cut**: Overlapping woven Bezier neon cables + serial-number bomb manual logic (`1 -> 3` cuts as pot escalates).
  - **Frequency Lock**: 60fps HTML5 Canvas oscilloscope with shrinking target windows (`3` locks on Pass, `4` on Defuse).
  - **Grid Surge**: Rapid-fire `3×3` / `4×4` capacitor sequence memory matrix.
  - **Steady Hands**: `WebApp.Accelerometer` tilt stabilization with automatic pointer/touch drag fallback.
- **Escalating Risk / Reward**: Every pass doubles the pot (`100 -> 200 -> 400 -> 800...`), scales puzzle speed `+15%`, and rotates puzzle types.
- **Zero-Friction Viral Distribution**:
  - **Bot API 10.0+ Guest Mode** (`@DefusalBot drop @friend` in any chat without adding the bot).
  - **Inline Mode** & **Prepared Inline Sharing** (`savePreparedInlineMessage` + `WebApp.shareMessage`).
  - **Bot API 10.2 Ephemeral Messages** for clutter-free private feedback in groups.
  - **Live-updating bomb cards** (`editMessageText`) + public roast scorecards on detonation.
- **Telegram Stars (`XTR`) Sabotage Shop**:
  - 🙃 *Scrambled Wires* (15⭐) — flips target puzzle UI 180°.
  - 🔇 *Silent Fuse* (15⭐) — hides countdown timer during the puzzle.
  - 🎭 *Fakeout* (20⭐) — injects an amber decoy step/node into the puzzle.
  - 🦺 *Kevlar Vest* (50⭐) — auto-deflects the next incoming bomb back to sender with half fuse.
  - 🃏 *Custom Detonation Card* (30⭐) — unlocks premium public roast scorecard templates.

---

## 🧱 Architecture (100% Telegram Serverless)

- `tgcloud/schema.js` — Normalized SQLite tables (`users`, `bombs`, `bomb_history`, `inventory`, `transactions`) via `sdk/db`.
- `tgcloud/lib/game.js` — Pure-JS deterministic puzzle generator, anti-cheat verifier, pot/bounty/Kevlar Vest math, and Bot API HTML cards (zero runtime dependencies).
- `tgcloud/lib/service.js` — Atomic idempotent fuse expiration, detonation roast broadcasting, Kevlar Vest deflection, Stars fulfillment, and prepared inline sharing.
- `tgcloud/handlers/` — `message.js`, `guest_message.js`, `callback_query.js`, `inline_query.js`, `chosen_inline_result.js`, `pre_checkout_query.js`.
- `tgcloud/endpoints/` — `getState.js`, `startAttempt.js`, `submitAttempt.js`, `passBomb.js`, `resolveExpired.js`, `createStarInvoice.js`, `getLeaderboard.js`.
- `web/` — Lightweight TypeScript + Vite + HTML5 Canvas Mini App (~24 KB gzipped, built into `dist/` and hosted directly by Telegram Serverless).

---

## 🛠 Local Development & Testing

```bash
npm install

# Run pure-JS engine & anti-cheat unit tests
npm test

# Start local Mini App preview (auto-enables in-browser mock bridge outside Telegram)
npm run dev

# Type-check & build production bundle into dist/
npm run build
```

## 🚀 Deploy to Telegram Serverless

```bash
npx tgcloud login     # Link your @BotFather serverless CLI token
npx tgcloud status    # Check local vs cloud changes
npm run deploy        # Build web/ -> dist/ and push modules + static site
npx tgcloud migrate   # Apply tgcloud/schema.js changes to SQLite
npx tgcloud webhook   # Verify webhook sync with deployed handlers
```

### Required `@BotFather` Settings

1. **Serverless Hosting**: Enable Serverless on your bot and copy the deployed `https://app<app_id>.tgcloud.ai/` URL from `npx tgcloud push`.
2. **Main Mini App**: Set Main App URL to your `tgcloud.ai` URL (deep links `https://t.me/DefusalBot?startapp=bomb_<id>` open directly to the active bomb).
3. **Inline Mode**: `/setinline` (`@username (or leave blank for anyone)`) + `/setinlinefeedback` = **100%**.
4. **Guest Mode**: Enable Bot API 10.0+ Guest Mode so `@DefusalBot drop @friend` works in any chat.
5. **Commands** (`/setcommands`):
   ```text
   drop - Drop a ticking bomb on @username [fast|async]
   bag - Check your private sabotage kit & Kevlar Vests
   leaderboard - View group or global Bomb Squad rankings
   help - How to play DefusalBot
   ```

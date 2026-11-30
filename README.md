# DefusalBot (`@DefusalBot`)

Asynchronous, group-chat-native hot-potato game running 100% on **Telegram Serverless** (`@tgcloud/cli` v0.2.0+).

## Architecture

- `tgcloud/schema.js` — Normalized SQLite tables (`users`, `bombs`, `bomb_history`, `inventory`, `transactions`) via `sdk/db`.
- `tgcloud/lib/game.js` — Pure-JS deterministic puzzle generator (4 micro-puzzles), server-side anti-cheat verifier, pot/bounty/Kevlar Vest math, and Bot API rich HTML cards.
- `tgcloud/lib/service.js` — Atomic fuse expiration, detonation scorecard posting, Kevlar Vest auto-deflection, Telegram Stars fulfillment, ephemeral group notices, and `savePreparedInlineMessage` sharing.
- `tgcloud/handlers/` — `message.js`, `guest_message.js` (Bot API 10.0+ Guest Mode), `callback_query.js`, `inline_query.js`, `chosen_inline_result.js`, `pre_checkout_query.js`.
- `tgcloud/endpoints/` — `getState.js`, `startAttempt.js`, `submitAttempt.js`, `passBomb.js`, `resolveExpired.js`, `createStarInvoice.js`, `getLeaderboard.js`.
- `web/` — Lightweight TypeScript + Vite + HTML5 Canvas Mini App built into `dist/` and hosted directly by Telegram Serverless (`tgcloud.jsonc`).

## Local Development & Testing

```bash
# Run pure-JS engine & anti-cheat unit tests
npm test

# Start local Mini App preview (auto-enables mock serverless bridge outside Telegram)
npm run dev

# Type-check and build production bundle into dist/
npm run build
```

## Deploy to Telegram Serverless

1. **Scaffold / Install dependencies** (if starting fresh):
   ```bash
   npm create @tgcloud/bot DefusalBot
   npm install
   ```
2. **Link your bot token** (`@DefusalBot`):
   ```bash
   npx tgcloud login
   ```
3. **Check local vs cloud status**:
   ```bash
   npx tgcloud status
   ```
4. **Build frontend & push modules + static site**:
   ```bash
   npm run deploy
   # equivalent to: npm run build && npx tgcloud push
   ```
5. **Apply SQLite database schema migration**:
   ```bash
   npx tgcloud migrate
   ```
6. **Verify webhook sync**:
   ```bash
   npx tgcloud webhook
   ```

## Required `@BotFather` Settings

Configure `@DefusalBot` in `@BotFather`:

1. **Telegram Serverless**: Enable Serverless hosting on `@DefusalBot` and use the deployed `https://app<app_id>.tgcloud.ai/` URL printed by `npx tgcloud push`.
2. **Mini App (Main App)**: Set the Main Mini App URL to `https://app<app_id>.tgcloud.ai/` (direct deep links `https://t.me/DefusalBot?startapp=bomb_<id>` route straight to the bomb). Keep origin/domain protection enabled.
3. **Inline Mode**: `/setinline` -> enable inline mode (`@DefusalBot @friend`) and `/setinlinefeedback` -> **100%** (required so `chosen_inline_result` receives `inline_message_id` for live card updates).
4. **Guest Mode (Bot API 10.0+)**: Enable Guest Mode in `@BotFather` so `@DefusalBot drop @username` works in any chat even when the bot is not a member.
5. **Bot Commands**: `/setcommands`:
   ```
   drop - Drop a ticking bomb on @username [fast|async]
   bag - Check your private sabotage kit & Kevlar Vests
   leaderboard - View group or global Bomb Squad rankings
   help - How to play DefusalBot
   ```
6. **Telegram Stars (`XTR`)**: No external payment provider token is required — Telegram Stars invoices work natively out of the box.

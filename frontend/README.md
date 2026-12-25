# CineTaste frontend

React 19 + TypeScript + Vite SPA: films to tap on the front page, picks with their reasons (with or without an account), search, watchlist, history, a film's own page, and *You* with the taste chart, export and import.

How it should look, and why: [`../DESIGN.md`](../DESIGN.md).

## Scripts

```powershell
npm install
npm run dev          # http://localhost:5173 (proxies /api → :8000)
npm run build
npm run lint         # oxlint; any warning fails
npm run typecheck    # the app, then e2e/ and the config files
npm run test:a11y    # Playwright + axe (mocks, no backend required)
```

## Environment

Copy `.env.example`:

| Variable | Local | Production (Vercel) |
|----------|-------|---------------------|
| `VITE_API_BASE_URL` | `/api/v1` (proxy) | `/api/v1` (Vercel rewrite) |
| `VITE_SENTRY_DSN` | optional | optional |

See [`../docs/DEPLOY.md`](../docs/DEPLOY.md) and [`../docs/SOFT_LAUNCH_CHECKLIST.md`](../docs/SOFT_LAUNCH_CHECKLIST.md).

## Architecture (SPA)

```
src/
  api/           # fetch wrappers
  components/    # Stage, Cut, Reason and the other pieces in DESIGN.md
  features/      # auth, for-you, guest, onboarding, taste, theme, watch
  lib/           # pure functions: names, reasons, pictures, services
  pages/         # one file per route
  styles/        # tokens.css and one stylesheet per area
```

Deploy: `vercel.json` SPA rewrite + security headers. Root directory on Vercel should be **`frontend`**.

## Themes

Dark is the default. Light and high contrast have a switch in every footer, and *You*
also offers the device's own setting. All of them are values of the same tokens in
`styles/tokens.css`.

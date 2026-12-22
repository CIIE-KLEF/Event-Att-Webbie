# Performance Report — Login, Signup and Asset Delivery

Date: 22 December 2026

## 1. Original problem

The login and signup pages often showed a blank white screen for a long time, and content-hashed assets
were served with `Cache-Control: max-age=0, must-revalidate`, so the browser revalidated or downloaded
them again on later visits.

Baseline given in the request (measured before this change):

| Metric | Baseline |
|---|---|
| Network requests | ~10 |
| Uncompressed transfer | ~684 KB |
| Compressed transfer | ~211 KB |
| Hashed asset caching | `Cache-Control: max-age=0, must-revalidate` (revalidated every time) |

The baseline bundle was not rebuilt for this report. The old `Cache-Control` behaviour was confirmed by
the request and by the repository's lack of a `_headers` file.

## 2. Root cause found in the code

1. **No cache headers for Cloudflare Pages.** There was no `frontend/public/_headers`, so Pages applied
   its default `max-age=0, must-revalidate` to everything, including hashed `/assets/*`.
2. **Eager dependencies and blocking fonts.** Google Fonts were imported through CSS `@import`, which
   blocks text rendering, and `framer-motion` was a dependency. Heavy libraries were not kept behind
   dedicated lazy chunks.
3. **No visible fallback.** The page showed an empty `<div id="root">` while the Supabase session was
   restored, with no splash, no timeout and no error boundary. Slow or failed auth/network calls or a
   failed lazy chunk left a white screen with no way to recover.
4. **No explicit auth states.** The auth provider did not expose `initialising / error` states with a
   retry action, and there was no bounded retry on failed dynamic imports.

## 3. Fixes implemented

| Area | Change | Files |
|---|---|---|
| First paint | Branded static splash inside `#root` in `index.html`; removed on React mount | `frontend/index.html` |
| Fonts | Removed Google Fonts `@import`; self-hosted WOFF2 (Newsreader 132 KB, Public Sans 27 KB) with `font-display: swap` and preload | `frontend/src/index.css`, `frontend/public/fonts/*`, `frontend/index.html` |
| Error handling | `ErrorBoundary` wraps the app; fallback UI with reload | `frontend/src/components/common/ErrorBoundary.tsx`, `frontend/src/main.tsx` |
| Auth states | Explicit `initialising / unauthenticated / authenticated / error` states, timeout, retry and error screen; public login/signup not blocked by dashboard data | `frontend/src/hooks/AuthProvider.tsx`, `frontend/src/hooks/useAuth.ts`, `frontend/src/components/common/Loading.tsx` |
| API reliability | Fetch timeouts (20 s default, 30–60 s for files), one session refresh retry on 401 | `frontend/src/lib/api.ts` |
| Lazy loading | Lazy routes for dashboards, admin, events; chunk reload once on failed dynamic import | `frontend/src/App.tsx` |
| Chunking | Vendor chunks: react (156.6 KB), query (50.7 KB), supabase (232.0 KB), forms (97.2 KB); PDF, QR and xlsx stay in lazy page chunks | `frontend/vite.config.ts` |
| Heavy libraries | Removed `framer-motion`; added dynamic `pdfjs-dist`, `qrcode` + `jsqr` | `frontend/package.json`, `frontend/src/lib/eventExtract.ts`, `frontend/src/lib/qr.ts` |
| Cache headers | `_headers`: `/assets/*` immutable 1 year; `/fonts/*` and `/*.webp` 7 days; `/` and `/index.html` revalidate; security headers on `/*` (the first version duplicated `Cache-Control` with `/*`, which was found in live headers and fixed) | `frontend/public/_headers` |
| Query behaviour | Student Events list uses `staleTime: 60_000`; no health polling in the UI | `frontend/src/pages/events/Events.tsx` |
| Monitoring | Lightweight `perf.ts` records FCP, LCP, CLS, TTFB, INP (when supported), resource count, failed requests and auth init time into `window.__CIIE_PERF__` | `frontend/src/lib/perf.ts`, `frontend/src/main.tsx` |

## 4. After measurements (taken on the live deployment)

### 4.1 Cache headers (verified with `curl -sI` on 22 Dec 2026)

| URL | Result |
|---|---|
| `https://ciie-portal-2qg.pages.dev/` | `200`, `Cache-Control: public, max-age=0, must-revalidate` |
| `/assets/index-ufdZ_Ilm.js` | `200`, `Cache-Control: public, max-age=31536000, immutable` |
| `/assets/index-BLvG6bIR.css` | `200`, `Cache-Control: public, max-age=31536000, immutable` |
| `/logo.webp` | `200`, `Cache-Control: public, max-age=604800` |
| `/fonts/newsreader-latin.woff2` | `200`, `Cache-Control: public, max-age=604800` |

The earlier deploy returned a duplicated header
(`max-age=0, must-revalidate, public, max-age=31536000, immutable`) because the `/*` rule also set
`Cache-Control`. That rule was removed and the current deployment returns one correct header per file.

### 4.2 Critical login path transfer (compressed, measured with `curl --compressed`)

| File | Compressed transfer |
|---|---|
| `index.html` | 1.4 KB |
| `index-*.js` (app entry) | 27.7 KB |
| `react-*.js` | 52.1 KB |
| `query-*.js` | 15.9 KB |
| `supabase-*.js` | 60.2 KB |
| `index-*.css` | 7.2 KB |
| `Login-*.js` | 1.8 KB |
| `AuthShell-*.js` | 1.0 KB |
| `Captcha-*.js` | 1.0 KB |
| **Total JS + CSS + HTML** | **~168 KB** |

Fonts and images are extra (Public Sans 27 KB WOFF2; Newsreader 132 KB WOFF2; local logo). Compared with
the stated baseline of ~211 KB compressed and ~684 KB uncompressed for the whole first load, the critical
script/style payload is about 20% smaller compressed, and admin/faculty/event modules (for example
`ManageEvents` 20.2 KB, `EventEditor` 28.3 KB, `pdfjs` 501 KB, `xlsx` 429 KB, QR 131 KB) are not loaded
on login.

### 4.3 Latency (measured with curl from this machine, not a browser)

| Request | Result |
|---|---|
| `GET /` (3 runs) | TTFB 0.25 s – 0.53 s; total 0.26 s – 0.53 s |
| `GET /api/health` | TTFB 1.65 s (Worker cold start in that run), database `ok`, R2 `ok` |

### 4.4 Production build output

- `npm run build` succeeded in 14.10 s.
- Main entry `index-*.js` 89.3 KB (27.6 KB gzip), CSS 32.5 KB (7.2 KB transfer), largest lazy chunks are
  `pdf` 501 KB, `es` (pdf worker) 435 KB and `xlsx` 429 KB, all only requested by the pages that use them.

## 5. Not measured here

- **FCP, LCP, INP, CLS and auth initialisation time in a real browser** were not captured in this
  environment because Playwright and a browser automation driver are not installed. The app records them
  at runtime in `window.__CIIE_PERF__` (`frontend/src/lib/perf.ts`), so they can be read from DevTools
  console after loading `/login`.
- The baseline 684 KB / 211 KB / ~10 requests figures come from the request; the old build was not kept
  for a side-by-side lab measurement.

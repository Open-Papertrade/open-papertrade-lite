# Open Papertrade Lite

The core of Open Papertrade as one serverless Next.js app: sign-in, market and limit orders, the portfolio, history, the watchlist, price alerts, charts and account settings. There is no Python backend and no worker. The API lives in `src/app/api`, the data in Postgres (Neon in production), and prices come from Yahoo Finance.

The full app's AI coach, Model Signals, filings research, backtesting, leaderboard, friends, copy trading, reports, two-factor sign-in, API keys and profile photos are left out. Their pages and API calls are removed.

## Running it locally

```bash
npm install
npm run dev
```

The app runs on http://localhost:3000. Without `DATABASE_URL`, it runs Postgres inside the app (PGlite) and keeps the data in `.data/pglite`, so there is nothing else to install. Without SMTP settings, new accounts are verified at sign-up.

| Script | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm run start` | Production build, and serving it |
| `npm test` | All tests (an in-memory database; Yahoo and email are faked) |
| `LIVE_YAHOO=1 npx vitest run src/server/market/live.test.ts` | Checks the market code against real Yahoo |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run db:generate` | Writes a migration after a change to `src/server/db/schema.ts` |
| `npm run db:migrate` | Applies migrations to `DATABASE_URL` |

## Deploying for free

You need three free accounts: Neon (the database), Vercel (the app) and cron-job.org (the timer that checks alerts and orders during the day).

1. **Neon.** Create a project. On its dashboard, open **Connect**, turn on **Connection pooling**, and copy the connection string. Its host contains `-pooler`.
2. **Vercel.** Import this GitHub repository; Vercel detects Next.js and needs no build settings. Under **Environment Variables**, add:
   - `DATABASE_URL`: the Neon string from step 1.
   - `CRON_SECRET`: a long random string, for example from `openssl rand -hex 32`.

   Then deploy. The build runs `npm run vercel-build`, which brings the database's tables up to date before building, so every deploy migrates on its own.
3. **cron-job.org.** Create a job that calls `https://<your-app>.vercel.app/api/cron/tick` every 5 minutes, with the header `Authorization: Bearer <CRON_SECRET>`. Each call:
   - fills limit orders the price reached;
   - checks price alerts and emails the people whose alerts went off;
   - saves each account's daily value after the US close;
   - clears expired cache rows.

   `vercel.json` also runs the tick once a day on Vercel's own cron, so the daily values are saved even without cron-job.org.
4. **Email (optional).** For email verification, password reset and price alert emails, add these in Vercel (Settings, Environment Variables), then redeploy:
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`: your mail provider's SMTP login. Brevo's free plan works (`smtp-relay.brevo.com`, port 587, its SMTP login and an SMTP key), as does a Gmail address with an app password (`smtp.gmail.com`, port 587).
   - `EMAIL_FROM`: the sender address. It must be one your provider lets you send from (a verified sender in Brevo).
   - `APP_URL`: the app's public address, such as `https://your-app.vercel.app`, so the links in emails point there.

   With email set up, new accounts must open the link in their verification email before they can sign in (set `EMAIL_VERIFICATION=off` to skip that), and "Forgot password" emails a reset link that works once, for an hour. Accounts made before email was set up stay verified. Without these settings, accounts are verified at sign-up and "Forgot password" says email isn't set up.

All settings are listed in `.env.example`.

## How it works without a worker

- **Limit orders** are checked against Yahoo's minute bars from when the order was placed. When a bar reached the limit, the order fills at the limit price, or at the bar's opening price if it opened past the limit. The check runs whenever an account loads its holdings, orders or profile, or places a trade (at most every 30 seconds per account), and on every scheduled tick. An order placed while nobody is watching still fills at the right minute later on.
- **Price alerts** compare the current price on each tick, so they are only as quick as the cron-job.org schedule.
- **Market hours** come from each exchange's session times. Holidays and early closes come from Yahoo's market state for the S&P 500 and the Nifty 50.
- **Caching:** serverless instances share no memory, so quotes, exchange rates and company profiles are cached in the database (`cache_entries`).
- **Sign-in** uses a random token in an httpOnly cookie. The database stores only the token's SHA-256, and sessions last 30 days from the last visit.

## Limits of the free setup

- Vercel's free (Hobby) plan is for non-commercial use, and each request has a time limit. The tick stops early and reports what it skipped when it runs short.
- Yahoo Finance is unofficial and can throttle requests from cloud servers. If quotes stop loading, that is the usual cause.
- Neon's free plan pauses the database when nobody uses it. The first request after a pause takes a moment longer.
- This app has its own database. Accounts and trades from the full Django app don't carry over.

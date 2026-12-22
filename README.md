<div align="center">

<img src="public/icons/icon-192.png" width="76" alt="">

# Open Papertrade Lite

Practise trading Indian and US stocks and crypto with virtual money.<br>
One serverless Next.js app: no backend to run, free to host.

**[Open the app](https://open-papertrade-lite.vercel.app)**&emsp;**[Download for Android](https://github.com/Open-Papertrade/open-papertrade-lite/releases/latest/download/open-papertrade-lite.apk)**&emsp;**[Deploy your own](#deploy-it-for-free)**&emsp;**[See the full app](https://open-papertrade.vercel.app)**

![Next.js 16](https://img.shields.io/badge/Next.js-16-100e0c?style=flat-square&logo=nextdotjs&logoColor=white)
![Postgres on Neon](https://img.shields.io/badge/Postgres-Neon-100e0c?style=flat-square&logo=postgresql&logoColor=white)
![Deploys on Vercel](https://img.shields.io/badge/deploys%20on-Vercel-100e0c?style=flat-square&logo=vercel&logoColor=white)
[![Android app](https://img.shields.io/badge/Android-app-ff5c00?style=flat-square&logo=android&logoColor=white)](https://github.com/Open-Papertrade/open-papertrade-lite/releases/latest)

<br>

<img src="docs/screenshots/desktop-dashboard.png" alt="The dashboard on a desktop: account value, holdings, allocation, watchlist and recent activity">

<br><br>

<img src="docs/screenshots/phone-home.png" width="28%" alt="Home on a phone">&nbsp;
<img src="docs/screenshots/phone-trade.png" width="28%" alt="The order ticket on a phone">&nbsp;
<img src="docs/screenshots/phone-portfolio.png" width="28%" alt="The portfolio on a phone">

</div>

## What you can do

- **Trade** Indian and US stocks and crypto with market and limit orders, at live prices from Yahoo Finance.
- **Follow your portfolio:** its value, profit and loss, today's change and where your money sits.
- **Look back** over every trade, and export your history as a CSV file.
- **Watch** the stocks you care about, and get an email when a price alert goes off.
- **Read the charts:** candlesticks, indicators and drawing tools, with a saved layout for each symbol.
- **Trade with friends:** add them by username, see how they're doing and send them money.
- **Make it yours:** 10 display currencies, and dark, light or automatic themes.

Every account starts with $20,000 of virtual money. It's laid out for phones too, and installs on Android as an app. Reports, backtesting, the AI coach, filings research, copy trading and the leaderboard are in the [full app](https://open-papertrade.vercel.app).

## Run it on your machine

```bash
npm install
npm run dev
```

Open http://localhost:3000 and sign up. There's no database to install: without `DATABASE_URL` the app runs Postgres inside itself (PGlite) and keeps its data in `.data/pglite`.

<details>
<summary>Other scripts</summary>

| Script | What it does |
|---|---|
| `npm run build`, `npm run start` | Builds for production, and serves the build |
| `npm test` | Runs every test, on an in-memory database with Yahoo and email faked |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run db:generate` | Writes a migration after a change to `src/server/db/schema.ts` |
| `npm run db:migrate` | Applies the migrations to `DATABASE_URL` |
| `LIVE_YAHOO=1 npx vitest run src/server/market/live.test.ts` | Checks the market code against the real Yahoo |

</details>

## Deploy it for free

You need three free accounts: **Neon** for the database, **Vercel** for the app and **cron-job.org** for the timer.

1. **Neon:** create a project, open **Connect**, turn on **Connection pooling** and copy the connection string (its host contains `-pooler`).
2. **Vercel:** import this repository and add two environment variables:
   - `DATABASE_URL`: the string from Neon.
   - `CRON_SECRET`: any long random string, such as the output of `openssl rand -hex 32`.

   Then deploy. Each deploy brings the database's tables up to date before it builds.
3. **cron-job.org:** call `https://<your-app>.vercel.app/api/cron/tick` every 5 minutes, with the header `Authorization: Bearer <CRON_SECRET>`. Each call fills limit orders, checks price alerts, saves each account's daily value and clears old cache. Vercel also runs it once a day on its own (`vercel.json`).
4. **Email** is optional. Set it up to send verification, password reset and price alert emails.

<details>
<summary>Setting up email</summary>

Add these in Vercel under Settings, Environment Variables, then redeploy:

- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`: your mail provider's SMTP login. Brevo's free plan works (`smtp-relay.brevo.com`, port 587, with its SMTP login and an SMTP key), and so does Gmail with an app password (`smtp.gmail.com`, port 587).
- `EMAIL_FROM`: the sender address. It must be one your provider lets you send from.
- `APP_URL`: the app's public address, such as `https://your-app.vercel.app`, so links in emails point there.

Once email is set up, new accounts confirm their address before signing in (set `EMAIL_VERIFICATION=off` to skip this), and "Forgot password" sends a link that works once, for an hour. Accounts made earlier stay verified. Without email, accounts are verified at sign-up.

Every other setting is listed in `.env.example`.

</details>

## The Android app

**[Download the APK](https://github.com/Open-Papertrade/open-papertrade-lite/releases/latest/download/open-papertrade-lite.apk)** on your Android phone (7.0 or newer), open it and allow the install. The [release page](https://github.com/Open-Papertrade/open-papertrade-lite/releases/latest) has its checksum and signing fingerprint.

The app opens the live site full-screen, so every deploy reaches it with no new release. Its project lives outside this repository. `public/.well-known/assetlinks.json` lists the app's signing key, which is what lets it hide the browser bar. If the signing key changes, update the fingerprint there.

<details>
<summary>How it works without a server or worker</summary>

- **Limit orders** are checked against Yahoo's minute bars from when the order was placed. When a bar reached the limit, the order fills at the limit price, or at the bar's open if it opened past the limit. The check runs when an account loads its holdings, orders or profile, or places a trade (at most every 30 seconds), and on every tick. An order placed while nobody is watching still fills at the right minute.
- **Price alerts** are checked on each tick, so they're as quick as the cron-job.org schedule.
- **Market hours** come from each exchange's session times; holidays and early closes from Yahoo's market state for the S&P 500 and the Nifty 50.
- **Caching:** serverless instances share no memory, so quotes, exchange rates and company profiles are cached in the database.
- **Sign-in** uses a random token in an httpOnly cookie. The database keeps only its SHA-256, and a session lasts 30 days from the last visit.

</details>

<details>
<summary>Limits of the free setup</summary>

- Vercel's free plan is for non-commercial use, and each request has a time limit. A tick that runs short stops early and reports what it skipped.
- Yahoo Finance is unofficial and can throttle requests from cloud servers. If quotes stop loading, that's the usual cause.
- Neon's free plan pauses the database when nobody uses it, so the first request after a pause is slower.
- This app has its own database: accounts and trades from the full app don't carry over.

</details>

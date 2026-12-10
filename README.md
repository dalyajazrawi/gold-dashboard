# سِكّة

Arabic-first desk for reading gold structure from real candles. The interface is Arabic (right to left) with an English toggle. It is an educational view, not financial advice.

Prices are OANDA spot XAUUSD candles, the same series TradingView shows as OANDA:XAUUSD. The gold day starts at 17:00 New York. If the source does not answer, the screen shows an error and does not invent a price.

The chart marks the nearest unswept liquidity level above the last close and the nearest one below it. Candidates come from the loaded chart and from older daily, weekly, and monthly highs and lows (about two years of daily candles, plus a year of 4-hour candles). That history is fetched once and reused for five minutes. A round number is shown only when the nearest real level on that side is more than $15 away. Open daily and 4-hour order blocks and gaps stay on the chart through the current bar, drawn lighter than the chart's own zones. Entry, stop, and target prices do not use this extra history.

Every clock on the screen is Michigan time (America/Detroit), including daylight saving. Opening signals are buy or sell setups from the Asia, London, and New York opens: a break of the first 15 minutes, a liquidity sweep, or a demand or gap retest. Each one shows the entry, a stop of at least $10 (or about $5 when $10 would make the first target pay less than 1R), and the next chart zones at least $2 beyond entry. Levels within $1.50 are one zone. A missing target stays blank. A reached target is marked ✅ and a hit stop is marked ✕.

## Run

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

```bash
npm test
npm run lint
```

No API key is required. There are no environment variables.

## Stay online

A temporary Cloudflare quick tunnel stops when the machine running it goes idle, and the address changes every time it starts. A permanent address needs an always-on host.

Vercel cannot import an Origin repository. Connect a copy on GitHub, GitLab, or Bitbucket:

1. Create an empty GitHub repository and push this project to it.
2. Sign in at [vercel.com](https://vercel.com) with that same Git host.
3. Add a project, import the repository, and leave the framework preset as Next.js. Node.js 22.x matches `engines` in package.json.
4. Add no environment variables. Build command is `npm run build`. Deploy.

The site then stays on `https://<project>.vercel.app` without this session. The news route is a normal server fetch of the public Forex Factory week feed. Candles are not an OANDA account: each request opens a short TradingView WebSocket for `OANDA:XAUUSD` and closes it. Both run in a Node.js function (60 second limit). If TradingView refuses the host's address, the screen shows an error and does not invent a price.

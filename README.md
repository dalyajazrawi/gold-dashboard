# سِكّة

Arabic-first desk for reading gold structure from real candles. The interface is Arabic (right to left) with an English toggle. It is an educational view, not financial advice.

Prices are OANDA spot XAUUSD candles, the same series TradingView shows as OANDA:XAUUSD. The gold day starts at 17:00 New York. If the source does not answer, the screen shows an error and does not invent a price.

Every clock on the screen is Michigan time (America/Detroit), including daylight saving. Opening signals are buy or sell setups from the Asia, London, and New York opens: a break of the first 15 minutes, a liquidity sweep, or a demand or gap retest. Each one shows the entry, a stop of at least $10 (or about $5 when $10 would make the first target pay less than 1R), and liquidity targets at least $3 apart. A missing target stays blank. A reached target is marked ✅ and a hit stop is marked ✕.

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

No API key is required.

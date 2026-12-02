# سِكّة

Arabic-first desk for reading gold structure from real candles. The interface is Arabic (right to left) with an English toggle. It is an educational view, not financial advice.

Prices come from the OKX XAU-USDT perpetual. That is a real gold-USD contract. It is not the LBMA spot fix and not COMEX futures. If the source does not answer, the screen shows an error and does not invent a price.

Every clock on the screen is Michigan time (America/Detroit), including daylight saving. Opening signals are buy or sell setups from the Asia, London, and New York opens: a break of the first 15 minutes, a liquidity sweep, or a demand or gap retest. Each one shows the entry, stop, and only liquidity targets that already existed. A missing target stays blank.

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

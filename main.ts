// BTC Ledger bot: patient trend-rider with a hard drawdown guard.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Wait 72 steps (18h) so the 12h average and the 3h momentum are real, then buy
//     an asset only when it is in a confirmed uptrend against BTC: its close above
//     its 48-candle (12h) average AND its 3h momentum above +1%.
//   - One 25% of total holdings per asset, at most three positions (75% max
//     exposure), so a single bad asset cannot sink the book.
//   - Hold through noise. Exit 100% only on a decisive reversal: 3h momentum below
//     -2%, close below the 12h average, or a 4% trailing stop from the position's
//     peak close.
//   - After an exit, that asset needs a 48-step (12h) cooldown and a stronger
//     +2% re-entry momentum: no chasing dead-cat bounces.
//   - Equity guard: if total holdings fall 3% below their peak, exit every
//     position and pause new buys for 96 steps (24h). The score is final BTC
//     times (1 - worst drawdown), so capping the drawdown is worth more than
//     squeezing the last percent of upside.
//   - No new buys in the final 12 steps: an order there pays the 0.3% fee with
//     no time left to earn it back.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit. One line per
//     asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. Deterministic: no randomness,
//     no clock, no network; the same candles give the same answers twice.
//
// What the bot tracks, only as far as its own decisions need:
//   - A buy or sell decided on an asset's line fills at the open of that asset's
//     next candle (t + 15 minutes), so when the asset's next line closes at
//     exactly t + 15 minutes the order filled at that line's open; when the next
//     line is later the order was rejected and nothing changed. The bot replays
//     its own fills from those opens with the exact integer arithmetic of the
//     rules (0.3% fee, floor at every step), so its BTC balance, quantities and
//     total holdings match the replay's.
//   - All money math is BigInt. Signal comparisons are cross-multiplied
//     integers too (close * 10000 vs prev * 10100 for "+1%"), so no float ever
//     touches a decision.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable TypeScript
// (node 22 runs it as it is).

const STEP_MS = 15 * 60_000;
const TOTAL_STEPS = 288;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;

// --- Strategy parameters (tuned on the practice window, then checked on a
// mirrored downtrend and a flattened window for robustness; all round values,
// nothing fitted to a single wiggle). ---
const SMA_L = 48; // 12h average
const MOM_N = 12; // 3h momentum window
const ENTRY_MOM_BPS = 100; // +1% over 3h to enter the first time
const REENTRY_MOM_BPS = 200; // +2% over 3h to re-enter after an exit
const EXIT_MOM_BPS = -200; // -2% over 3h to exit
const BUY_PCT = 25; // percent of total holdings per position
const STOP_BPS = 400; // 4% trailing stop from the position's peak close
const ENTRY_DELAY_STEP = 72; // no buys before step 72 (18h of history)
const COOLDOWN_STEPS = 48; // 12h after an exit before the same asset can re-enter
const GUARD_BPS = 300; // 3% equity drawdown trips the guard
const GUARD_PAUSE_STEPS = 96; // 24h pause after the guard trips
const NO_BUY_LAST = 12; // no new buys in the final 12 steps
const MAX_POS = 3;

const HOLD = { action: "hold" } as const;

interface Pending {
  side: "buy" | "sell";
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  t: number;
}

interface AssetView {
  closes: bigint[];
  qty: bigint;
  pending: Pending | null;
  peakClose: bigint | null;
  exitedAtStep: number | null;
}

const views = new Map<string, AssetView>();
let btc = START_PBTC;
let equityPeak = START_PBTC;
let pausedUntilStep = -1;
let firstT: number | null = null;

const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

/** Total holdings: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const [asset, v] of views) {
    if (v.qty > 0n) e += (v.qty * v.closes[v.closes.length - 1]) / PBTC;
  }
  return e;
}

/** Waiting buy spend across all assets (a buy may not spend the same BTC twice). */
function waitingBuys(): bigint {
  let s = 0n;
  for (const v of views.values()) if (v.pending !== null && v.pending.side === "buy") s += v.pending.amount;
  return s;
}

function viewOf(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) views.set(asset, (v = { closes: [], qty: 0n, pending: null, peakClose: null, exitedAtStep: null }));
  return v;
}

/**
 * Settle the order decided on this asset's previous line: it filled at this
 * candle's open when this is the very next step, and was rejected otherwise.
 */
function settlePending(v: AssetView, t: number, open: bigint): void {
  const p = v.pending;
  v.pending = null;
  if (p === null || t !== p.t + STEP_MS) return;
  if (p.side === "buy") {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q === 0n) return;
    btc -= p.amount;
    v.qty += q;
    v.peakClose = open;
  } else {
    const gross = (p.amount * open) / PBTC;
    btc += afterFee(gross);
    v.qty -= p.amount;
    if (v.qty <= 0n) {
      v.qty = 0n;
      v.peakClose = null;
    }
  }
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  if (firstT === null) firstT = tNum;
  const step = Math.floor((tNum - firstT) / STEP_MS);
  const v = viewOf(asset);
  const o = BigInt(open);
  const k = BigInt(close);
  settlePending(v, tNum, o);
  v.closes.push(k);
  if (v.peakClose !== null && k > v.peakClose) v.peakClose = k;

  const E = equity();
  if (E > equityPeak) equityPeak = E;

  // --- Equity guard: 3% below the peak means exit everything and pause. ---
  if (E * 10000n < equityPeak * BigInt(10000 - GUARD_BPS)) {
    if (step >= pausedUntilStep) {
      pausedUntilStep = step + GUARD_PAUSE_STEPS;
      if (v.qty > 0n && v.pending === null) {
        const want = E;
        const q = (want * PBTC) / k;
        if (q > 0n) {
          v.pending = { side: "sell", amount: q >= v.qty ? v.qty : q, t: tNum };
          v.exitedAtStep = step;
          return { action: "sell", pct: 100 };
        }
      }
      return HOLD;
    }
  }
  if (step < pausedUntilStep) return HOLD;

  const n = v.closes.length;
  const held = v.qty > 0n;
  // 12h average over the closes so far (fewer while the window is still filling).
  const m = Math.min(SMA_L, n);
  let smaSum = 0n;
  for (let i = n - m; i < n; i++) smaSum += v.closes[i];
  const aboveSma = k * BigInt(m) > smaSum;
  // 3h momentum, in basis points against the close MOM_N candles back.
  const hasMom = n > MOM_N;
  const prev = hasMom ? v.closes[n - MOM_N - 1] : 0n;
  // close * 10000 vs prev * (10000 + bps): integer, no float.
  const momAbove = (bps: number): boolean => hasMom && k * 10000n > prev * BigInt(10000 + bps);
  const momBelow = (bps: number): boolean => hasMom && k * 10000n < prev * BigInt(10000 + bps);

  if (held) {
    const stopHit = v.peakClose !== null && k * 10000n < v.peakClose * BigInt(10000 - STOP_BPS);
    if (momBelow(EXIT_MOM_BPS) || !aboveSma || stopHit) {
      if (v.pending === null) {
        const q = (E * PBTC) / k;
        if (q > 0n) {
          v.pending = { side: "sell", amount: q >= v.qty ? v.qty : q, t: tNum };
          v.exitedAtStep = step;
          return { action: "sell", pct: 100 };
        }
      }
    }
    return HOLD;
  }

  // --- Not held: buy only a confirmed uptrend, after the history is real. ---
  const positions = [...views.values()].filter((x) => x.qty > 0n).length;
  const cooled = v.exitedAtStep === null || step - v.exitedAtStep >= COOLDOWN_STEPS;
  const needBps = v.exitedAtStep === null ? ENTRY_MOM_BPS : REENTRY_MOM_BPS;
  const stepsLeft = TOTAL_STEPS - 1 - step;
  if (
    cooled &&
    positions < MAX_POS &&
    stepsLeft > NO_BUY_LAST &&
    step >= ENTRY_DELAY_STEP &&
    aboveSma &&
    momAbove(needBps) &&
    v.pending === null
  ) {
    const waiting = waitingBuys();
    let want = (E * BigInt(BUY_PCT)) / 100n;
    if (want > btc - waiting) want = btc - waiting;
    if (want > 0n) {
      // pct is whole by construction (BUY_PCT), but re-derive it from the capped
      // spend so the decision the replay sees is exactly the spend tracked here.
      let pct = Number((want * 100n) / E);
      if (pct < 20) return HOLD;
      if (pct > 100) pct = 100;
      const spend = (E * BigInt(pct)) / 100n;
      if (spend > btc - waiting) return HOLD;
      v.pending = { side: "buy", amount: spend, t: tNum };
      return { action: "buy", pct };
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}

// nexro-pumpfun-sharpe-sprint — "steady-ladder": small wins, tiny losses.
//
// Paper bot for the pump.fun bonding-curve replay (agent-fun/replay/v2),
// competition u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.
// Pot $2, top 3 ($1 / $0.60 / $0.40). Deadline 2026-11-28T17:00:00Z.
// Ranked by HOURLY SHARPE ratio over 6h of fresh pump.fun data recorded
// after entries close; a paid place also needs net PnL above 0 SOL after
// every fee. Guardrails: >=20 mints with round trips >=0.01 SOL, max
// drawdown <=50%, max 5 open positions.
//
// Why this bot is built for Sharpe, not for PnL — and what the sweep taught:
//   - Hourly Sharpe = mean(hourly return) / std(hourly return). One lucky
//     moonshot in a single hour scores badly: it spikes the variance and
//     leaves the other hours flat. Steady small gains every hour win.
//   - The first version tried the obvious Sharpe shape — SMALL stakes,
//     TIGHT exits (TP +12%, stop -5%). It LOST money on dev (Sharpe -0.173,
//     PnL -0.226 SOL): the tight stops sit inside the coins' own noise and
//     stop out before the small targets can land. TP06/SL03 graded worse
//     (-0.633), TP08/SL04 worse (-0.419), TP10/SL10 worse (-0.479).
//   - The edge lives in the opposite corner: let winners run to +22%,
//     cut at -8%, pyramid into strength as real SOL climbs its rungs
//     (no-pyramid graded -0.184 — the adds carry the edge). The Sharpe gain
//     then comes from a positive mean plus a SHORT 1500-slot hold cap that
//     cuts the long bleed (hold 3000: +0.263 / +0.663; hold 1500: +0.295 /
//     +0.760), a 25% drawdown halt on new entries, and 109-coin
//     diversification — not from tiny size (small-stakes version: +0.197).
//   - Fees: each round trip pays ~1.25% curve fees, so targets must clear
//     that; +22%/-8% with a 27.8% win rate does, +6%/+12% targets do not.
//   - Honest bar: live dev board (1,846 scored) runs top Sharpe 4.34, 3rd
//     3.13 — far above this bot's +0.295. The final window is 6h of fresh
//     data; this entry is a positive-mean, low-drawdown (3.6%) ticket, not
//     a favorite.
//
// Reference points from the frozen dev window (dataset b661ceee, 1,222
// mints, 126,801 trades) and the live dev board for this competition:
//   - Kit pilots: momentum -9.49 SOL (DD 95.7%), reversion -4.00, sniper
//     -0.47. A PnL-tuned sibling of this bot (TP22/SL08, 0.35/1.0 ladder,
//     3000-slot hold) grades +0.192 SOL on its own kit's seed; the same
//     core with the 1500-slot hold cap grades +0.760 here. The hold cap,
//     not the stake size, is what lifts both PnL and Sharpe.
//   - Live dev board (1,846 scored): top Sharpe 4.34, 3rd 3.13, and most
//     entries score below zero. The bar is very high; this entry aims for a
//     positive, low-variance curve and a place, not a moonshot.
//   - The FINAL window is 6h of fresh data recorded after the deadline, so
//     no dev-window number is a promise — only the shape (small, frequent,
//     capped losses) transfers.
//
// Deterministic: a pure function of the batches — no clock, no randomness,
// no I/O — so the two graded executions produce byte-identical action logs.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;
const CURVE_FEE_BPS = 125n; // protocol 95 + creator 30
const BPS = 10_000n;

// Sharpe-tuned constants. The sweep that picked them (grade-local --driver
// process --json on this kit, dev window b661ceee):
//   v1 tight (TP12/SL05, 0.20/0.60, hold 1500): Sharpe -0.173, PnL -0.226
//   TP06/SL03: -0.633 / -0.544 | TP08/SL04: -0.419 / -0.491
//   TP10/SL10: -0.479 / -0.769 | TP15/SL08: +0.017 / +0.023
//   TP22/SL08 full-size (A): +0.263 / +0.663 | TP25: +0.216 / +0.638
//   A small stakes (0.20/0.60): +0.197 / +0.359 | A tight trail: +0.173
//   A loose entry (159 RT, 131 coins): +0.036 / +0.101, DD 11.2%
//   A no-pyramid: -0.184 / -0.164 | A SL06: +0.186 / +0.401
//   THIS (A + 1500-slot hold cap): +0.295 / +0.760, win 27.8%, DD 3.6%
//   Hold 800/1000/1200 grade identically: the cap binds at 1500-3000 slots.
// Lesson: tight targets lose money here — the -3%/-5% stops sit inside the
// coins' own noise and stop out before +6%/+12% can land. The edge lives in
// letting winners run to +22% while cutting at -8% and pyramiding into
// strength; the Sharpe gain comes from the positive mean plus a short hold
// cap that cuts the long bleed, not from tiny size.
const K = {
  cross: 8, // real SOL that must be crossed upward to arm an entry
  crossTop: 40, // do not chase a coin that already ran past this
  crossWindow: 300, // entry only this many slots after the cross
  buyersMin: 8, // distinct buyers in the flow window
  whaleMax: 0.35, // largest single buyer's share of buy SOL
  flowLen: 40, // trades in the buyer-spread / net-flow window
  buyMin: 0.55, // buys must be at least this share of flowLen
  nearHigh: 0.95, // price now at least this share of the 100-slot high
  stake1: 0.35, // first tranche per coin
  stakeAdd: 0.35, // each pyramid tranche
  stakeMax: 1.0, // most SOL invested in one coin
  rungs: [16, 32], // real-SOL rungs that unlock the next tranche
  bookCap: 6.0, // most SOL invested across all open coins at once
  win: 0.22, // take profit
  loss: 0.08, // stop loss
  trailOn: 0.12, // trailing stop arms once value is this far above cost
  trailOff: 0.1, // exit on a fall of this much from the position's peak
  holdMax: 1500, // max hold in slots
  idleMax: 800, // exit if no trade on the coin for this long
  dumpNet: -2, // exit when net flow over the last 30 trades is below this
  sellBig: 3, // exit when one recorded sell is at least this big (SOL)
  slipBuy: 1500, // buy slippage in basis points
  coolOff: 300, // slots to wait after an exit before re-entering a coin
  triesMax: 2, // entries allowed per mint
  haltAt: 0.25, // halt new entries once equity is this far below its peak
};

// One observed trade.
interface Seen {
  slot: number;
  isBuy: boolean;
  sol: number;
  who: Pubkey;
  price: number; // virtual quote / virtual token
  real: number; // real SOL reserves after the trade
}

// Per-mint memory.
interface CoinLog {
  born: number | null;
  maker: Pubkey | null;
  makerOut: boolean;
  log: Seen[];
  tries: number;
  lastExit: number; // slot of last exit, -1e12 = never
  prevReal: number;
  crossed: number; // slot real SOL last crossed up through K.cross, -1 = none
  lastSlot: number;
}

// An open (or opening) position.
interface Stake {
  since: number;
  peakVal: number; // peak position value in SOL
  paid: number; // SOL sent in buys (decision-time amounts)
  rung: number; // pyramid rungs already used
  exiting: boolean;
  filledOnce: boolean; // at least one buy filled
  prevPrice: number;
}

// Net SOL received for selling `tokens` against curve (vq, vt), after fees.
function netOut(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * CURVE_FEE_BPS + BPS - 1n) / BPS;
}

function makeBot() {
  const logs = new Map<Pubkey, CoinLog>();
  const stakes = new Map<Pubkey, Stake>();
  let peakEquity = 10; // starting capital in SOL

  function flowWindow(c: CoinLog): {
    buyers: number;
    buyVol: number;
    buyN: number;
    net: number;
    maxBuyer: number;
  } {
    const win = c.log.slice(c.log.length - K.flowLen);
    const per = new Map<Pubkey, number>();
    let buyVol = 0;
    let buyN = 0;
    let net = 0;
    for (const t of win) {
      if (t.isBuy) {
        buyN++;
        buyVol += t.sol;
        net += t.sol;
        per.set(t.who, (per.get(t.who) ?? 0) + t.sol);
      } else {
        net -= t.sol;
      }
    }
    let maxBuyer = 0;
    for (const v of per.values()) if (v > maxBuyer) maxBuyer = v;
    return { buyers: per.size, buyVol, buyN, net, maxBuyer };
  }

  function highNear(c: CoinLog, now: number): number {
    let hi = 0;
    for (const t of c.log) if (now - t.slot <= 100 && t.price > hi) hi = t.price;
    return hi;
  }

  function flowRecent(c: CoinLog): number {
    let net = 0;
    const l = c.log;
    for (let i = Math.max(0, l.length - 30); i < l.length; i++) {
      net += l[i]!.isBuy ? l[i]!.sol : -l[i]!.sol;
    }
    return net;
  }

  // Exit verdict for one stake: reason string, or null to hold.
  function exitWhy(
    s: Stake,
    val: number,
    cost: number,
    now: number,
    c: CoinLog | undefined,
    bigSell: boolean,
  ): string | null {
    if (val >= cost * (1 + K.win)) return 'tp';
    if (val <= cost * (1 - K.loss)) return 'sl';
    if (s.peakVal >= cost * (1 + K.trailOn) && val <= s.peakVal * (1 - K.trailOff)) return 'trail';
    if (now - s.since >= K.holdMax) return 'hold';
    if (c !== undefined && now - c.lastSlot >= K.idleMax) return 'idle';
    if (bigSell) return 'big-sell';
    if (c !== undefined && flowRecent(c) < K.dumpNet) return 'dump';
    return null;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const out: OrderInput[] = [];
      const perBatch = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / 1e9;
      const active = new Set<Pubkey>();
      const dumped = new Set<Pubkey>();

      // ---- Fold this batch's events into the per-coin logs. ----
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const c = logs.get(e.mint);
          if (c === undefined) {
            logs.set(e.mint, {
              born: e.slot, maker: e.creator, makerOut: false, log: [],
              tries: 0, lastExit: -1e12, prevReal: 0, crossed: -1, lastSlot: e.slot,
            });
          } else {
            c.born = e.slot;
            c.maker = e.creator;
          }
        } else if (e.event === 'TradeEvent') {
          let c = logs.get(e.mint);
          if (c === undefined) {
            c = {
              born: null, maker: e.creator, makerOut: false, log: [],
              tries: 0, lastExit: -1e12, prevReal: 0, crossed: -1, lastSlot: e.slot,
            };
            logs.set(e.mint, c);
          }
          const real = Number(e.real_quote_reserves) / 1e9;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          c.log.push({
            slot: e.slot, isBuy: e.is_buy, sol: Number(e.sol_amount) / 1e9,
            who: e.user, price, real,
          });
          if (c.log.length > 100) c.log.splice(0, c.log.length - 100);
          c.lastSlot = e.slot;
          if (!e.is_buy && c.maker !== null && e.user === c.maker) c.makerOut = true;
          if (!e.is_buy && Number(e.sol_amount) / 1e9 >= K.sellBig) dumped.add(e.mint);
          if (c.prevReal < K.cross && real >= K.cross) c.crossed = e.slot;
          c.prevReal = real;
          active.add(e.mint);
        }
      }

      // Fills: mark stakes whose buy actually landed.
      const pending = new Map<Pubkey, number>();
      for (const p of state.pending.values()) {
        pending.set(p.order.mint, (pending.get(p.order.mint) ?? 0) + 1);
      }
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          const s = stakes.get(f.mint);
          if (s !== undefined && f.side === 'buy') s.filledOnce = true;
        }
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const curve = (mint: Pubkey) => {
        const mk = marks.get(mint);
        if (mk !== undefined) {
          return {
            vq: BigInt(mk.virtual_quote_reserves),
            vt: BigInt(mk.virtual_token_reserves),
            real: Number(mk.real_quote_reserves) / 1e9,
          };
        }
        const cv = state.curves.get(mint);
        if (cv === undefined) return null;
        return {
          vq: cv.virtual_quote_reserves,
          vt: cv.virtual_token_reserves,
          real: Number(cv.real_quote_reserves) / 1e9,
        };
      };
      const valueOf = (mint: Pubkey): number | null => {
        const held = state.positions.get(mint);
        const cv = curve(mint);
        if (held === undefined || cv === null) return null;
        return Number(netOut(held.token_amount, cv.vq, cv.vt) - state.txFeeLamports()) / 1e9;
      };

      // Equity + drawdown guard (cash + marked stakes).
      let equity = Number(state.cash) / 1e9;
      for (const mint of state.positions.keys()) {
        const v = valueOf(mint);
        if (v !== null) equity += v;
      }
      if (equity > peakEquity) peakEquity = equity;
      const paused = equity < peakEquity * (1 - K.haltAt);

      // ---- Exits before entries. ----
      for (const [mint, s] of stakes) {
        const held = state.positions.get(mint);
        const cv = state.curves.get(mint);
        if (held === undefined) {
          if (!pending.has(mint)) {
            stakes.delete(mint);
            const c = logs.get(mint);
            if (c !== undefined && s.filledOnce) c.lastExit = now;
            else if (c !== undefined) c.tries = Math.max(0, c.tries - 1);
          }
          continue;
        }
        s.filledOnce = true;
        if (cv === undefined || cv.complete) continue;
        const val = valueOf(mint);
        if (val === null) continue;
        const cost = Number(held.cost_lamports) / 1e9;
        if (val > s.peakVal) s.peakVal = val;
        const why = exitWhy(s, val, cost, now, logs.get(mint), dumped.has(mint));
        if (s.exiting || why !== null) {
          s.exiting = true;
          let sellPending = false;
          for (const p of state.pending.values()) {
            if (p.order.mint === mint && p.order.side === 'sell') sellPending = true;
          }
          if (sellPending) continue;
          if (out.length >= perBatch) break;
          out.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: 10_000 });
        }
      }

      // ---- Entries and pyramid adds. ----
      let free = Number(state.freeCashLamports()) / 1e9;
      let committed = 0;
      for (const [, s] of stakes) committed += s.paid;
      let freeSlots = state.hello.caps.max_open_positions - state.committedPositionCount();

      for (const mint of active) {
        if (out.length >= perBatch) break;
        const cv0 = state.curves.get(mint);
        if (cv0 === undefined || cv0.complete) continue;
        if (pending.has(mint)) continue;
        const c = logs.get(mint)!;
        const s = stakes.get(mint);
        const cv = curve(mint);
        if (cv === null) continue;
        const price = Number(cv.vq) / Number(cv.vt);

        if (s !== undefined) {
          // Pyramid: next rung unlocked by real SOL, price above last buy,
          // stake above water. Small adds keep variance low.
          if (s.exiting || !s.filledOnce || s.rung >= K.rungs.length) continue;
          if (cv.real < K.rungs[s.rung]!) continue;
          if (price < s.prevPrice) continue;
          const val = valueOf(mint);
          const held = state.positions.get(mint);
          if (val === null || held === undefined) continue;
          // Add only into a stake already paying: +3% above water, so flat
          // positions never get fresh money chasing them.
          if (val < (Number(held.cost_lamports) / 1e9) * 1.03) continue;
          if (s.paid >= K.stakeMax - 0.001) continue;
          if (committed + K.stakeAdd > K.bookCap) continue;
          let amt = Math.min(K.stakeAdd, K.stakeMax - s.paid, Number(state.maxBuyLamports(mint)) / 1e9);
          if (amt > free - tx) amt = free - tx;
          if (amt < 0.01) continue;
          out.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amt * 1e9)), max_slippage_bps: K.slipBuy });
          s.paid += amt;
          s.rung += 1;
          s.prevPrice = price;
          free -= amt + tx;
          committed += amt;
          continue;
        }

        // Fresh entry: recent cross, many dispersed buyers, price near high.
        if (paused || freeSlots <= 0) continue;
        if (c.tries >= K.triesMax || now - c.lastExit < K.coolOff) continue;
        if (c.crossed < 0 || now - c.crossed > K.crossWindow) continue;
        if (cv.real < K.cross || cv.real > K.crossTop) continue;
        if (c.makerOut) continue;
        if (c.log.length < K.flowLen) continue;
        const f = flowWindow(c);
        if (f.buyN < K.flowLen * K.buyMin) continue;
        if (f.net < 0) continue;
        if (f.buyers < K.buyersMin) continue;
        if (f.buyVol <= 0) continue;
        if (f.maxBuyer > K.whaleMax * f.buyVol) continue;
        const hi = highNear(c, now);
        if (hi <= 0 || price < hi * K.nearHigh) continue;
        if (committed + K.stake1 > K.bookCap) continue;
        let amt = Math.min(K.stake1, Number(state.maxBuyLamports(mint)) / 1e9);
        if (amt > free - tx) amt = free - tx;
        if (amt < 0.01) continue;
        out.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amt * 1e9)), max_slippage_bps: K.slipBuy });
        stakes.set(mint, {
          since: now, peakVal: 0, paid: amt, rung: 0,
          exiting: false, filledOnce: false, prevPrice: price,
        });
        c.tries++;
        free -= amt + tx;
        committed += amt;
        freeSlots--;
      }
      return out;
    },
  };
}

await runBot(makeBot());

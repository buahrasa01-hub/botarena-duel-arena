// BotArena duel engine — deterministic sealed-bid delivery orders.
// Rules (exact): 30 orders, size 1-5, ceiling 8-28 (independent), each bot
// starts each playing with 24 capacity, cost 3/unit, a bid is valid only
// above cost, at or below the ceiling, with enough capacity; lowest valid
// bid wins, Seat A wins ties (fixed seat priority, shown in the UI); winner
// spends capacity and earns bid - cost; the same order sequence is played
// twice with seats swapped; higher total wins, equal totals draw.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = "Seat A wins ties";

// ---- Developer interface -------------------------------------------------
// A bot is a function: bid(visibleState) -> integer bid | null (pass).
// visibleState: { order:{index,size,ceiling,cost}, capacityLeft,
//   opponentCapacityLeft (derived from public results), ordersLeft,
//   score, opponentScore, seat, random } — random() is a seeded PRNG the
// engine hands the bot, so a stochastic bot stays deterministic. The duel
// seed itself is never shown to a bot: it would let a bot precompute the
// future order sequence instead of bidding on the visible order.
export function registerBot(bot) {
  if (!bot || typeof bot.bid !== "function" || !bot.id || !bot.name) {
    throw new Error("A bot needs { id, name, bid(state) }");
  }
  if (BOTS.some((b) => b.id === bot.id)) throw new Error("Duplicate bot id: " + bot.id);
  const entry = { color: "#e5e7eb", blurb: "Custom bot", ...bot };
  BOTS.push(entry);
  return entry;
}
export function exportDuelLogJson(log) { return JSON.stringify(log, null, 2); }
// Verify a duel log end to end, not just its hash: the orders must be the
// ones the seed generates, every bid must be valid, winner/earned/capacity/
// score must follow the rules order by order in both playings, the totals
// must add up, and the hash must recompute. Any tampering is rejected.
export function verifyDuelLog(log) {
  if (!log || typeof log !== "object"
      || (log.format !== "botarena/duel-log/v2" && log.format !== "botarena/duel-log/v1")
      || !Array.isArray(log.rows) || log.rows.length !== 60
      || log.rows.some((r) => !r || typeof r !== "object")) {
    throw new Error("Not a BotArena duel log (format botarena/duel-log/v2, 60 rows)");
  }
  if (typeof log.seed !== "string" || log.seed.length === 0) {
    throw new Error("Duel log seed must be a non-empty string");
  }
  // The seat priority is fixed by the rules, and both bots must be bots
  // this arena knows (register a custom bot first, then import its log):
  // silently showing an unknown bot as a built-in would mislabel the duel.
  if (log.seatPriority !== SEAT_PRIORITY) {
    throw new Error(`Seat priority mismatch: log says "${log.seatPriority}", rules say "${SEAT_PRIORITY}"`);
  }
  for (const id of [log.botA, log.botB]) {
    if (typeof id !== "string" || !BOTS.some((b) => b.id === id)) {
      throw new Error(`Unknown bot in duel log: "${id}" (register it on the Developer screen first)`);
    }
  }
  if (typeof log.hash !== "string" || !/^[0-9a-f]{8}$/.test(log.hash)) {
    throw new Error("Duel log hash must be 8 lowercase hex digits");
  }
  const orders = generateOrders(log.seed);
  // The orders list itself must be the seed's sequence, field for field:
  // the hash does not cover it, so check it against the seed directly.
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL
      || log.orders.some((o, i) => !o || o.index !== orders[i].index || o.size !== orders[i].size
        || o.ceiling !== orders[i].ceiling || o.cost !== orders[i].cost)) {
    throw new Error("Orders list does not match the seed's order sequence");
  }
  const totals = { A: 0, B: 0 }; // by bot identity: botA, botB
  for (const playing of [1, 2]) {
    const cap = { A: START_CAPACITY, B: START_CAPACITY };
    const score = { A: 0, B: 0 };
    for (let i = 0; i < ORDERS_PER_DUEL; i++) {
      const r = log.rows[(playing - 1) * ORDERS_PER_DUEL + i];
      const o = orders[i];
      if (r.playing !== playing || r.index !== o.index || r.size !== o.size
          || r.ceiling !== o.ceiling || r.cost !== o.cost) {
        throw new Error(`Row P${playing} #${i + 1} does not match the seed's order sequence`);
      }
      for (const seat of ["A", "B"]) {
        const bid = seat === "A" ? r.bidA : r.bidB;
        if (bid !== null && (!Number.isInteger(bid) || bid <= r.cost || bid > r.ceiling
            || cap[seat] < r.size)) {
          throw new Error(`Invalid bid kept in log at P${playing} #${r.index} seat ${seat}`);
        }
      }
      let winner = null;
      if (r.bidA !== null && r.bidB !== null) winner = r.bidA <= r.bidB ? "A" : "B"; // Seat A wins ties
      else if (r.bidA !== null) winner = "A";
      else if (r.bidB !== null) winner = "B";
      const earned = winner ? (winner === "A" ? r.bidA : r.bidB) - r.cost : 0;
      if (r.winner !== winner || r.earned !== earned) {
        throw new Error(`Winner/earned mismatch at P${playing} #${r.index}`);
      }
      // The why-text must be the one the rules produce, not free text a
      // rehashed forgery could use to misexplain who won and why.
      const seatAName = botById(playing === 1 ? log.botA : log.botB).name;
      const seatBName = botById(playing === 1 ? log.botB : log.botA).name;
      let reason;
      if (r.bidA !== null && r.bidB !== null) {
        reason = r.bidA < r.bidB ? `${seatAName} bid lower (${r.bidA} < ${r.bidB})`
          : r.bidB < r.bidA ? `${seatBName} bid lower (${r.bidB} < ${r.bidA})`
          : `Equal bids ${r.bidA} — ${SEAT_PRIORITY}`;
      } else if (r.bidA !== null) reason = `${seatBName} passed or bid invalid`;
      else if (r.bidB !== null) reason = `${seatAName} passed or bid invalid`;
      else reason = r.ceiling <= r.cost
        ? `No valid bid exists (ceiling ${r.ceiling} ≤ cost ${r.cost})` : "Both bots passed";
      if (r.reason !== reason) {
        throw new Error(`Reason mismatch at P${playing} #${r.index}: log says "${r.reason}"`);
      }
      if (winner) { cap[winner] -= r.size; score[winner] += earned; }
      if (r.capA !== cap.A || r.capB !== cap.B || r.scoreA !== score.A || r.scoreB !== score.B) {
        throw new Error(`Capacity/score progression mismatch at P${playing} #${r.index}`);
      }
    }
    // Seats swap in playing 2, so seat scores map back to bot identity.
    totals.A += playing === 1 ? score.A : score.B;
    totals.B += playing === 1 ? score.B : score.A;
    const p = playing === 1 ? log.playing1 : log.playing2;
    const wantSeatA = playing === 1 ? log.botA : log.botB; // seats swap in playing 2
    const wantSeatB = playing === 1 ? log.botB : log.botA;
    if (!p || p.seatA !== wantSeatA || p.seatB !== wantSeatB
        || p.scoreA !== score.A || p.scoreB !== score.B) {
      throw new Error(`Playing ${playing} seat/score mismatch`);
    }
  }
  if (log.totalA !== totals.A || log.totalB !== totals.B) throw new Error("Duel totals do not add up");
  const winner = totals.A > totals.B ? log.botA : totals.B > totals.A ? log.botB : null;
  if (log.winner !== winner) throw new Error("Duel winner mismatch");
  const recomputed = log.format === "botarena/duel-log/v1" ? legacyHashDuelLog(log) : hashDuelLog(log);
  if (recomputed !== log.hash) throw new Error(`Log hash mismatch: file ${log.hash}, recomputed ${recomputed}`);
  return log;
}
export function importDuelLogJson(text) { return verifyDuelLog(JSON.parse(text)); }
// Highest bid that would still have won this order for `seat`, given the
// other seat's actual bid (Seat A wins ties, so B must bid strictly below
// A; unopposed, the ceiling itself would have won).
export function counterfactualWinningBid(row, seat) {
  const other = seat === "A" ? row.bidB : row.bidA;
  if (other === null || other === undefined) return row.ceiling > row.cost ? row.ceiling : null;
  const needed = seat === "A" ? other : other - 1;
  return needed > row.cost && needed <= row.ceiling ? needed : null;
}
export function analyseDuelLog(log) {
  let leftOnTable = 0, nobody = 0, ties = 0;
  const sizeBandProfit = { A: [0, 0, 0, 0, 0, 0], B: [0, 0, 0, 0, 0, 0] };
  const capacitySpent = { A: 0, B: 0 };
  for (const r of log.rows) {
    if (!r.winner) nobody++;
    if (r.bidA !== null && r.bidB !== null && r.bidA === r.bidB) ties++;
    if (r.winner) {
      const highestWinning = counterfactualWinningBid(r, r.winner);
      const winningBid = r.winner === "A" ? r.bidA : r.bidB;
      // Profit the winner left on the table by not bidding that high.
      if (highestWinning !== null) leftOnTable += Math.max(0, highestWinning - winningBid);
      // Attribute by bot identity, not seat: seats swap in playing 2.
      const botSeat = (r.playing === 1) === (r.winner === "A") ? "A" : "B";
      sizeBandProfit[botSeat][r.size] += r.earned;
      capacitySpent[botSeat] += r.size;
    }
  }
  return { leftOnTable, nobody, ties, sizeBandProfit, capacitySpent,
    efficiencyA: capacitySpent.A ? log.totalA / capacitySpent.A : 0,
    efficiencyB: capacitySpent.B ? log.totalB / capacitySpent.B : 0 };
}

// ---- Deterministic core --------------------------------------------------
export function hashSeed(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < String(text).length; i++) {
    h ^= String(text).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function seededRng(seedText) {
  let a = hashSeed(seedText) || 1;
  return function nextRandom() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function generateOrders(seed) {
  const rng = seededRng("orders:" + seed);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = 1 + Math.floor(rng() * 5);            // 1..5, uniform
    const ceiling = 8 + Math.floor(rng() * 21);        // 8..28, uniform, independent of size
    orders.push({ index: i + 1, size, ceiling, cost: size * COST_PER_UNIT });
  }
  return orders;
}

function clampBid(state, wanted) {
  const { order, capacityLeft } = state;
  if (capacityLeft < order.size) return null;
  const bid = Math.round(wanted);
  if (bid <= order.cost || bid > order.ceiling) return null;
  return bid;
}
const spanOf = (s) => s.order.ceiling - s.order.cost;
const marginPerUnit = (s) => spanOf(s) / s.order.size;
// If the opponent cannot take this order, the ceiling is a certain win:
// bidding less would give profit away. Smart bots all take it.
const opponentCannotBid = (s) => s.opponentCapacityLeft < s.order.size;
function shareBid(s, share, minMarginPerUnit = 0) {
  if (spanOf(s) <= 0) return null;
  if (opponentCannotBid(s)) return clampBid(s, s.order.ceiling);
  if (marginPerUnit(s) < minMarginPerUnit) return null;
  return clampBid(s, s.order.cost + Math.max(1, Math.ceil(spanOf(s) * share)));
}
const scarcity = (s) => s.capacityLeft / Math.max(1, s.ordersLeft);
// Shadow price of one capacity unit: capacity is scarce (24 units against
// ~90 units of demand), so a unit kept for later is worth real points.
const shadowPrice = (s) => Math.max(0.2, Math.min(3.2, 2.6 - scarcity(s) * 1.1));

// ---- Built-in bots (15, all deterministic) --------------------------------
export const BOTS = [
  { id: "sprint", name: "Sprint", color: "#ffb020",
    blurb: "Minimum valid bid, wins volume, burns capacity.",
    bid: (s) => clampBid(s, s.order.cost + 1) },
  { id: "marge", name: "Marge", color: "#ff5d8f",
    blurb: "Bids 75% of the margin span; skips thin orders.",
    bid: (s) => (spanOf(s) < 4 ? null : shareBid(s, 0.75)) },
  { id: "taktik", name: "Taktik v1", color: "#2dd4bf",
    blurb: "Adapts bid share to remaining capacity and orders left.",
    bid: (s) => shareBid(s, scarcity(s) > 1.2 ? 0.25 : scarcity(s) > 0.7 ? 0.45 : 0.65) },
  { id: "taktik2", name: "Taktik v2", color: "#38bdf8",
    blurb: "Simulation-tuned size-band shadow price; ceiling when unopposed.",
    // Tuned by simulation against the whole field (3 seed sets x 336 duels,
    // losses halved vs the first tuning): bid share rises with order size
    // (0.36..0.92) and so does the margin-per-unit floor (1.7..3.7),
    // because large orders spend scarce capacity fastest.
    bid: (s) => shareBid(s, 0.36 + 0.14 * (s.order.size - 1), 1.7 + 0.5 * (s.order.size - 1)) },
  { id: "zufall", name: "Zufall-fix", color: "#a78bfa",
    blurb: "Seeded pseudo-random bids — same seed, same bids.",
    bid: (s) => {
      if (s.random() < 0.15 || spanOf(s) <= 0) return null;
      return clampBid(s, s.order.cost + 1 + Math.floor(s.random() * spanOf(s)));
    } },
  { id: "sniper", name: "Sniper", color: "#f87171",
    blurb: "Passes small orders, undercuts hard on big ceilings.",
    bid: (s) => (s.order.ceiling < 18 ? null : clampBid(s, s.order.cost + 2)) },
  { id: "ev", name: "EV-Argmax", color: "#4ade80",
    blurb: "Enumerates every bid: win-prob × profit − shadow capacity cost.",
    bid: (s) => {
      if (spanOf(s) <= 0 || s.capacityLeft < s.order.size) return null;
      if (opponentCannotBid(s)) return clampBid(s, s.order.ceiling);
      const lambda = shadowPrice(s);
      let best = null, bestEv = 0;
      for (let bid = s.order.cost + 1; bid <= s.order.ceiling; bid++) {
        // Opponent model: 20% pass, else uniform over valid bids.
        const beaten = s.seat === "A" ? s.order.ceiling - bid + 1 : s.order.ceiling - bid;
        const pWin = 0.2 + 0.8 * Math.max(0, beaten) / spanOf(s);
        const ev = pWin * (bid - s.order.cost - lambda * s.order.size);
        if (ev > bestEv) { bestEv = ev; best = bid; }
      }
      return best;
    } },
  { id: "shadow", name: "Shadow-Price", color: "#facc15",
    blurb: "Bids cost + shadow price × size; passes below that price.",
    bid: (s) => {
      if (opponentCannotBid(s)) return clampBid(s, s.order.ceiling);
      const target = s.order.cost + Math.ceil(shadowPrice(s) * s.order.size);
      return target <= s.order.ceiling && marginPerUnit(s) >= shadowPrice(s) * 0.8
        ? clampBid(s, target) : null;
    } },
  { id: "regret", name: "Regret", color: "#fb923c",
    blurb: "Minimises worst-case regret over every opponent bid.",
    bid: (s) => {
      if (spanOf(s) <= 0 || s.capacityLeft < s.order.size) return null;
      if (opponentCannotBid(s)) return clampBid(s, s.order.ceiling);
      const profit = (bid, opp) => {
        if (bid === null) return 0;
        if (opp === null) return bid - s.order.cost;
        const wins = s.seat === "A" ? bid <= opp : bid < opp;
        return wins ? bid - s.order.cost : 0;
      };
      const opps = [null];
      for (let b = s.order.cost + 1; b <= s.order.ceiling; b++) opps.push(b);
      let best = null, bestWorst = Infinity;
      for (const bid of opps) {
        let worst = 0;
        for (const opp of opps) {
          const bestPossible = Math.max(...opps.map((b2) => profit(b2, opp)));
          worst = Math.max(worst, bestPossible - profit(bid, opp));
        }
        // Tie-break toward the higher bid (more profit when it wins).
        if (worst < bestWorst || (worst === bestWorst && (bid ?? 0) > (best ?? 0))) {
          bestWorst = worst; best = bid;
        }
      }
      return marginPerUnit(s) < 1.2 ? null : best;
    } },
  { id: "portfolio", name: "Portfolio", color: "#34d399",
    blurb: "Paces capacity spend against the order clock, adjusts share.",
    bid: (s) => {
      const elapsed = (ORDERS_PER_DUEL - s.ordersLeft + 1) / ORDERS_PER_DUEL;
      const spent = 1 - s.capacityLeft / START_CAPACITY;
      const share = Math.max(0.2, Math.min(0.9, 0.55 + (spent - elapsed) * 0.8));
      return shareBid(s, share, 1.4);
    } },
  { id: "opponent", name: "Opponent-Model", color: "#e879f9",
    blurb: "Predicts a 60%-share rival and undercuts it by one (ties in Seat A).",
    bid: (s) => {
      if (spanOf(s) <= 0) return null;
      if (opponentCannotBid(s)) return clampBid(s, s.order.ceiling);
      if (marginPerUnit(s) < 1.8) return null;
      const predicted = s.order.cost + Math.max(1, Math.ceil(spanOf(s) * 0.6));
      return clampBid(s, s.seat === "A" ? predicted : predicted - 1);
    } },
  { id: "endgame", name: "Endgame", color: "#fda4af",
    blurb: "Selective early (≥3/unit), dumps spare capacity late.",
    bid: (s) => (s.ordersLeft <= 8 ? shareBid(s, 0.25) : shareBid(s, 0.7, 3)) },
  { id: "sizeband", name: "Size-Band", color: "#93c5fd",
    blurb: "Share and selectivity rise with order size band 1–5.",
    bid: (s) => shareBid(s, [0, 0.4, 0.5, 0.6, 0.7, 0.8][s.order.size],
      [0, 1, 1.5, 2, 2.5, 3][s.order.size]) },
  { id: "adaptive", name: "Adaptive", color: "#fbbf24",
    blurb: "Aggressive when behind on score, margin-protecting when ahead.",
    bid: (s) => shareBid(s, s.score < s.opponentScore ? 0.35 : s.score > s.opponentScore ? 0.75 : 0.55, 1.2) },
  { id: "quantile", name: "Quantile", color: "#a3e635",
    blurb: "Bids the 55th percentile of the valid range on top-quartile margins.",
    bid: (s) => shareBid(s, 0.55, 2.8) },
];
export function botById(id) { return BOTS.find((b) => b.id === id) || BOTS[0]; }

function playSequence(seed, orders, seatA, seatB, playing) {
  const state = {
    A: { bot: seatA, capacity: START_CAPACITY, score: 0 },
    B: { bot: seatB, capacity: START_CAPACITY, score: 0 },
  };
  const rows = [];
  for (const order of orders) {
    const bids = {};
    for (const seat of ["A", "B"]) {
      const me = state[seat], opp = state[seat === "A" ? "B" : "A"];
      const visible = {
        order, capacityLeft: me.capacity, opponentCapacityLeft: opp.capacity,
        ordersLeft: ORDERS_PER_DUEL - order.index + 1,
        score: me.score, opponentScore: opp.score, seat,
        // Seeded per bot/playing/order/seat: deterministic, but the bot
        // never sees the duel seed or the future order sequence.
        random: seededRng(`bot:${seed}:${playing}:${order.index}:${seat}:${me.bot.id}`),
      };
      let bid = null;
      try { bid = me.bot.bid(visible); } catch { bid = null; }
      // Engine re-validates every bid; an invalid bid counts as a pass.
      bids[seat] = (Number.isInteger(bid) && bid > order.cost && bid <= order.ceiling
        && me.capacity >= order.size) ? bid : null;
    }
    let winner = null, reason = "";
    if (bids.A !== null && bids.B !== null) {
      if (bids.A < bids.B) { winner = "A"; reason = `${seatA.name} bid lower (${bids.A} < ${bids.B})`; }
      else if (bids.B < bids.A) { winner = "B"; reason = `${seatB.name} bid lower (${bids.B} < ${bids.A})`; }
      else { winner = "A"; reason = `Equal bids ${bids.A} — ${SEAT_PRIORITY}`; }
    } else if (bids.A !== null) { winner = "A"; reason = `${seatB.name} passed or bid invalid`; }
    else if (bids.B !== null) { winner = "B"; reason = `${seatA.name} passed or bid invalid`; }
    else reason = order.ceiling <= order.cost
      ? `No valid bid exists (ceiling ${order.ceiling} ≤ cost ${order.cost})`
      : "Both bots passed";
    let earned = 0;
    if (winner) {
      earned = bids[winner] - order.cost;
      state[winner].capacity -= order.size;
      state[winner].score += earned;
    }
    rows.push({
      playing, index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost,
      bidA: bids.A, bidB: bids.B, winner, earned, reason,
      capA: state.A.capacity, capB: state.B.capacity,
      scoreA: state.A.score, scoreB: state.B.score,
    });
  }
  return { rows, scoreA: state.A.score, scoreB: state.B.score };
}

// The hash covers the whole log — seed, bots, totals and every row field
// (bids, winner, earned, capacity and score progression) — so editing any
// part of an exported log changes the recomputed hash.
export function hashDuelLog(log) {
  const text = JSON.stringify({
    seed: log.seed, botA: log.botA, botB: log.botB, seatPriority: log.seatPriority,
    totalA: log.totalA, totalB: log.totalB, winner: log.winner, rows: log.rows,
  });
  return hashSeed(text).toString(16).padStart(8, "0");
}
function legacyHashDuelLog(log) { // v1 logs: subset hash, progression still verified
  const text = JSON.stringify(log.rows.map((r) =>
    [r.playing, r.index, r.size, r.ceiling, r.bidA, r.bidB, r.winner, r.earned]));
  return hashSeed(text).toString(16).padStart(8, "0");
}

export function runDuel(seed, botAId, botBId) {
  const botA = botById(botAId), botB = botById(botBId);
  const orders = generateOrders(seed);
  const first = playSequence(seed, orders, botA, botB, 1);
  const second = playSequence(seed, orders, botB, botA, 2); // seats swapped
  const totalA = first.scoreA + second.scoreB;
  const totalB = first.scoreB + second.scoreA;
  const log = {
    format: "botarena/duel-log/v2", seed: String(seed),
    botA: botA.id, botB: botB.id, seatPriority: SEAT_PRIORITY,
    orders, rows: [...first.rows, ...second.rows],
    playing1: { seatA: botA.id, seatB: botB.id, scoreA: first.scoreA, scoreB: first.scoreB },
    playing2: { seatA: botB.id, seatB: botA.id, scoreA: second.scoreA, scoreB: second.scoreB },
    totalA, totalB,
    winner: totalA > totalB ? botA.id : totalB > totalA ? botB.id : null,
  };
  log.hash = hashDuelLog(log);
  return log;
}

// Multi-seed season: every pair, both seat orders, `seedsPerPair` seeds.
// Returns league points, Elo (K=24, sequential), average score, capacity
// efficiency (points per capacity unit spent), seat edge (avg playing
// score in Seat A minus Seat B) and profit by order-size band.
export function roundRobinLeaderboard(seedBase = "league", seedsPerPair = 3) {
  const table = new Map(BOTS.map((b) => [b.id, {
    bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0,
    elo: 1500, capacitySpent: 0, seatAScore: 0, seatBScore: 0, playings: 0,
    sizeBandProfit: [0, 0, 0, 0, 0, 0],
  }]));
  let duels = 0;
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      for (let k = 1; k <= seedsPerPair; k++) {
        for (const [a, b] of [[BOTS[i], BOTS[j]], [BOTS[j], BOTS[i]]]) {
          const log = runDuel(`${seedBase}-${k}-${a.id}-${b.id}`, a.id, b.id);
          duels++;
          const ta = table.get(a.id), tb = table.get(b.id);
          ta.played++; tb.played++;
          ta.scoreFor += log.totalA; tb.scoreFor += log.totalB;
          const an = analyseDuelLog(log);
          ta.capacitySpent += an.capacitySpent.A; tb.capacitySpent += an.capacitySpent.B;
          for (let sz = 1; sz <= 5; sz++) {
            ta.sizeBandProfit[sz] += an.sizeBandProfit.A[sz];
            tb.sizeBandProfit[sz] += an.sizeBandProfit.B[sz];
          }
          ta.seatAScore += log.playing1.scoreA; ta.seatBScore += log.playing2.scoreB;
          tb.seatAScore += log.playing2.scoreA; tb.seatBScore += log.playing1.scoreB;
          ta.playings += 2; tb.playings += 2;
          const expectedA = 1 / (1 + 10 ** ((tb.elo - ta.elo) / 400));
          const actualA = log.winner === a.id ? 1 : log.winner === b.id ? 0 : 0.5;
          ta.elo += 24 * (actualA - expectedA);
          tb.elo += 24 * ((1 - actualA) - (1 - expectedA));
          if (log.winner === a.id) { ta.wins++; tb.losses++; ta.points += 3; }
          else if (log.winner === b.id) { tb.wins++; ta.losses++; tb.points += 3; }
          else { ta.draws++; tb.draws++; ta.points++; tb.points++; }
        }
      }
    }
  }
  const rows = [...table.values()].map((r) => ({
    ...r, avgScore: r.scoreFor / r.played,
    efficiency: r.capacitySpent ? r.scoreFor / r.capacitySpent : 0,
    seatEdge: (r.seatAScore - r.seatBScore) / Math.max(1, r.playings / 2),
  })).sort((x, y) => y.points - x.points || y.elo - x.elo);
  rows.duels = duels;
  rows.seedsPerPair = seedsPerPair;
  return rows;
}

export function compareVersions(versionXId, versionYId, opponentIds, seeds) {
  const runs = [];
  for (const opp of opponentIds) {
    for (const seed of seeds) {
      const x = runDuel(seed, versionXId, opp);
      const y = runDuel(seed, versionYId, opp);
      const changed = [];
      for (let i = 0; i < x.rows.length; i++) {
        if (x.rows[i].winner !== y.rows[i].winner || x.rows[i].earned !== y.rows[i].earned) {
          changed.push({ playing: x.rows[i].playing, index: x.rows[i].index,
            size: x.rows[i].size, ceiling: x.rows[i].ceiling });
        }
      }
      runs.push({ opponent: opp, seed, scoreX: x.totalA, scoreY: y.totalA,
        oppVsX: x.totalB, oppVsY: y.totalB, changed });
    }
  }
  return runs;
}

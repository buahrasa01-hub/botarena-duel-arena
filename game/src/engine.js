// BotArena duel engine — deterministic sealed-bid delivery orders.
// Rules (exact): 30 orders, size 1-5, ceiling 8-28, each bot starts each
// playing with 24 capacity, cost 3/unit, a bid is valid only above cost,
// at or below the ceiling, with enough capacity; lowest valid bid wins,
// Seat A wins ties (fixed seat priority, shown in the UI); winner spends
// capacity and earns bid - cost; the same order sequence is played twice
// with seats swapped; higher total wins, equal totals draw.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = "Seat A wins ties";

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
    const size = 1 + Math.floor(rng() * 5);
    const cost = size * COST_PER_UNIT;
    // Ceiling 8..28; sometimes at/below cost, so no valid bid exists.
    const ceiling = Math.max(8, Math.min(28, cost + Math.floor(rng() * 16) - 2));
    orders.push({ index: i + 1, size, ceiling, cost });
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

// A bot is a function: bid(visibleState) -> integer bid | null (pass).
// visibleState: { order:{index,size,ceiling,cost}, capacityLeft,
//   opponentCapacityLeft, ordersLeft, score, opponentScore, seat, seed }
export const BOTS = [
  {
    id: "sprint", name: "Sprint", color: "#ffb020",
    blurb: "Bids the minimum valid price to win volume.",
    bid: (s) => clampBid(s, s.order.cost + 1),
  },
  {
    id: "marge", name: "Marge", color: "#ff5d8f",
    blurb: "Bids for margin: near the ceiling, skips thin orders.",
    bid: (s) => (s.order.ceiling - s.order.cost < 4 ? null
      : clampBid(s, s.order.cost + Math.ceil((s.order.ceiling - s.order.cost) * 0.75))),
  },
  {
    id: "taktik", name: "Taktik v1", color: "#2dd4bf",
    blurb: "Adapts to remaining capacity and orders left.",
    bid: (s) => {
      const scarcity = s.capacityLeft / Math.max(1, s.ordersLeft);
      const share = scarcity > 1.2 ? 0.25 : scarcity > 0.7 ? 0.45 : 0.65;
      return clampBid(s, s.order.cost + Math.max(1, Math.ceil((s.order.ceiling - s.order.cost) * share)));
    },
  },
  {
    id: "taktik2", name: "Taktik v2", color: "#38bdf8",
    blurb: "v1 tuned: capacity is scarce, so bid for margin; dump spare capacity in the endgame.",
    bid: (s) => {
      // Capacity that would expire unused is spent cheaply late.
      if (s.ordersLeft <= 5 && s.capacityLeft > s.ordersLeft) return clampBid(s, s.order.cost + 1);
      const scarcity = s.capacityLeft / Math.max(1, s.ordersLeft);
      const share = scarcity > 1.2 ? 0.55 : scarcity > 0.7 ? 0.75 : 0.9;
      return clampBid(s, s.order.cost + Math.max(1, Math.ceil((s.order.ceiling - s.order.cost) * share)));
    },
  },
  {
    id: "zufall", name: "Zufall-fix", color: "#a78bfa",
    blurb: "Seeded pseudo-random bids — same seed, same bids.",
    bid: (s) => {
      const rng = seededRng(`zufall:${s.seed}:${s.order.index}:${s.seat}`);
      if (rng() < 0.15) return null;
      const span = s.order.ceiling - s.order.cost;
      return clampBid(s, s.order.cost + 1 + Math.floor(rng() * Math.max(1, span)));
    },
  },
  {
    id: "sniper", name: "Sniper", color: "#f87171",
    blurb: "Passes small orders, undercuts hard on big ceilings.",
    bid: (s) => (s.order.ceiling < 18 ? null : clampBid(s, s.order.cost + 2)),
  },
];

export function botById(id) { return BOTS.find((b) => b.id === id) || BOTS[0]; }

export function registerBot(bot) {
  if (!bot || typeof bot.bid !== "function" || !bot.id || !bot.name) {
    throw new Error("A bot needs { id, name, bid(state) }");
  }
  BOTS.push({ color: "#e5e7eb", blurb: "Custom bot", ...bot });
  return bot;
}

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
        score: me.score, opponentScore: opp.score, seat, seed,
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

export function hashDuelLog(log) {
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
    format: "botarena/duel-log/v1", seed: String(seed),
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

export function exportDuelLogJson(log) { return JSON.stringify(log, null, 2); }

export function importDuelLogJson(text) {
  const log = JSON.parse(text);
  if (log.format !== "botarena/duel-log/v1" || !Array.isArray(log.rows)) {
    throw new Error("Not a BotArena duel log (format botarena/duel-log/v1)");
  }
  const recomputed = hashDuelLog(log);
  if (recomputed !== log.hash) throw new Error(`Log hash mismatch: file ${log.hash}, recomputed ${recomputed}`);
  return log;
}

export function roundRobinLeaderboard(seed = "league-1") {
  const table = new Map(BOTS.map((b) => [b.id,
    { bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0 }]));
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      for (const [a, b] of [[BOTS[i], BOTS[j]], [BOTS[j], BOTS[i]]]) {
        const log = runDuel(`${seed}-${a.id}-${b.id}`, a.id, b.id);
        const ta = table.get(a.id), tb = table.get(b.id);
        ta.played++; tb.played++;
        ta.scoreFor += log.totalA; tb.scoreFor += log.totalB;
        if (log.winner === a.id) { ta.wins++; tb.losses++; ta.points += 3; }
        else if (log.winner === b.id) { tb.wins++; ta.losses++; tb.points += 3; }
        else { ta.draws++; tb.draws++; ta.points++; tb.points++; }
      }
    }
  }
  return [...table.values()]
    .map((r) => ({ ...r, avgScore: r.scoreFor / r.played }))
    .sort((x, y) => y.points - x.points || y.avgScore - x.avgScore);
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

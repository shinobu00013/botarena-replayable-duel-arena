// BotArena duel engine — pure, deterministic, no DOM, no network.
// The same module drives the browser UI and the headless tests, so what
// you watch on screen is exactly what the tests verify.
//
// Rules (fixed, shown in the app):
//   * A duel is exactly 30 delivery orders, played twice: once with
//     bot A in seat 0, once with the seats swapped. Same order sequence.
//   * Every order needs 1-5 capacity units and pays at most its ceiling
//     (8-28 points). Fulfilling it costs 3 points per capacity unit.
//   * Each bot starts each playing with 24 capacity units.
//   * On every order both bots see the size, the ceiling and their own
//     remaining capacity, then secretly submit one integer bid or pass.
//   * A bid is valid only if it is above the bot's cost, at or below the
//     ceiling, and the bot still has enough capacity. Anything else is
//     recorded as an invalid bid and treated as a pass.
//   * The lowest valid bid wins the order (sealed-bid, first price):
//     the winner spends the capacity and earns bid - cost points.
//     Equal valid bids go to seat 0 — the fixed seat priority. Because
//     the seats swap for the second playing, each bot holds priority once.
//   * An order with no valid bid goes to nobody.
//   * Higher total score over both playings wins the duel; equal is a draw.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 0; // seat 0 wins ties, in both playings

/** Hash a seed string to a 32-bit integer (xmur3-style finalizer). */
export function seedToInt(seed) {
  const s = String(seed);
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** Small fast deterministic PRNG (mulberry32). Returns floats in [0, 1). */
export function rngFrom(seed) {
  let a = seedToInt(seed);
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The 30 orders for a seed. Sizes skew small (a 5-unit order is a whale),
 * ceilings usually leave some margin over cost but roughly one order in
 * ten is squeezed at or below cost, so nobody can bid on it profitably.
 */
export function ordersForSeed(seed) {
  const rand = rngFrom(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const roll = rand();
    const size = roll < 0.3 ? 1 : roll < 0.58 ? 2 : roll < 0.8 ? 3 : roll < 0.93 ? 4 : 5;
    const cost = size * COST_PER_UNIT;
    let ceiling;
    if (rand() < 0.1) {
      ceiling = Math.max(8, cost - Math.floor(rand() * 3)); // squeezed: no valid bid exists
    } else {
      const room = 1 + Math.floor(rand() * 13); // 1..13 points of possible margin
      ceiling = Math.min(28, Math.max(8, cost + room));
    }
    orders.push({ index: i, size, ceiling, cost });
  }
  return orders;
}

/** Why a submitted bid does not count, or null when it is valid. */
export function bidProblem(bid, order, capacity) {
  if (bid === null || bid === undefined) return 'pass';
  if (!Number.isInteger(bid)) return 'not an integer';
  if (capacity < order.size) return 'not enough capacity';
  if (bid <= order.cost) return 'at or below cost';
  if (bid > order.ceiling) return 'above the ceiling';
  return null;
}

/**
 * Play one sequence of orders with two bot instances.
 * seats[0] holds tie priority. Each bot is { id, name, bid(view) } and
 * view is everything that bot may see: the order, its own capacity and
 * score, how many orders remain, and the public history so far.
 */
export function playHalf(orders, seats, half) {
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const history = [];
  const entries = [];

  for (const order of orders) {
    const bids = seats.map((bot, seat) => {
      const view = {
        orderIndex: order.index,
        ordersTotal: orders.length,
        ordersRemaining: orders.length - order.index,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        capacity: capacity[seat],
        score: score[seat],
        seat,
        half,
        history: history.slice(),
      };
      let bid;
      try {
        bid = bot.bid(view);
      } catch {
        bid = null; // a crashing bot passes; the log says so via 'pass'
      }
      return bid === undefined ? null : bid;
    });

    const problems = bids.map((bid, seat) => bidProblem(bid, order, capacity[seat]));
    const valid = problems.map((p) => p === null);

    let winnerSeat = null;
    let reason;
    if (valid[0] && valid[1]) {
      if (bids[0] < bids[1]) { winnerSeat = 0; reason = 'lower valid bid'; }
      else if (bids[1] < bids[0]) { winnerSeat = 1; reason = 'lower valid bid'; }
      else { winnerSeat = SEAT_PRIORITY; reason = 'tie — seat 0 priority'; }
    } else if (valid[0] || valid[1]) {
      winnerSeat = valid[0] ? 0 : 1;
      reason = 'only valid bid';
    } else {
      reason = 'no valid bid — order unfilled';
    }

    let margin = 0;
    if (winnerSeat !== null) {
      margin = bids[winnerSeat] - order.cost;
      capacity[winnerSeat] -= order.size;
      score[winnerSeat] += margin;
    }

    const entry = {
      half,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      bids: bids.slice(),
      problems: problems.slice(),
      winnerSeat,
      winnerId: winnerSeat === null ? null : seats[winnerSeat].id,
      reason,
      margin,
      capacityAfter: capacity.slice(),
      scoreAfter: score.slice(),
    };
    entries.push(entry);
    history.push(entry);
  }
  return { entries, score: score.slice(), capacityLeft: capacity.slice() };
}

/**
 * A full duel: botA vs botB on one seed. `makeBot(id, context)` must
 * return a fresh instance per playing so stateful bots (seeded random)
 * restart cleanly; context carries { seed, half, seat }.
 */
export function playDuel(botAId, botBId, seed, makeBot, botName) {
  const orders = ordersForSeed(seed);
  const halves = [];
  // Playing 1: A in seat 0. Playing 2: seats swapped, same orders.
  const lineups = [[botAId, botBId], [botBId, botAId]];
  for (let half = 0; half < 2; half++) {
    const seats = lineups[half].map((id, seat) => makeBot(id, { seed, half, seat }));
    halves.push(playHalf(orders, seats, half));
  }
  const totals = {
    [botAId]: halves[0].score[0] + halves[1].score[1],
    [botBId]: halves[0].score[1] + halves[1].score[0],
  };
  const winnerId = totals[botAId] === totals[botBId]
    ? null
    : (totals[botAId] > totals[botBId] ? botAId : botBId);
  const log = {
    kind: 'botarena-duel/1',
    seed: String(seed),
    bots: [
      { id: botAId, name: botName(botAId) },
      { id: botBId, name: botName(botBId) },
    ],
    orders,
    halves: halves.map((h) => ({ entries: h.entries, score: h.score, capacityLeft: h.capacityLeft })),
    totals,
    winnerId,
    draw: winnerId === null,
  };
  log.hash = logHash(log);
  return log;
}

/** Canonical text of a log: the exact bytes the hash covers. */
export function canonicalLog(log) {
  const slim = {
    seed: log.seed,
    bots: log.bots.map((b) => b.id),
    orders: log.orders.map((o) => [o.size, o.ceiling]),
    halves: log.halves.map((h) => h.entries.map((e) => [e.bids, e.winnerSeat, e.margin])),
    totals: log.totals,
  };
  return JSON.stringify(slim);
}

/** Short stable hash of a duel log (cyrb53, 12 hex chars). */
export function logHash(log) {
  const text = canonicalLog(log);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(16).padStart(12, '0').slice(-12);
}

/** Human sentence for one order: why it was won, lost, or unfilled. */
export function explainEntry(entry, seatNames) {
  const [a, b] = seatNames;
  const bidText = (seat) => {
    if (entry.problems[seat] === 'pass') return `${seatNames[seat]} passed`;
    if (entry.problems[seat]) return `${seatNames[seat]} bid ${entry.bids[seat]} (invalid: ${entry.problems[seat]})`;
    return `${seatNames[seat]} bid ${entry.bids[seat]}`;
  };
  const head = `Order ${entry.index + 1}: ${entry.size} units, ceiling ${entry.ceiling}, cost ${entry.cost}. `
    + `${bidText(0)}; ${bidText(1)}. `;
  if (entry.winnerSeat === null) {
    return head + 'No valid bid, so the order went unfilled and nobody spent capacity.';
  }
  const winner = seatNames[entry.winnerSeat];
  const loser = entry.winnerSeat === 0 ? b : a;
  if (entry.reason === 'tie — seat 0 priority') {
    return head + `Equal bids — ${winner} takes it on the fixed seat-0 priority, `
      + `spends ${entry.size} capacity and earns ${entry.margin} points.`;
  }
  if (entry.reason === 'only valid bid') {
    return head + `Only ${winner} bid validly, so it wins unopposed, spends ${entry.size} `
      + `capacity and earns ${entry.margin} points. ${loser} gets nothing.`;
  }
  const gap = Math.abs(entry.bids[0] - entry.bids[1]);
  return head + `${winner} undercut ${loser} by ${gap} and wins, spending ${entry.size} `
    + `capacity for ${entry.margin} points of margin.`;
}

/**
 * Round-robin league: every ordered pair plays a full duel (each duel
 * already swaps seats halfway), seeded per pairing so no two duels share
 * an order sequence. League points: 3 win, 1 draw, 0 loss.
 */
export function playLeague(botIds, seed, makeBot, botName) {
  const table = new Map(botIds.map((id) => [id, {
    id, name: botName(id), played: 0, won: 0, drawn: 0, lost: 0,
    points: 0, scoreFor: 0, scoreAgainst: 0, form: [],
  }]));
  const duels = [];
  for (const a of botIds) {
    for (const b of botIds) {
      if (a === b) continue;
      const duelSeed = `${seed}:${a}>${b}`;
      const log = playDuel(a, b, duelSeed, makeBot, botName);
      duels.push(log);
      const ra = table.get(a);
      const rb = table.get(b);
      ra.played++; rb.played++;
      ra.scoreFor += log.totals[a]; ra.scoreAgainst += log.totals[b];
      rb.scoreFor += log.totals[b]; rb.scoreAgainst += log.totals[a];
      if (log.draw) {
        ra.drawn++; rb.drawn++; ra.points++; rb.points++;
        ra.form.push('D'); rb.form.push('D');
      } else if (log.winnerId === a) {
        ra.won++; rb.lost++; ra.points += 3;
        ra.form.push('W'); rb.form.push('L');
      } else {
        rb.won++; ra.lost++; rb.points += 3;
        ra.form.push('L'); rb.form.push('W');
      }
    }
  }
  const rows = [...table.values()].map((r) => ({
    ...r,
    avgScore: r.played ? r.scoreFor / r.played : 0,
    diff: r.scoreFor - r.scoreAgainst,
  })).sort((x, y) => y.points - x.points || y.diff - x.diff || y.avgScore - x.avgScore
    || x.name.localeCompare(y.name));
  return { seed: String(seed), rows, duels };
}

/**
 * Version comparison: botX and botY each face the same opponents on the
 * same seed (identical order sequences), so every difference is the bot
 * version, not the draw. Lists the orders whose outcome changed.
 */
export function compareVersions(botX, botY, opponents, seed, makeBot, botName) {
  const matches = opponents.map((opp) => {
    const xLog = playDuel(botX, opp, seed, makeBot, botName);
    const yLog = playDuel(botY, opp, seed, makeBot, botName);
    const changed = [];
    for (let half = 0; half < 2; half++) {
      for (let i = 0; i < ORDERS_PER_DUEL; i++) {
        const xe = xLog.halves[half].entries[i];
        const ye = yLog.halves[half].entries[i];
        // Normalise to "the version bot" vs opponent, whichever seat it held.
        const xSeat = half === 0 ? 0 : 1;
        const xWon = xe.winnerSeat === xSeat;
        const yWon = ye.winnerSeat === xSeat;
        const xMargin = xWon ? xe.margin : 0;
        const yMargin = yWon ? ye.margin : 0;
        if (xWon !== yWon || xMargin !== yMargin || xe.bids[xSeat] !== ye.bids[xSeat]) {
          changed.push({
            half, index: i, size: xe.size, ceiling: xe.ceiling,
            xBid: xe.bids[xSeat], yBid: ye.bids[xSeat],
            xWon, yWon, xMargin, yMargin, delta: yMargin - xMargin,
          });
        }
      }
    }
    return {
      opponent: opp,
      opponentName: botName(opp),
      xScore: xLog.totals[botX], yScore: yLog.totals[botY],
      xOppScore: xLog.totals[opp], yOppScore: yLog.totals[opp],
      xResult: xLog.draw ? 'D' : (xLog.winnerId === botX ? 'W' : 'L'),
      yResult: yLog.draw ? 'D' : (yLog.winnerId === botY ? 'W' : 'L'),
      delta: yLog.totals[botY] - xLog.totals[botX],
      changed,
      xHash: xLog.hash, yHash: yLog.hash,
    };
  });
  return {
    seed: String(seed),
    botX, botY,
    xName: botName(botX), yName: botName(botY),
    matches,
    totalDelta: matches.reduce((sum, m) => sum + m.delta, 0),
    changedOrders: matches.reduce((sum, m) => sum + m.changed.length, 0),
  };
}

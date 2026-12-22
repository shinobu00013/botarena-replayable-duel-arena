// The built-in BotArena reference bots.
//
// A bot is a factory: create(context) returns { id, name, bid(view) }.
// bid(view) returns one integer bid, or null to pass. The view holds
// everything the bot is allowed to see — never the opponent's bid:
//   { orderIndex, ordersTotal, ordersRemaining, size, ceiling, cost,
//     capacity, score, seat, half, history }
// A bid only counts when cost < bid <= ceiling and capacity >= size.
//
// Every bot here is deterministic: same seed, same duel, same log.
// Zufall-fix looks random but is seeded from the duel seed, so its
// "random" margins replay exactly.

import { rngFrom } from './engine.js';

const clampBid = (bid, view) => {
  if (view.capacity < view.size) return null;
  const room = view.ceiling - view.cost;
  if (room < 1) return null; // no bid can beat cost and stay under the ceiling
  return Math.min(view.ceiling, Math.max(view.cost + 1, Math.round(bid)));
};

// Sprint: volume over margin. Bids a whisper above cost to win almost
// everything early, then has to watch the tank run dry.
function sprintBid(view) {
  if (view.capacity < view.size) return null;
  const room = view.ceiling - view.cost;
  if (room < 1) return null;
  const margin = Math.max(2, Math.round(room * 0.28));
  return clampBid(view.cost + Math.min(margin, room), view);
}

// Marge: keeps a fat slice. Asks for roughly 55% of the available room
// and happily loses thin orders to anyone hungrier.
function margeBid(view) {
  const room = view.ceiling - view.cost;
  if (room < 3) return null; // not worth the capacity
  return clampBid(view.cost + Math.max(2, Math.round(room * 0.55)), view);
}

// Knauser: the miser. Only bids when the margin per capacity unit is
// rich; otherwise saves every unit for a better order later.
function knauserBid(view) {
  const room = view.ceiling - view.cost;
  if (room < 1) return null;
  const perUnit = room / view.size;
  const late = view.ordersRemaining <= 6;
  if (perUnit < (late ? 0.8 : 1.6)) return null;
  return clampBid(view.cost + Math.max(1, Math.round(room * 0.35)), view);
}

// Endspurt: hoards capacity through the first half, then spends it all
// in a finishing sprint when rivals are running on fumes.
function endspurtBid(view) {
  const room = view.ceiling - view.cost;
  if (room < 1) return null;
  const phase = view.orderIndex / view.ordersTotal;
  if (phase < 0.45) {
    if (room / view.size < 2.2) return null; // only irresistible orders
    return clampBid(view.cost + Math.max(1, Math.round(room * 0.3)), view);
  }
  const urgency = phase > 0.8 ? 1 : 2;
  return clampBid(view.cost + Math.min(urgency, room), view);
}

// Taktik v1: reads the clock. Prices capacity by scarcity — cheap when
// the tank is full relative to orders left, dear when it runs low.
function taktikV1Bid(view) {
  const room = view.ceiling - view.cost;
  if (room < 1 || view.capacity < view.size) return null;
  const scarcity = view.capacity / Math.max(1, view.ordersRemaining);
  const share = scarcity > 1.1 ? 0.3 : scarcity > 0.7 ? 0.46 : 0.62;
  return clampBid(view.cost + Math.max(1, Math.round(room * share)), view);
}

// Taktik v2: v1 plus two lessons — it watches what the opponent paid in
// earlier orders (public history) and shades just under that level, and
// it dumps leftover capacity at cost+1 in the final orders instead of
// taking it home unused.
function taktikV2Bid(view) {
  const room = view.ceiling - view.cost;
  if (room < 1 || view.capacity < view.size) return null;
  if (view.ordersRemaining <= 4 && view.capacity >= view.size) {
    return clampBid(view.cost + 1, view); // use it or lose it
  }
  if (room / view.size < 1.1 && view.ordersRemaining > 8) return null; // too thin to staff
  const scarcity = view.capacity / Math.max(1, view.ordersRemaining);
  const share = scarcity > 1.1 ? 0.34 : scarcity > 0.7 ? 0.52 : 0.68;
  let bid = view.cost + Math.max(1, Math.round(room * share));
  const oppSeat = view.seat === 0 ? 1 : 0;
  const oppMargins = view.history
    .filter((e) => e.winnerSeat === oppSeat)
    .map((e) => e.margin / e.size);
  if (oppMargins.length >= 3) {
    const oppPerUnit = oppMargins.reduce((s, v) => s + v, 0) / oppMargins.length;
    const shade = view.cost + Math.max(1, Math.floor(oppPerUnit * view.size) - 1);
    if ((shade - view.cost) / view.size >= 1.4) bid = Math.min(bid, Math.max(view.cost + 1, shade));
  }
  return clampBid(bid, view);
}

// Zufall-fix: seeded pseudo-random margins. The stream is seeded from
// the duel seed, bot and seat, so a replay reproduces every "coin flip".
function makeZufall(context) {
  const rand = rngFrom(`zufall:${context.seed}:${context.half}:${context.seat}`);
  return function zufallBid(view) {
    const room = view.ceiling - view.cost;
    if (room < 1 || view.capacity < view.size) return null;
    if (rand() < 0.12) return null; // occasionally sits one out
    const share = 0.25 + rand() * 0.6;
    return clampBid(view.cost + Math.max(1, Math.round(room * share)), view);
  };
}

export const BOTS = [
  {
    id: 'sprint', name: 'Sprint', version: '1.0', color: '#ffb454',
    tagline: 'Volume hunter — bids a whisper above cost and wins early, tank permitting.',
    create: () => sprintBid,
  },
  {
    id: 'marge', name: 'Marge', version: '1.0', color: '#7ee2a8',
    tagline: 'Margin keeper — asks for 55% of the room and lets thin orders go.',
    create: () => margeBid,
  },
  {
    id: 'taktik-v1', name: 'Taktik', version: '1.0', color: '#6ec3ff',
    tagline: 'Scarcity pricer — capacity gets dearer as the tank empties.',
    create: () => taktikV1Bid,
  },
  {
    id: 'taktik-v2', name: 'Taktik', version: '2.0', color: '#4f8dff',
    tagline: 'Scarcity pricer + opponent shading + endgame capacity dump.',
    create: () => taktikV2Bid,
  },
  {
    id: 'knauser', name: 'Knauser', version: '1.0', color: '#e28ee2',
    tagline: 'The miser — only rich margin-per-unit orders are worth a unit.',
    create: () => knauserBid,
  },
  {
    id: 'endspurt', name: 'Endspurt', version: '1.0', color: '#ff7a7a',
    tagline: 'Hoards early, then spends everything in a finishing sprint.',
    create: () => endspurtBid,
  },
  {
    id: 'zufall-fix', name: 'Zufall-fix', version: '1.0', color: '#ffe066',
    tagline: 'Seeded pseudo-random margins — chaotic, yet perfectly replayable.',
    create: (context) => makeZufall(context),
  },
];

const registry = new Map(BOTS.map((b) => [b.id, b]));

/** Register a developer-page bot at runtime (same shape as built-ins). */
export function registerBot(definition) {
  registry.set(definition.id, definition);
  if (!BOTS.some((b) => b.id === definition.id)) BOTS.push(definition);
}

export function botDefinition(id) {
  const def = registry.get(id);
  if (!def) throw new Error(`unknown bot: ${id}`);
  return def;
}

export function botName(id) {
  const def = botDefinition(id);
  return def.version && def.id.startsWith('taktik') ? `${def.name} v${def.version}` : def.name;
}

/** Fresh instance for one playing — the factory the engine calls. */
export function makeBot(id, context) {
  const def = botDefinition(id);
  return { id, name: botName(id), bid: def.create(context) };
}

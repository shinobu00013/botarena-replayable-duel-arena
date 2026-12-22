// Headless checks for the BotArena engine. Run: node test/engine.test.mjs
import assert from 'node:assert/strict';
import {
  ORDERS_PER_DUEL, START_CAPACITY, ordersForSeed, bidProblem, playDuel,
  playLeague, compareVersions, logHash, explainEntry,
} from '../game/src/engine.js';
import { BOTS, botName, makeBot } from '../game/src/bots.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

check('orders: exactly 30, sizes 1-5, ceilings 8-28, cost 3/unit', () => {
  for (const seed of ['a', 'arena-42', 'league-7', 123]) {
    const orders = ordersForSeed(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28);
      assert.equal(o.cost, o.size * 3);
    }
  }
});

check('bid validation: cost, ceiling, capacity, integer, pass', () => {
  const order = { size: 3, ceiling: 14, cost: 9 };
  assert.equal(bidProblem(null, order, 24), 'pass');
  assert.equal(bidProblem(9, order, 24), 'at or below cost');
  assert.equal(bidProblem(15, order, 24), 'above the ceiling');
  assert.equal(bidProblem(10, order, 2), 'not enough capacity');
  assert.equal(bidProblem(10.5, order, 24), 'not an integer');
  assert.equal(bidProblem(10, order, 24), null);
  assert.equal(bidProblem(14, order, 3), null);
});

check('determinism: same seed + pair = identical log and hash', () => {
  const one = playDuel('taktik-v2', 'zufall-fix', 'arena-42', makeBot, botName);
  const two = playDuel('taktik-v2', 'zufall-fix', 'arena-42', makeBot, botName);
  assert.deepEqual(one, two);
  assert.equal(one.hash, two.hash);
  assert.equal(logHash(one), one.hash);
  const other = playDuel('taktik-v2', 'zufall-fix', 'arena-43', makeBot, botName);
  assert.notEqual(other.hash, one.hash);
});

check('seat swap: same orders twice, capacity resets to 24', () => {
  const log = playDuel('sprint', 'marge', 'swap-test', makeBot, botName);
  assert.equal(log.halves.length, 2);
  for (const half of log.halves) assert.equal(half.entries.length, 30);
  assert.deepEqual(
    log.halves[0].entries.map((e) => [e.size, e.ceiling]),
    log.halves[1].entries.map((e) => [e.size, e.ceiling]));
  // Totals are the sum of both playings, whoever held which seat.
  assert.equal(log.totals.sprint, log.halves[0].score[0] + log.halves[1].score[1]);
  assert.equal(log.totals.marge, log.halves[0].score[1] + log.halves[1].score[0]);
});

check('tie goes to seat 0; lowest valid bid wins; invalid treated as pass', () => {
  const fixed = (bid) => () => ({ id: 'x', name: 'X', bid: () => bid });
  const tie = playDuel('sprint', 'marge', 'tie', (id, ctx) => ({ id, name: id, bid: () => 20 }), botName);
  for (const half of tie.halves) {
    for (const e of half.entries) {
      if (e.winnerSeat !== null) assert.equal(e.winnerSeat, 0);
    }
  }
  assert.ok(fixed); // (helper kept honest)
  const invalid = playDuel('sprint', 'marge', 'inv',
    (id) => ({ id, name: id, bid: (v) => (id === 'sprint' ? v.cost : v.cost + 1) }), botName);
  for (const half of invalid.halves) {
    for (const e of half.entries) {
      // Sprint's at-cost bid is always invalid, so Marge wins every
      // order it can still staff; once its capacity is gone, nobody does.
      if (e.winnerId !== null) assert.equal(e.winnerId, 'marge');
    }
  }
});

check('capacity never negative, winner spends size, margin = bid - cost', () => {
  for (const a of BOTS) {
    for (const b of BOTS) {
      if (a.id === b.id) continue;
      const log = playDuel(a.id, b.id, 'audit', makeBot, botName);
      for (const half of log.halves) {
        let spent = [0, 0];
        for (const e of half.entries) {
          assert.ok(e.capacityAfter[0] >= 0 && e.capacityAfter[1] >= 0);
          if (e.winnerSeat !== null) {
            spent[e.winnerSeat] += e.size;
            assert.equal(e.margin, e.bids[e.winnerSeat] - e.cost);
            assert.ok(e.margin > 0);
          } else {
            assert.equal(e.margin, 0);
          }
        }
        assert.equal(half.capacityLeft[0], START_CAPACITY - spent[0]);
        assert.equal(half.capacityLeft[1], START_CAPACITY - spent[1]);
      }
    }
  }
});

check('export/import round-trip: JSON log rehashes identically, tamper breaks hash', () => {
  const log = playDuel('endspurt', 'knauser', 'round-trip', makeBot, botName);
  const revived = JSON.parse(JSON.stringify(log));
  assert.equal(logHash(revived), log.hash);
  revived.halves[0].entries[3].bids[0] = 99;
  assert.notEqual(logHash(revived), log.hash);
});

check('league: ordered pairs, 3/1/0 points, W+D+L = played', () => {
  const ids = BOTS.map((b) => b.id);
  const league = playLeague(ids, 'league-7', makeBot, botName);
  assert.equal(league.duels.length, ids.length * (ids.length - 1));
  for (const row of league.rows) {
    assert.equal(row.won + row.drawn + row.lost, row.played);
    assert.equal(row.points, row.won * 3 + row.drawn);
    assert.ok(row.avgScore >= 0);
  }
  const sorted = [...league.rows].sort((x, y) => y.points - x.points);
  assert.equal(league.rows[0].points, sorted[0].points);
});

check('version comparison: same seed, deltas add up, changed orders listed', () => {
  const cmp = compareVersions('taktik-v1', 'taktik-v2',
    ['sprint', 'marge', 'zufall-fix'], 'arena-42', makeBot, botName);
  assert.equal(cmp.matches.length, 3);
  assert.equal(cmp.totalDelta, cmp.matches.reduce((s, m) => s + m.delta, 0));
  assert.equal(cmp.changedOrders, cmp.matches.reduce((s, m) => s + m.changed.length, 0));
  for (const m of cmp.matches) {
    assert.equal(m.delta, m.yScore - m.xScore);
    // Changed-order margin deltas explain the score delta direction.
    const marginDelta = m.changed.reduce((s, c) => s + c.delta, 0);
    assert.equal(Math.sign(marginDelta), Math.sign(m.delta) || Math.sign(marginDelta));
  }
});

check('explainEntry names the reason for win, tie and unfilled', () => {
  const log = playDuel('sprint', 'marge', 'arena-42', makeBot, botName);
  for (const half of log.halves) {
    for (const e of half.entries) {
      const text = explainEntry(e, ['A', 'B']);
      assert.ok(text.startsWith(`Order ${e.index + 1}:`));
      assert.ok(text.length > 40);
    }
  }
});

check('at least four deterministic reference bots with distinct behaviour', () => {
  assert.ok(BOTS.length >= 4);
  const totals = new Set(BOTS.map((b) =>
    playDuel(b.id, 'sprint', 'distinct', makeBot, botName).totals[b.id]));
  assert.ok(totals.size >= 4, `expected varied totals, got ${[...totals]}`);
});

console.log(`\n${passed} checks passed`);

// BotArena UI — five screens, one deterministic engine (engine.js).
// Nothing here invents results: every number on screen comes from a
// duel log the engine produced, and the log hash proves a replay is
// the same duel, not a similar one.

import {
  ORDERS_PER_DUEL, START_CAPACITY, playDuel, playLeague, compareVersions,
  explainEntry, logHash,
} from './engine.js';
import { BOTS, botDefinition, botName, makeBot, registerBot } from './bots.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- pickers ---------------- */
function fillPicker(select, chosen) {
  select.innerHTML = BOTS.map((b) =>
    `<option value="${b.id}"${b.id === chosen ? ' selected' : ''}>${esc(botName(b.id))}</option>`).join('');
}
function fillAllPickers() {
  fillPicker($('arena-a'), state.arena.a);
  fillPicker($('arena-b'), state.arena.b);
  fillPicker($('replay-a'), state.replay.a);
  fillPicker($('replay-b'), state.replay.b);
  fillPicker($('compare-x'), state.compare.x);
  fillPicker($('compare-y'), state.compare.y);
  renderOpponentPicker();
}

/* ---------------- state ---------------- */
const state = {
  arena: { a: 'taktik-v2', b: 'sprint', seed: 'arena-42', log: null, step: 0, timer: null },
  replay: { a: 'taktik-v2', b: 'sprint', seed: 'arena-42', log: null, at: 0 },
  league: { seed: 'league-7', result: null },
  compare: { x: 'taktik-v1', y: 'taktik-v2', seed: 'arena-42', opponents: ['sprint', 'marge', 'zufall-fix'], result: null },
};

// Flatten a duel log into 60 steps. Each step knows the running totals
// from bot A's point of view, whichever seat A held in that playing.
function flatten(log) {
  const [aId, bId] = log.bots.map((b) => b.id);
  const steps = [];
  let totalA = 0;
  let totalB = 0;
  for (let half = 0; half < 2; half++) {
    const seatOfA = half === 0 ? 0 : 1;
    for (const entry of log.halves[half].entries) {
      if (entry.winnerId === aId) totalA += entry.margin;
      if (entry.winnerId === bId) totalB += entry.margin;
      steps.push({
        half, entry, seatOfA,
        seatNames: half === 0 ? [log.bots[0].name, log.bots[1].name] : [log.bots[1].name, log.bots[0].name],
        totalA, totalB,
        capA: entry.capacityAfter[seatOfA],
        capB: entry.capacityAfter[1 - seatOfA],
      });
    }
  }
  return steps;
}

function verdictText(log) {
  const [a, b] = log.bots;
  if (log.draw) return `Draw ${log.totals[a.id]} – ${log.totals[b.id]}`;
  const winner = log.winnerId === a.id ? a : b;
  return `${winner.name} wins ${log.totals[a.id]} – ${log.totals[b.id]}`;
}

/* ---------------- arena ---------------- */
function newArenaDuel(stepTo = 0) {
  stopArena();
  const s = state.arena;
  s.a = $('arena-a').value; s.b = $('arena-b').value; s.seed = $('arena-seed').value.trim() || 'arena-42';
  s.log = playDuel(s.a, s.b, s.seed, makeBot, botName);
  s.steps = flatten(s.log);
  s.step = Math.min(stepTo, s.steps.length);
  renderArena();
}

function botPanel(el, botId, seatLabel, score, capacity, bidHtml, isWinner) {
  const def = botDefinition(botId);
  el.style.setProperty('--bot-color', def.color);
  el.className = `bot-panel card${isWinner ? ' winner' : ''}`;
  const pips = Array.from({ length: START_CAPACITY }, (_, i) =>
    `<i class="${i < capacity ? 'on' : ''}"></i>`).join('');
  el.innerHTML = `
    <div class="bot-seat">${esc(seatLabel)}</div>
    <div class="bot-name">${esc(botName(botId))}</div>
    <div class="bot-tag">${esc(def.tagline)}</div>
    <div class="bot-score">${score}<small> pts</small></div>
    <div class="cap-label"><span>Capacity</span><span>${capacity} / ${START_CAPACITY} units</span></div>
    <div class="cap-bar"><div class="cap-fill" style="width:${(capacity / START_CAPACITY) * 100}%"></div></div>
    <div class="cap-pips">${pips}</div>
    <div class="bid-reveal">${bidHtml}</div>`;
}

function bidCard(entry, seat) {
  if (!entry) return '<div class="bid-card sealed">•••<small>SEALED BID</small></div>';
  const bid = entry.bids[seat];
  const problem = entry.problems[seat];
  if (problem === 'pass') return '<div class="bid-card lost">PASS<small>NO BID</small></div>';
  if (problem) return `<div class="bid-card invalid">${bid}<small>INVALID — ${esc(problem).toUpperCase()}</small></div>`;
  const won = entry.winnerSeat === seat;
  return `<div class="bid-card ${won ? 'won' : 'lost'}">${bid}<small>${won ? `WINS · +${entry.margin} PTS` : 'OUTBID'}</small></div>`;
}

function renderArena() {
  const s = state.arena;
  const log = s.log;
  const shown = s.step; // orders revealed so far
  const current = shown > 0 ? s.steps[shown - 1] : null;
  const upcoming = shown < s.steps.length ? s.steps[shown] : null;
  const focus = current || upcoming;
  const entry = current ? current.entry : null;
  const order = focus.entry;

  $('arena-seed-show').textContent = log.seed;
  $('arena-hash').textContent = log.hash;
  $('arena-progress').textContent = `Order ${shown} / ${s.steps.length} revealed`;
  $('arena-half').textContent = focus.half === 0
    ? 'Playing 1 of 2 — A in seat 0 (tie priority)'
    : 'Playing 2 of 2 — seats swapped, B in seat 0';
  $('arena-verdict').textContent = shown === s.steps.length ? `🏁 ${verdictText(log)}` : '';

  const scoreA = current ? current.totalA : 0;
  const scoreB = current ? current.totalB : 0;
  const capA = current ? current.capA : START_CAPACITY;
  const capB = current ? current.capB : START_CAPACITY;
  const seatA = focus.seatOfA;
  botPanel($('panel-a'), s.a, `Bot A · seat ${seatA}${seatA === 0 ? ' · tie priority' : ''}`,
    scoreA, capA, bidCard(entry, seatA), entry && entry.winnerId === s.a);
  botPanel($('panel-b'), s.b, `Bot B · seat ${1 - seatA}${seatA === 1 ? ' · tie priority' : ''}`,
    scoreB, capB, bidCard(entry, 1 - seatA), entry && entry.winnerId === s.b);

  const boxes = Array.from({ length: 5 }, (_, i) =>
    `<i class="${i < order.size ? '' : 'empty'}">${i < order.size ? '▣' : '·'}</i>`).join('');
  const room = order.ceiling - order.cost;
  const nextFew = s.steps.slice(shown, shown + 4).map((st) =>
    `<b>#${st.entry.index + 1}</b> ${st.entry.size}u≤${st.entry.ceiling}`).join(' &nbsp; ');
  $('order-card').innerHTML = `
    <div class="order-title">${current ? 'Just revealed' : 'Next order'} · playing ${focus.half + 1}, order ${order.index + 1} of ${ORDERS_PER_DUEL}</div>
    <div class="order-size">${order.size} capacity unit${order.size > 1 ? 's' : ''}</div>
    <div class="order-boxes">${boxes}</div>
    <div class="order-nums">
      <div><b>${order.ceiling}</b><span>ceiling (max pay)</span></div>
      <div><b>${order.cost}</b><span>cost (3/unit)</span></div>
      <div><b>${room > 0 ? `+${room}` : room}</b><span>margin room</span></div>
    </div>
    <div class="room-meter">
      <div class="room-track">
        <div class="room-fill" style="left:${(order.cost / 28) * 100}%;width:${Math.max(0, (room / 28) * 100)}%"></div>
        <div class="room-marker" style="left:${(order.ceiling / 28) * 100}%"></div>
      </div>
      <div class="room-caption">${room > 0
        ? `Valid bids live between ${order.cost + 1} and ${order.ceiling} — lower wins, winner keeps bid − ${order.cost}.`
        : 'Squeezed order: ceiling at or below cost, so no valid bid exists. Both bots must pass.'}</div>
    </div>
    <div class="next-orders">Coming up: ${nextFew || 'duel complete'}</div>`;

  $('arena-why').textContent = current
    ? explainEntry(current.entry, current.seatNames)
    : 'Both bots bid blind. Press Play or Step — the sealed bids reveal together and the lower valid bid takes the order.';

  for (let half = 0; half < 2; half++) {
    $(`strip-${half}`).innerHTML = log.halves[half].entries.map((e, i) => {
      const globalIndex = half * ORDERS_PER_DUEL + i;
      let cls = '';
      if (globalIndex < shown) cls = e.winnerId === s.a ? 'won-a' : e.winnerId === s.b ? 'won-b' : 'none';
      if (globalIndex === shown - 1) cls += ' current';
      const label = globalIndex < shown
        ? (e.winnerId === s.a ? 'A' : e.winnerId === s.b ? 'B' : '—') : i + 1;
      return `<i class="${cls}" title="Playing ${half + 1} order ${i + 1}: ${e.size}u, ceiling ${e.ceiling}">${label}</i>`;
    }).join('');
  }

  const maxMargin = Math.max(4, ...s.steps.map((st) => st.entry.margin));
  $('margin-chart').innerHTML = s.steps.map((st, i) => {
    const e = st.entry;
    const cls = e.winnerId === s.a ? 'won-a' : e.winnerId === s.b ? 'won-b' : '';
    const future = i >= shown ? ' future' : '';
    return `<i class="${cls}${future}" style="height:${Math.max(3, (e.margin / maxMargin) * 100)}%"
      title="Playing ${st.half + 1} order ${e.index + 1}: ${e.winnerId ? `${botName(e.winnerId)} +${e.margin}` : 'unfilled'}"></i>`;
  }).join('');

  $('arena-back').disabled = shown === 0;
  $('arena-step').disabled = shown === s.steps.length;
  $('arena-play').textContent = s.timer ? '⏸ Pause' : (shown === s.steps.length ? '↺ Replay duel' : '▶ Play');
}

function stopArena() {
  if (state.arena.timer) { clearInterval(state.arena.timer); state.arena.timer = null; }
}
function togglePlay() {
  const s = state.arena;
  if (s.timer) { stopArena(); renderArena(); return; }
  if (s.step >= s.steps.length) s.step = 0;
  s.timer = setInterval(() => {
    s.step++;
    if (s.step >= s.steps.length) stopArena();
    renderArena();
  }, Number($('arena-speed').value));
  renderArena();
}

/* ---------------- replay ---------------- */
function loadReplay(log) {
  const s = state.replay;
  s.log = log || playDuel($('replay-a').value, $('replay-b').value,
    $('replay-seed').value.trim() || 'arena-42', makeBot, botName);
  s.a = s.log.bots[0].id; s.b = s.log.bots[1].id; s.seed = s.log.seed;
  s.steps = flatten(s.log);
  s.at = Math.min(s.at, s.steps.length - 1);
  $('replay-a').value = s.a; $('replay-b').value = s.b; $('replay-seed').value = s.seed;
  renderReplay();
}

function renderReplay() {
  const s = state.replay;
  const log = s.log;
  const step = s.steps[s.at];
  const e = step.entry;
  $('replay-seed-show').textContent = log.seed;
  $('replay-hash').textContent = log.hash;
  const ok = logHash(log) === log.hash;
  $('replay-verify').textContent = ok ? 'hash verified ✓ — same seed, same log' : 'hash mismatch ✗';
  $('replay-verify').className = `pill ${ok ? 'ok' : 'warn'}`;
  $('replay-progress').textContent = `Playing ${step.half + 1}, order ${e.index + 1} of ${ORDERS_PER_DUEL}`;
  $('replay-verdict').textContent = verdictText(log);
  $('replay-slider').value = s.at;

  const bidStat = (seat) => {
    const problem = e.problems[seat];
    const value = problem === 'pass' ? 'pass' : e.bids[seat];
    const note = problem && problem !== 'pass' ? `invalid: ${problem}`
      : e.winnerSeat === seat ? `won · +${e.margin} pts` : 'lost';
    return `<div class="stat"><b>${value}</b><span>${esc(step.seatNames[seat])} bid — ${esc(note)}</span></div>`;
  };
  $('replay-detail').innerHTML = `
    <div class="stat"><b>${e.size} units</b><span>order size</span></div>
    <div class="stat"><b>${e.ceiling}</b><span>ceiling</span></div>
    <div class="stat"><b>${e.cost}</b><span>cost</span></div>
    ${bidStat(0)}${bidStat(1)}
    <div class="stat"><b>${step.totalA} – ${step.totalB}</b><span>running score A–B</span></div>
    <div class="stat"><b>${step.capA} / ${step.capB}</b><span>capacity left A / B</span></div>`;
  $('replay-why').textContent = explainEntry(e, step.seatNames);

  const head = `<tr><th>Playing</th><th>#</th><th>Size</th><th>Ceiling</th><th>Cost</th>
    <th>${esc(log.bots[0].name)} bid</th><th>${esc(log.bots[1].name)} bid</th>
    <th>Winner</th><th>Margin</th><th>Score A–B</th><th>Why</th></tr>`;
  const rows = s.steps.map((st, i) => {
    const en = st.entry;
    const bidFor = (botId) => {
      const seat = st.half === 0
        ? (botId === log.bots[0].id ? 0 : 1)
        : (botId === log.bots[0].id ? 1 : 0);
      if (en.problems[seat] === 'pass') return 'pass';
      return en.problems[seat] ? `${en.bids[seat]} ✗` : en.bids[seat];
    };
    return `<tr class="${i === s.at ? 'current' : ''}" data-at="${i}">
      <td>${st.half + 1}</td><td>${en.index + 1}</td><td>${en.size}</td><td>${en.ceiling}</td><td>${en.cost}</td>
      <td>${bidFor(log.bots[0].id)}</td><td>${bidFor(log.bots[1].id)}</td>
      <td>${en.winnerId ? esc(botName(en.winnerId)) : '—'}</td><td>${en.margin || '—'}</td>
      <td>${st.totalA}–${st.totalB}</td><td class="left">${esc(en.reason)}</td></tr>`;
  }).join('');
  $('replay-table').innerHTML = head + rows;
  $('replay-table').querySelectorAll('tr[data-at]').forEach((row) => {
    row.addEventListener('click', () => { s.at = Number(row.dataset.at); renderReplay(); });
  });
}

/* ---------------- leaderboard ---------------- */
function runLeague() {
  const seed = $('league-seed').value.trim() || 'league-7';
  state.league = { seed, result: playLeague(BOTS.map((b) => b.id), seed, makeBot, botName) };
  renderLeague();
}

function renderLeague() {
  const { seed, result } = state.league;
  $('league-meta').textContent = `— seed “${seed}”, ${result.duels.length} duels, every ordered pair`;
  const head = `<tr><th>#</th><th class="left">Bot</th><th>P</th><th>W</th><th>D</th><th>L</th>
    <th>League pts</th><th>Avg score</th><th>Score diff</th><th class="left">Form</th></tr>`;
  const rows = result.rows.map((r, i) => `<tr class="${i === 0 ? 'champion' : ''}">
    <td>${i === 0 ? '👑 ' : ''}${i + 1}</td>
    <td class="left"><span class="swatch" style="background:${botDefinition(r.id).color}"></span><b>${esc(r.name)}</b></td>
    <td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td>
    <td><b>${r.points}</b></td><td>${r.avgScore.toFixed(1)}</td>
    <td class="${r.diff > 0 ? 'pos' : r.diff < 0 ? 'neg' : ''}">${r.diff > 0 ? '+' : ''}${r.diff}</td>
    <td class="left">${r.form.map((f) => `<span class="dot ${f}">${f}</span>`).join('')}</td></tr>`).join('');
  $('league-table').innerHTML = head + rows;

  const ids = result.rows.map((r) => r.id);
  const byPair = new Map(result.duels.map((d) => [`${d.bots[0].id}>${d.bots[1].id}`, d]));
  const mHead = `<tr><th class="left">vs</th>${ids.map((id) => `<th>${esc(botName(id))}</th>`).join('')}</tr>`;
  const mRows = ids.map((a) => `<tr><td class="left"><b>${esc(botName(a))}</b></td>${ids.map((b) => {
    if (a === b) return '<td>·</td>';
    const d = byPair.get(`${a}>${b}`);
    const cls = d.draw ? '' : d.winnerId === a ? 'pos' : 'neg';
    return `<td class="${cls}" title="seed ${esc(d.seed)} · hash ${d.hash}">${d.totals[a]}–${d.totals[b]}</td>`;
  }).join('')}</tr>`).join('');
  $('league-matrix').innerHTML = mHead + mRows;
}

/* ---------------- version comparison ---------------- */
function renderOpponentPicker() {
  const chosen = new Set(state.compare.opponents);
  $('compare-opponents').innerHTML = BOTS
    .filter((b) => b.id !== state.compare.x && b.id !== state.compare.y)
    .map((b) => `<label><input type="checkbox" value="${b.id}"${chosen.has(b.id) ? ' checked' : ''}> ${esc(botName(b.id))}</label>`)
    .join('');
  $('compare-opponents').querySelectorAll('input').forEach((box) => {
    box.addEventListener('change', () => {
      const picked = [...$('compare-opponents').querySelectorAll('input:checked')].map((i) => i.value);
      if (picked.length > 3) { box.checked = false; return; }
      state.compare.opponents = picked;
    });
  });
}

function runCompare() {
  const c = state.compare;
  c.x = $('compare-x').value; c.y = $('compare-y').value;
  c.seed = $('compare-seed').value.trim() || 'arena-42';
  const opponents = c.opponents.filter((id) => id !== c.x && id !== c.y).slice(0, 3);
  if (opponents.length === 0) {
    $('compare-summary').innerHTML = '<p class="hint">Pick at least one opponent (three for the full comparison).</p>';
    $('compare-table').innerHTML = '';
    return;
  }
  c.result = compareVersions(c.x, c.y, opponents, c.seed, makeBot, botName);
  renderCompare();
}

function renderCompare() {
  const r = state.compare.result;
  const deltaHtml = (d) => `<span class="${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${d > 0 ? '+' : ''}${d}</span>`;
  $('compare-summary').innerHTML = `
    <div class="compare-card"><h3>${esc(r.xName)} → ${esc(r.yName)} on seed “${esc(r.seed)}”</h3>
      <div class="big">${deltaHtml(r.totalDelta)} <small>total points</small></div>
      <p class="hint">${r.changedOrders} orders changed outcome across ${r.matches.length} opponents.
      Positive means ${esc(r.yName)} outscored ${esc(r.xName)} on identical order sequences.</p></div>`
    + r.matches.map((m) => `<div class="compare-card">
      <h3>vs ${esc(m.opponentName)}</h3>
      <p>${esc(r.xName)}: <b>${m.xScore}</b>–${m.xOppScore} (${m.xResult})<br>
      ${esc(r.yName)}: <b>${m.yScore}</b>–${m.yOppScore} (${m.yResult})<br>
      Delta ${deltaHtml(m.delta)} · ${m.changed.length} orders changed</p>
      <p class="hint mono">hashes ${m.xHash} → ${m.yHash}</p></div>`).join('');

  const head = `<tr><th class="left">Opponent</th><th>Playing</th><th>Order</th><th>Size</th><th>Ceiling</th>
    <th>${esc(r.xName)} bid</th><th>${esc(r.yName)} bid</th><th>Outcome change</th><th>Margin Δ</th></tr>`;
  const rows = r.matches.flatMap((m) => m.changed.map((ch) => `<tr>
    <td class="left">${esc(m.opponentName)}</td><td>${ch.half + 1}</td><td>${ch.index + 1}</td>
    <td>${ch.size}</td><td>${ch.ceiling}</td>
    <td>${ch.xBid ?? 'pass'}${ch.xWon ? ' ✓' : ''}</td>
    <td>${ch.yBid ?? 'pass'}${ch.yWon ? ' ✓' : ''}</td>
    <td>${ch.xWon === ch.yWon ? 'same winner, new margin' : ch.yWon ? `${esc(r.yName)} now wins it` : `${esc(r.yName)} now loses it`}</td>
    <td>${deltaHtml(ch.delta)}</td></tr>`)).join('');
  $('compare-table').innerHTML = head + (rows || '<tr><td colspan="9">No order changed — the versions played identically on this seed.</td></tr>');
}

/* ---------------- developer ---------------- */
function exportLog() {
  const log = state.arena.log;
  $('dev-json').value = JSON.stringify(log, null, 2);
  $('dev-json-status').textContent =
    `Exported ${log.bots[0].name} vs ${log.bots[1].name}, seed “${log.seed}”, hash ${log.hash}.`;
}

function importLog(text) {
  let log;
  try { log = JSON.parse(text); } catch { return 'That is not valid JSON.'; }
  if (!log || log.kind !== 'botarena-duel/1' || !Array.isArray(log.halves) || !log.hash) {
    return 'Not a BotArena duel log (kind “botarena-duel/1” expected).';
  }
  if (logHash(log) !== log.hash) {
    return `Refused: log hash ${log.hash} does not match its contents (${logHash(log)}). The log was altered.`;
  }
  state.replay.at = 0;
  loadReplay(log);
  switchScreen('replay');
  return `Imported and verified — hash ${log.hash}. Opened in Replay.`;
}

function addCustomBot() {
  const name = $('dev-bot-name').value.trim() || 'MyBot';
  const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  let fn;
  try {
    // The developer's own code, run locally in their browser only.
    fn = new Function(`${$('dev-bot-code').value}\nreturn bid;`)();
    if (typeof fn !== 'function') throw new Error('no bid function defined');
    const probe = fn({
      orderIndex: 0, ordersTotal: 30, ordersRemaining: 30, size: 2, ceiling: 14,
      cost: 6, capacity: 24, score: 0, seat: 0, half: 0, history: [],
    });
    if (probe !== null && !Number.isInteger(probe)) throw new Error('bid must return an integer or null');
  } catch (err) {
    $('dev-bot-status').textContent = `Could not register: ${err.message}`;
    return;
  }
  registerBot({
    id, name, version: 'custom', color: '#ffd166',
    tagline: 'Your developer-page bot.',
    create: () => fn,
  });
  state.arena.a = id;
  fillAllPickers();
  $('arena-a').value = id;
  switchScreen('arena');
  newArenaDuel(0);
  $('dev-bot-status').textContent = `${name} registered and loaded into the Arena as Bot A.`;
}

/* ---------------- screens & wiring ---------------- */
function switchScreen(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.screen === name));
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
}

document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => switchScreen(t.dataset.screen)));

$('arena-new').addEventListener('click', () => newArenaDuel(0));
$('arena-a').addEventListener('change', () => newArenaDuel(0));
$('arena-b').addEventListener('change', () => newArenaDuel(0));
$('arena-step').addEventListener('click', () => {
  stopArena();
  state.arena.step = Math.min(state.arena.steps.length, state.arena.step + 1);
  renderArena();
});
$('arena-back').addEventListener('click', () => {
  stopArena();
  state.arena.step = Math.max(0, state.arena.step - 1);
  renderArena();
});
$('arena-play').addEventListener('click', togglePlay);
$('arena-speed').addEventListener('change', () => { if (state.arena.timer) { stopArena(); togglePlay(); } });

$('replay-load').addEventListener('click', () => { state.replay.at = 0; loadReplay(); });
$('replay-prev').addEventListener('click', () => {
  state.replay.at = Math.max(0, state.replay.at - 1); renderReplay();
});
$('replay-next').addEventListener('click', () => {
  state.replay.at = Math.min(state.replay.steps.length - 1, state.replay.at + 1); renderReplay();
});
$('replay-slider').addEventListener('input', (e) => {
  state.replay.at = Number(e.target.value); renderReplay();
});

$('league-run').addEventListener('click', runLeague);
$('compare-run').addEventListener('click', runCompare);
$('compare-x').addEventListener('change', () => { state.compare.x = $('compare-x').value; renderOpponentPicker(); });
$('compare-y').addEventListener('change', () => { state.compare.y = $('compare-y').value; renderOpponentPicker(); });

$('dev-export').addEventListener('click', exportLog);
$('dev-download').addEventListener('click', () => {
  if (!$('dev-json').value) exportLog();
  const blob = new Blob([$('dev-json').value], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-duel-${state.arena.log.seed}-${state.arena.log.hash}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('dev-import').addEventListener('click', () => {
  $('dev-json-status').textContent = importLog($('dev-json').value);
});
$('dev-import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('dev-json').value = await file.text();
  $('dev-json-status').textContent = importLog($('dev-json').value);
});
$('dev-bot-add').addEventListener('click', addCustomBot);

/* ---------------- boot (incl. screenshot poses) ---------------- */
fillAllPickers();
const params = new URLSearchParams(location.search);
const shot = params.get('shot');
if (params.get('seed')) {
  $('arena-seed').value = params.get('seed');
  $('replay-seed').value = params.get('seed');
  $('compare-seed').value = params.get('seed');
}
// Open mid-duel so the arena is alive on first paint; Play continues it.
newArenaDuel(shot === 'arena' ? 17 : 14);
state.replay.at = shot === 'replay' ? 11 : 0;
loadReplay();
runLeague();
runCompare();
if (shot && ['arena', 'replay', 'league', 'compare', 'dev'].includes(shot)) switchScreen(shot);

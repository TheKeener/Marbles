/*
 * Computer players. Four levels:
 *   beginner      mostly random legal moves, with the odd good one
 *   intermediate  picks whatever looks best right now: finishing, killing, staying out of danger
 *   expert        plays each option forward many times against made-up hands, deck and rolls
 *   cheater       is handed the real game, with every hand, the deck and all coming luck, and searches it
 *
 * choose(state, p, level, opts) returns the key of a legal move. Only the Cheater may be given the real
 * state. For the others the caller passes E.redact(state, p), what a player in that seat can see.
 *
 * Runs in the browser page (window.MarblesAI), as a Web Worker (so thinking never freezes the board),
 * and in Node (module.exports).
 */
(function (root) {
  'use strict';
  const inWorker = typeof importScripts === 'function';
  if (inWorker) importScripts('engine.js' + root.location.search); // same ?v= as this file
  const E = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.MarblesEngine;

  const LEVELS = ['beginner', 'intermediate', 'expert', 'cheater'];
  const THINK_MS = { beginner: 0, intermediate: 0, expert: 1000, cheater: 2000 };

  // ---------- how far is a marble from being done ----------
  // cost[open](spot) is roughly how many more plays a marble needs to get home for good, when the first
  // `open` finish spots are free. It is worked out by the rules themselves: a lone marble, a random
  // choice of cards each turn, always taking the best option. So the short cuts through the middle and
  // backing past the finish with a 4 count for what they are worth.
  const WAIT = 0.5;     // cost of a turn in which this marble doesn't move (another one can)
  const TIDY = 2;       // cost of a marble that still has to move deeper into the finish
  const FROM_CARD = [
    // [how many of the 54, spaces forward (4 = back), can bring a marble out, can roll]
    [4, 1, true, false], [4, 2, true, false], [4, 3, false, false], [4, -4, false, false], [4, 5, false, false],
    [4, 6, false, false], [4, 7, false, false], [4, 8, false, false], [4, 9, false, false], [4, 10, false, false],
    [4, 11, false, true], [3, 10, false, true], [1, 12, false, true], [4, 0, true, true], [2, 0, true, true],
  ];
  const tables = {};
  function costTable(size) {
    if (tables[size]) return tables[size];
    const T = size * E.ARM, exit = E.exitSpot(0);
    const byOpen = [null];
    for (let open = 1; open <= 4; open++) {
      // spots: 0..T-1 on the track counted from the exit spot, T = the middle, T+1 = home
      const at = (i) => (i < T ? { t: 'track', i: (exit + i) % T } : { t: 'center' });
      const idx = (l) => (l.t === 'center' ? T : l.t === 'fin' ? -1 - l.i : (l.i - exit + T) % T);
      const fwd = [], back = [];
      for (let i = 0; i <= T; i++) {
        const ms = [at(i)];
        if (open < 4) ms.push({ t: 'fin', i: open });
        const s = { size, players: [{ seat: 0 }], marbles: [ms] };
        fwd.push(Array.from({ length: 13 }, (_, n) => (n ? E.forwardDests(s, 0, ms[0], n).map((d) => idx(d.to)) : [])));
        back.push(E.backwardDests(s, 0, ms[0], 4).map((d) => idx(d.to)));
      }
      const v = new Float64Array(T + 2).fill(10);
      const val = (j) => (j >= 0 ? v[j] : -1 - j === open - 1 ? 0 : TIDY);
      const best = (list, stay) => { let b = stay; for (const j of list) { const x = 1 + val(j); if (x < b) b = x; } return b; };
      for (let it = 0; it < 120; it++) {
        for (let i = 0; i <= T + 1; i++) {
          const stay = WAIT + v[i], home = i === T + 1;
          let roll = 0;
          for (let n = 1; n <= 6; n++) roll += (home ? (n === 1 || n === 6 ? 1 + v[0] : stay) : best(fwd[i][n], stay)) / 6;
          const res = FROM_CARD.map(([count, n, out, canRoll]) => {
            let x = home ? (out ? 1 + v[0] : stay) : n < 0 ? best(back[i], stay) : best(fwd[i][n], stay);
            if (canRoll && roll < x) x = roll;
            return [x, count / 54];
          }).sort((a, b) => a[0] - b[0]);
          // the better of two random cards
          let left = 1, sum = 0;
          for (const [x, q] of res) { const next = left - q; sum += x * (left * left - next * next); left = next; }
          v[i] = sum;
        }
      }
      byOpen.push(v);
    }
    return (tables[size] = byOpen);
  }

  // chance that somebody `d` spaces behind a marble lands on it before it moves on
  const HIT = Array.from({ length: 13 }, (_, d) => {
    if (!d) return 0;
    const cards = (d === 4 ? 0 : d === 10 ? 7 : d === 12 ? 1 : 4) + (d <= 6 ? 14 / 6 : 0) + (d < 7 ? 1 : 0);
    return 0.6 * (1 - Math.pow(1 - cards / 54, 2.5));
  });
  const HIT_BACK4 = 0.6 * (1 - Math.pow(1 - 4 / 54, 2.5));
  const HIT_OUT = 0.6 * (1 - Math.pow(1 - 14 / 54, 2.5));

  // the first `open` finish spots are free
  function openSpots(state, p) {
    let open = 4;
    for (const l of state.marbles[p]) if (l.t === 'fin' && l.i < open) open = l.i;
    return open;
  }
  function spotCost(state, p, loc, open) {
    const T = E.trackLen(state), v = costTable(E.sizeOf(state))[open || 1];
    const extra = open ? 0 : TIDY; // the way in is blocked until a marble moves deeper
    if (loc.t === 'home') return v[T + 1] + extra;
    if (loc.t === 'center') return v[T] + extra;
    if (loc.t === 'track') return v[(loc.i - E.exitSpot(state.players[p].seat) + T) % T] + extra;
    return 0;
  }
  function finCost(state, p) {
    let c = 0;
    for (const l of state.marbles[p]) {
      if (l.t !== 'fin') continue;
      let deeper = 0;
      for (const k of state.marbles[p]) if (k.t === 'fin' && k.i > l.i) deeper++;
      if (deeper < 3 - l.i) c += TIDY;
    }
    return c;
  }
  // share of the way back to home that a marble of p standing on loc is likely to lose
  function risk(state, p, loc) {
    if (loc.t === 'home' || loc.t === 'fin') return 0;
    const T = E.trackLen(state), onCorner = loc.t === 'center' || E.isCorner(loc.i);
    let safe = 1;
    for (let q = 0; q < state.players.length; q++) {
      if (q === p || E.isOut(state, q)) continue;
      let hasHome = false;
      for (const l of state.marbles[q]) {
        if (l.t === 'home') { hasHome = true; continue; }
        if (l.t === 'center') { if (loc.t === 'track' && onCorner) safe *= 1 - HIT[1]; continue; }
        if (l.t !== 'track') continue;
        if (loc.t === 'track') {
          const d = (loc.i - l.i + T) % T;
          if (d <= 12) safe *= 1 - HIT[d];
          if (d === T - 4) safe *= 1 - HIT_BACK4;
        }
        if (onCorner) { // through the middle: 2 past any corner, or 1 past it to land in the middle
          const toCorner = (E.ARM - (l.i % E.ARM)) % E.ARM, n = toCorner + (loc.t === 'center' ? 1 : 2);
          if (n <= 12) safe *= 1 - HIT[n];
        }
      }
      if (hasHome && loc.t === 'track' && loc.i === E.exitSpot(state.players[q].seat)) safe *= 1 - HIT_OUT;
    }
    return 1 - safe;
  }

  // Roughly how many plays each player still needs, and from that everyone's chance to finish next.
  function playsLeft(state, p) {
    const open = openSpots(state, p), home = spotCost(state, p, { t: 'home' }, open);
    let c = finCost(state, p);
    for (const l of state.marbles[p]) {
      if (l.t === 'fin') continue;
      const x = spotCost(state, p, l, open);
      c += x;
      if (l.t !== 'home' && home > x) c += risk(state, p, l) * (home - x);
    }
    return c;
  }
  const SPREAD = 0.13, SPREAD_MIN = 1.5;
  function chances(state) {
    const n = state.players.length, left = [];
    let sum = 0, count = 0;
    for (let p = 0; p < n; p++) {
      const out = E.isOut(state, p);
      left.push(out ? Infinity : playsLeft(state, p));
      if (!out) { sum += left[p]; count++; }
    }
    const tau = SPREAD_MIN + SPREAD * (sum / count), low = Math.min(...left);
    const w = left.map((x) => (x === Infinity ? 0 : Math.exp((low - x) / tau)));
    const total = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / total);
  }

  // ---------- how good does a move look right now ----------
  const EXTRA_CARD = 1.2, ROLL = 1.3, REST_OF_7 = 0.2;
  // Plays saved for the player on turn, plus plays lost by anyone set back (counted by how much of a
  // rival they are). `ch` is chances(state).
  function lookScore(state, mv, ch) {
    const p = state.current;
    if (mv.kind === 'roll') return ROLL;
    const rival = (q) => ch[q] / Math.max(0.05, 1 - ch[p]);
    const worth = (q, loc, open) => {
      const x = spotCost(state, q, loc, open), home = spotCost(state, q, { t: 'home' }, open);
      return x + (home > x ? risk(state, q, loc) * (home - x) : 0);
    };
    const open = openSpots(state, p);
    if (mv.kind === 'swap') {
      let s = 0;
      for (const [a, from, to] of [[mv.a, mv.from, mv.to], [mv.b, mv.to, mv.from]]) {
        const o = a.p === p ? open : openSpots(state, a.p);
        s += (worth(a.p, from, o) - worth(a.p, to, o)) * (a.p === p ? 1 : -rival(a.p));
      }
      return s;
    }
    let s;
    if (mv.to.t === 'fin') {
      const was = finCost(state, p) + (mv.from.t === 'fin' ? 0 : worth(p, mv.from, open));
      const next = Object.assign({}, state, { marbles: state.marbles.slice() });
      next.marbles[p] = state.marbles[p].slice();
      next.marbles[p][mv.m] = mv.to;
      s = was - finCost(next, p);
    } else s = worth(p, mv.from, open) - worth(p, mv.to, open);
    if (mv.to.t !== 'fin') {
      for (let q = 0; q < state.players.length; q++) {
        if (q === p) continue;
        for (const l of state.marbles[q]) {
          if (!E.sameLoc(l, mv.to)) continue;
          const o = openSpots(state, q);
          s += rival(q) * Math.max(0, spotCost(state, q, { t: 'home' }, o) - spotCost(state, q, l, o));
        }
      }
    }
    if (mv.bonus) s += EXTRA_CARD;
    if (mv.kind === 'split') s += REST_OF_7 * ((mv.src === 'split' ? state.pending.remaining : 7) - mv.n);
    return s;
  }
  function looks(state, moves) {
    const ch = chances(state);
    return moves.map((mv) => lookScore(state, mv, ch));
  }
  const pickMax = (list) => { let b = 0; for (let i = 1; i < list.length; i++) if (list[i] > list[b]) b = i; return b; };

  // ---------- playing ahead ----------
  const done = (state, places) => state.phase !== 'play' || (state.places || []).length > places;
  // everyone's chance to be the next to finish; certain once somebody has
  function outcome(state, places) {
    if ((state.places || []).length > places) return state.players.map((_, q) => (q === state.places[places] ? 1 : 0));
    return chances(state);
  }
  // everybody plays what looks best (now and then second best) for a while
  function playOut(state, plies, places) {
    let s = state;
    for (let k = 0; k < plies && !done(s, places); k++) {
      const moves = E.legalMoves(s);
      if (!moves.length) break;
      let i = 0;
      if (moves.length > 1) {
        const sc = looks(s, moves);
        for (let j = 0; j < sc.length; j++) sc[j] += 0.8 * Math.random();
        i = pickMax(sc);
      }
      s = E.simMove(s, moves[i]);
    }
    return outcome(s, places);
  }

  // ---------- expert ----------
  // A made-up full game that fits what the player can see: the cards nobody has seen are dealt out at
  // random over the other hands, the deck and the unseen part of the discard, with fresh luck to come.
  function imagine(view, p) {
    const s = E.clone(Object.assign({}, view, { log: [] }));
    const seen = new Set((view.shown || []).concat(view.hands[p]));
    if (view.pending && view.pending.card) seen.add(view.pending.card);
    const pool = E.newDeck().filter((c) => !seen.has(c));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    s.hands = view.hands.map((h, q) => (q === p ? h.slice() : h.map(() => pool.pop())));
    s.deck = pool.splice(0, Math.min(pool.length, view.deckCount != null ? view.deckCount : pool.length));
    s.discard = (view.shown || []).concat(pool);
    s.fate = { seed: [0, 0, 0, 0].map(() => Math.floor(Math.random() * 4294967296)), rolls: 0, shuffles: 0 };
    return s;
  }
  const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function expert(view, p, moves, opts) {
    const places = (view.places || []).length;
    const plies = 3 * view.players.length;
    const cand = looks(view, moves).map((look, i) => ({ mv: moves[i], look, sum: 0, n: 0 }));
    cand.sort((a, b) => b.look - a.look);
    let live = cand.slice(0, 16);
    const end = clock() + opts.ms, t0 = clock();
    for (let round = 0; ; round++) {
      // every option meets the same made-up worlds, so the luck of the draw is the same for all
      if (opts.iters ? round >= opts.iters : clock() >= end) break;
      const world = imagine(view, p);
      for (const c of live) {
        c.sum += playOut(E.simMove(world, c.mv), plies, places)[p];
        c.n++;
      }
      // drop the weaker options along the way and spend the time on the close calls
      const part = opts.iters ? (round + 1) / opts.iters : (clock() - t0) / opts.ms;
      const keep = part < 0.2 ? 16 : part < 0.4 ? 8 : part < 0.7 ? 4 : 2;
      if (round >= 3 && live.length > keep) live = live.sort((a, b) => b.sum / b.n - a.sum / a.n).slice(0, keep);
    }
    live.sort((a, b) => (b.n && a.n ? b.sum / b.n - a.sum / a.n : 0));
    return live[0].mv;
  }

  // ---------- cheater ----------
  // Tree search (Monte Carlo) over the real game: nothing is left to chance, the only unknown is what
  // the others will choose, and they are assumed to pick what is best for themselves.
  function node(state, places) {
    const moves = done(state, places) ? [] : E.legalMoves(state);
    const nd = { state, moves, kids: [], n: 0, N: [], W: [], prior: [] };
    if (moves.length) {
      const sc = looks(state, moves), hi = Math.max(...sc);
      const w = sc.map((x) => Math.exp((x - hi) / 1.5));
      const total = w.reduce((a, b) => a + b, 0);
      nd.prior = w.map((x) => x / total);
      nd.N = moves.map(() => 0);
      nd.W = moves.map(() => 0);
    }
    return nd;
  }
  function cheater(state, p, moves, opts) {
    const places = (state.places || []).length;
    const top = node(E.clone(Object.assign({}, state, { log: [], sim: true })), places);
    const plies = opts.plies != null ? opts.plies : 2 * state.players.length;
    const C = opts.c || 0.6;
    const end = clock() + opts.ms;
    for (let it = 0; opts.iters ? it < opts.iters : clock() < end; it++) {
      let nd = top;
      const path = [];
      let val = null;
      while (nd.moves.length) {
        const mover = nd.state.current, avg = nd.n ? nd.W.reduce((a, b) => a + b, 0) / nd.n : 0;
        let b = 0, bs = -Infinity;
        for (let i = 0; i < nd.moves.length; i++) {
          const q = nd.N[i] ? nd.W[i] / nd.N[i] : avg - 0.05;
          const u = q + C * nd.prior[i] * Math.sqrt(nd.n + 1) / (1 + nd.N[i]);
          if (u > bs) { bs = u; b = i; }
        }
        path.push([nd, b, mover]);
        if (!nd.kids[b]) {
          nd.kids[b] = node(E.simMove(nd.state, nd.moves[b]), places);
          val = playOut(nd.kids[b].state, plies, places);
          break;
        }
        nd = nd.kids[b];
      }
      if (!val) val = outcome(nd.state, places);
      for (const [x, i, mover] of path) { x.n++; x.N[i]++; x.W[i] += val[mover]; }
    }
    // same order as `moves`, which carry the keys
    return moves[pickMax(top.N)];
  }

  // ---------- choosing ----------
  const MISJUDGE = 2; // in plays, see lookScore
  function choose(state, p, level, opts = {}) {
    const moves = E.legalMoves(state);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0].key;
    const o = Object.assign({ ms: THINK_MS[level] || 0 }, opts);
    if (level === 'expert') return expert(state, p, moves, o).key;
    if (level === 'cheater') return cheater(state, p, moves, o).key;
    if (level === 'beginner' && Math.random() < 0.65) return moves[Math.floor(Math.random() * moves.length)].key;
    // a little off in its judgement, the way a person would be
    return moves[pickMax(looks(state, moves).map((x) => x + MISJUDGE * Math.random()))].key;
  }

  const api = { LEVELS, THINK_MS, choose, chances, playsLeft, costTable };
  if (inWorker) {
    root.onmessage = (e) => {
      const { id, state, p, level, ms } = e.data;
      let key = null;
      try { key = choose(state, p, level, ms != null ? { ms } : {}); } catch (err) { console.error(err); }
      root.postMessage({ id, key });
    };
  } else if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarblesAI = api;
})(typeof self !== 'undefined' ? self : globalThis);

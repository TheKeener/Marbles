/*
 * Marbles game rules engine.
 * Pure logic, no DOM. Works in the browser (window.MarblesEngine) and in Node (module.exports).
 *
 * Board model: one arm per seat, on a board with 4, 6 or 8 seats (state.size; games saved before
 * there was a choice have no size and use 6).
 *   - 14 track spots per arm (56, 84 or 112), numbered clockwise. Arm k (seat k) owns spots 14k .. 14k+13:
 *       14k      inner corner (shared between arm k-1 and arm k, closest to the middle)
 *       14k+1-5  line going outward
 *       14k+6-8  the three spots across the tip of the arm (14k+7 leads into the finish)
 *       14k+9-13 line coming back in (14k+9 is the exit spot where marbles come out of home)
 *   - one center spot, reachable from any inner corner
 *   - per player: 4 home spots and 4 finish spots
 *
 * Marble locations: {t:'home'} | {t:'track', i} | {t:'center'} | {t:'fin', i}  (fin 0 = first finish spot)
 */
(function (root) {
  'use strict';

  const SIZES = [4, 6, 8]; // board sizes, by number of seats
  const DEFAULT_SIZE = 6;
  const MAX_PLAYERS = 8;
  const ARM = 14;
  // Colors in clockwise order. A board with N seats has the first N as its own colors; the rest are extras.
  const COLORS = ['red', 'yellow', 'green', 'white', 'black', 'blue', 'purple', 'pink', 'turquoise'];
  // the order free seats get filled, so the first two sit opposite each other
  const SEAT_ORDER = { 4: [0, 2, 1, 3], 6: [0, 3, 1, 4, 2, 5], 8: [0, 4, 2, 6, 1, 5, 3, 7] };

  const sizeOf = (state) => (SIZES.includes(state.size) ? state.size : DEFAULT_SIZE);
  const trackLen = (state) => sizeOf(state) * ARM;
  const cornersOf = (state) => Array.from({ length: sizeOf(state) }, (_, k) => k * ARM);
  // the smallest board that seats n players
  const sizeFor = (n) => SIZES.find((z) => z >= n) || MAX_PLAYERS;
  const entrySpot = (seat) => seat * ARM + 7;
  const exitSpot = (seat) => seat * ARM + 9;
  const isCorner = (i) => i % ARM === 0;
  const mod = (a, n) => ((a % n) + n) % n;

  // ---------- cards ----------
  const SUITS = ['C', 'D', 'H', 'S'];
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function newDeck() {
    const d = [];
    for (const s of SUITS) for (const r of RANKS) d.push(r + s);
    d.push('JK1', 'JK2');
    return d;
  }
  const rankOf = (c) => (c.startsWith('JK') ? 'JK' : c.slice(0, -1));
  const suitOf = (c) => (c.startsWith('JK') ? '' : c.slice(-1));

  // What each card lets you do. Each entry is an action kind.
  function cardKinds(card) {
    const r = rankOf(card);
    switch (r) {
      case 'A': return [{ kind: 'out' }, { kind: 'move', n: 1 }];
      case '2': return [{ kind: 'out', bonus: true }, { kind: 'move', n: 2, bonus: true }];
      case '4': return [{ kind: 'back', n: 4 }];
      case '7': return [{ kind: 'move', n: 7 }, { kind: 'split', n: 7 }];
      case 'J': return [{ kind: 'move', n: 11 }, { kind: 'swap' }, { kind: 'roll' }];
      case 'Q': return [{ kind: 'move', n: card === 'QC' ? 12 : 10 }, { kind: 'roll' }];
      case 'K': return [{ kind: 'out' }, { kind: 'roll' }];
      case 'JK': return [{ kind: 'joker' }, { kind: 'roll' }];
      default: return [{ kind: 'move', n: parseInt(r, 10) }];
    }
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const rollDie = (rng) => 1 + Math.floor(rng() * 6);

  // ---------- location helpers ----------
  const locKey = (l) => (l.t === 'track' ? 't' + l.i : l.t === 'fin' ? 'f' + l.i : l.t === 'center' ? 'c' : 'h');
  const sameLoc = (a, b) => a.t === b.t && (a.t === 'home' || a.t === 'center' || a.i === b.i);
  const onBoard = (l) => l.t === 'track' || l.t === 'center';

  // Who sits on a board spot (track or center)? returns {p, m} or null
  function occupant(state, loc) {
    for (let p = 0; p < state.players.length; p++) {
      const ms = state.marbles[p];
      for (let m = 0; m < ms.length; m++) {
        if (sameLoc(ms[m], loc) && loc.t !== 'home') {
          if (loc.t === 'fin') continue; // finish spots are per player; use finOcc
          return { p, m };
        }
      }
    }
    return null;
  }
  const ownAt = (state, p, loc) => {
    const o = occupant(state, loc);
    return o && o.p === p;
  };
  const finOcc = (state, p, i) => state.marbles[p].some((l) => l.t === 'fin' && l.i === i);

  // ---------- movement ----------
  // All forward destinations for player p's marble at `from` moving exactly n spaces.
  // Returns [{to, via}] where via is 'track' | 'finish' | 'center' | 'through'.
  // Moving 2 from an inner corner goes through the middle to any inner corner, even back to the same one.
  function forwardDests(state, p, from, n) {
    const seat = state.players[p].seat, TRACK = trackLen(state), CORNERS = cornersOf(state);
    const out = [];
    if (n <= 0) return out;
    if (from.t === 'home') return out;
    if (from.t === 'fin') {
      const target = from.i + n;
      if (target > 3) return out;
      for (let k = from.i + 1; k <= target; k++) if (finOcc(state, p, k)) return out;
      out.push({ to: { t: 'fin', i: target }, via: 'finish' });
      return out;
    }
    if (from.t === 'center') {
      // Leaving the middle takes exactly one space, onto any inner corner.
      if (n !== 1) return out;
      for (const c of CORNERS) {
        const to = { t: 'track', i: c };
        if (!ownAt(state, p, to)) out.push({ to, via: 'center' });
      }
      return out;
    }
    // On the track.
    const start = from.i;
    // Walk clockwise; clearUpTo[s] = true when spots start+1..start+s hold none of my marbles.
    let blockedAt = Infinity;
    for (let s = 1; s <= n; s++) {
      if (ownAt(state, p, { t: 'track', i: mod(start + s, TRACK) })) { blockedAt = s; break; }
    }
    const clear = (s) => s < blockedAt; // spots 1..s are clear of own marbles
    // 1) plain track move
    if (clear(n)) out.push({ to: { t: 'track', i: mod(start + n, TRACK) }, via: 'track' });
    // 2) into the finish: pass the entry spot at step s (s=0 means standing on it)
    const entry = entrySpot(seat);
    for (let s = 0; s < n; s++) {
      if (mod(start + s, TRACK) !== entry) continue;
      if (s > 0 && !clear(s)) break;
      const r = n - s; // steps left after entry spot
      if (r - 1 > 3) break;
      let ok = true;
      for (let k = 0; k <= r - 1; k++) if (finOcc(state, p, k)) { ok = false; break; }
      if (ok) out.push({ to: { t: 'fin', i: r - 1 }, via: 'finish' });
      break;
    }
    // 3) the middle: from an inner corner reached at step s
    for (let s = 0; s < n; s++) {
      const c = mod(start + s, TRACK);
      if (!isCorner(c)) continue;
      if (s > 0 && !clear(s)) break;
      const r = n - s;
      const centerLoc = { t: 'center' };
      if (ownAt(state, p, centerLoc)) continue;
      if (r === 1) out.push({ to: centerLoc, via: 'center' });
      else if (r === 2) {
        for (const c2 of CORNERS) {
          const to = { t: 'track', i: c2 };
          // the corner this marble started from is free too: the marble itself has left it
          if (sameLoc(to, from) || !ownAt(state, p, to)) out.push({ to, via: 'through' });
        }
      }
    }
    // de-duplicate identical destinations (keep the first route)
    const seen = new Set();
    return out.filter((d) => {
      const k = locKey(d.to);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // Backward moves work like forward ones: you can't hop your own marbles, and a 4 that reaches an
  // inner corner with 1 to spare goes into the middle, or with 2 to spare passes through it to any
  // inner corner. A 4 never goes into a finish.
  function backwardDests(state, p, from, n) {
    if (from.t !== 'track' || n <= 0) return [];
    const TRACK = trackLen(state), CORNERS = cornersOf(state);
    const start = from.i;
    const out = [];
    let blockedAt = Infinity;
    for (let s = 1; s <= n; s++) {
      if (ownAt(state, p, { t: 'track', i: mod(start - s, TRACK) })) { blockedAt = s; break; }
    }
    const clear = (s) => s < blockedAt;
    if (clear(n)) out.push({ to: { t: 'track', i: mod(start - n, TRACK) }, via: 'back' });
    const centerLoc = { t: 'center' };
    for (let s = 0; s < n; s++) {
      const c = mod(start - s, TRACK);
      if (!isCorner(c)) continue;
      if (s > 0 && !clear(s)) break;
      if (ownAt(state, p, centerLoc)) continue;
      const r = n - s;
      if (r === 1) out.push({ to: centerLoc, via: 'center' });
      else if (r === 2) {
        for (const c2 of CORNERS) {
          const to = { t: 'track', i: c2 };
          // the corner this marble started from is free too: the marble itself has left it
          if (sameLoc(to, from) || !ownAt(state, p, to)) out.push({ to, via: 'through' });
        }
      }
    }
    const seen = new Set();
    return out.filter((d) => {
      const k = locKey(d.to);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // ---------- legal moves ----------
  // A move: {key, card, kind, n, m (marble index), from, to, other:{p,m}, bonus, src:'hand'|'bonus'|'dice'|'split'}
  function homeMarble(state, p) {
    return state.marbles[p].findIndex((l) => l.t === 'home');
  }

  function outMoves(state, p) {
    const m = homeMarble(state, p);
    if (m < 0) return [];
    const to = { t: 'track', i: exitSpot(state.players[p].seat) };
    if (ownAt(state, p, to)) return [];
    return [{ kind: 'out', m, from: { t: 'home' }, to }];
  }

  function moveMovesFor(state, p, n, opts = {}) {
    const res = [];
    state.marbles[p].forEach((loc, m) => {
      if (opts.exclude && opts.exclude.includes(m)) return;
      if (opts.noCenter && loc.t === 'center') return;
      for (const d of forwardDests(state, p, loc, n)) res.push({ kind: 'move', n, m, from: loc, to: d.to, via: d.via });
    });
    return res;
  }

  function backMoves(state, p, n) {
    const res = [];
    state.marbles[p].forEach((loc, m) => {
      for (const d of backwardDests(state, p, loc, n)) res.push({ kind: 'back', n, m, from: loc, to: d.to, via: d.via });
    });
    return res;
  }

  function swapMoves(state, p) {
    // Any two marbles on the board (track or middle), any owners, at least one of them... any.
    const all = [];
    state.players.forEach((_, q) => state.marbles[q].forEach((loc, m) => { if (onBoard(loc)) all.push({ p: q, m, loc }); }));
    const res = [];
    for (let a = 0; a < all.length; a++) {
      for (let b = a + 1; b < all.length; b++) {
        const A = all[a], B = all[b];
        if (A.p === B.p) {
          // Swapping two of the same player's marbles only matters when it's mine? It never changes anything
          // visible for anyone, so skip it (it would be a "do nothing" move).
          continue;
        }
        res.push({ kind: 'swap', a: { p: A.p, m: A.m }, b: { p: B.p, m: B.m }, from: A.loc, to: B.loc });
      }
    }
    return res;
  }

  function jokerMoves(state, p) {
    const hm = homeMarble(state, p);
    if (hm < 0) return [];
    const res = [];
    state.players.forEach((_, q) => {
      if (q === p) return;
      state.marbles[q].forEach((loc, m) => {
        if (onBoard(loc)) res.push({ kind: 'joker', m: hm, from: { t: 'home' }, to: loc, other: { p: q, m } });
      });
    });
    return res;
  }

  // Can player p use `total` spaces split among distinct marbles (not `used`), never using the middle marble?
  function canSplit(state, p, total, used) {
    if (total === 0) return true;
    const ms = state.marbles[p];
    for (let m = 0; m < ms.length; m++) {
      if (used.includes(m)) continue;
      if (ms[m].t === 'center' || ms[m].t === 'home') continue;
      for (let k = 1; k <= total; k++) {
        for (const d of forwardDests(state, p, ms[m], k)) {
          const next = applyRaw(clone(state), p, { kind: 'move', m, to: d.to });
          if (canSplit(next, p, total - k, used.concat([m]))) return true;
        }
      }
    }
    return false;
  }

  function splitStepMoves(state, p, remaining, used) {
    const res = [];
    const ms = state.marbles[p];
    for (let m = 0; m < ms.length; m++) {
      if (used.includes(m)) continue;
      if (ms[m].t === 'center' || ms[m].t === 'home') continue;
      for (let k = 1; k <= remaining; k++) {
        for (const d of forwardDests(state, p, ms[m], k)) {
          const next = applyRaw(clone(state), p, { kind: 'move', m, to: d.to });
          if (canSplit(next, p, remaining - k, used.concat([m]))) {
            res.push({ kind: 'split', n: k, m, from: ms[m], to: d.to, via: d.via });
          }
        }
      }
    }
    return res;
  }

  // Moves available for a card kind (not including 'roll', which is always available).
  function movesForKind(state, p, ck) {
    switch (ck.kind) {
      case 'out': return outMoves(state, p);
      case 'move': return moveMovesFor(state, p, ck.n);
      case 'back': return backMoves(state, p, ck.n);
      case 'swap': return swapMoves(state, p);
      case 'joker': return jokerMoves(state, p);
      case 'split': return splitStepMoves(state, p, ck.n, []).filter((mv) => mv.n < ck.n);
      case 'roll': return [{ kind: 'roll' }];
      default: return [];
    }
  }

  function withKeys(list, extra) {
    return list.map((mv) => {
      const o = Object.assign({}, mv, extra);
      o.key = [o.src, o.card || '', o.kind, o.n || '', o.m ?? '', o.a ? o.a.p + '.' + o.a.m : '', o.b ? o.b.p + '.' + o.b.m : '',
        o.other ? o.other.p + '.' + o.other.m : '', o.to ? locKey(o.to) : ''].join('|');
      return o;
    });
  }

  function cardMoves(state, p, card, src) {
    let res = [];
    for (const ck of cardKinds(card)) {
      const list = movesForKind(state, p, ck).map((mv) => Object.assign(mv, { bonus: !!ck.bonus }));
      res = res.concat(withKeys(list, { card, src }));
    }
    return res;
  }

  // Everything the current player may do right now.
  function legalMoves(state) {
    if (state.phase !== 'play') return [];
    const p = state.current;
    if (isOut(state, p)) return [];
    const pend = state.pending;
    if (!pend) {
      let res = [];
      const seenCards = new Set();
      for (const card of state.hands[p]) {
        if (seenCards.has(card)) continue;
        seenCards.add(card);
        res = res.concat(cardMoves(state, p, card, 'hand'));
      }
      return res;
    }
    if (pend.type === 'bonus') return cardMoves(state, p, pend.card, 'bonus');
    if (pend.type === 'dice') {
      let res = moveMovesFor(state, p, pend.value);
      if (pend.value === 1 || pend.value === 6) res = outMoves(state, p).concat(res);
      return withKeys(res, { src: 'dice' });
    }
    if (pend.type === 'split') {
      return withKeys(splitStepMoves(state, p, pend.remaining, pend.used), { src: 'split', card: pend.card });
    }
    return [];
  }

  // ---------- move paths (for animation) ----------
  // The spots a marble passes through, one hop at a time, ending at mv.to.
  function movePath(state, p, mv) {
    const TRACK = trackLen(state);
    const from = mv.from, to = mv.to, n = mv.n;
    const T = (i) => ({ t: 'track', i: mod(i, TRACK) });
    if (mv.kind === 'out' || mv.kind === 'joker' || mv.kind === 'swap' || !from || !to) return to ? [to] : [];
    if (from.t === 'center') return [to];
    if (from.t === 'fin') { const r = []; for (let k = from.i + 1; k <= to.i; k++) r.push({ t: 'fin', i: k }); return r; }
    const dir = mv.kind === 'back' ? -1 : 1;
    const walk = (s) => { const r = []; for (let k = 1; k <= s; k++) r.push(T(from.i + dir * k)); return r; };
    if (mv.via === 'center') return walk(n - 1).concat([{ t: 'center' }]);
    if (mv.via === 'through') return walk(n - 2).concat([{ t: 'center' }, to]);
    if (to.t === 'fin') {
      const s = n - (to.i + 1);
      const r = walk(s);
      for (let k = 0; k <= to.i; k++) r.push({ t: 'fin', i: k });
      return r;
    }
    return walk(n);
  }

  // ---------- applying ----------
  function clone(s) { return JSON.parse(JSON.stringify(s)); }

  function sendHome(state, q, m) { state.marbles[q][m] = { t: 'home' }; }

  // Move a marble of p to `to`, killing any opponent landing there. Returns killed {p,m} or null.
  function applyRaw(state, p, mv) {
    let killed = null;
    if (mv.kind === 'swap') {
      const la = state.marbles[mv.a.p][mv.a.m];
      const lb = state.marbles[mv.b.p][mv.b.m];
      state.marbles[mv.a.p][mv.a.m] = lb;
      state.marbles[mv.b.p][mv.b.m] = la;
      return state;
    }
    if (mv.kind === 'joker') {
      const loc = state.marbles[mv.other.p][mv.other.m];
      sendHome(state, mv.other.p, mv.other.m);
      state.marbles[p][mv.m] = loc;
      state._killed = mv.other;
      return state;
    }
    if (mv.to.t !== 'fin') {
      const o = occupant(state, mv.to);
      if (o && o.p !== p) { sendHome(state, o.p, o.m); killed = o; }
    }
    state.marbles[p][mv.m] = mv.to;
    state._killed = killed;
    return state;
  }

  const nameOf = (s, p) => s.players[p].name;

  function describe(state, p, mv) {
    const who = nameOf(state, p);
    const cardTxt = mv.card ? cardLabel(mv.card) : '';
    switch (mv.kind) {
      case 'out': return `${who} brought a marble out${cardTxt ? ' with ' + cardTxt : ''}`;
      case 'move': return `${who} moved ${mv.n}${mv.via === 'center' && mv.to.t === 'center' ? ' into the middle' : mv.via === 'through' ? ' through the middle' : mv.to.t === 'fin' ? ' into their finish' : ''}${cardTxt && mv.src !== 'dice' ? ' with ' + cardTxt : ''}`;
      case 'back': return `${who} moved back 4${mv.via === 'center' ? ' into the middle' : mv.via === 'through' ? ' through the middle' : ''} with ${cardTxt}`;
      case 'split': return `${who} moved ${mv.n} (split 7)`;
      case 'swap': return `${who} swapped ${nameOf(state, mv.a.p)}'s and ${nameOf(state, mv.b.p)}'s marbles with ${cardTxt}`;
      case 'joker': return `${who} replaced ${nameOf(state, mv.other.p)}'s marble with the Joker`;
      case 'roll': return `${who} played ${cardTxt} to roll the die`;
      default: return who;
    }
  }

  function cardLabel(card) {
    if (card.startsWith('JK')) return 'Joker';
    const r = rankOf(card);
    const names = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };
    const suits = { C: '♣', D: '♦', H: '♥', S: '♠' };
    return (names[r] || r) + suits[suitOf(card)];
  }

  function log(state, text, extra) {
    state.logSeq = (state.logSeq || 0) + 1;
    state.log.push(Object.assign({ t: text, id: state.logSeq }, extra || {}));
    if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
  }

  function drawCard(state, rng) {
    if (state.deck.length === 0) {
      state.deck = shuffle(state.discard, rng);
      state.discard = [];
      if (state.deck.length) log(state, 'The deck ran out, so the discard pile was shuffled back in', { shuffle: true });
    }
    return state.deck.pop();
  }

  function removeFromHand(state, p, card) {
    const h = state.hands[p];
    const i = h.indexOf(card);
    if (i >= 0) h.splice(i, 1);
    discardPlayed(state, card);
  }
  // A card played this round (from a hand, or drawn with a 2). roundDiscard drives the discard
  // pile picture, which starts empty every round.
  function discardPlayed(state, card) {
    state.discard.push(card);
    state.roundDiscard = (state.roundDiscard || 0) + 1;
  }

  // ---------- end-of-game stats ----------
  const newStats = (n) => Array.from({ length: n }, () => ({ kills: 0, murdered: 0, spaces: 0, ms: 0 }));
  function statsOf(state) {
    if (!state.stats || state.stats.length !== state.players.length) state.stats = newStats(state.players.length);
    return state.stats;
  }

  const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
  // out of this game: finished (has a place) or forfeited/removed
  const isOut = (state, p) => (state.places || []).includes(p) || (state.forfeited || []).includes(p);
  const activePlayers = (state) => state.players.map((_, i) => i).filter((i) => !isOut(state, i));

  // Returns false (keep going), 'next' (player finished, play moves on) or 'over' (game paused or finished).
  function checkWin(state, p) {
    if (isOut(state, p) || !state.marbles[p].every((l) => l.t === 'fin')) return false;
    state.places = state.places || [];
    state.places.push(p);
    const place = state.places.length;
    state.discard.push(...state.hands[p]);
    state.hands[p] = [];
    state.pending = null;
    if (place === 1) {
      state.winner = p;
      state.players[p].wins = (state.players[p].wins || 0) + 1;
      log(state, `${nameOf(state, p)} got all four marbles home and wins! (1st place)`, { win: true, place, p });
    } else {
      log(state, `${nameOf(state, p)} got all four marbles home: ${ORD[place - 1]} place!`, { win: true, place, p });
    }
    const left = activePlayers(state);
    if (left.length <= 1) {
      if (left.length === 1) {
        state.places.push(left[0]);
        log(state, `${nameOf(state, left[0])} finishes in ${ORD[state.places.length - 1]} place`, { place: state.places.length, p: left[0] });
      }
      state.phase = 'over';
      state.final = true;
      state.canContinue = false;
      return 'over';
    }
    if (place === 1) {
      // The others may agree to keep playing for the remaining places.
      state.phase = 'over';
      state.canContinue = true;
      state.votes = [];
      return 'over';
    }
    return 'next';
  }

  // A remaining player agrees to keep playing after the winner. When all agree, play resumes.
  function voteContinue(state0, p, rng = Math.random) {
    const state = clone(state0);
    if (state.phase !== 'over' || !state.canContinue || isOut(state, p)) return state;
    if (!state.votes.includes(p)) state.votes.push(p);
    const left = activePlayers(state);
    if (left.every((q) => state.votes.includes(q))) {
      state.phase = 'play';
      state.canContinue = false;
      state.votes = [];
      log(state, `Everyone else keeps playing for ${ORD[state.places.length]} place`);
      return endTurn(state, rng);
    }
    return state;
  }

  function noteKill(state) {
    if (state._killed) {
      const st = statsOf(state);
      st[state.current].kills++;
      st[state._killed.p].murdered++;
      log(state, `  …and sent ${nameOf(state, state._killed.p)}'s marble back home`, { kill: true });
    }
    delete state._killed;
  }

  // Apply a move chosen by key. Returns the new state (does not mutate the input).
  // opts.ms: how long the player took to choose this move (measured on their screen, after animations).
  function applyMove(state0, key, rng = Math.random, opts = {}) {
    const state = clone(state0);
    const p = state.current;
    const mv = legalMoves(state).find((x) => x.key === key);
    if (!mv) throw new Error('Illegal move');
    const stats = statsOf(state);
    const ms = Number(opts.ms);
    if (ms > 0) stats[p].ms += Math.min(ms, 30 * 60e3);
    if ((mv.kind === 'move' || mv.kind === 'back' || mv.kind === 'split') && mv.n > 0) stats[p].spaces += mv.n;
    const anim = mv.kind === 'roll' ? null
      : mv.kind === 'swap' ? { swap: [mv.a, mv.b], by: p }
        : { p, m: mv.m, path: movePath(state, p, mv) };
    state.lastMove = { p, from: mv.from || null, to: mv.to || null, kind: mv.kind };

    // Card bookkeeping
    if (mv.src === 'hand') removeFromHand(state, p, mv.card);
    if (mv.src === 'bonus') discardPlayed(state, mv.card);
    if (mv.src === 'hand' || mv.src === 'bonus') state.pending = null;

    if (mv.kind === 'roll') {
      log(state, describe(state, p, mv));
      return rollAndContinue(state, p, rng);
    }

    if (mv.kind === 'split') {
      applyRaw(state, p, mv);
      log(state, describe(state, p, mv), { moved: true, anim: withResult(anim, state, p, mv) });
      noteKill(state);
      const w0 = checkWin(state, p);
      if (w0 === 'over') return state;
      if (w0 === 'next') return endTurn(state, rng);
      const prev = state.pending && state.pending.type === 'split' ? state.pending : { remaining: 7, used: [], card: mv.card };
      const remaining = prev.remaining - mv.n;
      const used = prev.used.concat([mv.m]);
      if (remaining > 0) {
        state.pending = { type: 'split', remaining, used, card: mv.card };
        return state;
      }
      state.pending = null;
      return endTurn(state, rng);
    }

    applyRaw(state, p, mv);
    log(state, describe(state, p, mv), { moved: true, joker: mv.kind === 'joker' || undefined, anim: withResult(anim, state, p, mv) });
    noteKill(state);
    const w = checkWin(state, p);
    if (w === 'over') return state;
    if (w === 'next') return endTurn(state, rng);

    if (mv.src === 'dice') {
      const v = state.pending.value;
      state.pending = null;
      if (v === 6) {
        log(state, `${nameOf(state, p)} rolled a 6 and rolls again`);
        return rollAndContinue(state, p, rng);
      }
      return endTurn(state, rng);
    }

    if (mv.bonus) {
      const c = drawCard(state, rng);
      if (c) {
        log(state, `${nameOf(state, p)} drew ${cardLabel(c)} and must play it`, { draw: c, p });
        state.pending = { type: 'bonus', card: c };
        if (legalMoves(state).length === 0) {
          log(state, `  …but ${nameOf(state, p)} can't use it, so it is discarded`, { noMove: true });
          discardPlayed(state, c);
          state.pending = null;
          return endTurn(state, rng);
        }
        return state;
      }
    }
    return endTurn(state, rng);
  }

  // What the move led to, for the animation and sounds: a marble killed, or (fin) a marble that just
  // got into the finish and how many are in there now.
  function withResult(anim, state, p, mv) {
    if (anim && state._killed) anim.killed = state._killed;
    if (anim && mv.to && mv.to.t === 'fin' && mv.from.t !== 'fin') anim.fin = state.marbles[p].filter((l) => l.t === 'fin').length;
    return anim;
  }

  function rollAndContinue(state, p, rng) {
    const v = rollDie(rng);
    state.lastRoll = { p, value: v, n: (state.lastRoll && state.lastRoll.n || 0) + 1 };
    state.pending = { type: 'dice', value: v };
    log(state, `${nameOf(state, p)} rolled a ${v}`, { roll: v, p });
    if (legalMoves(state).length === 0) {
      log(state, `  …${nameOf(state, p)} has no valid move for a ${v}`, { noMove: true });
      state.pending = null;
      if (v === 6) return rollAndContinue(state, p, rng);
      return endTurn(state, rng);
    }
    return state;
  }

  // Advance to the next player who can act; handle round ends.
  function endTurn(state, rng) {
    state.pending = null;
    const n = state.players.length;
    let idx = state.current;
    for (let tries = 0; tries < n; tries++) {
      idx = (idx + 1) % n;
      if (state.hands[idx].length === 0) continue;
      state.current = idx;
      if (legalMoves(state).length > 0) return state;
      log(state, `${nameOf(state, idx)} has no valid moves and is skipped`, { skip: true });
    }
    // Nobody can move: round over.
    return newRound(state, rng);
  }

  function newRound(state, rng, depth = 0) {
    const n = state.players.length;
    for (let p = 0; p < n; p++) {
      if (state.hands[p].length) {
        state.discard.push(...state.hands[p]);
        state.hands[p] = [];
      }
    }
    const active = activePlayers(state);
    const nextActive = (i) => { for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (!isOut(state, j)) return j; } return i; };
    if (state.round > 0) state.dealer = nextActive(state.dealer);
    state.round += 1;
    if (state.deck.length < 4 * active.length) {
      state.deck = shuffle(state.deck.concat(state.discard), rng);
      state.discard = [];
      log(state, `The deck is running low: ${nameOf(state, state.dealer)} gathers and shuffles all the cards`, { shuffle: true });
    }
    const order = [];
    for (let i = 1; i <= n; i++) { const j = (state.dealer + i) % n; if (!isOut(state, j)) order.push(j); }
    for (let k = 0; k < 4; k++) for (const j of order) state.hands[j].push(state.deck.pop());
    state.roundDiscard = 0;
    log(state, `Round ${state.round}: ${nameOf(state, state.dealer)} deals 4 cards to everyone`, { round: true, deal: order });
    for (const idx of order) {
      state.current = idx;
      if (legalMoves(state).length > 0) return state;
      log(state, `${nameOf(state, idx)} has no valid moves and is skipped`, { skip: true });
    }
    // Extremely unlikely: nobody can do anything with a fresh deal. Deal again.
    if (depth > 20) return state;
    return newRound(state, rng, depth + 1);
  }

  // Gives every player ({color, ...}) a seat and returns them in clockwise order. Players go around
  // in the order of their colors (extra colors take the place of a board color nobody chose) and are
  // spread as evenly as the board allows, with as many as possible sitting at their own color. The
  // result depends only on the colors in play and the board, so a rematch keeps everyone in place.
  function seatPlayers(players, size = DEFAULT_SIZE) {
    const n = players.length;
    if (n > size) throw new Error('Too many players for this board');
    const at = (c) => COLORS.indexOf(c);
    const used = new Set(players.map((p) => at(p.color)));
    const free = SEAT_ORDER[size].filter((s) => !used.has(s));
    const extras = COLORS.slice(size).filter((c) => used.has(at(c)));
    const place = (c) => (at(c) < size ? at(c) : free[extras.indexOf(c)]);
    const ring = players.slice().sort((a, b) => place(a.color) - place(b.color));
    let best = null, bestHome = -1;
    for (let r = 0; r < size; r++) {
      const seats = ring.map((_, i) => (Math.floor((i * size) / n) + r) % size);
      const home = seats.filter((s, i) => s === place(ring[i].color)).length;
      if (home > bestHome) { best = seats; bestHome = home; }
    }
    return ring.map((p, i) => Object.assign({}, p, { seat: best[i] })).sort((a, b) => a.seat - b.seat);
  }
  // The color painted at each seat: the player's, or for an empty seat its own color if nobody has it.
  function seatColors(players, size = DEFAULT_SIZE) {
    const out = Array(size).fill(null);
    for (const p of players) out[p.seat] = p.color;
    for (let k = 0; k < size; k++) if (!out[k] && !out.includes(COLORS[k])) out[k] = COLORS[k];
    for (let k = 0; k < size; k++) if (!out[k]) out[k] = COLORS.find((c) => !out.includes(c));
    return out;
  }

  // A player leaves the game (forfeits, or the others voted them out). Their marbles leave the
  // board, their cards go to the discard pile, and play carries on without them. If only one
  // player is left, that player takes the next place and the game ends.
  function forfeit(state0, p, rng = Math.random, why) {
    const state = clone(state0);
    if (p < 0 || p >= state.players.length || isOut(state, p) || state.final) return state;
    state.forfeited = (state.forfeited || []).concat([p]);
    state.marbles[p] = state.marbles[p].map(() => ({ t: 'gone' }));
    state.discard.push(...state.hands[p]);
    state.hands[p] = [];
    if (state.kickVotes) delete state.kickVotes[p];
    log(state, why === 'kick' ? `${nameOf(state, p)} was removed from the game by vote` : `${nameOf(state, p)} forfeited`, { bad: true, forfeit: p });
    const left = activePlayers(state);
    if (left.length <= 1) {
      state.places = state.places || [];
      if (left.length === 1) {
        const w = left[0];
        state.places.push(w);
        const place = state.places.length;
        if (place === 1) {
          state.winner = w;
          state.players[w].wins = (state.players[w].wins || 0) + 1;
          log(state, `${nameOf(state, w)} is the last one left and wins! (1st place)`, { win: true, place, p: w });
        } else log(state, `${nameOf(state, w)} finishes in ${ORD[place - 1]} place`, { place, p: w });
      }
      state.pending = null;
      state.phase = 'over';
      state.final = true;
      state.canContinue = false;
      return state;
    }
    if (state.phase === 'over' && state.canContinue) {
      // waiting on "keep playing" votes: one fewer player to wait for
      if (left.every((q) => state.votes.includes(q))) return voteContinue(state, left[0], rng);
      return state;
    }
    if (state.phase === 'play' && state.current === p) return endTurn(state, rng);
    return state;
  }

  // Vote to remove a player (used when they have dropped off). `needed` lists every player whose
  // vote is required; when all of them have voted, the player is removed.
  function voteKick(state0, voter, target, needed, rng = Math.random) {
    const state = clone(state0);
    if (isOut(state, target) || voter === target) return state;
    state.kickVotes = state.kickVotes || {};
    const v = state.kickVotes[target] || [];
    if (!v.includes(voter)) v.push(voter);
    state.kickVotes[target] = v;
    if (needed.every((q) => q === target || v.includes(q))) return forfeit(state, target, rng, 'kick');
    return state;
  }

  // players: [{name, color}] in any order, each with a different color from COLORS; size: seats on the board
  function newGame(players, rng = Math.random, size = DEFAULT_SIZE) {
    const ps = seatPlayers(players, size).map((pl) => Object.assign(pl, { wins: pl.wins || 0 }));
    const state = {
      v: 1,
      size,
      gameId: Math.random().toString(36).slice(2, 10),
      places: [],
      players: ps,
      marbles: ps.map(() => [0, 1, 2, 3].map(() => ({ t: 'home' }))),
      hands: ps.map(() => []),
      deck: shuffle(newDeck(), rng),
      discard: [],
      dealer: 0,
      current: 0,
      round: 0,
      pending: null,
      phase: 'play',
      winner: null,
      log: [],
      lastRoll: null,
      lastMove: null,
      stats: newStats(ps.length),
      roundDiscard: 0,
    };
    // Roll-off for who goes first.
    let contenders = ps.map((_, i) => i);
    while (contenders.length > 1) {
      const rolls = contenders.map((i) => ({ i, v: rollDie(rng) }));
      log(state, 'Roll for first: ' + rolls.map((r) => `${ps[r.i].name} ${r.v}`).join(', '));
      const best = Math.max(...rolls.map((r) => r.v));
      contenders = rolls.filter((r) => r.v === best).map((r) => r.i);
      if (contenders.length > 1) log(state, 'Tie! Rolling again');
    }
    const first = contenders[0];
    log(state, `${ps[first].name} goes first`);
    state.dealer = (first - 1 + ps.length) % ps.length;
    return newRound(state, rng);
  }

  // Hide other players' hands (for sending to a specific player). viewer = player index or -1.
  function redact(state, viewer) {
    const s = clone(state);
    s.hands = s.hands.map((h, i) => (i === viewer ? h : h.map(() => '??')));
    s.deckCount = s.deck.length;
    s.deck = [];
    return s;
  }

  const api = {
    SIZES, DEFAULT_SIZE, MAX_PLAYERS, ARM, COLORS, SEAT_ORDER, sizeOf, trackLen, cornersOf, sizeFor, seatPlayers, seatColors,
    entrySpot, exitSpot, isCorner,
    newDeck, rankOf, suitOf, cardKinds, cardLabel,
    locKey, sameLoc,
    forwardDests, backwardDests, legalMoves, applyMove, voteContinue, newGame, redact, clone, movePath, ORD,
    forfeit, voteKick, isOut,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarblesEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);

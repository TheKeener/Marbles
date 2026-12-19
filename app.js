/* Marbles: board drawing, table UI and browser-to-browser multiplayer (PeerJS). */
{
  const E = window.MarblesEngine;
  const $ = (id) => document.getElementById(id);
  const PREFIX = 'cousins-marbles-v1-';
  // Optional: ?peer=host:port uses a self-run PeerJS server instead of the free public one (for testing).
  const PEER_OPTS = (() => {
    const q = new URLSearchParams(location.search).get('peer');
    if (!q) return { debug: 1 };
    const [host, port] = q.split(':');
    return { debug: 1, host, port: +port || 9000, path: '/', secure: false };
  })();
  const COLOR_HEX = {
    red: ['#ff6b5e', '#c4211a', '#5e0906'],
    yellow: ['#fff3a0', '#f2c21b', '#8a6400'],
    green: ['#8fe3a0', '#2f9a4a', '#0f3d1b'],
    white: ['#ffffff', '#e9e6df', '#9c978c'],
    black: ['#6b6b74', '#25252b', '#050506'],
    blue: ['#a9dcff', '#3d8fd6', '#0f3a66'],
  };
  const COLOR_NAME = { red: 'Red', yellow: 'Yellow', green: 'Green', white: 'White', black: 'Black', blue: 'Blue' };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  const myToken = store.get('marbles.token') || (() => {
    const t = Math.random().toString(36).slice(2) + Date.now().toString(36);
    store.set('marbles.token', t);
    return t;
  })();

  // ---------------- app state ----------------
  const app = {
    mode: null,          // 'host' | 'client' | 'local'
    code: null,
    peer: null,
    conn: null,          // client -> host connection
    conns: new Map(),    // host: token -> connection
    lobby: [],           // [{token, name, seat, online}]
    state: null,         // game state (full on host/local, redacted on client)
    me: -1,              // my player index in the game
    sel: { card: null, kind: null, pick: null },
    seenLog: 0,          // id of the newest log entry already shown; -1 = skip what is already in the log
    busy: false,         // an animation is playing; moves wait until it ends
    animNow: null,
    localSeat: null,     // local setup: color picked for the next player
  };
  const settings = { anim: store.get('marbles.anim') };
  if (typeof settings.anim !== 'boolean') settings.anim = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  function show(screen) {
    for (const s of ['start', 'lobby', 'game']) $(s).hidden = s !== screen;
    $('leaveBtn').hidden = screen === 'start';
  }
  function toast(text) {
    $('toastText').textContent = text;
    if (!$('toast').open) $('toast').showModal();
  }

  // ---------------- geometry ----------------
  const S = 40; // spacing between holes
  const deg = Math.PI / 180;
  let viewRot = 0; // degrees; rotates the whole board so "my" color sits at the bottom
  function polar(angleDeg, along, lateral) {
    const a = (angleDeg + viewRot) * deg;
    const ux = Math.cos(a), uy = Math.sin(a);
    const vx = -uy, vy = ux; // perpendicular (90° clockwise on screen)
    return [ux * along + vx * lateral, uy * along + vy * lateral];
  }
  const armAngle = (k) => 90 + 60 * k;
  const A0 = 4 * S * Math.cos(30 * deg); // distance along the arm axis to an inner corner
  function trackXY(i) {
    const k = Math.floor(i / 14), j = i % 14, th = armAngle(k);
    if (j === 0) return polar(th, A0, -2 * S);
    if (j <= 5) return polar(th, A0 + j * S, -2 * S);
    if (j <= 8) return polar(th, A0 + 5 * S, -2 * S + (j - 5) * S);
    return polar(th, A0 + (14 - j) * S, 2 * S);
  }
  // Lateral -2S is the side facing the previous arm (where corner 14k sits); +2S faces the next arm.
  const finXY = (seat, i) => polar(armAngle(seat), A0 + 4 * S - i * S, 0);
  const homeXY = (seat, i) => polar(armAngle(seat) + 30, 7.1 * S + i * S, 0);
  function locXY(p, loc, homeIdx) {
    const seat = app.state.players[p].seat;
    if (loc.t === 'track') return trackXY(loc.i);
    if (loc.t === 'center') return [0, 0];
    if (loc.t === 'fin') return finXY(seat, loc.i);
    return homeXY(seat, homeIdx);
  }

  // ---------------- board drawing ----------------
  const NS = 'http://www.w3.org/2000/svg';
  const svg = $('board');
  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  let layers = null, drawnRot = null, drawnPlayers = null;
  function drawStatic() {
    const st = app.state;
    const key = viewRot + '|' + st.players.map((p) => p.seat + p.name).join(',');
    if (drawnRot === key) return;
    drawnRot = key;
    svg.textContent = '';
    const defs = el('defs', {}, svg);
    const wood = el('linearGradient', { id: 'wood', x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: '0', 'stop-color': '#b36b33' }, wood);
    el('stop', { offset: '.5', 'stop-color': '#9a5526' }, wood);
    el('stop', { offset: '1', 'stop-color': '#7c3f18' }, wood);
    const grain = el('pattern', { id: 'grain', width: 940, height: 18, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-8)' }, defs);
    el('path', { d: 'M0 4 Q235 0 470 5 T940 4', stroke: 'rgba(60,25,5,.18)', 'stroke-width': 2, fill: 'none' }, grain);
    el('path', { d: 'M0 12 Q235 16 470 11 T940 13', stroke: 'rgba(255,220,170,.08)', 'stroke-width': 3, fill: 'none' }, grain);
    for (const c in COLOR_HEX) {
      const g = el('radialGradient', { id: 'mg-' + c, cx: '.35', cy: '.3', r: '.75' }, defs);
      el('stop', { offset: '0', 'stop-color': COLOR_HEX[c][0] }, g);
      el('stop', { offset: '.45', 'stop-color': COLOR_HEX[c][1] }, g);
      el('stop', { offset: '1', 'stop-color': COLOR_HEX[c][2] }, g);
    }
    // octagon board
    const R = 462;
    const pts = [];
    for (let i = 0; i < 8; i++) { const a = (22.5 + 45 * i) * deg; pts.push((R * Math.cos(a)).toFixed(1) + ',' + (R * Math.sin(a)).toFixed(1)); }
    el('polygon', { points: pts.join(' '), fill: 'url(#wood)', stroke: '#4d2408', 'stroke-width': 6 }, svg);
    el('polygon', { points: pts.join(' '), fill: 'url(#grain)' }, svg);
    const holes = el('g', {}, svg);
    const hole = (x, y, color) => {
      el('circle', { cx: x, cy: y, r: 11, class: 'hole' }, holes);
      if (color) el('circle', { cx: x, cy: y, r: 15, class: 'spot-ring', stroke: COLOR_HEX[color][1], opacity: .85 }, holes);
    };
    for (let i = 0; i < E.TRACK; i++) hole(...trackXY(i), i % 14 === 9 ? E.COLORS[Math.floor(i / 14)] : null);
    hole(0, 0);
    for (let k = 0; k < 6; k++) {
      const c = E.COLORS[k];
      for (let i = 0; i < 4; i++) { hole(...finXY(k, i), c); hole(...homeXY(k, i), c); }
    }
    // names next to each player's home
    for (const p of st.players) {
      const [x, y] = homeXY(p.seat, 3.9);
      const anchor = x < -120 ? 'start' : x > 120 ? 'end' : 'middle';
      const t = el('text', { x: x + (anchor === 'start' ? -20 : anchor === 'end' ? 20 : 0), y: y + (y > 0 ? 34 : -34), class: 'pname', 'text-anchor': anchor, 'dominant-baseline': 'middle' }, svg);
      t.textContent = p.name;
    }
    layers = {
      marks: el('g', {}, svg),
      marbles: el('g', {}, svg),
      targets: el('g', {}, svg),
    };
    drawnPlayers = null;
  }

  // The "you can pick this" marker: a dashed gold ring on a dark outline, so it reads on every marble color.
  function addSelMarker(g) {
    el('circle', { r: 22, class: 'selring-bg' }, g);
    el('circle', { r: 22, class: 'selring' }, g);
    const ptr = el('g', { class: 'pointer' }, g);
    el('path', { d: 'M-10 -44 L10 -44 L0 -29 Z' }, ptr);
  }
  const marbleEls = new Map();
  function drawMarbles() {
    const st = app.state;
    if (drawnPlayers !== st.players.length) { layers.marbles.textContent = ''; marbleEls.clear(); drawnPlayers = st.players.length; }
    st.marbles.forEach((ms, p) => {
      let h = 0;
      ms.forEach((loc, m) => {
        const id = p + '-' + m;
        let g = marbleEls.get(id);
        if (!g) {
          g = el('g', { class: 'marble' }, layers.marbles);
          el('circle', { r: 20, fill: 'transparent' }, g);
          el('circle', { r: 15, class: 'body', fill: 'url(#mg-' + st.players[p].color + ')', stroke: 'rgba(0,0,0,.55)', 'stroke-width': 1.5 }, g);
          addSelMarker(g);
          g.addEventListener('click', () => onMarbleClick(p, m));
          marbleEls.set(id, g);
        }
        const [x, y] = locXY(p, loc, loc.t === 'home' ? h++ : 0);
        g.style.transform = `translate(${x}px, ${y}px)`;
      });
    });
  }

  // ---------------- move selection ----------------
  const KIND_LABEL = (mv) => ({
    out: 'Get a marble out', move: `Move ${mv.n}`, back: 'Move back 4', split: 'Split the 7', swap: 'Swap two marbles',
    joker: "Replace someone's marble", roll: 'Roll',
  }[mv.kind]);
  const kindKey = (mv) => mv.kind + (mv.n && mv.kind !== 'split' && mv.src !== 'dice' ? mv.n : '');

  function isMyTurn() {
    const st = app.state;
    if (!st || st.phase !== 'play') return false;
    return app.mode === 'local' || st.current === app.me;
  }
  function myLegal() {
    if (!isMyTurn() || app.busy) return [];
    return E.legalMoves(app.mode === 'client' ? clientView() : app.state);
  }
  // The client has a redacted state; legal moves only need the current player's own hand,
  // which the client does have, so the redacted state works for computing them.
  function clientView() { return app.state; }

  function candidates() {
    const L = myLegal();
    const st = app.state;
    const pend = st.pending;
    if (pend && pend.type !== 'bonus') return L; // dice / split: everything is one kind
    if (!app.sel.card) return [];
    let C = L.filter((mv) => mv.card === app.sel.card);
    if (app.sel.kind) C = C.filter((mv) => kindKey(mv) === app.sel.kind);
    else {
      const kinds = [...new Set(C.map(kindKey))];
      if (kinds.length === 1 && C[0].kind !== 'roll') { app.sel.kind = kinds[0]; } else return [];
    }
    return C;
  }

  function marbleOf(mv) { // the "picked" marble for a move: {p, m}
    if (mv.kind === 'swap') return null;
    return { p: app.state.current, m: mv.m };
  }

  function sourcesAndTargets() {
    const C = candidates();
    const st = app.state;
    const srcs = new Set(), targets = [];
    if (!C.length) return { srcs, targets };
    const pick = app.sel.pick;
    const ghost = pick ? st.players[+pick.split('-')[0]].color : null;
    for (const mv of C) {
      if (mv.kind === 'roll') continue;
      if (mv.kind === 'swap') {
        const a = mv.a.p + '-' + mv.a.m, b = mv.b.p + '-' + mv.b.m;
        srcs.add(a); srcs.add(b);
        if (pick === a) targets.push({ mv, loc: mv.to, p: mv.b.p, ghost });
        else if (pick === b) targets.push({ mv, loc: mv.from, p: mv.a.p, ghost });
        continue;
      }
      const p = st.current;
      if (mv.from.t === 'home') {
        // any home marble of mine can be picked for an "out" or joker move
        st.marbles[p].forEach((l, m) => { if (l.t === 'home') srcs.add(p + '-' + m); });
        if (pick && st.marbles[p][+pick.split('-')[1]].t === 'home' && +pick.split('-')[0] === p) targets.push({ mv, loc: mv.to, p, ghost });
      } else {
        const id = p + '-' + mv.m;
        srcs.add(id);
        if (pick === id) targets.push({ mv, loc: mv.to, p, ghost });
      }
    }
    return { srcs, targets };
  }

  function onMarbleClick(p, m) {
    const { srcs, targets } = sourcesAndTargets();
    const id = p + '-' + m;
    // clicking a marble that is a target (e.g. a swap partner or a marble you'd kill)
    const st = app.state;
    const loc = st.marbles[p][m];
    const hit = targets.find((t) => E.locKey(t.loc) === E.locKey(loc) && (loc.t !== 'fin' || t.p === p) && loc.t !== 'home');
    if (hit) return play(hit.mv.key);
    if (srcs.has(id)) {
      app.sel.pick = app.sel.pick === id ? null : id;
      // auto-play when the picked marble has exactly one place to go
      const next = sourcesAndTargets().targets;
      const uniq = [...new Set(next.map((t) => t.mv.key))];
      if (app.sel.pick && uniq.length === 1) return play(uniq[0]);
      render();
    }
  }

  function play(key) {
    app.sel = { card: null, kind: null, pick: null };
    if (app.mode === 'client') {
      send(app.conn, { t: 'move', key, token: myToken });
      return;
    }
    try {
      app.state = E.applyMove(app.state, key);
    } catch (e) {
      console.error(e);
      toast('That move is not allowed.');
    }
    afterStateChange();
  }

  // ---------------- rendering ----------------
  function cardHTML(card, cls) {
    if (card === '??') return `<div class="pcard back ${cls || ''}"></div>`;
    if (card.startsWith('JK')) return `<div class="pcard joker ${cls || ''}" data-card="${card}"><span>★</span><span class="big">JOKER</span><span></span></div>`;
    const r = E.rankOf(card), s = E.suitOf(card);
    const sym = { C: '♣', D: '♦', H: '♥', S: '♠' }[s];
    const red = s === 'D' || s === 'H' ? 'red' : '';
    return `<div class="pcard ${red} ${cls || ''}" data-card="${card}" role="button" tabindex="0" aria-label="${E.cardLabel(card)}"><span>${r}</span><span class="big">${sym}</span><span></span></div>`;
  }

  function render() {
    const st = app.state;
    if (!st) return;
    // rotate so that I sit at the bottom (local games: keep red at the bottom)
    const meSeat = app.mode === 'local' || app.me < 0 ? 0 : st.players[app.me].seat;
    viewRot = -60 * meSeat;
    drawStatic();
    drawMarbles();
    ingestLog();
    const busy = app.busy && app.animNow;

    const L = myLegal();
    const pend = st.pending;
    const cur = st.players[st.current];
    const handOwner = app.mode === 'local' ? st.current : app.me;

    // status line
    let status = '', sub = '';
    if (busy) {
      const nm = esc(cur.name);
      status = busy.t === 'roll' ? `${nm} is rolling…` : busy.t === 'draw' ? `${esc(st.players[busy.p ?? st.current].name)} is drawing a card…` : 'Shuffling the deck…';
    } else if (st.phase === 'over') {
      status = `${esc(st.players[st.winner].name)} wins!`;
      sub = app.mode === 'client' ? 'Ask the host to start a new game.' : 'Start a new game from the menu.';
    } else if (isMyTurn()) {
      const who = app.mode === 'local' ? `${esc(cur.name)}'s turn` : 'Your turn';
      if (!pend) status = `${who}: pick a card`;
      else if (pend.type === 'dice') status = `${who}: you rolled a ${pend.value}`, sub = 'Pick a marble to move' + (pend.value === 1 || pend.value === 6 ? ', or bring one out.' : '.');
      else if (pend.type === 'bonus') status = `${who}: you drew ${E.cardLabel(pend.card)}`, sub = 'You must play it now.';
      else if (pend.type === 'split') status = `${who}: ${pend.remaining} spaces of your 7 left`, sub = 'Pick a different marble for each part.';
      if (!pend && app.sel.card) sub = 'Now pick a marble, then where it goes.';
    } else {
      status = `Waiting for ${esc(cur.name)}`;
      if (pend && pend.type === 'dice') sub = `${esc(cur.name)} rolled a ${pend.value}`;
      if (pend && pend.type === 'split') sub = `${esc(cur.name)} is splitting a 7`;
      if (pend && pend.type === 'bonus') sub = `${esc(cur.name)} drew ${E.cardLabel(pend.card)}`;
    }
    $('status').innerHTML = `<span style="color:${COLOR_HEX[cur.color][1] === '#25252b' ? '#cfcfd8' : COLOR_HEX[cur.color][1]}">●</span> ${status}${sub ? `<small>${sub}</small>` : ''}`;

    // hand
    const hand = handOwner >= 0 ? st.hands[handOwner] : [];
    const playable = new Set(L.filter((mv) => mv.src === 'hand').map((mv) => mv.card));
    let handHTML = hand.map((c) => cardHTML(c, (isMyTurn() && !pend ? (playable.has(c) ? 'playable' : 'dead') : '') + (app.sel.card === c && !pend ? ' sel' : ''))).join('');
    if (pend && pend.type === 'bonus' && !busy) handHTML = `<div>${cardHTML(pend.card, 'sel')}</div>` + handHTML;
    $('hand').innerHTML = handHTML || '<span class="hint">No cards left this round.</span>';

    // action buttons
    const acts = [];
    if (isMyTurn() && !busy) {
      let pool = [];
      if (pend && pend.type === 'bonus') { app.sel.card = pend.card; pool = L; }
      else if (!pend && app.sel.card) pool = L.filter((mv) => mv.card === app.sel.card);
      const kinds = [];
      for (const mv of pool) { const k = kindKey(mv); if (!kinds.find((x) => x.k === k)) kinds.push({ k, label: KIND_LABEL(mv), mv }); }
      if (kinds.length > 1 || (kinds.length === 1 && kinds[0].mv.kind === 'roll')) {
        for (const k of kinds) acts.push(`<button data-kind="${k.k}" class="${app.sel.kind === k.k ? '' : 'ghost'}">${k.label}</button>`);
      }
    }
    $('actions').innerHTML = acts.join('');

    // highlights
    layers.marks.textContent = '';
    layers.targets.textContent = '';
    if (st.lastMove && st.lastMove.from && st.lastMove.from.t === 'track') {
      const [x, y] = trackXY(st.lastMove.from.i);
      el('circle', { cx: x, cy: y, r: 17, class: 'lastfrom' }, layers.marks);
    }
    const { srcs, targets } = sourcesAndTargets();
    for (const [id, g] of marbleEls) {
      g.classList.toggle('src', srcs.has(id));
      g.classList.toggle('picked', app.sel.pick === id);
      g.classList.toggle('dim', !!app.sel.pick && app.sel.pick !== id);
    }
    const seen = new Set();
    for (const t of targets) {
      const k = E.locKey(t.loc) + (t.loc.t === 'fin' ? t.p : '');
      if (seen.has(k)) continue;
      seen.add(k);
      const [x, y] = locXY(t.p, t.loc, 0);
      const g = el('g', { class: 'target', transform: `translate(${x} ${y})` }, layers.targets);
      el('circle', { r: 24, class: 'hit' }, g);
      el('circle', { r: 15, class: 'ghost', fill: `url(#mg-${t.ghost || cur.color})` }, g);
      addSelMarker(g);
      g.addEventListener('click', () => play(t.mv.key));
    }

    // players
    $('players').innerHTML = st.players.map((p, i) => {
      const fin = st.marbles[i].filter((l) => l.t === 'fin').length;
      const online = !st.online || st.online[i] !== false;
      const tags = [i === st.dealer ? 'dealer' : '', `${st.hands[i].length} cards`, `${fin}/4 home`].filter(Boolean).join(' · ');
      return `<li class="${i === st.current && st.phase === 'play' ? 'turn' : ''} ${online ? '' : 'off'}"><span class="dot" style="background:${COLOR_HEX[p.color][1]}"></span>${esc(p.name)}${i === app.me && app.mode !== 'local' ? ' (you)' : ''}${online ? '' : ' (away)'}<span class="meta">${tags}</span></li>`;
    }).join('');

    // log (newest first)
    // while a roll or draw is animating, hold back the log lines that would give away the result
    $('log').innerHTML = st.log.filter((l) => !busy || l.id < busy.id).slice(-60).reverse().map((l) => `<li class="${l.kill ? 'kill' : ''}${l.win ? 'win' : ''}${l.round ? 'round' : ''}">${esc(l.t)}</li>`).join('');

    // deck and discard
    renderPiles();
    // die: stays up while a rolled number is waiting to be used
    if (!busy && pend && pend.type === 'dice') { const d = $('dieBox'); d.hidden = false; setDie(pend.value); clearTimeout(render.dieT); }
  }

  // ---------------- deck, die and animations ----------------
  function setDie(v) { $('dieBox').innerHTML = `<span>${v}</span>`; }
  function renderPiles() {
    const st = app.state;
    const count = st.deckCount != null ? st.deckCount : st.deck.length;
    const layersN = Math.min(4, Math.ceil(count / 12));
    $('deck').querySelector('.stack').innerHTML = Array.from({ length: layersN }, (_, i) => `<div class="mcard back" style="--i:${i}"></div>`).join('');
    $('deckCount').textContent = count;
    const top = st.discard[st.discard.length - 1];
    $('discard').innerHTML = top ? miniCard(top) : '';
  }
  function miniCard(card) {
    if (card.startsWith('JK')) return '<div class="mcard joker"><b>★</b><i>Joker</i></div>';
    const s = E.suitOf(card);
    const sym = { C: '♣', D: '♦', H: '♥', S: '♠' }[s];
    return `<div class="mcard ${s === 'D' || s === 'H' ? 'red' : ''}"><b>${E.rankOf(card)}</b><i>${sym}</i></div>`;
  }

  const animQ = [];
  let animGen = 0, animRunning = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Look at log entries we have not shown yet and queue animations for rolls, draws and new rounds.
  function ingestLog() {
    const st = app.state;
    const L = st.log;
    if (!L.length) return;
    const lastId = L[L.length - 1].id;
    if (app.seenLog < 0 || app.seenLog > lastId) { app.seenLog = lastId; return; }
    const fresh = L.filter((l) => l.id > app.seenLog);
    app.seenLog = lastId;
    if (!fresh.length) return;
    if (!settings.anim) {
      const r = [...fresh].reverse().find((l) => l.roll);
      if (r) {
        const d = $('dieBox');
        d.hidden = false; setDie(r.roll);
        d.classList.remove('pop'); void d.offsetWidth; d.classList.add('pop');
        clearTimeout(render.dieT);
        render.dieT = setTimeout(() => { d.hidden = true; }, 1800);
      }
      return;
    }
    let moved = false;
    for (const l of fresh) {
      if (l.moved) moved = true;
      const delay = moved ? 500 : 0;
      if (l.round) { animQ.push({ t: 'shuffle', delay, id: l.id }); moved = false; }
      if (l.roll) { animQ.push({ t: 'roll', v: l.roll, delay, id: l.id }); moved = false; }
      if (l.draw) { animQ.push({ t: 'draw', card: l.draw, p: l.p, delay, id: l.id }); moved = false; }
    }
    if (animQ.length && !animRunning) runAnims();
  }

  async function runAnims() {
    const gen = animGen;
    animRunning = true;
    app.busy = true;
    while (animQ.length && gen === animGen) {
      const a = animQ.shift();
      app.animNow = a;
      if (a.delay) await wait(a.delay);
      if (gen !== animGen) break;
      render();
      try {
        if (a.t === 'roll') await rollAnim(a.v);
        else if (a.t === 'draw') await drawAnim(a.card);
        else await shuffleAnim();
      } catch (e) { console.warn(e); }
    }
    if (gen !== animGen) return;
    animRunning = false;
    app.busy = false;
    app.animNow = null;
    if (app.state) render();
  }
  function stopAnims() {
    animGen++;
    animQ.length = 0;
    animRunning = false;
    app.busy = false;
    app.animNow = null;
    document.querySelectorAll('.flycard, .shuf').forEach((n) => n.remove());
    $('dieBox').classList.remove('rolling');
  }

  // Party-game style roll: the number flickers fast, slows down, then lands with a bounce.
  async function rollAnim(v) {
    const d = $('dieBox');
    clearTimeout(render.dieT);
    d.hidden = false;
    d.classList.add('rolling');
    const steps = [40, 40, 45, 45, 50, 55, 60, 70, 80, 95, 110, 130, 155, 185, 220, 260];
    let prev = 0;
    for (let i = 0; i < steps.length; i++) {
      let f;
      do { f = 1 + Math.floor(Math.random() * 6); } while (f === prev || (i === steps.length - 1 && f === v));
      prev = f;
      setDie(f);
      d.animate([{ transform: 'translate(-50%, -50%) translateY(-6px) rotate(' + (i % 2 ? 6 : -6) + 'deg)' }, { transform: 'translate(-50%, -50%)' }], { duration: steps[i] });
      await wait(steps[i]);
    }
    setDie(v);
    d.classList.remove('rolling');
    await d.animate([
      { transform: 'translate(-50%, -50%) scale(1.7)', boxShadow: '0 0 0 14px rgba(255,207,74,.65)' },
      { transform: 'translate(-50%, -50%) scale(.92)', offset: .6 },
      { transform: 'translate(-50%, -50%) scale(1)', boxShadow: '0 6px 20px rgba(0,0,0,.5)' },
    ], { duration: 420, easing: 'ease-out' }).finished;
    await wait(450);
    const st = app.state;
    if (!(st && st.pending && st.pending.type === 'dice')) render.dieT = setTimeout(() => { d.hidden = true; }, 900);
  }

  function rectIn(node, wrap) {
    const a = node.getBoundingClientRect(), b = wrap.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height, W: b.width, H: b.height };
  }

  // The 2's extra card: flies off the deck to the middle of the board and flips face up.
  async function drawAnim(card) {
    const wrap = document.querySelector('.board-wrap');
    const r = rectIn($('deck').querySelector('.stack'), wrap);
    const fc = document.createElement('div');
    fc.className = 'flycard';
    fc.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    fc.innerHTML = `<div class="flip"><div class="face back"><div class="mcard back"></div></div><div class="face front">${miniCard(card)}</div></div>`;
    wrap.appendChild(fc);
    const svgR = rectIn($('board'), wrap);
    const dx = svgR.x + svgR.w / 2 - (r.x + r.w / 2), dy = svgR.y + svgR.h / 2 - (r.y + r.h / 2);
    const scale = Math.max(1.6, (svgR.w * 0.16) / r.w);
    const move = `translate(${dx}px, ${dy}px) scale(${scale})`;
    await fc.animate([{ transform: 'none' }, { transform: move }], { duration: 550, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'forwards' }).finished;
    await fc.querySelector('.flip').animate([{ transform: 'rotateY(0)' }, { transform: 'rotateY(180deg)' }], { duration: 420, easing: 'ease-in-out', fill: 'forwards' }).finished;
    await wait(900);
    await fc.animate([{ transform: move, opacity: 1 }, { transform: move + ' translateY(20px)', opacity: 0 }], { duration: 280, fill: 'forwards' }).finished;
    fc.remove();
  }

  // Between rounds: the deck splits in two and riffles back together a few times.
  async function shuffleAnim() {
    const deck = $('deck');
    const stack = deck.querySelector('.stack');
    const wrap = document.querySelector('.board-wrap');
    const r = rectIn(stack, wrap);
    const box = document.createElement('div');
    box.className = 'shuf';
    box.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    const N = 8;
    for (let i = 0; i < N; i++) box.insertAdjacentHTML('beforeend', `<div class="mcard back" style="z-index:${i}"></div>`);
    wrap.appendChild(box);
    stack.style.visibility = 'hidden';
    const cards = [...box.children];
    const w = r.w;
    for (let rep = 0; rep < 3; rep++) {
      const runs = cards.map((c, i) => {
        const left = i % 2 === 0;
        const x = (left ? -0.6 : 0.6) * w;
        return c.animate([
          { transform: 'none' },
          { transform: `translate(${x}px, ${-i * 1.5}px) rotate(${left ? -10 : 10}deg)`, offset: 0.4 },
          { transform: `translate(${x * 0.5}px, ${-i * 1.5 - 6}px) rotate(${left ? -4 : 4}deg)`, offset: 0.6 + i * 0.03 },
          { transform: 'none' },
        ], { duration: 520, easing: 'ease-in-out' }).finished;
      });
      await Promise.all(runs);
    }
    await box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 220 }).finished;
    box.remove();
    stack.style.visibility = '';
  }

  function renderAnimBtn() {
    const b = $('animBtn');
    b.setAttribute('aria-pressed', String(settings.anim));
    b.querySelector('b').textContent = settings.anim ? 'on' : 'off';
  }
  $('animBtn').addEventListener('click', () => {
    settings.anim = !settings.anim;
    store.set('marbles.anim', settings.anim);
    if (!settings.anim) { stopAnims(); if (app.state && !$('game').hidden) render(); }
    renderAnimBtn();
  });
  renderAnimBtn();

  $('hand').addEventListener('click', (e) => {
    const c = e.target.closest('.pcard.playable');
    if (!c || app.busy) return;
    const card = c.dataset.card;
    app.sel = { card: app.sel.card === card ? null : card, kind: null, pick: null };
    // a card whose only option is rolling the die: show the button rather than auto-rolling
    render();
  });
  $('hand').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); } });
  $('actions').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.kind;
    const pool = myLegal().filter((mv) => (app.sel.card ? mv.card === app.sel.card : true) && kindKey(mv) === k);
    if (pool.length && pool[0].kind === 'roll') return play(pool[0].key);
    app.sel.kind = k;
    app.sel.pick = null;
    if (pool.length === 1 && pool[0].kind === 'out') return play(pool[0].key);
    render();
  });

  // ---------------- networking ----------------
  function send(conn, msg) { try { if (conn && conn.open) conn.send(msg); } catch (e) { console.warn(e); } }
  const genCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 23)]).join('');

  function hostSave() {
    if (app.mode !== 'host') return;
    store.set('marbles.host', { code: app.code, lobby: app.lobby.map(({ token, name, seat }) => ({ token, name, seat })), state: app.state, at: Date.now() });
  }

  function hostBroadcast() {
    if (app.state) {
      app.state.online = app.state.players.map((pl) => pl.token === myToken || app.conns.has(pl.token));
    }
    for (const [token, conn] of app.conns) {
      if (app.state) {
        const idx = app.state.players.findIndex((pl) => pl.token === token);
        const red = E.redact(app.state, idx);
        red.players = red.players.map(({ token: t, ...rest }) => rest);
        send(conn, { t: 'state', state: red, me: idx });
      } else {
        send(conn, { t: 'lobby', lobby: app.lobby.map(({ name, seat, token: t }) => ({ name, seat, online: t === myToken || app.conns.has(t), you: t === token })) });
      }
    }
    hostSave();
  }

  function startPeerHost(code, attempt = 0) {
    $('startMsg').textContent = 'Opening a room…';
    const peer = new Peer(PREFIX + code, PEER_OPTS);
    app.peer = peer;
    peer.on('open', () => {
      app.code = code;
      $('startMsg').textContent = '';
      if (app.state) { show('game'); afterStateChange(); } else { show('lobby'); renderLobby(); }
    });
    peer.on('connection', (conn) => {
      conn.on('data', (msg) => hostHandle(conn, msg));
      conn.on('close', () => {
        for (const [t, c] of app.conns) if (c === conn) app.conns.delete(t);
        refreshHost();
      });
      conn.on('error', () => {});
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* ignore */ } });
    peer.on('error', (err) => {
      console.warn('peer error', err.type, err);
      if (err.type === 'unavailable-id') {
        peer.destroy();
        if (app.state || app.lobby.length > 1) {
          // resuming: the old room is still being released; try again shortly
          if (attempt < 8) { $('startMsg').textContent = 'Reopening your room, one moment…'; setTimeout(() => startPeerHost(code, attempt + 1), 4000); }
          else $('startMsg').textContent = 'Could not reopen that room. Try again in a minute.';
        } else startPeerHost(genCode());
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        $('startMsg').textContent = 'Could not reach the connection service. Check your internet and try again.';
        $('lobbyMsg').textContent = 'Connection trouble. Players may not be able to join right now.';
      }
    });
  }

  function refreshHost() {
    if (app.state) { hostBroadcast(); render(); } else { hostBroadcast(); renderLobby(); }
  }

  function hostHandle(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const token = String(msg.token || '');
    if (msg.t === 'hello') {
      if (!token) return;
      const name = String(msg.name || 'Player').slice(0, 16);
      let entry = app.lobby.find((p) => p.token === token);
      if (!entry) {
        if (app.state) { send(conn, { t: 'error', msg: 'That game has already started.' }); return; }
        if (app.lobby.length >= 6) { send(conn, { t: 'error', msg: 'That game is full.' }); return; }
        const used = new Set(app.lobby.map((p) => p.seat));
        const seat = [0, 3, 1, 4, 2, 5].find((s) => !used.has(s));
        entry = { token, name, seat };
        app.lobby.push(entry);
      } else if (!app.state) entry.name = name;
      app.conns.set(token, conn);
      refreshHost();
      return;
    }
    const entry = app.lobby.find((p) => p.token === token);
    if (!entry || app.conns.get(token) !== conn) return;
    if (msg.t === 'seat' && !app.state) {
      const s = +msg.seat;
      if (s >= 0 && s < 6 && !app.lobby.some((p) => p.seat === s)) entry.seat = s;
      refreshHost();
    } else if (msg.t === 'move' && app.state) {
      const idx = app.state.players.findIndex((pl) => pl.token === token);
      if (idx !== app.state.current) return;
      try { app.state = E.applyMove(app.state, String(msg.key)); } catch { send(conn, { t: 'error', msg: 'That move is not allowed.' }); }
      afterStateChange();
    }
  }

  function clientConnect(code, quiet) {
    app.mode = 'client';
    app.code = code;
    store.set('marbles.client', { code, name: myName() });
    if (!quiet) $('startMsg').textContent = 'Connecting…';
    const go = () => {
      const conn = app.peer.connect(PREFIX + code, { reliable: true });
      app.conn = conn;
      conn.on('open', () => { send(conn, { t: 'hello', token: myToken, name: myName() }); $('startMsg').textContent = ''; $('lobbyMsg').textContent = ''; });
      conn.on('data', (msg) => clientHandle(msg));
      conn.on('close', () => {
        if (app.mode !== 'client') return;
        $('lobbyMsg').textContent = 'Lost connection to the host. Reconnecting…';
        if (app.state) { app.state.online = null; render(); setStatusNote('Lost connection to the host. Reconnecting…'); }
        setTimeout(() => { if (app.mode === 'client' && app.peer && !app.peer.destroyed) go(); }, 3000);
      });
    };
    if (app.peer && !app.peer.destroyed) return go();
    const peer = new Peer(PEER_OPTS);
    app.peer = peer;
    peer.on('open', go);
    peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* ignore */ } });
    peer.on('error', (err) => {
      console.warn('peer error', err.type, err);
      if (err.type === 'peer-unavailable') {
        if (app.state || !$('lobby').hidden) {
          setStatusNote('The host is offline. Waiting for them to come back…');
          setTimeout(() => { if (app.mode === 'client') go(); }, 5000);
        } else {
          $('startMsg').textContent = `No game found with code ${code}. Check the code and try again.`;
          leave(true);
        }
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        $('startMsg').textContent = 'Could not reach the connection service. Check your internet and try again.';
      }
    });
  }

  function setStatusNote(text) {
    if (!$('game').hidden) $('status').innerHTML = esc(text);
    else $('lobbyMsg').textContent = text;
  }

  function clientHandle(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'lobby') {
      app.state = null;
      app.lobby = Array.isArray(msg.lobby) ? msg.lobby : [];
      show('lobby');
      renderLobby();
    } else if (msg.t === 'state') {
      const fresh = !app.state;
      app.state = msg.state;
      app.me = msg.me;
      // A brand-new game shows its opening shuffle; joining or reconnecting mid-game skips old events.
      if (fresh) app.seenLog = msg.state.round === 1 && !msg.state.lastMove ? 0 : -1;
      app.sel = { card: null, kind: null, pick: null };
      show('game');
      render();
    } else if (msg.t === 'error') {
      if (!app.state && $('lobby').hidden) { $('startMsg').textContent = String(msg.msg); leave(true); }
      else toast(String(msg.msg));
    }
  }

  function afterStateChange() {
    if (app.mode === 'host') {
      app.me = app.state.players.findIndex((pl) => pl.token === myToken);
      hostBroadcast();
    }
    if (app.mode === 'local') store.set('marbles.local', { state: app.state });
    show('game');
    render();
  }

  // ---------------- lobby ----------------
  function myName() { return ($('nameIn').value || '').trim().slice(0, 16) || 'Player'; }

  function renderLobby() {
    const isHost = app.mode === 'host', isLocal = app.mode === 'local';
    $('lobbyTitle').textContent = isLocal ? 'Set up players' : 'Waiting for players';
    $('codeLine').innerHTML = isLocal ? '' : `Room code <b>${esc(app.code || '')}</b>`;
    $('lobbyHint').textContent = isLocal
      ? 'Everyone plays on this screen and takes turns. For each player, pick a color, type a name and press Add player. Add 2 to 6 players.'
      : isHost ? 'Send this code to your cousins. They open this same page, type their name and the code, then press Join.'
        : 'You are in! The host will start the game once everyone has joined.';
    $('localAdd').hidden = !isLocal;
    const mine = app.lobby.find((p) => (isHost ? p.token === myToken : p.you));
    const taken = new Map(app.lobby.map((p) => [p.seat, p]));
    if (isLocal && (app.localSeat == null || taken.has(app.localSeat))) app.localSeat = nextFreeSeat();
    $('seatPick').innerHTML = E.COLORS.map((c, s) => {
        const owner = taken.get(s);
        const meHere = isLocal ? s === app.localSeat && !owner : owner && mine && owner === mine;
        return `<button class="seat" data-seat="${s}" aria-pressed="${meHere}" ${owner && !meHere ? 'disabled' : ''} style="background:radial-gradient(circle at 35% 30%, ${COLOR_HEX[c][0]}, ${COLOR_HEX[c][1]} 50%, ${COLOR_HEX[c][2]})" aria-label="${COLOR_NAME[c]}">${COLOR_NAME[c]}</button>`;
      }).join('');
    const sorted = app.lobby.slice().sort((a, b) => a.seat - b.seat);
    $('lobbyList').innerHTML = sorted.map((p) => `<li class="${p.online === false ? 'off' : ''}"><span class="dot" style="background:${COLOR_HEX[E.COLORS[p.seat]][1]}"></span>${esc(p.name)}${(isHost ? p.token === myToken : p.you) ? ' (you)' : ''}<span class="meta">${COLOR_NAME[E.COLORS[p.seat]]}</span>${isLocal ? `<button class="ghost rm" data-rm="${esc(p.token)}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}</li>`).join('');
    $('lobbyList').querySelectorAll('.rm').forEach((b) => b.addEventListener('click', () => {
      app.lobby = app.lobby.filter((p) => p.token !== b.dataset.rm);
      renderLobby();
    }));
    $('startGameBtn').hidden = !(isHost || isLocal);
    $('startGameBtn').disabled = app.lobby.length < 2;
    if ((isHost || isLocal) && app.lobby.length < 2) $('lobbyMsg').textContent = 'Need at least 2 players to start.';
    else if ($('lobbyMsg').textContent === 'Need at least 2 players to start.') $('lobbyMsg').textContent = '';
  }

  $('seatPick').addEventListener('click', (e) => {
    const b = e.target.closest('.seat');
    if (!b || b.disabled) return;
    const s = +b.dataset.seat;
    if (app.mode === 'local') { app.localSeat = s; renderLobby(); $('localName').focus(); return; }
    if (app.mode === 'host') {
      const me = app.lobby.find((p) => p.token === myToken);
      if (!app.lobby.some((p) => p.seat === s)) me.seat = s;
      refreshHost();
    } else if (app.mode === 'client') send(app.conn, { t: 'seat', seat: s, token: myToken });
  });

  $('localAddBtn').addEventListener('click', () => {
    const name = ($('localName').value || '').trim().slice(0, 16) || `Player ${app.lobby.length + 1}`;
    if (app.lobby.length >= 6) return;
    const used = new Set(app.lobby.map((p) => p.seat));
    const seat = app.localSeat != null && !used.has(app.localSeat) ? app.localSeat : nextFreeSeat();
    app.lobby.push({ token: 'local' + seat, name, seat });
    app.localSeat = null;
    $('localName').value = '';
    renderLobby();
  });
  function nextFreeSeat() {
    const used = new Set(app.lobby.map((p) => p.seat));
    const s = [0, 3, 1, 4, 2, 5].find((x) => !used.has(x));
    return s == null ? null : s;
  }
  $('localName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('localAddBtn').click(); });

  $('startGameBtn').addEventListener('click', () => {
    if (app.lobby.length < 2) return;
    app.state = E.newGame(app.lobby.map((p) => ({ name: p.name, seat: p.seat, token: p.token })));
    app.seenLog = 0;
    afterStateChange();
  });

  // ---------------- start screen ----------------
  $('nameIn').value = store.get('marbles.name') || '';
  $('nameIn').addEventListener('change', () => store.set('marbles.name', myName()));
  const lastClient = store.get('marbles.client');
  if (lastClient && lastClient.code) $('codeIn').value = lastClient.code;
  const lastHost = store.get('marbles.host');
  if (lastHost && lastHost.code && Date.now() - (lastHost.at || 0) < 3 * 24 * 3600e3) {
    $('resumeBtn').hidden = false;
    $('resumeBtn').textContent = `Resume my game (room ${lastHost.code})`;
  }

  function needName() {
    if (($('nameIn').value || '').trim()) { store.set('marbles.name', myName()); return false; }
    $('startMsg').textContent = 'Type your name first.';
    $('nameIn').focus();
    return true;
  }

  $('hostBtn').addEventListener('click', () => {
    if (needName()) return;
    reset();
    app.mode = 'host';
    app.lobby = [{ token: myToken, name: myName(), seat: 0 }];
    startPeerHost(genCode());
  });
  $('resumeBtn').addEventListener('click', () => {
    const h = store.get('marbles.host');
    if (!h) return;
    reset();
    app.mode = 'host';
    app.lobby = h.lobby || [];
    app.state = h.state || null;
    app.seenLog = -1;
    if (!app.lobby.some((p) => p.token === myToken)) app.lobby.push({ token: myToken, name: myName(), seat: 0 });
    startPeerHost(h.code, 0);
  });
  $('joinBtn').addEventListener('click', () => {
    if (needName()) return;
    const code = ($('codeIn').value || '').trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) { $('startMsg').textContent = 'Room codes are 4 letters.'; return; }
    reset();
    clientConnect(code);
  });
  $('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
  $('localBtn').addEventListener('click', () => {
    reset();
    app.mode = 'local';
    const saved = store.get('marbles.local');
    if (saved && saved.state && saved.state.phase === 'play' && $('localBtn').dataset.resume !== 'no') {
      app.state = saved.state;
      app.seenLog = -1;
      return afterStateChange();
    }
    app.lobby = [];
    show('lobby');
    renderLobby();
  });

  function reset() {
    stopAnims();
    if (app.peer) { try { app.peer.destroy(); } catch { /* ignore */ } }
    Object.assign(app, { mode: null, code: null, peer: null, conn: null, conns: new Map(), lobby: [], state: null, me: -1, sel: { card: null, kind: null, pick: null }, seenLog: 0, localSeat: null });
    drawnRot = null;
  }

  let leaveArmed = 0;
  function leave(silent) {
    if (!silent) {
      if (Date.now() - leaveArmed > 3000) {
        leaveArmed = Date.now();
        $('leaveBtn').textContent = app.mode === 'host' ? 'Click again: ends the game for everyone' : 'Click again to leave';
        setTimeout(() => { $('leaveBtn').textContent = 'Leave game'; }, 3000);
        return;
      }
      if (app.mode === 'host') store.del('marbles.host');
      if (app.mode === 'local') store.del('marbles.local');
      if (app.mode === 'client') store.del('marbles.client');
    }
    $('leaveBtn').textContent = 'Leave game';
    const msg = $('startMsg').textContent;
    reset();
    $('resumeBtn').hidden = !store.get('marbles.host');
    show('start');
    $('startMsg').textContent = silent ? msg : '';
  }
  $('leaveBtn').addEventListener('click', () => leave(false));

  // ---------------- rules ----------------
  $('rulesBody').innerHTML = `
    <h2>How to play</h2>
    <p>2 to 6 players, every player for themselves. Each player has 4 marbles that start in their home spots. Move all four around the board clockwise and into your 4 finish spots to win.</p>
    <h3>Turns and cards</h3>
    <p>Everyone rolls; the highest roll goes first and the player before them deals. Each round everyone gets 4 cards, and players take turns playing one card at a time, clockwise, until all cards are used. If you can make a move, you must, even if it hurts you. If none of your cards can move, you are skipped. When the deck runs low, all cards are shuffled back in.</p>
    <table>
      <tr><th>Ace</th><td>Get a marble out, move 1, or roll the die</td></tr>
      <tr><th>2</th><td>Get a marble out or move 2, then draw a card and play it right away</td></tr>
      <tr><th>3, 5, 6, 8, 9, 10</th><td>Move that many spaces</td></tr>
      <tr><th>4</th><td>Move 4 spaces backward</td></tr>
      <tr><th>7</th><td>Move 7, or split the 7 between two or more marbles (each marble moves once, and the marble in the middle can't use it)</td></tr>
      <tr><th>Jack</th><td>Swap any two marbles on the board, or roll the die</td></tr>
      <tr><th>Queen</th><td>Move 10 (Queen of clubs: 12), or roll the die</td></tr>
      <tr><th>King</th><td>Get a marble out, or roll the die</td></tr>
      <tr><th>Joker</th><td>Replace an opponent's marble on the board with one from your home, or roll the die</td></tr>
    </table>
    <p>Rolling the die moves one of your marbles that many spaces. A 1 or a 6 can bring a marble out instead. After a 6 you roll again.</p>
    <h3>Moving</h3>
    <ul>
      <li>New marbles come out onto your colored exit spot. You can't bring another out while one of yours is sitting there.</li>
      <li>You can't hop or land on your own marbles. You can hop other players' marbles, and landing exactly on one sends it home.</li>
      <li>The middle hole is reached with an exact count from one of the six inner corners. From the middle you need to move exactly 1 to any inner corner (or be swapped out). A move that reaches a corner with 2 to spare passes through the middle and lands on any inner corner. A 4 can go backward into or through the middle the same way.</li>
      <li>Getting into your finish needs an exact count. Finish spots are safe, but your own marbles there still block. A 4 can't back into your finish, but you can back up past it and come forward again.</li>
      <li>A marble on its own exit spot is <b>not</b> safe: it can be killed, and bringing a marble out onto an opponent sitting there kills it.</li>
      <li>Marbles already in your finish can move further in by any count that fits without hopping your own marbles. With 3 empty spots ahead you can move 1, 2 or 3, but not 4.</li>
      <li>When a move could either go into your finish or keep going around, you choose.</li>
      <li>The Jack and Joker only work on marbles on the main board or in the middle, not on marbles at home or in a finish.</li>
      <li>A split 7 must use all 7 spaces.</li>
      <li>With a 2 you move first, then draw the extra card. If that card has no valid move, it is discarded.</li>
      <li>A skipped player keeps their cards and can play later in the round if a move opens up. When nobody can move, the round ends.</li>
      <li>The dealer moves one seat clockwise each round, and the player after the dealer starts.</li>
    </ul>`;
  $('rulesBtn').addEventListener('click', () => $('rules').showModal());

  // ---------------- boot ----------------
  show('start');
  // A cousin who reloads mid-game rejoins automatically.
  if (lastClient && lastClient.code && store.get('marbles.name')) {
    clientConnect(lastClient.code, false);
  }
}

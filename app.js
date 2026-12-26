/* Marbles: board drawing, table UI and browser-to-browser multiplayer (PeerJS). */
{
  const E = window.MarblesEngine;
  const SFX = window.MarblesSound;
  const AI = window.MarblesAI;
  const Festive = window.MarblesFestive;
  const $ = (id) => document.getElementById(id);
  const PREFIX = 'cousins-marbles-v1-';
  // Bump with every release so a host and players on different cached versions get told to refresh.
  const APP_VERSION = 11;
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
    blue: ['#7fb2f0', '#1f5cb8', '#08245a'],
    purple: ['#b266e8', '#4f007d', '#230038'],
    pink: ['#ffd0ea', '#ff62b4', '#94195f'],
    turquoise: ['#dcfffa', '#40e0d0', '#0b6f69'],
  };
  const COLOR_NAME = { red: 'Red', yellow: 'Yellow', green: 'Green', white: 'White', black: 'Black', blue: 'Blue', purple: 'Purple', pink: 'Pink', turquoise: 'Turquoise' };
  // the order colors are handed out in
  const COLOR_ORDER = [...new Set(E.SEAT_ORDER[6].map((s) => E.COLORS[s]).concat(E.COLORS))];
  // these two are too dark to read as a small dot on the dark status panel
  const STATUS_DOT = { black: '#cfcfd8', purple: '#a04fe0' };
  // computer players: lobby entries and game players with `bot` set to their level
  const BOT_LABEL = { beginner: 'Beginner', intermediate: 'Intermediate', expert: 'Expert', cheater: 'Cheater' };
  const BOT_NAMES = ['Chip', 'Domino', 'Pebble', 'Rocket', 'Ziggy', 'Biscuit', 'Pickles', 'Turbo', 'Waffles', 'Gizmo', 'Nugget', 'Bandit'];
  const botTag = (p) => (p.bot ? ` <span class="bottag ${BOT_LABEL[p.bot] ? p.bot : ''}">${BOT_LABEL[p.bot] || 'Computer'}</span>` : '');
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
    lobby: [],           // [{token, name, color, online, bot}]
    state: null,         // game state (full on host/local, redacted on client)
    me: -1,              // my player index in the game
    sel: { card: null, kind: null, pick: null },
    seenLog: 0,          // id of the newest log entry already shown; -1 = skip what is already in the log
    busy: false,         // an animation is playing; moves wait until it ends
    animNow: null,
    size: E.DEFAULT_SIZE, // board for the next game: 4, 6 or 8 seats (a running game keeps its own, state.size)
    localColor: null,    // local setup: color picked for the next player
  };
  const settings = { anim: store.get('marbles.anim') };
  if (typeof settings.anim !== 'boolean') settings.anim = !matchMedia('(prefers-reduced-motion: reduce)').matches;

  function show(screen) {
    for (const s of ['start', 'lobby', 'game']) $(s).hidden = s !== screen;
    $('leaveBtn').hidden = screen === 'start';
    document.body.classList.toggle('ingame', screen === 'game');
    if (typeof updateWakeLock === 'function') setTimeout(updateWakeLock, 0);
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
  // Everything that differs between the 4, 6 and 8 boards. arm: distance along an arm's axis to where
  // its spots start; corner: distance from the middle to an inner corner; home: first home spot;
  // sides/R: the wooden outline; edge: middle to a flat side, outline included; half/top/bottom: the picture frame.
  const BOARDS = {
    4: { arm: 2 * S, home: 6.3 * S, sides: 4, R: 11.6 * S, edge: 331, half: 418, top: -461, nameRow: 32 },
    6: { arm: 4 * S * Math.cos(30 * deg), home: 7.1 * S, sides: 8, R: 462, edge: 430, half: 470, top: -545 },
    8: { home: 7.95 * S, sides: 8, R: 12.05 * S, edge: 448, half: 490, top: -563 },
  };
  for (const n of [4, 6, 8]) {
    const b = BOARDS[n], h = 180 / n;
    b.step = 360 / n;
    b.bottom = b.edge + 40;
    if (n < 8) b.corner = b.arm / Math.cos(h * deg);
    else {
      // eight arms would crowd each other near the middle, so they sit further out
      b.arm = (0.5 * S + 2 * S * Math.cos(h * deg)) / Math.sin(h * deg) - S;
      b.corner = (b.arm + S) * Math.cos(h * deg) + 2 * S * Math.sin(h * deg) - 0.866 * S;
    }
  }
  let geo = BOARDS[6]; // the board being drawn; render() keeps it matched to the game
  const armAngle = (k) => 90 + geo.step * k;
  function trackXY(i) {
    const k = Math.floor(i / 14), j = i % 14, th = armAngle(k);
    if (j === 0) return polar(th - geo.step / 2, geo.corner, 0);
    if (j <= 5) return polar(th, geo.arm + j * S, -2 * S);
    if (j <= 8) return polar(th, geo.arm + 5 * S, -2 * S + (j - 5) * S);
    return polar(th, geo.arm + (14 - j) * S, 2 * S);
  }
  // Lateral -2S is the side facing the previous arm (where corner 14k sits); +2S faces the next arm.
  const finXY = (seat, i) => polar(armAngle(seat), geo.arm + 4 * S - i * S, 0);
  const homeXY = (seat, i) => polar(armAngle(seat) + geo.step / 2, geo.home + i * S, 0);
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
    const size = E.sizeOf(st);
    const key = size + '|' + viewRot + '|' + Festive.on + '|' + st.players.map((p) => p.seat + p.color + p.name).join(',');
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
    // the wooden board: a square for 4, an octagon for 6 and 8, always standing on a flat side
    const pts = [];
    for (let i = 0; i < geo.sides; i++) { const a = (360 / geo.sides) * (i + 0.5) * deg; pts.push([geo.R * Math.cos(a), geo.R * Math.sin(a)]); }
    if (Festive.on) {
      const track = Array.from({ length: E.trackLen(st) }, (_, i) => trackXY(i));
      const lanes = Array.from({ length: size }, (_, k) => [[finXY(k, 0), finXY(k, 3)], [homeXY(k, 0), homeXY(k, 3)]]).flat();
      el('g', {}, svg).innerHTML = Festive.board(size, pts, track, lanes);
    } else {
      const outline = pts.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
      el('polygon', { points: outline, fill: 'url(#wood)', stroke: '#4d2408', 'stroke-width': 6 }, svg);
      el('polygon', { points: outline, fill: 'url(#grain)' }, svg);
    }
    // a player's color marks their seat; empty seats show a color nobody has
    const seatColors = E.seatColors(st.players, size);
    const holes = el('g', {}, svg);
    const hole = (x, y, color) => {
      el('circle', { cx: x, cy: y, r: 11, class: 'hole' }, holes);
      if (color && Festive.on) el('circle', { cx: x, cy: y, r: 15, class: 'spot-halo' }, holes);
      if (color) el('circle', { cx: x, cy: y, r: 15, class: 'spot-ring', stroke: COLOR_HEX[color][1], opacity: .85 }, holes);
    };
    for (let i = 0; i < E.trackLen(st); i++) hole(...trackXY(i), i % 14 === 9 ? seatColors[Math.floor(i / 14)] : null);
    hole(0, 0);
    for (let k = 0; k < size; k++) {
      const c = seatColors[k];
      for (let i = 0; i < 4; i++) { hole(...finXY(k, i), c); hole(...homeXY(k, i), c); }
    }
    // names just off the board, horizontal, with the edge nearest the board touching the line
    // that the player's home marbles make (right-side players spill right, left-side ones left)
    const names = st.players.map((p) => {
      const t = el('text', { class: 'pname', 'dominant-baseline': 'central' }, svg);
      t.textContent = p.name;
      return { t, seat: p.seat };
    });
    placeNames(names);
    layers = {
      marks: el('g', {}, svg),
      marbles: el('g', {}, svg),
      targets: el('g', {}, svg),
    };
    drawnPlayers = null;
  }

  // ---------------- board frame: names, piles and the banner strip ----------------
  const PILE_W = 64, PILE_H = 90, PILE_GAP = 14, LABEL_H = 44;
  // the band above the board (from geo.top down to the board) holds the deck, discard and pop-ups
  const baseFrame = () => ({ x0: -geo.half, x1: geo.half, y0: geo.top, y1: geo.bottom });
  let frame = baseFrame();
  // true when the box stays clear of the board (checked against each of its edge directions)
  function clearOfBoard(x0, y0, x1, y1, margin) {
    for (let k = 0; k < geo.sides; k++) {
      const a = (360 / geo.sides) * k * deg, nx = Math.cos(a), ny = Math.sin(a);
      const lo = Math.min(nx * x0 + ny * y0, nx * x1 + ny * y0, nx * x0 + ny * y1, nx * x1 + ny * y1);
      if (lo >= geo.edge + margin) return true;
    }
    return false;
  }
  const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  function placeNames(names) {
    const boxes = [];
    for (const n of names) {
      let w = 0, h = 0;
      try { const bb = n.t.getBBox(); w = bb.width; h = bb.height * 0.8; } catch { /* not rendered yet */ }
      if (!w) { w = n.t.textContent.length * 12.5; h = 26; }
      const a = (armAngle(n.seat) + geo.step / 2 + viewRot) * deg, ux = Math.cos(a), uy = Math.sin(a);
      const right = ux > 0.01, left = ux < -0.01;
      let box = null;
      if (geo.sides === 4) {
        // square board: names go above and below it, over the home marbles, clear of the deck and discard
        const x = Math.max(6 * S, w + 10), y = (uy < 0 ? -1 : 1) * (geo.edge + 5 + h / 2);
        box = { x0: right ? x - w : -x, x1: right ? x : w - x, y0: y - h / 2, y1: y + h / 2, py: y };
        n.t.setAttribute('x', right ? x : -x);
        n.t.setAttribute('y', y);
        n.t.setAttribute('text-anchor', right ? 'end' : 'start');
        boxes.push(box);
        continue;
      }
      for (let d = 360; d < 700; d += 2) {
        const px = ux * d, py = uy * d;
        const x0 = right ? px : left ? px - w : px - w / 2;
        const b = { x0, x1: x0 + w, y0: py - h / 2, y1: py + h / 2, px, py };
        if (clearOfBoard(b.x0, b.y0, b.x1, b.y1, 8)) { box = b; break; }
      }
      n.t.setAttribute('x', right ? box.px : left ? box.px : box.px);
      n.t.setAttribute('y', box.py);
      n.t.setAttribute('text-anchor', right ? 'start' : left ? 'end' : 'middle');
      boxes.push(box);
    }
    const f = baseFrame();
    for (const b of boxes) { f.x0 = Math.min(f.x0, b.x0 - 12); f.x1 = Math.max(f.x1, b.x1 + 12); f.y1 = Math.max(f.y1, b.y1 + 10); }
    // keep the deck column (deck, its label and the die) and the discard column clear of names
    for (let i = 0; i < 3; i++) {
      const deckCol = { x0: f.x0 + PILE_GAP, x1: f.x0 + PILE_GAP + PILE_W, y0: f.y0, y1: f.y0 + PILE_GAP + PILE_H + LABEL_H + 12 + PILE_W };
      const discCol = { x0: f.x1 - PILE_GAP - PILE_W, x1: f.x1 - PILE_GAP, y0: f.y0, y1: f.y0 + PILE_GAP + PILE_H + LABEL_H };
      for (const b of boxes) {
        if (overlap(deckCol, b)) f.x0 = Math.min(f.x0, b.x0 - 2 * PILE_GAP - PILE_W);
        if (overlap(discCol, b)) f.x1 = Math.max(f.x1, b.x1 + 2 * PILE_GAP + PILE_W);
      }
    }
    frame = f;
    svg.setAttribute('viewBox', `${f.x0.toFixed(1)} ${f.y0} ${(f.x1 - f.x0).toFixed(1)} ${(f.y1 - f.y0).toFixed(1)}`);
  }

  // board units -> pixels inside .board-wrap (the svg keeps its aspect ratio and is centered)
  function boardScale() {
    const wrap = svg.parentElement;
    const r = svg.getBoundingClientRect(), b = wrap.getBoundingClientRect();
    const W = frame.x1 - frame.x0, H = frame.y1 - frame.y0;
    const s = Math.min(r.width / W, r.height / H);
    // preserveAspectRatio is xMidYMin: centered across, pinned to the top
    return { s, ox: r.left - b.left + (r.width - W * s) / 2 - frame.x0 * s, oy: r.top - b.top - frame.y0 * s };
  }
  function layoutFrame() {
    if ($('game').hidden || !app.state) return;
    const { s, ox, oy } = boardScale();
    if (!s) return;
    const px = (x, y) => [ox + x * s, oy + y * s];
    const wrap = svg.parentElement;
    wrap.style.setProperty('--u', s.toFixed(4));
    const [dx, dy] = px(frame.x0 + PILE_GAP, frame.y0 + PILE_GAP);
    Object.assign($('pileL').style, { left: dx + 'px', top: dy + 'px', width: PILE_W * s + 'px' });
    const [rx] = px(frame.x1 - PILE_GAP - PILE_W, 0);
    Object.assign($('pileR').style, { left: rx + 'px', top: dy + 'px', width: PILE_W * s + 'px' });
    // pop-ups sit in the band above the board, centered between the deck and the discard
    const left = dx + PILE_W * s, right = rx;
    const [, bandTop] = px(0, frame.y0 + 6), [, bandBot] = px(0, -geo.edge - 8 - (geo.nameRow || 0));
    const bn = $('banner');
    Object.assign(bn.style, {
      left: (left + right) / 2 + 'px', top: (bandTop + bandBot) / 2 + 'px',
      maxWidth: Math.max(80, right - left - 16 * s * 2) + 'px', height: (bandBot - bandTop) * 0.8 + 'px',
    });
    bn.style.setProperty('--bh', (bandBot - bandTop) * 0.8 + 'px');
    fitBanner();
  }
  function fitBanner() {
    const bn = $('banner');
    if (bn.hidden) return;
    bn.style.fontSize = '';
    const max = parseFloat(bn.style.maxWidth) || 0;
    const fs = parseFloat(getComputedStyle(bn).fontSize);
    if (max && bn.scrollWidth > max) bn.style.fontSize = Math.max(10, fs * (max / bn.scrollWidth) * 0.97) + 'px';
  }
  new ResizeObserver(() => layoutFrame()).observe(document.querySelector('.board-wrap'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { drawnRot = null; if (app.state && !$('game').hidden) render(); });

  // The "you can pick this" marker: a dashed gold ring on a dark outline, so it reads on every marble color.
  function addSelMarker(g, r = 22) {
    el('circle', { r, class: 'selring-bg' }, g);
    el('circle', { r, class: 'selring' }, g);
    const ptr = el('g', { class: 'pointer' }, g);
    el('path', { d: 'M-10 -44 L10 -44 L0 -29 Z' }, ptr);
  }
  const marbleEls = new Map();
  const pins = new Map(); // marble id -> count; pinned marbles stay where they are until their move animation runs
  const pin = (id) => pins.set(id, (pins.get(id) || 0) + 1);
  const unpin = (id) => { const n = (pins.get(id) || 0) - 1; if (n > 0) pins.set(id, n); else pins.delete(id); };
  function setXY(g, xy, scale) {
    g._xy = xy;
    g.setAttribute('transform', `translate(${xy[0].toFixed(1)} ${xy[1].toFixed(1)})${scale && scale !== 1 ? ` scale(${scale.toFixed(3)})` : ''}`);
  }
  // Move a marble in a straight line with requestAnimationFrame (works the same in every browser).
  function glide(g, to, ms, hop) {
    const from = g._xy || to;
    const token = (g._anim = (g._anim || 0) + 1);
    g._target = to;
    if (!ms || (from[0] === to[0] && from[1] === to[1])) { setXY(g, to); return Promise.resolve(); }
    return new Promise((resolve) => {
      const t0 = performance.now();
      const step = (now) => {
        if (g._anim !== token) return resolve();
        const t = Math.min(1, (now - t0) / ms);
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        setXY(g, [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e], hop ? 1 + 0.22 * Math.sin(Math.PI * t) : 1);
        if (t < 1) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
  }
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
        // a player who forfeited has no marbles on the board any more
        g.style.display = loc.t === 'gone' ? 'none' : '';
        if (loc.t === 'gone') return;
        const xy = locXY(p, loc, loc.t === 'home' ? h++ : 0);
        if (!g._xy) { setXY(g, xy); return; }
        if (pins.has(id)) return;
        const tg = g._target || g._xy;
        if (tg[0] === xy[0] && tg[1] === xy[1]) return;
        glide(g, xy, 320);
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
    return app.mode === 'local' ? !st.players[st.current].bot : st.current === app.me;
  }
  // On one device: the only person playing against computers, or -1 when there are several people.
  function soloPlayer(st) {
    const people = st.players.map((_, i) => i).filter((i) => !st.players[i].bot);
    return app.mode === 'local' && people.length === 1 ? people[0] : -1;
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
    // a card always needs its action picked first (even when it only has one), then the marble
    if (!app.sel.kind) return [];
    return L.filter((mv) => mv.card === app.sel.card && kindKey(mv) === app.sel.kind);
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
      const id = p + '-' + mv.m;
      if (mv.from.t === 'home') {
        // "out" and Joker moves always use the home marble closest to the middle (the engine's
        // choice), so that marble isn't a choice: its destinations show until another marble is picked
        if (!pick) targets.push({ mv, loc: mv.to, p, ghost: st.players[p].color });
        continue;
      }
      srcs.add(id);
      if (pick === id) targets.push({ mv, loc: mv.to, p, ghost });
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
    if (hit) return playTarget(hit);
    if (srcs.has(id)) {
      // picking a marble only previews where it can go; tapping a preview confirms the move
      app.sel.pick = app.sel.pick === id ? null : id;
      app.sel.pickedAt = Date.now();
      app.sel.manual = true;
      render();
    }
  }

  // A marble on an inner corner can go through the middle and back to its own spot. Tapping it a second
  // time plays that, so a quick double tap (meant as one tap) must not count.
  const isRoundTrip = (t) => !!t.mv.from && t.mv.kind !== 'swap' && E.sameLoc(t.mv.from, t.loc);
  function playTarget(t) {
    if (isRoundTrip(t) && Date.now() - (app.sel.pickedAt || 0) < 500) return;
    play(t.mv.key);
  }

  function occupiedLoc(loc) {
    if (loc.t !== 'track' && loc.t !== 'center') return false;
    return app.state.marbles.some((ms) => ms.some((l) => E.sameLoc(l, loc)));
  }

  function play(key) {
    if (app.busy) return;
    app.sel = { card: null, kind: null, pick: null };
    const ms = app.readyAt ? Date.now() - app.readyAt : 0;
    app.readyAt = 0;
    if (app.mode === 'client') {
      send(app.conn, { t: 'move', key, token: myToken, ms });
      return;
    }
    try {
      app.state = E.applyMove(app.state, key, { ms });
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
    // rotate so that I sit at the bottom (several people on one device: keep red at the bottom)
    const solo = soloPlayer(st);
    const meSeat = solo >= 0 ? st.players[solo].seat : app.mode === 'local' || app.me < 0 ? 0 : st.players[app.me].seat;
    geo = BOARDS[E.sizeOf(st)];
    viewRot = -geo.step * meSeat;
    drawStatic();
    layoutFrame();
    ingestLog();
    drawMarbles();
    const busy = app.busy && app.animNow;
    // While an animation plays, show the player it belongs to, not whoever's turn it already is.
    const actor = busy && app.animWho != null ? app.animWho : st.current;

    const L = myLegal();
    const pend = st.pending;
    const cur = st.players[busy ? actor : st.current];
    // on one device the hand is the current player's, but never a computer's
    const handOwner = app.mode !== 'local' ? app.me : solo >= 0 ? solo : st.players[st.current].bot ? -1 : st.current;

    if (pend && pend.type === 'bonus') app.sel.card = pend.card;
    const fromHome = (() => { const C = candidates().filter((mv) => mv.kind !== 'roll'); return C.length > 0 && C.every((mv) => mv.from && mv.from.t === 'home'); })();
    // status line
    let status = '', sub = '';
    if (busy) {
      const who = esc(st.players[busy.p ?? actor].name);
      status = { roll: `${who} is rolling…`, draw: `${who} is drawing a card…`, shuffle: 'Shuffling the deck…', deal: 'Dealing the cards…', move: `${who} is moving…`, notice: busy.text, win: busy.text }[busy.t] || '…';
    } else if (st.phase === 'over') {
      status = st.winner != null ? `${esc(st.players[st.winner].name)} wins!` : 'Game over';
      sub = standingsText(st);
    } else if (isMyTurn()) {
      const who = app.mode === 'local' ? `${esc(cur.name)}'s turn` : 'Your turn';
      if (!pend) status = `${who}: pick a card`;
      else if (pend.type === 'dice') status = `${who}: you rolled a ${pend.value}`, sub = 'Pick a marble to move' + (pend.value === 1 || pend.value === 6 ? ', or bring one out.' : '.');
      else if (pend.type === 'bonus') status = `${who}: you drew ${E.cardLabel(pend.card)}`, sub = 'You must play it now.';
      else if (pend.type === 'split') status = `${who}: ${pend.remaining} spaces of your 7 left`, sub = 'Pick a different marble for each part.';
      if (app.sel.card && !app.sel.kind) sub = 'Now pick what to do with it.';
      else if (app.sel.card && fromHome && app.sel.kind && app.sel.kind.startsWith('joker')) sub = 'Now tap the marble to replace.';
      else if (app.sel.card && (app.sel.pick || fromHome)) sub = 'Now tap where it goes.';
      else if (app.sel.card) sub = 'Now pick a marble, then where it goes.';
      if (app.sel.pick && sourcesAndTargets().targets.some(isRoundTrip)) sub = 'Now tap where it goes, or tap the same marble again to go through the middle and back.';
    } else {
      status = cur.bot ? `${esc(cur.name)} is thinking…` : `Waiting for ${esc(cur.name)}`;
      if (pend && pend.type === 'dice') sub = `${esc(cur.name)} rolled a ${pend.value}`;
      if (pend && pend.type === 'split') sub = `${esc(cur.name)} is splitting a 7`;
      if (pend && pend.type === 'bonus') sub = `${esc(cur.name)} drew ${E.cardLabel(pend.card)}`;
    }
    const myTurnNow = isMyTurn() && !busy;
    // Yapper stat: time from when the player can act until they play (animations don't count)
    if (myTurnNow) { if (!app.readyAt) app.readyAt = Date.now(); } else app.readyAt = 0;
    $('status').classList.toggle('myturn', myTurnNow);
    document.title = (myTurnNow || (document.hidden && isMyTurn())) && app.mode !== 'local' ? '● Your turn · Marbles' : 'Marbles';
    $('status').innerHTML = `<span style="color:${STATUS_DOT[cur.color] || COLOR_HEX[cur.color][1]}">●</span> ${status}${sub ? `<small>${sub}</small>` : ''}`;

    // hand
    const hand = handOwner >= 0 ? st.hands[handOwner] : [];
    const playable = new Set(L.filter((mv) => mv.src === 'hand').map((mv) => mv.card));
    let handHTML = hand.map((c) => cardHTML(c, (isMyTurn() && !pend ? (playable.has(c) ? 'playable' : 'dead') : '') + (app.sel.card === c && !pend ? ' sel' : ''))).join('');
    if (pend && pend.type === 'bonus' && !busy && handOwner === st.current) handHTML = `<div>${cardHTML(pend.card, 'sel')}</div>` + handHTML;
    $('hand').innerHTML = handHTML || (handOwner < 0 && app.mode === 'local' ? '' : '<span class="hint">No cards left this round.</span>');

    // action buttons
    const acts = [];
    if (st.phase === 'over' && !busy) acts.push(overActionsHTML(st));
    if (isMyTurn() && !busy) {
      let pool = [];
      if (pend && pend.type === 'bonus') { app.sel.card = pend.card; pool = L; }
      else if (!pend && app.sel.card) pool = L.filter((mv) => mv.card === app.sel.card);
      const kinds = [];
      for (const mv of pool) { const k = kindKey(mv); if (!kinds.find((x) => x.k === k)) kinds.push({ k, label: KIND_LABEL(mv), mv }); }
      for (const k of kinds) acts.push(`<button data-kind="${k.k}" class="${app.sel.kind === k.k ? '' : 'ghost'}">${k.label}</button>`);
    }
    $('actions').innerHTML = acts.join('');

    // highlights
    layers.marks.textContent = '';
    layers.targets.textContent = '';
    const { srcs, targets } = sourcesAndTargets();
    for (const [id, g] of marbleEls) {
      g.classList.toggle('src', srcs.has(id));
      g.classList.toggle('picked', app.sel.pick === id);
      g.classList.toggle('dim', !!app.sel.pick && app.sel.pick !== id);
    }
    // marbles sitting on a preview spot are marked by the preview itself
    for (const t of targets) {
      if (!occupiedLoc(t.loc)) continue;
      st.marbles.forEach((ms, q) => ms.forEach((l, m) => { if (E.sameLoc(l, t.loc)) { const g = marbleEls.get(q + '-' + m); g.classList.remove('dim', 'src'); } }));
    }
    const seen = new Set();
    for (const t of targets) {
      const k = E.locKey(t.loc) + (t.loc.t === 'fin' ? t.p : '');
      if (seen.has(k)) continue;
      seen.add(k);
      const [x, y] = locXY(t.p, t.loc, 0);
      const occ = occupiedLoc(t.loc);
      const back = isRoundTrip(t);
      const g = el('g', { class: `target${occ && !back ? ' occ' : ''}`, transform: `translate(${x} ${y})` }, layers.targets);
      el('circle', { r: 24, class: 'hit' }, g);
      // no see-through copy on top of another marble: the colors would mix (red over blue looks purple)
      if (!occ) el('circle', { r: 15, class: 'ghost', fill: `url(#mg-${t.ghost || cur.color})` }, g);
      addSelMarker(g, back ? 31 : 22); // the picked marble already has a ring, so this one goes around it
      g.addEventListener('click', () => playTarget(t));
    }

    // players
    const online = app.mode !== 'local';
    const amActive = online && app.me >= 0 && !E.isOut(st, app.me) && !st.final;
    const isOnline = (i) => !st.online || st.online[i] !== false;
    $('players').innerHTML = st.players.map((p, i) => {
      const fin = st.marbles[i].filter((l) => l.t === 'fin').length;
      const on = isOnline(i);
      const place = (st.places || []).indexOf(i);
      const gone = (st.forfeited || []).includes(i);
      const tags = [place >= 0 ? `<b class="place">${E.ORD[place]}</b>` : '', gone ? '<b class="gone">forfeited</b>' : '', i === st.dealer && !gone ? 'dealer' : '', place >= 0 || gone ? '' : `${st.hands[i].length} cards`, gone ? '' : `${fin}/4 home`].filter(Boolean).join(' · ');
      // vote to remove someone who dropped off (everyone still playing has to agree)
      let extra = '';
      if (amActive && !on && i !== app.me && !E.isOut(st, i)) {
        const v = (st.kickVotes && st.kickVotes[i]) || [];
        extra = v.includes(app.me)
          ? `<span class="kickv">You voted to remove (${v.length}/${app.kickNeeded ? app.kickNeeded(i) : '?'})</span>`
          : `<button class="ghost mini" data-kick="${i}">Vote to remove${v.length ? ` (${v.length}/${app.kickNeeded ? app.kickNeeded(i) : '?'})` : ''}</button>`;
      }
      if (app.mode === 'host' && app.handover && on && !p.bot && p.token !== myToken) extra += `<button class="mini" data-host="${esc(p.token || '')}">Make host</button>`;
      return `<li class="${i === actor && st.phase === 'play' ? 'turn' : ''} ${on && !gone ? '' : 'off'}"><span class="dot" style="background:${COLOR_HEX[p.color][1]}"></span>${esc(p.name)}${botTag(p)}${winsBadge(p.wins)}${i === app.me && online ? ' (you)' : ''}${on ? '' : ' (away)'}${app.hostIdx === i ? ' <span class="hosttag">host</span>' : ''}<span class="meta">${tags}</span>${extra}</li>`;
    }).join('');
    renderRoom(st, amActive);

    renderLog(busy);

    // deck and discard
    renderPiles();
    // die: stays up while a rolled number is waiting to be used
    if (!busy && pend && pend.type === 'dice') { const d = $('dieBox'); d.hidden = false; setDie(pend.value); clearTimeout(render.dieT); render.dieHold = false; }
    else if (!busy && !render.dieHold) $('dieBox').hidden = true;

    // a banner when the turn comes to you (or, on one device, to the next player)
    const turnKey = st.phase === 'play' ? `${st.gameId}:${st.round}:${st.current}:${st.log.length && st.log[st.log.length - 1].id}` : '';
    if (!busy && st.phase === 'play' && isMyTurn()) {
      const who = st.current;
      if (app.turnWho !== `${st.gameId}:${who}` || app.turnKey === '') {
        showBanner(app.mode === 'local' ? `${cur.name}'s turn` : 'Your turn!', 'turn', 1800);
        if (app.mode !== 'local' && !app.chimed) SFX.play('turn'); // only on the screen of whoever is up
        app.chimed = false;
      }
      app.turnWho = `${st.gameId}:${who}`;
    } else if (!busy) app.turnWho = null;
    app.turnKey = turnKey;
    // Animations stand still in a background tab, so there the chime can't wait for them to finish.
    if (!isMyTurn()) app.chimed = false;
    else if (document.hidden && busy && app.mode !== 'local' && !app.chimed) { app.chimed = true; SFX.play('turn'); }
  }

  // ---------------- room controls: forfeit, vote to remove, host handover, watchers ----------------
  // players whose vote is needed to remove player i: every person still in the game and connected
  const kickVoters = (st, i) => st.players.map((_, q) => q).filter((q) => q !== i && !st.players[q].bot && !E.isOut(st, q) && (!st.online || st.online[q] !== false));
  app.kickNeeded = (i) => kickVoters(app.state, i).length;
  let forfeitArmed = 0;
  function renderRoom(st, amActive) {
    const box = $('room');
    if (app.mode !== 'host' && app.mode !== 'client') { box.innerHTML = ''; return; }
    const out = [];
    if (app.me < 0) out.push(`<p class="hint">You are watching this game. You will get a seat in the next one if there is room (${E.MAX_PLAYERS} players max).</p>`);
    if (app.watchers && app.watchers.length) out.push(`<p class="hint">Watching: ${app.watchers.map(esc).join(', ')}</p>`);
    const btns = [];
    const canForfeit = amActive && (st.phase === 'play' || (st.phase === 'over' && st.canContinue));
    if (canForfeit) btns.push(`<button class="ghost mini" data-room="forfeit">${Date.now() - forfeitArmed < 3000 ? 'Click again to forfeit' : 'Forfeit'}</button>`);
    if (app.mode === 'host') btns.push(app.handover ? `<button class="mini" data-room="cancelhost">Cancel handover</button>` : '<button class="ghost mini" data-room="handover">Hand over host</button>');
    if (btns.length) out.push(`<div class="row tight">${btns.join('')}</div>`);
    if (app.mode === 'host' && app.handover) {
      out.push(`<p class="hint">${app.handover === 'bow' ? 'Pick who hosts after you leave.' : 'Pick the new host.'} They need to be connected.</p>`);
      const others = app.lobby.filter((p) => p.token !== myToken && app.conns.has(p.token) && !(st.players || []).some((pl) => pl.token === p.token));
      if (others.length) out.push(`<div class="row tight">${others.map((p) => `<button class="mini" data-host="${esc(p.token)}">Make ${esc(p.name)} host</button>`).join('')}</div>`);
    }
    box.innerHTML = out.join('');
  }
  function onRoomClick(e) {
    const b = e.target.closest('button');
    if (!b || !app.state) return;
    const st = app.state;
    if (b.dataset.kick != null) {
      const target = +b.dataset.kick;
      if (app.mode === 'client') send(app.conn, { t: 'kick', target, token: myToken });
      else if (app.mode === 'host') hostKick(app.me, target);
      return;
    }
    if (b.dataset.host != null) return startHandover(b.dataset.host);
    const act = b.dataset.room;
    if (act === 'forfeit') {
      if (Date.now() - forfeitArmed > 3000) { forfeitArmed = Date.now(); render(); setTimeout(() => { if (app.state) render(); }, 3100); return; }
      forfeitArmed = 0;
      if (app.mode === 'client') send(app.conn, { t: 'forfeit', token: myToken });
      else if (app.mode === 'host') { app.state = E.forfeit(st, app.me); afterStateChange(); }
    } else if (act === 'handover') { app.handover = true; render(); }
    else if (act === 'cancelhost') { app.handover = false; render(); }
  }
  $('players').addEventListener('click', onRoomClick);
  $('room').addEventListener('click', onRoomClick);

  const winsBadge = (n) => (n ? ` <span class="wins" title="${n} win${n > 1 ? 's' : ''}">🏆<b>${n}</b></span>` : '');
  function standingsText(st) {
    const pl = st.places || [];
    const ff = st.forfeited || [];
    if (!pl.length && !ff.length) return '';
    return pl.map((p, k) => `${E.ORD[k]}: ${esc(st.players[p].name)}`).concat(ff.map((p) => `${esc(st.players[p].name)} forfeited`)).join(' · ');
  }
  function overActionsHTML(st) {
    const out = [];
    const remaining = st.players.map((_, i) => i).filter((i) => !E.isOut(st, i) && !st.players[i].bot); // whose vote counts
    if (st.canContinue) {
      const nextPlace = E.ORD[(st.places || []).length];
      const votes = st.votes || [];
      if (app.mode === 'local') out.push(`<button data-act="continue">Keep playing for ${nextPlace} place</button>`);
      else if (remaining.includes(app.me)) {
        if (votes.includes(app.me)) out.push(`<span class="hint">You agreed to keep playing. ${votes.length} of ${remaining.length} agreed so far.</span>`);
        else out.push(`<button data-act="continue">Keep playing for ${nextPlace} place</button><span class="hint">${votes.length} of ${remaining.length} agreed</span>`);
      } else out.push(`<span class="hint">The others can keep playing for ${nextPlace} place. ${votes.length} of ${remaining.length} agreed so far.</span>`);
    }
    if (app.mode === 'host' || app.mode === 'local') {
      out.push(`<div class="nextboard"><span>Next board</span><div class="sizes">${sizeButtons(true)}</div></div>`);
      const tooMany = sizeProblem();
      if (tooMany) out.push(`<span class="hint warn">${tooMany}</span>`);
      out.push(`<button data-act="again" class="ghost" ${tooMany ? 'disabled' : ''}>${app.mode === 'host' ? 'New game' : 'New game, same players'}</button>`);
      out.push('<button data-act="lobby" class="ghost">Back to the lobby</button>');
    } else if (!st.canContinue) out.push(`<span class="hint">Waiting for the host to start a new game${app.size !== E.sizeOf(st) ? ` on the ${app.size}-player board` : ''}.</span>`);
    // leave the room for good; the rest carry on in the same room and keep their trophies
    if (app.mode === 'client') out.push('<button data-act="bow" class="ghost">Bow out</button>');
    if (app.mode === 'host') out.push('<button data-act="hostbow" class="ghost">Bow out (pick a new host)</button>');
    return out.join('');
  }

  // ---------------- board size ----------------
  const isOn = (p) => !!p.bot || (app.mode === 'host' ? p.token === myToken || app.conns.has(p.token) : p.online !== false);
  // how many people the next game has to seat
  function groupSize() {
    const n = app.mode === 'local' && app.state ? app.state.players.length : app.lobby.filter(isOn).length;
    return Math.min(n, E.MAX_PLAYERS);
  }
  // Boards too small for the group can't be picked. Everyone sees the choice; only the host can change it.
  function sizeButtons(canPick) {
    const n = groupSize();
    return E.SIZES.map((z) => `<button class="size" data-size="${z}" aria-pressed="${z === app.size}" ${!canPick || z < n ? 'disabled' : ''} aria-label="Board for up to ${z} players"><b>${z}</b> players</button>`).join('');
  }
  function sizeProblem() {
    const n = groupSize();
    return n > app.size ? `There are ${n} of you now, so ${app.mode === 'client' ? 'the host needs to' : ''} pick the ${E.sizeFor(n)}-player board${E.sizeFor(n) < 8 ? ' or bigger' : ''}.`.replace('  ', ' ') : '';
  }
  function setSize(z) {
    if (app.mode !== 'host' && app.mode !== 'local') return;
    if (!E.SIZES.includes(z) || z < groupSize()) return;
    app.size = z;
    if (app.mode === 'host') return refreshHost();
    if (app.state) { render(); renderWinActs(); } else renderLobby();
  }

  // ---------------- log ----------------
  // Oldest at the top, newest at the bottom, and it keeps the whole game (until a new game starts).
  const logAll = [];
  let logGame = null, logShown = 0;
  function renderLog(busy) {
    const st = app.state;
    const box = $('log');
    if (st.gameId !== logGame) { logAll.length = 0; logGame = st.gameId; logShown = 0; box.textContent = ''; }
    const lastAll = logAll.length ? logAll[logAll.length - 1].id : 0;
    for (const l of st.log) if (l.id > lastAll) logAll.push(l);
    // while an animation is playing, hold back the lines that would give away what happens
    const limit = busy ? busy.id : Infinity;
    const add = logAll.filter((l) => l.id > logShown && l.id < limit);
    if (!add.length) return;
    const atBottom = logShown === 0 || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const frag = document.createDocumentFragment();
    for (const l of add) {
      const li = document.createElement('li');
      li.className = [l.kill && 'kill', l.win && 'win', l.round && 'round', (l.skip || l.noMove || l.bad) && 'bad', l.shuffle && 'round'].filter(Boolean).join(' ');
      li.textContent = l.t;
      frag.appendChild(li);
    }
    box.appendChild(frag);
    logShown = add[add.length - 1].id;
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  // ---------------- banners, win screen, confetti ----------------
  let bannerT = null;
  function showBanner(text, cls, ms) {
    const b = $('banner');
    b.textContent = text;
    b.className = 'banner ' + (cls || '');
    b.hidden = false;
    fitBanner();
    b.classList.remove('in'); void b.offsetWidth; b.classList.add('in');
    clearTimeout(bannerT);
    return new Promise((r) => { bannerT = setTimeout(() => { b.hidden = true; r(); }, ms); });
  }

  function showWin(entry, confetti) {
    const st = app.state;
    const name = st.players[entry.p].name;
    const place = E.ORD[entry.place - 1];
    clearTimeout(bannerT);
    $('banner').hidden = true;
    $('winTitle').textContent = entry.place === 1 ? `${name} wins!` : `${name} takes ${place} place!`;
    $('winPlace').textContent = entry.place === 1 ? '🏆 1st place' : `${place} place`;
    $('winBox').hidden = false;
    $('winBox').dataset.place = entry.place;
    renderWinActs();
    if (confetti) launchConfetti(entry.place === 1 ? 260 : 120, COLOR_HEX[st.players[entry.p].color][1]);
  }
  function renderWinActs() {
    const st = app.state;
    $('winActs').innerHTML = st && st.phase === 'over' ? overActionsHTML(st) : '';
    $('winSub').innerHTML = st && st.phase === 'over' ? standingsText(st) : '';
    $('winStats').innerHTML = st && st.phase === 'over' ? statsHTML(st) : '';
  }
  // End-of-game awards, worded the way Matthew wrote them. Ties list every name, joined with " & ".
  function statsHTML(st) {
    if (!st.stats || st.stats.length !== st.players.length) return '';
    const S = st.stats;
    const names = (ids) => ids.map((i) => esc(st.players[i].name)).join(' &amp; ');
    const top = (f, who = S.map((x, i) => i)) => {
      const best = Math.max(0, ...who.map((i) => f(S[i])));
      return { best, ids: who.filter((i) => f(S[i]) === best) };
    };
    const rows = [];
    const add = (label, text) => rows.push(`<li><b>${label}:</b> ${text}</li>`);
    const plural = (n, one, many) => (n === 1 ? one : many);
    const m = top((x) => x.murdered);
    add('Most Murdered', m.best > 0 ? `${names(m.ids)} ${m.ids.length > 1 ? 'were' : 'was'} murdered ${m.best} ${plural(m.best, 'time', 'times')}` : 'N/A');
    const k = top((x) => x.kills);
    add('Kill Hungry', k.best > 0 ? `${names(k.ids)} Killed ${k.best} ${plural(k.best, 'marble', 'marbles')}` : 'N/A');
    const d = top((x) => x.spaces);
    add('Distance Runner', d.best > 0 ? `${names(d.ids)} traversed ${d.best} ${plural(d.best, 'space', 'spaces')}` : 'N/A');
    // computers don't waste anyone's time, so Yapper is between the people
    const y = top((x) => Math.round(x.ms / 6000) / 10, S.map((x, i) => i).filter((i) => !st.players[i].bot));
    add('Yapper', y.best > 0 ? `${names(y.ids)} wasted ${y.best} ${plural(y.best, 'minute', 'minutes')}` : 'N/A');
    // hidden award: only shows when someone holds (or shares) all four awards above, which also
    // means they killed at least once, so they can't be a Pacifist
    const all4 = [m, k, d, y].every((a) => a.best > 0)
      ? S.map((x, i) => i).filter((i) => [m, k, d, y].every((a) => a.ids.includes(i))) : [];
    if (all4.length) add('Overachiever', names(all4));
    const peace = S.map((x, i) => i).filter((i) => S[i].kills === 0);
    add('Pacifist', peace.length ? `${names(peace)} killed no marbles` : 'N/A');
    return `<ul class="stats">${rows.join('')}</ul>`;
  }
  $('winClose').addEventListener('click', () => { $('winBox').hidden = true; });

  function launchConfetti(n, mainColor) {
    const cv = $('confetti');
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    cv.hidden = false;
    const colors = [mainColor, '#ffcf4a', '#ff6b5e', '#8fe3a0', '#a9dcff', '#ffffff'];
    const parts = Array.from({ length: n }, () => ({
      x: innerWidth * (0.2 + Math.random() * 0.6), y: innerHeight * 0.35,
      vx: (Math.random() - 0.5) * 14, vy: -6 - Math.random() * 12,
      r: 4 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    const t0 = performance.now();
    const step = (now) => {
      const t = now - t0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const q of parts) {
        q.vy += 0.28; q.vx *= 0.99; q.x += q.vx; q.y += q.vy; q.a += q.va;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a);
        ctx.globalAlpha = Math.max(0, 1 - t / 3800);
        ctx.fillStyle = q.c; ctx.fillRect(-q.r, -q.r / 2, q.r * 2, q.r);
        ctx.restore();
      }
      if (t < 3800) requestAnimationFrame(step); else { ctx.clearRect(0, 0, innerWidth, innerHeight); cv.hidden = true; }
    };
    requestAnimationFrame(step);
  }

  // ---------------- deck, die and animations ----------------
  function setDie(v) { $('dieBox').innerHTML = `<span>${v}</span>`; }
  function renderPiles() {
    const st = app.state;
    const count = st.deckCount != null ? st.deckCount : st.deck.length;
    const layersN = Math.min(4, Math.ceil(count / 12));
    $('deck').querySelector('.stack').innerHTML = Array.from({ length: layersN }, (_, i) => `<div class="mcard back" style="--i:${i}"></div>`).join('');
    $('deckCount').textContent = count;
    // the discard pile stacks up the same way the deck does, with the last card played face up on top
    // starts empty each round, then builds one outlined card per card played, up to three behind the top
    const dn = st.roundDiscard != null ? st.roundDiscard : st.discard.length;
    const top = dn > 0 ? st.discard[st.discard.length - 1] : null;
    const under = top ? Math.min(3, dn - 1) : 0;
    $('discard').innerHTML = top ? `<div class="stack">${Array.from({ length: under }, (_, i) => `<div class="mcard blank" style="--i:${i}"></div>`).join('')}<div class="top" style="--i:${under}">${miniCard(top)}</div></div>` : '';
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

  // Look at log entries we have not shown yet and queue animations for them, in order.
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
      quietSounds(fresh);
      const r = [...fresh].reverse().find((l) => l.roll);
      if (r) {
        const d = $('dieBox');
        d.hidden = false; setDie(r.roll);
        d.classList.remove('pop'); void d.offsetWidth; d.classList.add('pop');
        clearTimeout(render.dieT);
        render.dieHold = true;
        render.dieT = setTimeout(() => { d.hidden = true; render.dieHold = false; }, 1800);
      }
      const bad = [...fresh].reverse().find((l) => l.skip || l.noMove || l.forfeit != null);
      if (bad) showBanner(bad.t.replace(/^\s*…/, ''), 'bad', 2200);
      const w = [...fresh].reverse().find((l) => l.win);
      if (w) showWin(w, false);
      return;
    }
    for (const l of fresh) {
      if (l.moved && l.anim) {
        const a = l.anim;
        if (a.swap) a.swap.forEach((x) => pin(x.p + '-' + x.m));
        else pin(a.p + '-' + a.m);
        if (a.killed) pin(a.killed.p + '-' + a.killed.m);
        animQ.push({ t: 'move', a, joker: l.joker, id: l.id, p: a.p != null ? a.p : a.by != null ? a.by : st.current });
      }
      if (l.shuffle) animQ.push({ t: 'shuffle', id: l.id });
      if (l.round && l.deal) animQ.push({ t: 'deal', order: l.deal, id: l.id });
      if (l.roll) animQ.push({ t: 'roll', v: l.roll, id: l.id, p: l.p });
      if (l.forfeit != null) animQ.push({ t: 'notice', text: l.t, id: l.id, p: l.forfeit });
      if (l.draw) animQ.push({ t: 'draw', card: l.draw, p: l.p, id: l.id, delay: 150 });
      if (l.skip || l.noMove) animQ.push({ t: 'notice', text: l.t.replace(/^\s*…/, ''), id: l.id });
      if (l.win) animQ.push({ t: 'win', entry: l, text: l.t, id: l.id, p: l.p });
    }
    if (animQ.length && !animRunning) runAnims();
  }

  // With animations off, each event still makes its sound, one after the other.
  function quietSounds(fresh) {
    let at = 0;
    const add = (name, len, opts) => { SFX.play(name, { ...opts, at }); at += len; };
    for (const l of fresh) {
      if (l.round) { add('shuffle', 0.35); add('deal', 0.45, { n: 8 }); }
      if (l.roll) add('dice', 0.5);
      if (l.moved && l.anim) {
        const a = l.anim;
        if (a.swap) add('whoosh', 0.35);
        else if (l.joker) { add('whoosh', 0.3); add('kill', 0.4); }
        else {
          add('hop', 0.12);
          if (a.killed) add('kill', 0.4);
          if (a.fin) add('finish', 0.4, { n: a.fin });
        }
      }
      if (l.win) add('win', 1.2, { quiet: l.place > 1 });
    }
  }

  async function runAnims() {
    const gen = animGen;
    animRunning = true;
    app.busy = true;
    let shuffled = false;
    while (animQ.length && gen === animGen) {
      const a = animQ.shift();
      app.animNow = a;
      if (a.p != null) app.animWho = a.p;
      if (a.delay) await wait(a.delay);
      if (gen !== animGen) break;
      render();
      try {
        if (a.t === 'roll') await rollAnim(a.v);
        else if (a.t === 'draw') await drawAnim(a.card);
        else if (a.t === 'move') await moveAnim(a.a, a.joker);
        else if (a.t === 'deal') await dealAnim(a.order, shuffled);
        else if (a.t === 'notice') await showBanner(a.text, 'bad', 1500);
        else if (a.t === 'win') { SFX.play('win', { quiet: a.entry.place > 1 }); showWin(a.entry, true); await wait(1500); if (app.state && app.state.phase === 'play') setTimeout(() => { $('winBox').hidden = true; }, 2500); }
        else await shuffleAnim();
        shuffled = a.t === 'shuffle';
      } catch (e) { console.warn(e); }
    }
    if (gen !== animGen) return;
    animRunning = false;
    app.busy = false;
    app.animNow = null;
    app.animWho = null;
    if (app.state) render();
  }
  function stopAnims() {
    animGen++;
    animQ.length = 0;
    animRunning = false;
    app.busy = false;
    app.animNow = null;
    app.animWho = null;
    pins.clear();
    document.querySelectorAll('.flycard, .shuf').forEach((n) => n.remove());
    $('dieBox').classList.remove('rolling');
    $('dieBox').hidden = true;
    clearTimeout(render.dieT);
    render.dieHold = false;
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
      SFX.play('tick');
      d.animate([{ transform: 'translateY(-6px) scale(1.15) rotate(' + (i % 2 ? 8 : -8) + 'deg)' }, { transform: 'scale(1.15)' }], { duration: steps[i] });
      await wait(steps[i]);
    }
    setDie(v);
    SFX.play('land');
    d.classList.remove('rolling');
    await d.animate([
      { transform: 'scale(1.6)', boxShadow: '0 0 0 12px rgba(255,207,74,.65)' },
      { transform: 'scale(.92)', offset: .6 },
      { transform: 'scale(1)', boxShadow: '0 6px 20px rgba(0,0,0,.5)' },
    ], { duration: 420, easing: 'ease-out' }).finished;
    await wait(450);
    const st = app.state;
    if (!(st && st.pending && st.pending.type === 'dice')) {
      render.dieHold = true;
      render.dieT = setTimeout(() => { d.hidden = true; render.dieHold = false; }, 900);
    }
  }

  // Marbles hop spot by spot along the route they take (through the middle too).
  async function moveAnim(a, joker) {
    if (a.swap || joker) SFX.play('whoosh');
    if (a.swap) {
      const [A, B] = a.swap;
      const gA = marbleEls.get(A.p + '-' + A.m), gB = marbleEls.get(B.p + '-' + B.m);
      const pa = gA._xy, pb = gB._xy;
      await Promise.all([glide(gA, pb, 450, true), glide(gB, pa, 450, true)]);
      unpin(A.p + '-' + A.m); unpin(B.p + '-' + B.m);
      return;
    }
    const id = a.p + '-' + a.m;
    const g = marbleEls.get(id);
    for (const loc of a.path || []) {
      const xy = locXY(a.p, loc, 0);
      const d = Math.hypot(xy[0] - g._xy[0], xy[1] - g._xy[1]);
      await glide(g, xy, Math.max(130, Math.min(420, d * 3.2)), true);
      if (!joker) SFX.play('hop');
    }
    unpin(id);
    if (a.fin) SFX.play('finish', { n: a.fin });
    if (a.killed) {
      SFX.play('kill');
      unpin(a.killed.p + '-' + a.killed.m);
      drawMarbles();
      await wait(340);
    }
  }

  function boardToWrap(x, y) {
    const { s, ox, oy } = boardScale();
    return [ox + x * s, oy + y * s];
  }
  // Each round: cards fly from the deck to every player, one at a time around the table.
  async function dealAnim(order, shuffled) {
    if (!shuffled) SFX.play('shuffle');
    SFX.play('deal', { n: 4 * order.length });
    const st = app.state;
    const wrap = document.querySelector('.board-wrap');
    const r = rectIn($('deck').querySelector('.stack'), wrap);
    const flights = [];
    let k = 0;
    for (let round = 0; round < 4; round++) {
      for (const p of order) {
        const [tx, ty] = boardToWrap(...homeXY(st.players[p].seat, 2.5), wrap);
        const c = document.createElement('div');
        c.className = 'flycard';
        c.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;opacity:0`;
        c.innerHTML = '<div class="mcard back"></div>';
        wrap.appendChild(c);
        const dx = tx - (r.x + r.w / 2), dy = ty - (r.y + r.h / 2);
        flights.push(c.animate([
          { transform: 'translate(0,0) scale(.8) rotate(0)', opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) scale(.55) rotate(${200 + k * 13}deg)`, opacity: 1, offset: .85 },
          { transform: `translate(${dx}px, ${dy}px) scale(.4) rotate(${220 + k * 13}deg)`, opacity: 0 },
        ], { duration: 420, delay: k * 55, easing: 'ease-out', fill: 'forwards' }).finished.then(() => c.remove()));
        k++;
      }
    }
    await Promise.all(flights);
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
    const [cx, cy] = boardToWrap(0, 0);
    const dx = cx - (r.x + r.w / 2), dy = cy - (r.y + r.h / 2);
    const scale = Math.max(1.6, (940 * boardScale().s * 0.16) / r.w);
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
      SFX.play('shuffle');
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

  function renderMuteBtn() {
    const b = $('muteBtn');
    b.classList.toggle('muted', SFX.muted);
    b.title = SFX.muted ? 'Turn sounds on' : 'Mute sounds';
    b.setAttribute('aria-label', b.title);
  }
  SFX.muted = store.get('marbles.muted') === true;
  $('muteBtn').addEventListener('click', () => {
    SFX.muted = !SFX.muted;
    store.set('marbles.muted', SFX.muted);
    if (!SFX.muted) SFX.play('hop'); // so you can hear that it's on
    renderMuteBtn();
  });
  renderMuteBtn();

  $('hand').addEventListener('click', (e) => {
    const c = e.target.closest('.pcard.playable');
    if (!c || app.busy) return;
    const card = c.dataset.card;
    app.sel = { card: app.sel.card === card ? null : card, kind: null, pick: null, manual: false };
    // a card whose only option is rolling the die: show the button rather than auto-rolling
    render();
  });
  $('hand').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); } });
  function onOverAction(act) {
    const st = app.state;
    if (!st || st.phase !== 'over') return;
    if (act === 'continue') {
      $('winBox').hidden = true;
      if (app.mode === 'client') return send(app.conn, { t: 'vote', token: myToken });
      if (app.mode === 'local') {
        let ns = st;
        for (const q of st.players.map((_, i) => i).filter((i) => !(st.places || []).includes(i))) ns = E.voteContinue(ns, q);
        app.state = ns;
      } else app.state = E.voteContinue(st, app.me);
      return afterStateChange();
    }
    if (act === 'bow') {
      if (app.mode === 'client') send(app.conn, { t: 'bow', token: myToken });
      return;
    }
    if (act === 'hostbow') { app.handover = 'bow'; $('winBox').hidden = true; render(); return; }
    if (app.mode !== 'host' && app.mode !== 'local') return;
    // Next game: on one device, the same players. Online, everyone still in the room and connected
    // (players who bowed out or dropped are left out, watchers get a seat), up to 8.
    if (act === 'again' && sizeProblem()) return;
    const players = app.mode === 'host' ? nextGamePlayers(st)
      : st.players.map((p) => ({ token: p.token, name: p.name, color: p.color, wins: p.wins || 0, bot: p.bot }));
    $('winBox').hidden = true;
    if (act === 'again') {
      if (players.length < 2) { toast('You need at least 2 players for a new game.'); return; }
      if (app.mode !== 'host') app.lobby = players.map((p) => Object.assign({}, app.lobby.find((l) => l.token === p.token) || {}, p));
      app.state = E.newGame(players, app.size);
      app.seenLog = 0;
      app.sel = { card: null, kind: null, pick: null };
      return afterStateChange();
    }
    if (act === 'lobby') {
      if (app.mode !== 'host') app.lobby = players.map((p) => (p.bot ? { ...p, color: null } : p));
      app.state = null;
      if (app.mode === 'local') store.del('marbles.local');
      show('lobby');
      if (app.mode === 'host') hostBroadcast();
      renderLobby();
    }
  }
  $('winActs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && b.dataset.size) setSize(+b.dataset.size);
    else if (b && b.dataset.act) onOverAction(b.dataset.act);
  });
  $('actions').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act) return onOverAction(b.dataset.act);
    if (b.dataset.size) return setSize(+b.dataset.size);
    const k = b.dataset.kind;
    const pool = myLegal().filter((mv) => (app.sel.card ? mv.card === app.sel.card : true) && kindKey(mv) === k);
    if (pool.length && pool[0].kind === 'roll') return play(pool[0].key);
    app.sel.kind = k;
    app.sel.pick = null;
    app.sel.manual = false;
    render();
  });

  // ---------------- networking ----------------
  function send(conn, msg) { try { if (conn && conn.open) conn.send(msg); } catch (e) { console.warn(e); } }
  const genCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 23)]).join('');

  // lobby entries in the order the next game seats them: current players first, then watchers, then
  // computers (so a computer gives up its seat before a person does)
  function nextGamePlayers(st) {
    const inGame = (t) => st && st.players.some((pl) => pl.token === t);
    const winsOf = (t) => { const pl = st && st.players.find((x) => x.token === t); return pl ? pl.wins || 0 : null; };
    app.lobby = app.lobby.filter(isOn);
    for (const p of app.lobby) { const w = winsOf(p.token); if (w != null) p.wins = w; if (!p.color && !p.bot) p.color = nextFreeColor(); }
    app.lobby = app.lobby.filter((p) => inGame(p.token)).concat(app.lobby.filter((p) => !inGame(p.token)));
    app.lobby = peopleFirst(app.lobby);
    return withBotColors(app.lobby.filter((p) => p.color || p.bot).slice(0, E.MAX_PLAYERS), st);
  }

  // Computers have no color in the lobby, so people can pick any. When a game starts they get what is
  // left over, keeping the color they had in the last game (st) if nobody has taken it.
  function withBotColors(list, st) {
    const used = new Set(list.filter((p) => !p.bot).map((p) => p.color));
    const had = (p) => { const pl = st && st.players.find((x) => x.token === p.token); return pl && pl.color; };
    const out = list.map((p) => ({ token: p.token, name: p.name, color: p.bot ? null : p.color, wins: p.wins || 0, bot: p.bot }));
    for (const p of out) if (p.bot && had(p) && !used.has(had(p))) used.add(p.color = had(p));
    for (const p of out) if (!p.color) used.add(p.color = COLOR_ORDER.find((c) => !used.has(c)));
    return out;
  }
  const peopleFirst = (list) => list.filter((p) => !p.bot).concat(list.filter((p) => p.bot));

  function hostKick(voter, target) {
    const st = app.state;
    if (!st || voter < 0 || E.isOut(st, voter) || target === voter) return;
    if (st.online && st.online[target] !== false) return; // only someone who has dropped off
    app.state = E.voteKick(st, voter, target, kickVoters(st, target));
    afterStateChange();
  }

  // ---- planned host handover: the whole game moves to another player's browser ----
  let handoverT = null;
  function startHandover(token) {
    const conn = app.conns.get(token);
    if (app.mode !== 'host' || !conn) return;
    const bow = app.handover === 'bow';
    if (bow) {
      // leaving: forfeit if still playing, and drop out of the room before handing it over
      const me = app.state ? app.state.players.findIndex((pl) => pl.token === myToken) : -1;
      if (me >= 0 && !E.isOut(app.state, me) && !app.state.final) app.state = E.forfeit(app.state, me);
      app.lobby = app.lobby.filter((p) => p.token !== myToken);
    }
    app.handingTo = { token, bow };
    send(conn, { t: 'takeover', code: app.code, lobby: app.lobby, state: app.state, size: app.size, v: APP_VERSION });
    setStatusNote('Handing the game over…');
    clearTimeout(handoverT);
    handoverT = setTimeout(() => { if (app.handingTo) { app.handingTo = null; toast('The handover did not go through. You are still the host.'); render(); driveBots(); } }, 8000);
  }
  function finishHandover() {
    const h = app.handingTo;
    if (!h) return;
    app.handingTo = null;
    app.handover = false;
    clearTimeout(handoverT);
    const code = app.code;
    const old = app.peer;
    app.peer = null;
    try { old.destroy(); } catch { /* ignore */ }
    // The old saved game must never reopen this room. Closing the connections saves it one last time,
    // so this has to come after.
    store.del('marbles.host');
    if (h.bow) {
      store.del('marbles.client');
      reset();
      show('start');
      $('startMsg').textContent = 'You bowed out. The others carry on in the same room.';
      return;
    }
    // stay in the game as a normal player
    app.mode = 'client';
    app.conns = new Map();
    clientConnect(code, true);
    setStatusNote('Reconnecting to the new host…');
  }
  function acceptTakeover(msg) {
    if (msg.v !== APP_VERSION || !msg.code) return;
    send(app.conn, { t: 'takeover-ok', token: myToken });
    const code = String(msg.code);
    setTimeout(() => {
      const old = app.peer;
      app.peer = null;
      try { old && old.destroy(); } catch { /* ignore */ }
      app.mode = 'host';
      app.conn = null;
      app.conns = new Map();
      app.lastSeen = new Map();
      app.code = code;
      app.lobby = Array.isArray(msg.lobby) ? msg.lobby : [];
      if (!app.lobby.some((p) => p.token === myToken)) app.lobby.push({ token: myToken, name: myName(), color: nextFreeColor() });
      app.state = msg.state || null;
      app.size = E.sizeOf(msg);
      store.del('marbles.client');
      startPeerHost(code, 0, true);
      setTimeout(() => showBanner('You are the host now', 'turn', 2500), 600);
    }, 400);
  }

  function hostSave() {
    if (app.mode !== 'host') return;
    store.set('marbles.host', { code: app.code, lobby: app.lobby.map(({ token, name, color, wins, bot }) => ({ token, name, color, wins, bot })), state: app.state, size: app.size, at: Date.now() });
  }

  function hostBroadcast() {
    if (app.state) {
      app.state.online = app.state.players.map((pl) => !!pl.bot || pl.token === myToken || app.conns.has(pl.token));
      if (app.state.kickVotes) for (const k of Object.keys(app.state.kickVotes)) if (app.state.online[k]) delete app.state.kickVotes[k];
      app.hostIdx = app.state.players.findIndex((pl) => pl.token === myToken);
    }
    app.watchers = app.state ? app.lobby.filter((p) => !app.state.players.some((pl) => pl.token === p.token) && (p.token === myToken || app.conns.has(p.token))).map((p) => p.name) : [];
    for (const [token, conn] of app.conns) {
      if (app.state) {
        const idx = app.state.players.findIndex((pl) => pl.token === token);
        const red = E.redact(app.state, idx);
        red.players = red.players.map(({ token: t, ...rest }) => rest);
        send(conn, { t: 'state', state: red, me: idx, v: APP_VERSION, host: app.hostIdx, watchers: app.watchers, size: app.size });
      } else {
        send(conn, { t: 'lobby', lobby: app.lobby.map(({ name, color, wins, bot, token: t }) => ({ name, color, wins, bot, online: isOn({ bot, token: t }), you: t === token })), size: app.size });
      }
    }
    hostSave();
  }

  function startPeerHost(code, attempt = 0, keepCode = false) {
    $('startMsg').textContent = 'Opening a room…';
    const peer = new Peer(PREFIX + code, PEER_OPTS);
    app.peer = peer;
    peer.on('open', () => {
      app.code = code;
      dropInvite();
      $('startMsg').textContent = '';
      if (app.state) { show('game'); afterStateChange(); } else { show('lobby'); renderLobby(); }
    });
    peer.on('connection', (conn) => {
      conn.on('data', (msg) => { if (app.peer === peer) hostHandle(conn, msg); });
      conn.on('close', () => {
        for (const [t, c] of app.conns) if (c === conn) app.conns.delete(t);
        refreshHost();
      });
      conn.on('error', () => {});
    });
    // only reconnect a live peer: destroy() also fires 'disconnected', and reconnecting then would
    // keep the room code taken, so "Resume my game" could never reopen it
    peer.on('disconnected', () => { if (app.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch { /* ignore */ } } });
    peer.on('error', (err) => {
      console.warn('peer error', err.type, err);
      if (err.type === 'unavailable-id') {
        if (app.peer === peer) app.peer = null;
        peer.destroy();
        if (app.state || app.lobby.length > 1 || keepCode) {
          // resuming: the old room is still being released; try again shortly
          if (attempt < 8) { $('startMsg').textContent = 'Reopening your room, one moment…'; setTimeout(() => { if (app.mode === 'host' && !app.peer) startPeerHost(code, attempt + 1, keepCode); }, 4000); }
          else $('startMsg').textContent = 'Could not reopen that room. Try again in a minute.';
        } else startPeerHost(genCode());
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        $('startMsg').textContent = 'Could not reach the connection service. Check your internet and try again.';
        $('lobbyMsg').textContent = 'Connection trouble. Players may not be able to join right now.';
      }
    });
  }

  function refreshHost() {
    if (app.state) { hostBroadcast(); render(); if (!$('winBox').hidden) renderWinActs(); } else { hostBroadcast(); renderLobby(); }
  }

  const nameTaken = (name, token) => app.lobby.some((p) => p.token !== token && p.name.trim().toLowerCase() === name.trim().toLowerCase());
  function hostHandle(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const token = String(msg.token || '');
    if (token) (app.lastSeen || (app.lastSeen = new Map())).set(token, Date.now());
    if (msg.anim != null) conn.watching = !!msg.anim; // whether this player has animations on, see watchTime
    if (msg.t === 'ping') { send(conn, { t: 'pong' }); if (msg.sync && app.conns.get(token) === conn) refreshHost(); return; }
    if (msg.t === 'hello') {
      if (!token) return;
      if (msg.v !== APP_VERSION) {
        send(conn, { t: 'error', msg: 'You and the host have different versions of the game. Both of you refresh the page (Ctrl+Shift+R, or pull down to reload on a phone) and join again.' });
        return;
      }
      const name = String(msg.name || 'Player').slice(0, 16);
      let entry = app.lobby.find((p) => p.token === token);
      if (!entry) {
        if (nameTaken(name, token)) { send(conn, { t: 'error', msg: `Someone in this game is already called ${name}. Change your name and press Join again.` }); return; }
        if (app.state) {
          // joining mid-game: watch now, play in the next game if there is room
          if (app.lobby.length >= 12) { send(conn, { t: 'error', msg: 'That room is full.' }); return; }
          entry = { token, name, color: nextFreeColor() };
        } else {
          if (app.lobby.length >= E.MAX_PLAYERS) app.lobby = app.lobby.filter(isOn); // give up the places of people who left
          if (app.lobby.length >= E.MAX_PLAYERS) { send(conn, { t: 'error', msg: `That game is full.${app.lobby.some((p) => p.bot) ? ' The host can remove a computer player to make room.' : ''}` }); return; }
          entry = { token, name, color: nextFreeColor() };
        }
        app.lobby.push(entry);
      } else if (!app.state && !nameTaken(name, token)) entry.name = name;
      app.conns.set(token, conn);
      refreshHost();
      return;
    }
    const entry = app.lobby.find((p) => p.token === token);
    if (!entry || app.conns.get(token) !== conn) return;
    if (msg.t === 'color' && !app.state) {
      if (E.COLORS.includes(msg.color) && !colorTaken(msg.color)) entry.color = msg.color;
      refreshHost();
    } else if (msg.t === 'vote' && app.state) {
      const idx = app.state.players.findIndex((pl) => pl.token === token);
      if (idx >= 0) { app.state = E.voteContinue(app.state, idx); afterStateChange(); }
    } else if (msg.t === 'forfeit' && app.state) {
      const idx = app.state.players.findIndex((pl) => pl.token === token);
      if (idx >= 0) { app.state = E.forfeit(app.state, idx); afterStateChange(); }
    } else if (msg.t === 'kick' && app.state) {
      hostKick(app.state.players.findIndex((pl) => pl.token === token), +msg.target);
    } else if (msg.t === 'bow') {
      // leaving the room for good
      const idx = app.state ? app.state.players.findIndex((pl) => pl.token === token) : -1;
      if (idx >= 0 && !E.isOut(app.state, idx) && !app.state.final) app.state = E.forfeit(app.state, idx);
      app.lobby = app.lobby.filter((p) => p.token !== token);
      send(conn, { t: 'bye' });
      app.conns.delete(token);
      setTimeout(() => { try { conn.close(); } catch { /* ignore */ } }, 500);
      if (app.state) afterStateChange(); else refreshHost();
    } else if (msg.t === 'takeover-ok' && app.handingTo && app.handingTo.token === token) {
      finishHandover();
    } else if (msg.t === 'move' && app.state) {
      const idx = app.state.players.findIndex((pl) => pl.token === token);
      if (idx !== app.state.current) return;
      try { app.state = E.applyMove(app.state, String(msg.key), { ms: Number(msg.ms) || 0 }); } catch { send(conn, { t: 'error', msg: 'That move is not allowed.' }); }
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
      conn.on('open', () => { dropInvite(); app.lastPong = Date.now(); send(conn, { t: 'hello', token: myToken, name: myName(), v: APP_VERSION, anim: settings.anim }); $('startMsg').textContent = ''; $('lobbyMsg').textContent = ''; });
      conn.on('data', (msg) => { if (app.conn === conn) { app.lastPong = Date.now(); clientHandle(msg); } });
      conn.on('close', () => {
        if (app.mode !== 'client' || app.conn !== conn) return;
        $('lobbyMsg').textContent = 'Lost connection to the host. Reconnecting…';
        if (app.state) { app.state.online = null; render(); setStatusNote('Lost connection to the host. Reconnecting…'); }
        setTimeout(() => { if (app.mode === 'client' && app.conn === conn && app.peer && !app.peer.destroyed) go(); }, 3000);
      });
    };
    if (app.peer && !app.peer.destroyed) return go();
    const peer = new Peer(PEER_OPTS);
    app.peer = peer;
    peer.on('open', go);
    // only reconnect a live peer: destroy() also fires 'disconnected', and reconnecting then would
    // keep the room code taken, so "Resume my game" could never reopen it
    peer.on('disconnected', () => { if (app.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch { /* ignore */ } } });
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
    if (msg.t === 'pong') return;
    if (msg.t === 'takeover') return acceptTakeover(msg);
    if (msg.t === 'bye') {
      store.del('marbles.client');
      leave(true);
      $('startMsg').textContent = 'You bowed out. The others carry on in the same room.';
      return;
    }
    if (msg.t === 'lobby' || msg.t === 'state') app.size = E.sizeOf(msg);
    if (msg.t === 'lobby') {
      stopAnims();
      $('winBox').hidden = true;
      app.state = null;
      app.lobby = Array.isArray(msg.lobby) ? msg.lobby : [];
      show('lobby');
      renderLobby();
    } else if (msg.t === 'state') {
      if (msg.v !== APP_VERSION && !app.warnedVersion) {
        app.warnedVersion = true;
        toast('The host has a different version of the game. Ask them to refresh the page, then rejoin.');
      }
      if (app.state && msg.state.phase === 'over') setTimeout(renderWinActs, 0);
      const fresh = !app.state || app.state.gameId !== msg.state.gameId;
      if (fresh && app.state) { stopAnims(); $('winBox').hidden = true; }
      app.state = msg.state;
      app.me = msg.me;
      app.hostIdx = msg.host;
      app.watchers = Array.isArray(msg.watchers) ? msg.watchers : [];
      if (!$('winBox').hidden) setTimeout(renderWinActs, 0);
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
    if (!$('winBox').hidden) renderWinActs();
    driveBots();
  }

  // ---------------- computer players ----------------
  // They run on the host's device (or the one device). Thinking happens in a worker, starting while the
  // last move is still being animated; the move is made once everyone has had time to see that.
  const BOT_PAUSE_MS = 800, BOT_STUCK_MS = 12000;
  let botJob = null, botSeenLog = 0, botWorker = null, botAsk = 0;
  const botAnswers = new Map(); // question id -> resolve

  function driveBots() {
    const st = app.state;
    if ((app.mode !== 'host' && app.mode !== 'local') || !st || st.phase !== 'play' || !st.players[st.current].bot) { botJob = null; return; }
    if (botJob && botJob.st === st) return;
    const job = botJob = { st };
    const current = () => botJob === job && app.state === st && !app.handingTo;
    const readyAt = Date.now() + watchTime(st);
    const p = st.current, level = st.players[p].bot;
    const thinking = askBot(st, p, level);
    (async () => {
      const key = await thinking;
      // Let the animations finish. They stand still in a background tab, which mustn't hold up other
      // people in the room; with nobody else there, the game simply waits for you to come back.
      while (current() && (Date.now() < readyAt || (app.busy && !(document.hidden && app.conns.size)))) await wait(100);
      if (current()) await wait(BOT_PAUSE_MS);
      if (botJob === job) botJob = null;
      if (app.state !== st || app.handingTo || (app.mode !== 'host' && app.mode !== 'local')) return;
      const legal = E.legalMoves(st);
      app.state = E.applyMove(st, legal.some((mv) => mv.key === key) ? key : legal[0].key);
      afterStateChange();
    })();
  }
  // When this screen isn't animating (switched off, or in the background) but another player's is, give
  // them about as long as it takes to show what just happened.
  function watchTime(st) {
    const last = st.log.length ? st.log[st.log.length - 1].id : 0;
    const fresh = st.log.filter((l) => l.id > botSeenLog || botSeenLog > last); // a new game counts from 1 again
    botSeenLog = last;
    if (app.mode !== 'host' || ![...app.conns.values()].some((c) => c.watching) || (settings.anim && !document.hidden)) return 0;
    let ms = 0;
    for (const l of fresh) {
      if (l.anim) ms += l.anim.swap ? 450 : 200 * (l.anim.path || []).length;
      if (l.roll) ms += 2600;
      if (l.draw) ms += 2300;
      if (l.shuffle) ms += 1900;
      if (l.deal) ms += 500 + 220 * l.deal.length;
      if (l.skip || l.noMove || l.win) ms += 1500;
    }
    return Math.min(ms, 12000);
  }
  function askBot(st, p, level) {
    // only the Cheater gets to see the real game; the others see what a person in that seat would
    const view = Object.assign({}, level === 'cheater' ? st : E.redact(st, p), { log: [] });
    const here = () => { try { return AI.choose(view, p, level, { ms: 250 }); } catch (e) { console.error(e); return null; } };
    if (botWorker === null) {
      try {
        botWorker = new Worker('ai.js?v=' + APP_VERSION);
        botWorker.onmessage = (e) => { const f = botAnswers.get(e.data.id); if (f) f(e.data.key); };
        botWorker.onerror = (e) => { console.warn('worker', e.message); botWorker = false; for (const f of botAnswers.values()) f(null, true); };
      } catch { botWorker = false; }
    }
    if (!botWorker) return Promise.resolve(here());
    const id = ++botAsk;
    return new Promise((resolve) => {
      const t = setTimeout(() => finish(null, true), BOT_STUCK_MS);
      const finish = (key, failed) => { clearTimeout(t); botAnswers.delete(id); resolve(failed ? here() : key); };
      botAnswers.set(id, finish);
      botWorker.postMessage({ id, state: view, p, level });
    });
  }

  function addBot(level) {
    if ((app.mode !== 'host' && app.mode !== 'local') || app.state || !BOT_LABEL[level] || app.lobby.length >= E.MAX_PLAYERS) return;
    const free = BOT_NAMES.filter((n) => !nameTaken(n, null));
    const name = free.length ? free[Math.floor(Math.random() * free.length)] : `Computer ${app.lobby.length + 1}`;
    app.lobby.push({ token: 'bot-' + Math.random().toString(36).slice(2), name, color: null, bot: level });
    if (app.mode === 'host') refreshHost(); else renderLobby();
  }
  $('botBtns').innerHTML = AI.LEVELS.map((l) => `<button class="ghost" data-bot="${l}">${BOT_LABEL[l]}</button>`).join('');
  $('botBtns').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) addBot(b.dataset.bot); });

  // ---------------- lobby ----------------
  function myName() { return ($('nameIn').value || '').trim().slice(0, 16) || 'Player'; }

  function renderLobby() {
    const isHost = app.mode === 'host', isLocal = app.mode === 'local';
    $('lobbyTitle').textContent = isLocal ? 'Set up players' : 'Waiting for players';
    $('codeLine').innerHTML = isLocal ? '' : `Room code <b>${esc(app.code || '')}</b>`;
    $('lobbyHint').textContent = isLocal
      ? 'Everyone plays on this screen and takes turns. For each player, pick a color, type a name and press Add player. 2 to 8 players, computers included.'
      : isHost ? 'Send your cousins the invite link, or tell them the code to type in on this same page.'
        : 'You are in! The host will start the game once everyone has joined.';
    $('localAdd').hidden = !isLocal;
    $('botAdd').hidden = !(isHost || isLocal);
    $('botBtns').querySelectorAll('button').forEach((b) => { b.disabled = app.lobby.length >= E.MAX_PLAYERS; });
    $('copyBtn').hidden = isLocal || !app.code;
    $('sizePick').innerHTML = sizeButtons(isHost || isLocal);
    $('sizeHint').textContent = isHost || isLocal ? 'With empty seats, players are spread evenly around the board.' : 'The host picks the board.';
    const mine = app.lobby.find((p) => (isHost ? p.token === myToken : p.you));
    const taken = new Map(app.lobby.filter((p) => p.color).map((p) => [p.color, p]));
    const full = isLocal && app.lobby.length >= E.MAX_PLAYERS; // nobody left to pick a color for
    if (full) app.localColor = null;
    else if (isLocal && (app.localColor == null || taken.has(app.localColor))) app.localColor = nextFreeColor();
    $('seatPick').innerHTML = E.COLORS.map((c) => {
        const owner = taken.get(c);
        const meHere = isLocal ? c === app.localColor && !owner : owner && mine && owner === mine;
        return `<button class="seat" data-color="${c}" aria-pressed="${meHere}" ${full || (owner && !meHere) ? 'disabled' : ''} style="background:radial-gradient(circle at 35% 30%, ${COLOR_HEX[c][0]}, ${COLOR_HEX[c][1]} 50%, ${COLOR_HEX[c][2]})" aria-label="${COLOR_NAME[c]}">${COLOR_NAME[c]}</button>`;
      }).join('');
    // the next game's players in turn order, then anyone who has dropped off or is over the limit
    const next = peopleFirst(app.lobby).filter((p) => isOn(p) && (p.color || p.bot)).slice(0, E.MAX_PLAYERS);
    const sorted = E.seatPlayers(next.filter((p) => !p.bot), Math.max(app.size, E.sizeFor(next.length))).concat(next.filter((p) => p.bot));
    const rest = app.lobby.filter((p) => !next.includes(p));
    const row = (p, note) => `<li class="${isOn(p) ? '' : 'off'}"><span class="dot" style="background:${p.color ? COLOR_HEX[p.color][1] : 'transparent'}"></span>${esc(p.name)}${botTag(p)}${winsBadge(p.wins)}${(isHost ? p.token === myToken : p.you) ? ' (you)' : ''}<span class="meta">${note || COLOR_NAME[p.color] || ''}</span>${isLocal || (isHost && p.bot) ? `<button class="ghost rm" data-rm="${esc(p.token)}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}</li>`;
    $('lobbyList').innerHTML = sorted.map((p) => row(p)).concat(rest.map((p) => row(p, p.bot ? 'no seat' : isOn(p) ? 'watching' : 'away'))).join('');
    $('lobbyList').querySelectorAll('.rm').forEach((b) => b.addEventListener('click', () => {
      app.lobby = app.lobby.filter((p) => p.token !== b.dataset.rm);
      if (isHost) refreshHost(); else renderLobby();
    }));
    $('startGameBtn').hidden = !(isHost || isLocal);
    const canStart = isHost || isLocal;
    const problem = canStart && next.length < 2 ? 'Need at least 2 players to start. A computer player counts.' : sizeProblem();
    $('startGameBtn').disabled = !!problem;
    const msg = $('lobbyMsg');
    if (problem) msg.textContent = lobbyProblem = problem;
    else if (msg.textContent === lobbyProblem) msg.textContent = '';
  }
  let lobbyProblem = '';
  $('sizePick').addEventListener('click', (e) => { const b = e.target.closest('.size'); if (b && !b.disabled) setSize(+b.dataset.size); });

  // The link that opens the game with this room's code filled in.
  function inviteLink() {
    const u = new URL(location.href);
    const peer = u.searchParams.get('peer');
    return u.origin + u.pathname.replace(/index\.html$/, '') + (peer ? '?peer=' + peer : '') + '#' + app.code;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers: below */ }
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.appendChild(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    t.remove();
    return ok;
  }
  let copyT = null;
  $('copyBtn').addEventListener('click', async () => {
    const link = inviteLink();
    if (!(await copyText(link))) { toast(`Copy this link and send it: ${link}`); return; }
    $('copyBtn').textContent = 'Link copied!';
    clearTimeout(copyT);
    copyT = setTimeout(() => { $('copyBtn').textContent = 'Copy invite link'; }, 2000);
  });

  $('seatPick').addEventListener('click', (e) => {
    const b = e.target.closest('.seat');
    if (!b || b.disabled) return;
    const c = b.dataset.color;
    if (app.mode === 'local') { app.localColor = c; renderLobby(); $('localName').focus(); return; }
    if (app.mode === 'host') {
      const me = app.lobby.find((p) => p.token === myToken);
      if (!colorTaken(c)) me.color = c;
      refreshHost();
    } else if (app.mode === 'client') send(app.conn, { t: 'color', color: c, token: myToken });
  });

  $('localAddBtn').addEventListener('click', () => {
    const name = ($('localName').value || '').trim().slice(0, 16) || `Player ${app.lobby.length + 1}`;
    if (app.lobby.length >= E.MAX_PLAYERS) return;
    if (nameTaken(name, null)) { $('lobbyMsg').textContent = `There's already a player called ${name}. Pick a different name.`; return; }
    $('lobbyMsg').textContent = '';
    const color = app.localColor != null && !colorTaken(app.localColor) ? app.localColor : nextFreeColor();
    app.lobby.push({ token: 'local-' + color, name, color });
    app.localColor = null;
    $('localName').value = '';
    renderLobby();
  });
  const colorTaken = (c) => app.lobby.some((p) => p.color === c);
  // default color for a new player: one of the six originals while any is free, then an extra.
  // null once all nine are taken, which only happens to people watching a full room.
  function nextFreeColor() {
    return COLOR_ORDER.find((c) => !colorTaken(c)) || null;
  }
  $('localName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('localAddBtn').click(); });

  $('startGameBtn').addEventListener('click', () => {
    if (sizeProblem()) return;
    const players = app.mode === 'host' ? nextGamePlayers(null) : withBotColors(app.lobby);
    if (players.length < 2) return;
    app.state = E.newGame(players, app.size);
    app.seenLog = 0;
    afterStateChange();
  });

  // ---------------- start screen ----------------
  $('nameIn').value = store.get('marbles.name') || '';
  $('nameIn').addEventListener('change', () => store.set('marbles.name', myName()));
  const lastClient = store.get('marbles.client');
  if (lastClient && lastClient.code) $('codeIn').value = lastClient.code;
  const hashCode = () => { const m = /^#([a-z]{4})$/i.exec(location.hash); return m ? m[1].toUpperCase() : null; };
  const lastHost = store.get('marbles.host');
  if (lastHost && lastHost.code && Date.now() - (lastHost.at || 0) < 3 * 24 * 3600e3) {
    $('resumeBtn').hidden = false;
    $('resumeBtn').textContent = `Resume my game (room ${lastHost.code})`;
  }

  // Opened from an invite link: fill in the code. The code leaves the address bar once a room is
  // opened or joined, so a later reload goes back to that room and not to an old invite.
  function useInvite() {
    const code = hashCode();
    if (!code || app.mode) return;
    $('codeIn').value = code;
    const h = store.get('marbles.host');
    $('startMsg').textContent = h && h.code === code && !$('resumeBtn').hidden
      ? `Room ${code} is your own room. Press "Resume my game" to reopen it.`
      : `You're invited to room ${code}. ${myNameSet() ? 'Press Join.' : 'Type your name, then press Join.'}`;
  }
  const myNameSet = () => !!($('nameIn').value || '').trim();
  const dropInvite = () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); };
  window.addEventListener('hashchange', useInvite);

  function needName() {
    if (myNameSet()) { store.set('marbles.name', myName()); return false; }
    $('startMsg').textContent = 'Type your name first.';
    $('nameIn').focus();
    return true;
  }

  $('hostBtn').addEventListener('click', () => {
    if (needName()) return;
    reset();
    app.mode = 'host';
    app.lobby = [{ token: myToken, name: myName(), color: nextFreeColor() }];
    startPeerHost(genCode());
  });
  $('resumeBtn').addEventListener('click', () => {
    const h = store.get('marbles.host');
    if (!h) return;
    reset();
    app.mode = 'host';
    // rooms saved before version 6 stored a seat instead of a color
    app.lobby = (h.lobby || []).map(({ seat, ...p }) => ({ ...p, color: p.color || E.COLORS[seat] }));
    app.state = h.state || null;
    app.size = E.sizeOf(h.size ? h : h.state || {});
    app.seenLog = -1;
    if (!app.lobby.some((p) => p.token === myToken)) app.lobby.push({ token: myToken, name: myName(), color: nextFreeColor() });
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
      app.size = E.sizeOf(saved.state);
      app.seenLog = -1;
      return afterStateChange();
    }
    app.lobby = [];
    show('lobby');
    renderLobby();
  });

  function reset() {
    stopAnims();
    if (app.peer) { const old = app.peer; app.peer = null; try { old.destroy(); } catch { /* ignore */ } }
    $('winBox').hidden = true;
    $('banner').hidden = true;
    document.title = 'Marbles';
    Object.assign(app, { mode: null, code: null, peer: null, conn: null, conns: new Map(), lobby: [], state: null, me: -1, sel: { card: null, kind: null, pick: null }, seenLog: 0, size: E.DEFAULT_SIZE, localColor: null, handover: false, handingTo: null, hostIdx: -1, watchers: [], lastSeen: new Map(), rebuilds: [] });
    drawnRot = null;
  }

  let leaveArmed = 0;
  const EXIT_LABEL = '<span class="lg">Exit to menu</span><span class="sm">Exit</span>';
  const EXIT_ARMED = '<span class="lg">Click again to exit</span><span class="sm">Sure?</span>';
  function leave(silent) {
    if (!silent) {
      if (Date.now() - leaveArmed > 3000) {
        leaveArmed = Date.now();
        $('leaveBtn').innerHTML = EXIT_ARMED;
        setTimeout(() => { $('leaveBtn').innerHTML = EXIT_LABEL; }, 3000);
        return;
      }
      // The host's game stays saved, so "Resume my game" on the menu reopens it and everyone
      // reconnects; the other players wait for the host meanwhile.
      if (app.mode === 'local') store.del('marbles.local');
    }
    $('leaveBtn').innerHTML = EXIT_LABEL;
    const msg = $('startMsg').textContent;
    reset();
    const h = store.get('marbles.host');
    $('resumeBtn').hidden = !h;
    if (h) $('resumeBtn').textContent = `Resume my game (room ${h.code})`;
    show('start');
    $('startMsg').textContent = silent ? msg : '';
  }
  $('leaveBtn').addEventListener('click', () => leave(false));

  // ---------------- festive themes ----------------
  // Each player's own choice, remembered on their device. refreshFestive also runs when the page
  // comes back to the front, since the month may have changed meanwhile.
  function renderFestiveBtn() {
    const b = $('festiveBtn');
    b.setAttribute('aria-pressed', Festive.wanted());
    b.querySelector('b').textContent = Festive.wanted() ? 'on' : 'off';
  }
  function refreshFestive() {
    if (Festive.apply() && app.state && !$('game').hidden && !app.busy) render();
  }
  $('festiveBtn').addEventListener('click', () => { Festive.setWanted(!Festive.wanted()); renderFestiveBtn(); });
  renderFestiveBtn();

  // ---------------- rules ----------------
  $('rulesBody').innerHTML = `
    <h2>How to play</h2>
    <p>2 to 8 players on a board with 4, 6 or 8 places, every player for themselves. Each player has 4 marbles that start in their home spots. Move all four around the board clockwise and into your 4 finish spots to win.</p>
    <h3>Turns and cards</h3>
    <p>Everyone rolls; the highest roll goes first and the player before them deals. Each round everyone gets 4 cards, and players take turns playing one card at a time, clockwise, until all cards are used. If you can make a move, you must, even if it hurts you. If none of your cards can move, you are skipped. When the deck runs low, all cards are shuffled back in.</p>
    <table>
      <tr><th>Ace</th><td>Get a marble out, or move 1</td></tr>
      <tr><th>2</th><td>Get a marble out or move 2, then draw a card and play it right away</td></tr>
      <tr><th>3, 5, 6, 8, 9, 10</th><td>Move that many spaces</td></tr>
      <tr><th>4</th><td>Move 4 spaces backward</td></tr>
      <tr><th>7</th><td>Move 7, or split the 7 between two or more marbles (each marble moves once, and the marble in the middle can't use it)</td></tr>
      <tr><th>Jack</th><td>Move 11, swap any two marbles on the board, or roll the die</td></tr>
      <tr><th>Queen</th><td>Move 10 (Queen of clubs: 12), or roll the die</td></tr>
      <tr><th>King</th><td>Get a marble out, or roll the die</td></tr>
      <tr><th>Joker</th><td>Replace an opponent's marble on the board with one from your home, or roll the die</td></tr>
    </table>
    <p>Rolling the die moves one of your marbles that many spaces. A 1 or a 6 can bring a marble out instead. After a 6 you roll again.</p>
    <h3>Moving</h3>
    <ul>
      <li>New marbles come out onto your colored exit spot. You can't bring another out while one of yours is sitting there.</li>
      <li>You can't hop or land on your own marbles. You can hop other players' marbles, and landing exactly on one sends it home.</li>
      <li>The middle hole is reached with an exact count from one of the inner corners. From the middle you need to move exactly 1 to any inner corner (or be swapped out). A move that reaches a corner with 2 to spare passes through the middle and lands on any inner corner, even the one it started from. A 4 can go backward into or through the middle the same way.</li>
      <li>Getting into your finish needs an exact count. Finish spots are safe, but your own marbles there still block. A 4 can't back into your finish, but you can back up past it and come forward again.</li>
      <li>A marble on its own exit spot is <b>not</b> safe: it can be killed, and bringing a marble out onto an opponent sitting there kills it.</li>
      <li>Marbles already in your finish can move further in by any count that fits without hopping your own marbles. With 3 empty spots ahead you can move 1, 2 or 3, but not 4.</li>
      <li>When a move could either go into your finish or keep going around, you choose.</li>
      <li>The Jack and Joker only work on marbles on the main board or in the middle, not on marbles at home or in a finish.</li>
      <li>A split 7 must use all 7 spaces.</li>
      <li>With a 2 you move first, then draw the extra card. If that card has no valid move, it is discarded.</li>
      <li>A skipped player keeps their cards and can play later in the round if a move opens up. When nobody can move, the round ends.</li>
      <li>The same player keeps dealing until the cards are reshuffled. Then the deal moves one seat clockwise. The player after the dealer starts each round.</li>
      <li>The first player to get all four marbles home wins. With 3 or more players, everyone else can agree to keep playing for 2nd place, 3rd place and so on.</li>
    </ul>
    <h3>Computer players</h3>
    <p>Whoever starts the game can add computer players to fill seats, or to play alone. They follow the same rules as everyone else.</p>
    <table>
      <tr><th>Beginner</th><td>Mostly plays at random, with the odd good move</td></tr>
      <tr><th>Intermediate</th><td>Finishes, kills and stays out of danger, but doesn't think ahead</td></tr>
      <tr><th>Expert</th><td>Thinks ahead and plays the odds. It only sees its own cards.</td></tr>
      <tr><th>Cheater</th><td>Sees everyone's cards, the deck, every roll to come and the next shuffle</td></tr>
    </table>
    <p>If no person is still playing, the game ends.</p>`;
  $('rulesBtn').addEventListener('click', () => $('rules').showModal());
  // clicking the dark area outside a popup closes it
  for (const id of ['rules', 'toast']) {
    $(id).addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close();
    });
  }

  // ---------------- staying connected ----------------
  // Phones pause a page that is in the background or asleep, and the connection to the host can
  // die without either side noticing. So: players ping the host; the host marks anyone it hasn't
  // heard from as away; and when a page comes back to the front it checks in at once, rebuilds its
  // connection if the host doesn't answer, and as a last resort quietly reloads (which rejoins).
  const PING_MS = 8000, HOST_AWAY_MS = 75000, CLIENT_STALE_MS = 20000;
  setInterval(() => {
    if (app.mode === 'client' && app.conn && app.conn.open) send(app.conn, { t: 'ping', token: myToken, anim: settings.anim });
    if (app.mode === 'client' && document.visibilityState === 'visible' && app.conn && app.lastPong && Date.now() - app.lastPong > CLIENT_STALE_MS) rebuildClient();
    if (app.mode === 'host' && app.lastSeen) {
      let changed = false;
      for (const [t, c] of app.conns) {
        const seen = app.lastSeen.get(t) || 0;
        if (Date.now() - seen > HOST_AWAY_MS) { app.conns.delete(t); try { c.close(); } catch { /* ignore */ } changed = true; }
      }
      if (changed) refreshHost();
    }
  }, PING_MS);
  function rebuildClient() {
    const code = app.code;
    if (app.mode !== 'client' || !code) return;
    const now = Date.now();
    app.rebuilds = (app.rebuilds || []).filter((t) => now - t < 60000).concat([now]);
    if (app.rebuilds.length > 3) { location.reload(); return; } // the page reconnects by itself on load
    app.lastPong = now; // give the new connection time before judging it
    const old = app.peer;
    app.peer = null;
    app.conn = null;
    try { old && old.destroy(); } catch { /* ignore */ }
    clientConnect(code, true);
  }
  function onBackToFront() {
    if (document.visibilityState !== 'visible') return;
    refreshFestive();
    if (app.mode === 'client') {
      if (!app.conn || !app.conn.open) return rebuildClient();
      const asked = Date.now();
      send(app.conn, { t: 'ping', token: myToken, sync: true });
      setTimeout(() => { if (app.mode === 'client' && (app.lastPong || 0) < asked) rebuildClient(); }, 4000);
    } else if (app.mode === 'host' && app.code) {
      if (!app.peer || app.peer.destroyed) startPeerHost(app.code, 0, true);
      else if (app.peer.disconnected) { try { app.peer.reconnect(); } catch { /* ignore */ } }
    }
    updateWakeLock();
  }
  document.addEventListener('visibilitychange', onBackToFront);
  window.addEventListener('pageshow', (e) => { if (e.persisted) onBackToFront(); });
  window.addEventListener('online', onBackToFront);

  // Keep the screen on during a game, but let it sleep after 5 minutes without a touch.
  const WAKE_IDLE_MS = 5 * 60e3;
  let wakeLock = null, wakeAsking = false, lastTouch = Date.now();
  function updateWakeLock() {
    if (!('wakeLock' in navigator)) return;
    const want = document.visibilityState === 'visible' && !$('game').hidden && app.state && app.state.phase === 'play' && Date.now() - lastTouch < WAKE_IDLE_MS;
    if (want && !wakeLock && !wakeAsking) {
      wakeAsking = true;
      navigator.wakeLock.request('screen').then((l) => {
        wakeLock = l;
        l.addEventListener('release', () => { if (wakeLock === l) wakeLock = null; });
      }).catch(() => {}).finally(() => { wakeAsking = false; });
    } else if (!want && wakeLock) {
      const l = wakeLock;
      wakeLock = null;
      l.release().catch(() => {});
    }
  }
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { lastTouch = Date.now(); updateWakeLock(); }, { passive: true });
  setInterval(updateWakeLock, 30000);

  // ---------------- boot ----------------
  show('start');
  // A cousin who reloads mid-game rejoins automatically.
  // An invite to a different room wins over that.
  if (lastClient && lastClient.code && store.get('marbles.name') && (!hashCode() || hashCode() === lastClient.code)) {
    clientConnect(lastClient.code, false);
  } else useInvite();
}

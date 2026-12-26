/* Marbles: festive themes. Christmas is on all December, by this device's date, unless the player
 * turned festive themes off on the main menu. All the art is drawn here as SVG, no image files.
 * Loaded in <head> so the page never flashes its everyday look first. */
{
  const STORE = 'marbles.festive';
  const wanted = () => { try { return localStorage.getItem(STORE) !== 'false'; } catch { return true; } };
  const current = () => (wanted() && new Date().getMonth() === 11 ? 'christmas' : null);

  // ---------------- drawing helpers ----------------
  const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const f1 = (v) => v.toFixed(1);
  const at = (art, x, y, scale = 1, rot = 0, opacity = 1) => `<g transform="translate(${f1(x)} ${f1(y)}) rotate(${rot}) scale(${scale})"${opacity < 1 ? ` opacity="${opacity}"` : ''}>${art}</g>`;
  // a fixed sequence, so the scene looks the same every time it is drawn
  function random(seed) {
    let s = seed;
    return (a, b) => { s = (s * 1664525 + 1013904223) >>> 0; return a + (s / 2 ** 32) * (b - a); };
  }
  const svgUrl = (w, h, art) => 'url("data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${art}</svg>`).replace(/'/g, '%27') + '")';

  // ---------------- motifs, each about 100 units across around 0,0 ----------------
  const flake = (color, w) => `<g stroke="${color}" stroke-width="${w}" stroke-linecap="round" fill="none">${rep(6, (i) => `<path transform="rotate(${i * 60})" d="M0 0V-48M0 -18L-10 -28M0 -18L10 -28M0 -32L-9 -41M0 -32L9 -41M0 -10L-6 -10.4"/>`)}<circle r="9"/></g>`;
  const holly = [-38, 218].map((a) => `<g transform="rotate(${a})"><path d="M2 0Q8 -10 14 -9Q18 -16 26 -10Q32 -17 38 -9Q46 -10 54 0Q46 10 38 9Q32 17 26 10Q18 16 14 9Q8 10 2 0Z" fill="#1f7a3d" stroke="#0d4a22" stroke-width="1.5"/><path d="M4 0H48" stroke="#8fd19a" stroke-width="1.5"/></g>`).join('')
    + [[-8, 4], [8, 4], [0, -8]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="8.5" fill="#d3202b" stroke="#7d0b12"/><circle cx="${x - 3}" cy="${y - 3}" r="2.4" fill="#fff" opacity=".8"/>`).join('');
  const pine = (light, dark) => '<rect x="-5" y="38" width="10" height="14" fill="#3b2414"/>' + [[-6, 44, 40], [-30, 36, 16], [-52, 26, -6]].map(([top, w, base]) => {
    const mid = (top + base) / 2;
    return `<path d="M0 ${top}L${w} ${base}Q${w / 2} ${base + 8} 0 ${base + 3}Q${-w / 2} ${base + 8} ${-w} ${base}Z" fill="${light}"/><path d="M0 ${top}L${w} ${base}Q${w / 2} ${base + 8} 0 ${base + 3}Z" fill="${dark}"/>`
      + `<path d="M0 ${top}L${w * .5} ${mid}Q${w * .3} ${mid - 1} ${w * .22} ${mid + 5}Q0 ${mid - 5} ${-w * .2} ${mid + 6}Q${-w * .3} ${mid - 1} ${-w * .5} ${mid}Z" fill="#eef6ff"/>`;
  }).join('');
  const bow = '<g fill="#c81f2c" stroke="#7d0b12" stroke-width="2"><path d="M0 0C-20 -34 -58 -28 -50 0C-58 28 -20 22 0 0Z"/><path d="M0 0C20 -34 58 -28 50 0C58 28 20 22 0 0Z"/><path d="M-4 4L-26 48L-12 44L-4 52L4 8Z"/><path d="M4 4L26 48L12 44L4 52L-4 8Z"/><circle r="11"/></g>';
  const wreath = '<circle r="105" fill="none" stroke="#174f2b" stroke-width="30"/>'
    + rep(34, (i) => `<g transform="rotate(${f1(360 / 34 * i)}) translate(105 0)"><path d="M-17 ${i % 2 ? 5 : -5}Q0 ${i % 2 ? -9 : 9} 18 ${i % 2 ? 7 : -7}" stroke="${['#2f8a4b', '#1e6b37', '#49a362'][i % 3]}" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M-13 9L-4 -6M4 10L12 -5" stroke="${i % 2 ? '#2f8a4b' : '#4fae6a'}" stroke-width="3.4" stroke-linecap="round"/></g>`)
    + rep(6, (i) => `<g transform="rotate(${30 + 60 * i}) translate(105 0) rotate(90) scale(.42)">${holly}</g>`)
    + at(bow, 0, 104, .62) + at(flake('#fdf6e6', 3.4), 0, 0, 1.32, 0, .85);

  // ---------------- the background: a snowy night, W x H pixels ----------------
  function scene(W, H) {
    const R = random(4242);
    const hill = (y, a, color, phase) => {
      let d = `M0 ${H}V${f1(y)}`;
      for (let i = 0; i <= 40; i++) d += `L${f1(W * i / 40)} ${f1(y - a * Math.sin(i / 40 * Math.PI * 2 + phase) - a * .35 * Math.sin(i / 40 * Math.PI * 5 + phase * 2))}`;
      return `<path d="${d}V${H}Z" fill="${color}"/>`;
    };
    const near = Math.min(1, W / 900) * .5 + .5; // smaller trees on phones
    let s = `<defs><linearGradient id="sky" x2="0" y2="1"><stop offset="0" stop-color="#0a1836"/><stop offset=".5" stop-color="#17396b"/><stop offset="1" stop-color="#4b7ba8"/></linearGradient><radialGradient id="glow"><stop offset="0" stop-color="#fff6c8"/><stop offset=".3" stop-color="#ffd36b" stop-opacity=".6"/><stop offset="1" stop-color="#ffb42e" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#sky)"/>`;
    s += rep(90, () => `<circle cx="${f1(R(0, W))}" cy="${f1(R(0, H * .6))}" r="${R(.5, 1.7).toFixed(2)}" fill="#fff" opacity="${R(.25, .9).toFixed(2)}"/>`);
    s += hill(H * .76, H * .03, '#7fa3c9', 1) + rep(Math.ceil(W / 40) + 1, (i) => at(pine('#1c4a4a', '#153a3d'), i * 40 + R(-8, 8), H * .76 - 10 + R(-14, 14), R(.7, 1.05).toFixed(2)));
    s += hill(H * .84, H * .025, '#b9d2ea', 3) + rep(Math.ceil(W / 92) + 1, (i) => at(pine('#1f6b45', '#155233'), i * 92 + R(-20, 20), H * .83 + R(-14, 10), (R(1.2, 1.8) * near).toFixed(2)));
    s += hill(H * .93, H * .02, '#eaf4ff', 5);
    // falling snow
    s += rep(Math.min(400, Math.round(W * H / 5200)), () => `<circle cx="${Math.round(R(0, W))}" cy="${Math.round(R(0, H))}" r="${f1(R(1, 3.4))}" fill="#fff" opacity="${R(.35, .95).toFixed(2)}"/>`);
    s += rep(Math.round(W / 75), () => at(flake('#fff', 4), R(0, W), R(0, H * .75), R(.12, .3).toFixed(2), Math.round(R(0, 60)), .6));
    // a string of lights along the top
    const n = Math.max(3, Math.round(W / 210)), w = W / n;
    s += rep(n, (i) => `<path d="M${f1(w * i)} -6q${f1(w / 2)} 26 ${f1(w)} 0" stroke="#0c2a1a" stroke-width="2" fill="none"/>` + rep(6, (j) => {
      const t = (j + .5) / 6, x = f1(w * (i + t)), y = f1(-2 + 52 * t * (1 - t));
      return `<circle cx="${x}" cy="${y}" r="13" fill="url(#glow)"/><circle cx="${x}" cy="${y}" r="3.6" fill="${['#fff3c0', '#ff6a5a', '#fff3c0', '#6fe08a'][(i * 6 + j) % 4]}"/>`;
    }));
    return s;
  }

  // ---------------- the back of the cards ----------------
  function cardBack() {
    const R = random(77);
    const mark = (c, x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
    const star = rep(10, (i) => { const a = (i * 36 - 90) * Math.PI / 180, r = i % 2 ? 5 : 12; return f1(125 + r * Math.cos(a)) + ',' + f1(112 + r * Math.sin(a)) + ' '; });
    return '<defs><clipPath id="c"><rect x="11" y="11" width="228" height="328" rx="18"/></clipPath></defs><rect width="250" height="350" rx="26" fill="#fffaf0"/><rect x="11" y="11" width="228" height="328" rx="18" fill="#b3182a"/>'
      + `<g clip-path="url(#c)" opacity=".9">${rep(9, (i) => `<path d="M${-120 + i * 60} 360L${230 + i * 60} -10" stroke="#8f0f1f" stroke-width="22"/>`)}</g>`
      + '<circle cx="125" cy="175" r="78" fill="#0f5a2c" stroke="#ffe9b8" stroke-width="4"/>'
      + rep(30, () => { const a = R(0, 6.283), r = R(0, 70); return `<circle cx="${f1(125 + r * Math.cos(a))}" cy="${f1(175 + r * Math.sin(a))}" r="${f1(R(1, 2.6))}" fill="#fff" opacity=".7"/>`; })
      + at(pine('#3aa35f', '#2a8a4d'), 125, 176, 1.18) + `<polygon points="${star}" fill="#ffd84d"/>`
      + [['#ff5a4a', 108, 196], ['#ffd84d', 140, 190], ['#ffd84d', 118, 168], ['#ff5a4a', 136, 214], ['#ff5a4a', 128, 146], ['#ffd84d', 102, 218]].map(([c, x, y]) => mark(c, x, y, 5.4)).join('')
      + at(flake('#fff', 5), 125, 60, .5) + at(flake('#fff', 5), 125, 290, .5)
      + [[48, 48, 0], [202, 48, 0], [48, 302, 180], [202, 302, 180]].map(([x, y, r]) => at(holly, x, y, .5, r)).join('')
      + '<rect x="20" y="20" width="210" height="310" rx="12" fill="none" stroke="#ffe9b8" stroke-width="3.5"/>';
  }

  // ---------------- the board ----------------
  // Free space differs per board: how big the wreath can be, and where the holly sprigs go.
  const around = (n, r, scale) => Array.from({ length: n }, (_, k) => { const a = (90 + 360 / n * k) * Math.PI / 180; return [r * Math.cos(a), r * Math.sin(a), scale]; });
  const BOARD = {
    4: { wreath: .7, holly: [[175, 268], [268, 175]].flatMap(([x, y]) => [[x, y, .72], [-x, y, .72], [x, -y, .72], [-x, -y, .72]]) },
    6: { wreath: 1, holly: around(6, 391, .72) },
    8: { wreath: 1.4, holly: [] },
  };
  // pts: the outline's corners; track: the marble path; lanes: [from, to] for each row of home or finish
  // spots. Goes under the holes and replaces the plain wooden outline.
  function board(size, pts, track, lanes) {
    const outline = pts.map((p) => p.map(f1).join(',')).join(' ');
    const line = (ps) => 'M' + ps.map((p) => p.map(f1).join(' ')).join('L');
    const spec = BOARD[size];
    // snow lying on the edges that face up; the square board has names right above it, so less there
    const out = size === 4 ? 5 : 9;
    const snow = pts.map((p, i) => [p, pts[(i + 1) % pts.length]]).filter(([a, b]) => b[0] - a[0] > 1 && (a[1] + b[1]) / 2 < 0).map(([a, b]) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      const q = (along, up) => f1(a[0] + ux * along + uy * up) + ' ' + f1(a[1] + uy * along - ux * up);
      const n = Math.round(L / 40), step = L / n;
      let d = `M${q(0, -2)}Q${q(-4, out)} ${q(14, out)}L${q(L - 14, out)}Q${q(L + 4, out)} ${q(L, -2)}`;
      for (let i = n; i > 0; i--) d += `Q${q((i - .5) * step, -[16, 10, 19, 12][i % 4] * 1.5)} ${q((i - 1) * step, -2)}`;
      return `<path d="${d}Z"/>`;
    }).join('');
    return `<defs><linearGradient id="xwood" x2="1" y2="1"><stop offset="0" stop-color="#a55c33"/><stop offset=".5" stop-color="#86401f"/><stop offset="1" stop-color="#5f2810"/></linearGradient></defs>
      <polygon points="${outline}" transform="translate(0 9)" fill="#000" stroke="#000" stroke-width="16" stroke-linejoin="round" opacity=".3"/>
      <polygon points="${outline}" fill="url(#xwood)" stroke="#0f5a2c" stroke-width="13" stroke-linejoin="round"/>
      <polygon points="${outline}" fill="url(#grain)"/>
      <polygon points="${outline}" fill="none" stroke="#f3e7cf" stroke-width="2.6" transform="scale(.974)"/>
      <g fill="none" stroke="#fff0dc" stroke-opacity=".15"><path d="${line(track)}Z" stroke-width="37" stroke-linejoin="round"/><path d="${lanes.map(line).join('')}" stroke-width="39" stroke-linecap="round"/></g>
      ${at(wreath, 0, 0, spec.wreath)}${spec.holly.map(([x, y, s]) => at(holly, x, y, s)).join('')}
      <g fill="#f6fbff" stroke="#c7dcf0" stroke-width="2">${snow}</g>`;
  }

  // ---------------- switching it on and off ----------------
  const root = document.documentElement;
  let drawnW = 0, drawnH = 0;
  function paintScene() {
    const el = document.getElementById('scene');
    if (!el || !root.classList.contains('christmas')) return;
    const W = Math.round(el.clientWidth), H = Math.round(el.clientHeight);
    if (!W || !H || (W === drawnW && H === drawnH)) return;
    drawnW = W; drawnH = H;
    el.style.backgroundImage = svgUrl(W, H, scene(W, H));
  }
  // true when the look changed
  function apply() {
    const on = current() === 'christmas';
    const changed = root.classList.toggle('christmas', on) !== api.on;
    api.on = on;
    if (on && !root.style.getPropertyValue('--card-back')) root.style.setProperty('--card-back', svgUrl(250, 350, cardBack()));
    paintScene();
    return changed;
  }
  const api = window.MarblesFestive = {
    on: false, // a festive theme is showing now
    wanted, apply, board,
    setWanted(v) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* ignore */ } return apply(); },
  };
  apply();
  document.addEventListener('DOMContentLoaded', paintScene);
  window.addEventListener('resize', paintScene);
}

/* Forklift Stack: a kids' STEM mini-game demo.
   Plain HTML5 canvas, no libraries. Logical stage 1024x640 (landscape tablet/kiosk), letterboxed to any screen.
   URL options: ?level=1|2|3|free  ?kiosk=1  ?idle=<seconds>  ?debug=1  ?speed=<multiplier> */
(() => {
  'use strict';

  // ---------- config ----------
  const W = 1024, H = 640, FLOOR = 560, TRAVEL = 16;
  const params = new URLSearchParams(location.search);
  const KIOSK = params.get('kiosk') === '1';
  const DEBUG = params.get('debug') === '1';
  const SPEED = Math.max(0.25, Math.min(8, parseFloat(params.get('speed')) || 1));
  const IDLE_MS = (parseInt(params.get('idle'), 10) || (KIOSK ? 45 : 120)) * 1000;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  const PALETTE = {
    red:   { fill: '#ef476f', dark: '#a92a4b', shape: 'circle' },
    blue:  { fill: '#3a86ff', dark: '#1f56b8', shape: 'square' },
    green: { fill: '#20c997', dark: '#11875f', shape: 'triangle' },
    wood:  { fill: '#e0a96d', dark: '#9c6a35', shape: null },
  };
  const CODE = { r: 'red', b: 'blue', g: 'green', x: 'wood' };
  const SIZES = {
    S: { w: 64, h: 50, weight: 1 },
    M: { w: 82, h: 66, weight: 2 },
    L: { w: 100, h: 84, weight: 3 },
  };
  const PALLET = 10;
  const crateH = (c) => SIZES[c.size].h + PALLET;

  const PICK_X = 110, PARK_X = 345;
  const BAY_XS = [590, 750, 910], BAY_HALF = 74;
  const BAY_COLORS = ['red', 'blue', 'green'];
  const SHIP_T = 1.3;

  const LEVELS = [
    { id: 1, name: 'Colors',      colorRule: true,  sizeRule: false, maxStack: 3, crates: 'rM bM gM bM rM gM' },
    { id: 2, name: 'Big & small', colorRule: false, sizeRule: true,  maxStack: 3, crates: 'xL xM xS xL xS xM' },
    { id: 3, name: 'Both',        colorRule: true,  sizeRule: true,  maxStack: 3, crates: 'rL bM gL rM bS gM rS gS bS' },
  ];
  const FREE = { id: 0, name: 'Free play', colorRule: false, sizeRule: true, maxStack: 4, free: true };

  // ---------- sound (WebAudio, no files) ----------
  const Sound = (() => {
    let ac = null;
    let on = true;
    try { on = localStorage.getItem('fs_sound') !== 'off'; } catch (e) { /* private mode */ }
    function ensure() {
      if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; } }
      if (ac && ac.state === 'suspended') ac.resume();
    }
    function tone(freq, dur, type, vol, when, slideTo) {
      if (!on || !ac) return;
      const t = ac.currentTime + (when || 0);
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ac.destination);
      o.start(t); o.stop(t + dur + 0.03);
    }
    return {
      ensure,
      get on() { return on; },
      set on(v) { on = !!v; try { localStorage.setItem('fs_sound', on ? 'on' : 'off'); } catch (e) { /* ignore */ } },
      tap()  { tone(660, 0.06, 'triangle', 0.09); },
      beep() { tone(1180, 0.08, 'square', 0.03); },
      lift() { tone(200, 0.22, 'sawtooth', 0.035, 0, 320); },
      drop() { tone(150, 0.12, 'triangle', 0.12, 0, 90); },
      good() { tone(784, 0.12, 'triangle', 0.13); tone(1047, 0.2, 'triangle', 0.13, 0.1); },
      oops() { tone(330, 0.18, 'sine', 0.13, 0, 247); tone(262, 0.24, 'sine', 0.11, 0.17, 196); },
      win()  { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.11)); },
      ship() { tone(330, 0.5, 'triangle', 0.09, 0, 880); },
    };
  })();

  // ---------- state ----------
  const state = {
    screen: 'title', level: null, queue: [], slots: [], fork: null,
    mistakes: 0, shipped: 0, total: 0, done: null, t: 0, hintIdle: 0, flashBay: null,
  };
  let particles = [], bubbles = [], buttons = [];
  let lastInput = performance.now();
  let holdStart = 0;
  let progress = loadProgress();
  let crateSeq = 1000;
  const title = { x: 200, dir: 1, crate: { id: -1, color: 'blue', size: 'M' }, lift: TRAVEL };

  function loadProgress() {
    if (KIOSK) return { stars: {} };
    try { return JSON.parse(localStorage.getItem('fs_progress')) || { stars: {} }; } catch (e) { return { stars: {} }; }
  }
  function saveProgress() {
    if (KIOSK) return;
    try { localStorage.setItem('fs_progress', JSON.stringify(progress)); } catch (e) { /* ignore */ }
  }

  const pickupSlot = () => state.slots[0];
  const parkSlot = () => state.slots[1];
  const bays = () => state.slots.slice(2);
  const stackTop = (slot) => slot.stack.reduce((s, c) => s + crateH(c), 0);
  const topCrate = (slot) => slot.stack[slot.stack.length - 1];

  function parseCrates(str) {
    return str.split(' ').map((s) => ({ id: crateSeq++, color: CODE[s[0]], size: s[1] }));
  }
  function randomCrate() {
    const colors = ['red', 'blue', 'green'], sizes = ['S', 'M', 'L'];
    return { id: crateSeq++, color: colors[Math.random() * 3 | 0], size: sizes[Math.random() * 3 | 0] };
  }

  function startLevel(lv) {
    state.level = lv;
    state.queue = lv.free ? [randomCrate(), randomCrate()] : parseCrates(lv.crates);
    state.total = lv.free ? 0 : state.queue.length;
    state.slots = [
      { kind: 'pickup', x: PICK_X, stack: [], max: 1, arrive: null },
      { kind: 'park', x: PARK_X, stack: [], max: 2 },
    ].concat(BAY_XS.map((x, i) => ({
      kind: 'bay', x, index: i, stack: [], max: lv.maxStack,
      color: lv.colorRule ? BAY_COLORS[i] : null, shipping: 0,
    })));
    state.fork = { x: 470, lift: TRAVEL, facing: 1, carry: null, tasks: [], wobble: 0, moving: false, beepT: 0, wheel: 0 };
    state.mistakes = 0; state.shipped = 0; state.done = null; state.hintIdle = 0; state.flashBay = null; state.pending = null;
    particles = []; bubbles = [];
    state.screen = 'play';
    track('level_start', { level: lv.id });
  }

  function goTitle() {
    state.screen = 'title';
    state.done = null;
    particles = []; bubbles = [];
    if (KIOSK) progress = { stars: {} };
    document.getElementById('staff').hidden = true;
  }

  // Analytics hook for the host page (no personal data).
  function track(name, data) {
    const ev = { source: 'forklift-stack', name, data: data || {} };
    if (window.dataLayer) window.dataLayer.push({ event: 'forklift_stack_' + name, ...ev.data });
    if (window.parent !== window) window.parent.postMessage(ev, '*');
  }

  // ---------- rules ----------
  function ruleCheck(slot, c) {
    if (slot.stack.length >= slot.max) return 'full';
    if (slot.kind !== 'bay') return null;
    const lv = state.level;
    if (lv.colorRule && slot.color !== c.color) return 'color';
    const top = topCrate(slot);
    if (lv.sizeRule && top && SIZES[c.size].weight > SIZES[top.size].weight) return 'heavy';
    return null;
  }

  function canPickFrom(slot) {
    if (!slot.stack.length) return false;
    if (slot.kind === 'pickup' && slot.arrive !== null) return false;
    if (slot.kind === 'bay' && slot.shipping > 0) return false;
    return true;
  }

  // ---------- forklift actions ----------
  function goPick(slot) {
    const f = state.fork;
    const lift = stackTop(slot) - crateH(topCrate(slot));
    f.tasks.push(
      { t: 'move', x: slot.x, lift },
      { t: 'do', fn: () => {
        f.carry = slot.stack.pop();
        Sound.lift();
      } },
      { t: 'move', x: slot.x, lift: Math.max(TRAVEL, lift + 6) },
      { t: 'move', x: slot.x, lift: TRAVEL },
    );
  }

  function goPlace(slot) {
    const f = state.fork;
    const lift = stackTop(slot);
    f.tasks.push(
      { t: 'move', x: slot.x, lift },
      { t: 'do', fn: () => {
        const c = f.carry;
        const why = ruleCheck(slot, c);
        if (why) {
          state.mistakes++;
          Sound.oops();
          f.wobble = 0.8;
          bubbles.push({ slot, kind: why, crate: c, life: 2.6 });
          if (why === 'color') state.flashBay = { color: c.color, life: 2.6 };
          f.tasks.unshift({ t: 'wait', d: 0.8 });
          track('mistake', { level: state.level.id, reason: why });
          return;
        }
        slot.stack.push(c);
        f.carry = null;
        if (slot.kind === 'bay') {
          Sound.good();
          sparkle(slot.x, FLOOR - stackTop(slot));
          if (state.level.free && slot.stack.length >= slot.max) {
            slot.shipping = SHIP_T + 0.5;
            Sound.ship();
          }
        } else {
          Sound.drop();
          puff(slot.x, FLOOR);
        }
        checkDone();
      } },
      { t: 'move', x: slot.x, lift: Math.max(TRAVEL, lift + 4) },
      { t: 'move', x: slot.x, lift: TRAVEL },
    );
  }

  function checkDone() {
    if (state.level.free || state.done) return;
    const empty = state.queue.length === 0 && !pickupSlot().stack.length && !parkSlot().stack.length && !state.fork.carry;
    if (!empty) return;
    const stars = state.mistakes === 0 ? 3 : state.mistakes <= 2 ? 2 : 1;
    state.done = { stars, t: 0 };
    progress.stars[state.level.id] = Math.max(progress.stars[state.level.id] || 0, stars);
    saveProgress();
    setTimeout(() => Sound.win(), 250);
    confetti(140);
    track('level_complete', { level: state.level.id, stars, mistakes: state.mistakes });
  }

  // ---------- input ----------
  function slotAt(x, y) {
    if (y < 96) return null;
    if (x < 225) return pickupSlot();
    if (x >= 250 && x < 450) return parkSlot();
    for (const b of bays()) if (Math.abs(x - b.x) <= BAY_HALF + 6) return b;
    return null;
  }

  function onSlot(slot) {
    const f = state.fork;
    if (!slot || state.done) return;
    // Driving back to the aisle can be interrupted; any other busy tap is remembered for later.
    if (f.tasks.length === 1 && f.tasks[0].home) f.tasks = [];
    if (f.tasks.length) { state.pending = slot; return; }
    state.hintIdle = 0;
    if (!f.carry) {
      if (canPickFrom(slot)) { Sound.tap(); goPick(slot); return; }
      if (slot.kind === 'pickup' && slot.arrive !== null) { state.pending = slot; return; }
    } else if (slot.kind === 'bay' ? slot.shipping <= 0 : slot.stack.length < slot.max) {
      Sound.tap(); goPlace(slot); return;
    }
    state.hintIdle = 99; // show the helper hand right away
  }

  // ---------- particles & hints ----------
  function sparkle(x, y) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2, sp = 80 + Math.random() * 160;
      particles.push({ kind: 'star', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: 0.8, max: 0.8, c: '#ffd166', r: 5 + Math.random() * 4 });
    }
  }
  function puff(x, y) {
    for (let i = 0; i < 10; i++) {
      particles.push({ kind: 'dot', x: x + (Math.random() - 0.5) * 80, y, vx: (Math.random() - 0.5) * 80, vy: -30 - Math.random() * 40, life: 0.6, max: 0.6, c: 'rgba(120,120,120,0.45)', r: 6 + Math.random() * 6 });
    }
  }
  function confetti(n) {
    const cols = ['#ef476f', '#3a86ff', '#20c997', '#ffd166', '#ff9f1c', '#9b5de5'];
    for (let i = 0; i < n; i++) {
      particles.push({ kind: 'conf', x: Math.random() * W, y: -20 - Math.random() * 200, vx: (Math.random() - 0.5) * 120, vy: 120 + Math.random() * 160,
        life: 3.2, max: 3.2, c: cols[i % cols.length], r: 5 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10 });
    }
  }

  function hintTarget() {
    const f = state.fork, pk = pickupSlot(), park = parkSlot();
    if (!f.carry) {
      if (canPickFrom(pk)) return { x: pk.x, y: FLOOR - stackTop(pk) - 26 };
      if (canPickFrom(park)) return { x: park.x, y: FLOOR - stackTop(park) - 26 };
      return null;
    }
    for (const b of bays()) if (b.shipping <= 0 && !ruleCheck(b, f.carry)) return { x: b.x, y: FLOOR - stackTop(b) - 36 };
    if (park.stack.length < park.max) return { x: park.x, y: FLOOR - stackTop(park) - 36 };
    if (!pk.stack.length && pk.arrive === null) return { x: pk.x, y: FLOOR - 36 };
    return null;
  }

  // ---------- update ----------
  function update(dt, now) {
    state.t += dt;
    if (holdStart && now - holdStart > 1500) { holdStart = 0; openStaff(); }
    if (state.screen !== 'title' && now - lastInput > IDLE_MS) goTitle();

    if (state.screen === 'title') {
      title.x += title.dir * 150 * dt;
      if (title.x > 880) { title.dir = -1; } else if (title.x < 260) { title.dir = 1; }
      title.lift = TRAVEL + 30 + Math.sin(state.t * 1.4) * 26;
    }

    if (state.screen === 'play') {
      const f = state.fork, pk = pickupSlot();
      // next crate rolls in on the conveyor once the forklift has left the dock
      if (!pk.stack.length && state.queue.length && f.x > 260 && !(f.tasks.length && f.tasks[0].x === PICK_X)) {
        pk.stack.push(state.queue.shift());
        pk.arrive = -70;
        if (state.level.free) state.queue.push(randomCrate());
      }
      if (pk.arrive !== null) {
        pk.arrive += 420 * dt;
        if (pk.arrive >= PICK_X) pk.arrive = null;
      }

      if (!f.tasks.length && state.pending && !state.done && !(state.pending.kind === 'pickup' && state.pending.arrive !== null)) { const p = state.pending; state.pending = null; onSlot(p); }
      // forklift task runner
      f.wobble = Math.max(0, f.wobble - dt);
      f.moving = false;
      const task = f.tasks[0];
      if (task) {
        if (task.t === 'move') {
          const dx = task.x - f.x, step = 400 * dt, lstep = 320 * dt;
          if (Math.abs(dx) > 0.5) f.facing = dx > 0 ? 1 : -1;
          if (Math.abs(dx) > step) { f.x += Math.sign(dx) * step; f.moving = true; f.wheel += Math.sign(dx) * step / 18; } else f.x = task.x;
          const dl = task.lift - f.lift;
          if (Math.abs(dl) > lstep) f.lift += Math.sign(dl) * lstep; else f.lift = task.lift;
          if (f.x === task.x && f.lift === task.lift) f.tasks.shift();
        } else if (task.t === 'wait') {
          task.d -= dt;
          if (task.d <= 0) f.tasks.shift();
        } else if (task.t === 'do') {
          f.tasks.shift();
          task.fn();
        }
      }
      if (f.moving) { f.beepT += dt; if (f.beepT > 0.5) { f.beepT = 0; Sound.beep(); } } else f.beepT = 0.45;

      for (const b of bays()) {
        if (b.shipping > 0) {
          b.shipping -= dt;
          if (b.shipping <= 0) {
            state.shipped += b.stack.length;
            track('shipped', { total: state.shipped });
            b.stack = []; b.shipping = 0;
            confetti(30);
          }
        }
      }

      bubbles.forEach((b) => { b.life -= dt; });
      bubbles = bubbles.filter((b) => b.life > 0);
      if (state.flashBay) { state.flashBay.life -= dt; if (state.flashBay.life <= 0) state.flashBay = null; }
      if (!f.tasks.length && !state.done) state.hintIdle += dt;
      // after a short pause at a shelf, back out to the aisle so the stacks stay visible
      if (!f.tasks.length && !state.pending && f.x > 500) {
        f.idleAtBay = (f.idleAtBay || 0) + dt;
        if (f.idleAtBay > 0.9) { f.idleAtBay = 0; f.tasks.push({ t: 'move', x: 470, lift: TRAVEL, home: true }); }
      } else f.idleAtBay = 0;
      if (state.done) state.done.t += dt;
    }

    particles.forEach((p) => {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'star') p.vy += 300 * dt;
      if (p.kind === 'conf') { p.rot += p.vr * dt; p.vx *= 0.99; }
    });
    particles = particles.filter((p) => p.life > 0);
  }

  // ---------- drawing helpers ----------
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  let scale = 1, ox = 0, oy = 0, dpr = 1;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth, vh = window.innerHeight;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    canvas.style.width = vw + 'px'; canvas.style.height = vh + 'px';
    scale = Math.min(vw / W, vh / H);
    ox = (vw - W * scale) / 2; oy = (vh - H * scale) / 2;
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawShape(shape, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(x, y, r, 0, Math.PI * 2);
    else if (shape === 'square') ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
    else if (shape === 'triangle') { ctx.moveTo(x, y - r); ctx.lineTo(x + r * 1.05, y + r * 0.8); ctx.lineTo(x - r * 1.05, y + r * 0.8); ctx.closePath(); }
    ctx.fill();
  }

  function drawStar(x, y, r, filled) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fillStyle = filled ? '#ffd166' : 'rgba(255,255,255,0.25)';
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.strokeStyle = filled ? '#e09f00' : 'rgba(0,0,0,0.15)';
    ctx.stroke();
  }

  function drawCrate(c, cx, bottom, s) {
    s = s || 1;
    const z = SIZES[c.size], p = PALETTE[c.color];
    const w = z.w * s, h = z.h * s, ph = PALLET * s;
    ctx.fillStyle = '#7a5230';
    ctx.fillRect(cx - w / 2 - 3 * s, bottom - ph, w + 6 * s, ph);
    ctx.fillStyle = '#3d2614';
    ctx.fillRect(cx - w / 2 + 6 * s, bottom - ph + 3 * s, w * 0.26, ph - 3 * s);
    ctx.fillRect(cx + w / 2 - 6 * s - w * 0.26, bottom - ph + 3 * s, w * 0.26, ph - 3 * s);
    const top = bottom - ph - h;
    rr(cx - w / 2, top, w, h, 6 * s);
    ctx.fillStyle = p.fill; ctx.fill();
    ctx.lineWidth = 3 * s; ctx.strokeStyle = p.dark; ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2 + 4 * s, top + h / 3); ctx.lineTo(cx + w / 2 - 4 * s, top + h / 3);
    ctx.moveTo(cx - w / 2 + 4 * s, top + 2 * h / 3); ctx.lineTo(cx + w / 2 - 4 * s, top + 2 * h / 3);
    ctx.stroke();
    const lr = Math.min(w, h) * 0.27;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath(); ctx.arc(cx, top + h / 2, lr, 0, Math.PI * 2); ctx.fill();
    if (p.shape) {
      drawShape(p.shape, cx, top + h / 2, lr * 0.6, p.dark);
      for (let i = 0; i < z.weight; i++) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath(); ctx.arc(cx + w / 2 - 10 * s - i * 9 * s, top + h - 9 * s, 3 * s, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      // plain wooden crate: the label shows its weight as dots
      ctx.fillStyle = p.dark;
      const n = z.weight;
      for (let i = 0; i < n; i++) {
        ctx.beginPath(); ctx.arc(cx + (i - (n - 1) / 2) * lr * 0.55, top + h / 2, lr * 0.2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function drawForklift(fx, lift, facing, carry, opts) {
    opts = opts || {};
    const forkY = FLOOR - lift;
    const wob = opts.wobble ? Math.sin(state.t * 45) * 7 * Math.min(1, opts.wobble) : 0;
    if (carry) drawCrate(carry, fx + wob, forkY, 1);

    ctx.save();
    ctx.translate(fx, 0);
    ctx.scale(facing, 1);
    // forks (drawn over the pallet so they read as "inside" it)
    ctx.fillStyle = '#495057';
    ctx.fillRect(-54, forkY - 7, 112, 5);
    ctx.fillRect(-56, forkY - 52, 7, 50);
    // carriage + mast
    const mastTop = Math.min(FLOOR - 196, forkY - 92);
    ctx.fillStyle = '#5c677d';
    ctx.fillRect(-64, forkY - 64, 10, 62);
    ctx.fillStyle = '#343a40';
    ctx.fillRect(-78, mastTop, 9, FLOOR - 14 - mastTop);
    ctx.fillRect(-70, Math.min(FLOOR - 196, mastTop + 20), 6, FLOOR - 14 - Math.min(FLOOR - 196, mastTop + 20));
    // body
    rr(-210, FLOOR - 82, 136, 60, 12);
    ctx.fillStyle = '#ffb703'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#c98a00'; ctx.stroke();
    rr(-222, FLOOR - 94, 34, 72, 10);
    ctx.fillStyle = '#f29e00'; ctx.fill(); ctx.stroke();
    // cab frame
    ctx.fillStyle = '#343a40';
    ctx.fillRect(-182, FLOOR - 180, 6, 100);
    ctx.fillRect(-96, FLOOR - 180, 6, 100);
    rr(-192, FLOOR - 188, 108, 12, 5); ctx.fill();
    // beacon
    const flash = opts.moving && Math.sin(state.t * 18) > 0;
    ctx.fillStyle = flash ? '#ff9f1c' : '#c45c00';
    ctx.beginPath(); ctx.arc(-138, FLOOR - 194, 7, Math.PI, 0); ctx.fill();
    // seat
    ctx.fillStyle = '#2b2d42';
    rr(-178, FLOOR - 112, 28, 32, 6); ctx.fill();
    // robot driver
    ctx.fillStyle = '#8ecae6';
    rr(-158, FLOOR - 122, 34, 42, 8); ctx.fill();
    ctx.fillStyle = '#bde0fe';
    rr(-160, FLOOR - 158, 40, 34, 10); ctx.fill();
    ctx.strokeStyle = '#5c677d'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-140, FLOOR - 158); ctx.lineTo(-140, FLOOR - 170); ctx.stroke();
    ctx.fillStyle = '#ef476f'; ctx.beginPath(); ctx.arc(-140, FLOOR - 172, 4, 0, Math.PI * 2); ctx.fill();
    const blink = (Math.sin(state.t * 2.3) > 0.97) ? 1 : 5;
    ctx.fillStyle = '#073b4c';
    rr(-134, FLOOR - 146, 7, blink, 2); ctx.fill();
    rr(-124, FLOOR - 146, 7, blink, 2); ctx.fill();
    ctx.strokeStyle = '#073b4c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(-126, FLOOR - 136, 5, 0.2, Math.PI - 0.2); ctx.stroke();
    // steering wheel + arm
    ctx.strokeStyle = '#2b2d42'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-108, FLOOR - 84); ctx.lineTo(-100, FLOOR - 112); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-110, FLOOR - 118); ctx.lineTo(-92, FLOOR - 108); ctx.stroke();
    ctx.strokeStyle = '#8ecae6'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(-130, FLOOR - 112); ctx.lineTo(-103, FLOOR - 113); ctx.stroke();
    // headlight
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath(); ctx.arc(-80, FLOOR - 60, 6, 0, Math.PI * 2); ctx.fill();
    // wheels
    for (const wx of [-186, -104]) {
      ctx.fillStyle = '#212529';
      ctx.beginPath(); ctx.arc(wx, FLOOR - 18, 19, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#adb5bd';
      ctx.beginPath(); ctx.arc(wx, FLOOR - 18, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#495057'; ctx.lineWidth = 3;
      const a = (opts.wheel || 0) * facing;
      ctx.beginPath(); ctx.moveTo(wx, FLOOR - 18); ctx.lineTo(wx + Math.cos(a) * 14, FLOOR - 18 + Math.sin(a) * 14); ctx.stroke();
    }
    ctx.restore();
  }

  function drawWarehouse(showBays) {
    let g = ctx.createLinearGradient(0, 0, 0, FLOOR);
    g.addColorStop(0, '#bcd7ef'); g.addColorStop(1, '#e9f1f9');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, FLOOR);
    ctx.strokeStyle = 'rgba(30,60,100,0.07)'; ctx.lineWidth = 2;
    for (let x = 64; x < W; x += 128) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, FLOOR); ctx.stroke(); }
    // high windows (play screen only, to keep the title clean)
    for (const wx of (showBays ? [250, 352] : [])) {
      ctx.fillStyle = '#ffffff'; rr(wx, 110, 84, 64, 6); ctx.fill();
      ctx.fillStyle = '#9ad1f5'; rr(wx + 6, 116, 72, 52, 4); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(wx + 42, 116); ctx.lineTo(wx + 42, 168); ctx.stroke();
    }
    // floor
    g = ctx.createLinearGradient(0, FLOOR, 0, H);
    g.addColorStop(0, '#8d99ae'); g.addColorStop(1, '#6c7891');
    ctx.fillStyle = g; ctx.fillRect(0, FLOOR, W, H - FLOOR);
    ctx.fillStyle = '#ffd166'; ctx.fillRect(0, FLOOR + 30, W, 5);

    if (!showBays) return;
    const lv = state.level;
    // conveyor
    ctx.fillStyle = '#2b2d42'; ctx.fillRect(0, FLOOR - 2, 205, 16);
    const roll = (pickupSlot().arrive !== null) ? state.t * 12 : 0;
    for (let x = 10; x < 205; x += 22) {
      ctx.fillStyle = '#adb5bd'; ctx.beginPath(); ctx.arc(x, FLOOR + 6, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#495057'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, FLOOR + 6); ctx.lineTo(x + Math.cos(roll) * 5, FLOOR + 6 + Math.sin(roll) * 5); ctx.stroke();
    }
    // hazard stripes under the dock
    ctx.save(); ctx.beginPath(); ctx.rect(0, FLOOR + 14, 205, 16); ctx.clip();
    for (let x = -20; x < 220; x += 24) {
      ctx.fillStyle = '#ffd166'; ctx.beginPath();
      ctx.moveTo(x, FLOOR + 30); ctx.lineTo(x + 12, FLOOR + 14); ctx.lineTo(x + 24, FLOOR + 14); ctx.lineTo(x + 12, FLOOR + 30); ctx.fill();
    }
    ctx.restore();
    // parking spot painted on the floor
    ctx.setLineDash([12, 8]); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 4;
    ctx.strokeRect(PARK_X - 72, FLOOR + 2, 144, 26); ctx.setLineDash([]);
    ctx.fillStyle = '#ffd166'; ctx.font = 'bold 18px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('P', PARK_X, FLOOR + 16);

    // shelving bays
    for (const b of bays()) {
      const flash = state.flashBay && b.color === state.flashBay.color && Math.sin(state.t * 14) > 0;
      ctx.fillStyle = 'rgba(30,60,120,0.07)';
      ctx.fillRect(b.x - BAY_HALF, 158, BAY_HALF * 2, FLOOR - 158);
      ctx.fillStyle = '#f77f00';
      for (const y of [FLOOR - 128, FLOOR - 256, FLOOR - 384]) ctx.fillRect(b.x - BAY_HALF, y, BAY_HALF * 2, 7);
      ctx.fillStyle = '#2b59c3';
      ctx.fillRect(b.x - BAY_HALF - 9, 150, 9, FLOOR - 150);
      ctx.fillRect(b.x + BAY_HALF, 150, 9, FLOOR - 150);
      // sign
      const sc = b.color ? PALETTE[b.color].fill : '#6c757d';
      rr(b.x - 58, 104, 116, 46, 10);
      ctx.fillStyle = sc; ctx.fill();
      ctx.lineWidth = flash ? 7 : 3; ctx.strokeStyle = flash ? '#ffd166' : 'rgba(0,0,0,0.25)'; ctx.stroke();
      if (b.color) drawShape(PALETTE[b.color].shape, b.x - (lv.sizeRule ? 22 : 0), 127, 13, '#ffffff');
      if (lv.sizeRule) {
        // "small on big" icon
        const ix = b.color ? b.x + 22 : b.x;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ix - 14, 128, 28, 14);
        ctx.fillRect(ix - 8, 114, 16, 12);
      }
      // stack
      let y = FLOOR;
      const off = b.shipping > 0 && b.shipping < SHIP_T ? Math.pow(1 - b.shipping / SHIP_T, 2) * 640 : 0;
      if (b.shipping > 0 && b.shipping < SHIP_T && b.stack.length) {
        ctx.strokeStyle = '#343a40'; ctx.lineWidth = 3;
        const topY = FLOOR - stackTop(b) - off;
        ctx.beginPath(); ctx.moveTo(b.x, 0); ctx.lineTo(b.x, topY - 10); ctx.stroke();
        ctx.fillStyle = '#343a40'; ctx.fillRect(b.x - 30, topY - 12, 60, 6);
      }
      for (const c of b.stack) { drawCrate(c, b.x, y - off, 1); y -= crateH(c); }
    }

    // parked crates and the crate on the conveyor
    let py = FLOOR;
    for (const c of parkSlot().stack) { drawCrate(c, PARK_X, py, 1); py -= crateH(c); }
    const pk = pickupSlot();
    if (pk.stack.length) drawCrate(pk.stack[0], pk.arrive !== null ? pk.arrive : PICK_X, FLOOR, 1);
  }

  // ---------- UI buttons ----------
  function addButton(x, y, r, onTap, hold) { buttons.push({ x, y, r, onTap, hold }); }

  function roundButton(x, y, r, color, icon, onTap, hold) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.arc(x, y + 4, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.stroke();
    icon(x, y, r);
    addButton(x, y, r, onTap, hold);
  }

  const icons = {
    home(x, y, r) {
      const s = r * 0.5;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x + s * 0.7, y); ctx.lineTo(x + s * 0.7, y + s * 0.85);
      ctx.lineTo(x - s * 0.7, y + s * 0.85); ctx.lineTo(x - s * 0.7, y); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill();
    },
    restart(x, y, r) {
      const s = r * 0.45;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = r * 0.14; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y, s, -Math.PI * 0.3, Math.PI * 1.4); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath();
      const ax = x + Math.cos(-Math.PI * 0.3) * s, ay = y + Math.sin(-Math.PI * 0.3) * s;
      ctx.moveTo(ax + s * 0.45, ay - s * 0.1); ctx.lineTo(ax - s * 0.25, ay - s * 0.55); ctx.lineTo(ax - s * 0.15, ay + s * 0.35); ctx.closePath(); ctx.fill();
      ctx.lineCap = 'butt';
    },
    sound(x, y, r) {
      const s = r * 0.42;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(x - s, y - s * 0.4); ctx.lineTo(x - s * 0.45, y - s * 0.4); ctx.lineTo(x + s * 0.15, y - s);
      ctx.lineTo(x + s * 0.15, y + s); ctx.lineTo(x - s * 0.45, y + s * 0.4); ctx.lineTo(x - s, y + s * 0.4); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = r * 0.1; ctx.lineCap = 'round';
      if (Sound.on) {
        ctx.beginPath(); ctx.arc(x + s * 0.3, y, s * 0.55, -0.8, 0.8); ctx.stroke();
        ctx.beginPath(); ctx.arc(x + s * 0.3, y, s * 0.95, -0.8, 0.8); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.moveTo(x + s * 0.5, y - s * 0.4); ctx.lineTo(x + s * 1.2, y + s * 0.4);
        ctx.moveTo(x + s * 1.2, y - s * 0.4); ctx.lineTo(x + s * 0.5, y + s * 0.4); ctx.stroke();
      }
      ctx.lineCap = 'butt';
    },
    play(x, y, r) {
      const s = r * 0.42;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(x - s * 0.6, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x - s * 0.6, y + s); ctx.closePath(); ctx.fill();
    },
    gear(x, y, r) {
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 8; i++) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(i * Math.PI / 4);
        ctx.fillRect(-r * 0.12, -r * 0.62, r * 0.24, r * 0.3); ctx.restore();
      }
      ctx.beginPath(); ctx.arc(x, y, r * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#5c677d'; ctx.beginPath(); ctx.arc(x, y, r * 0.18, 0, Math.PI * 2); ctx.fill();
    },
  };

  function levelIcon(id, x, y, r) {
    if (id === 1) {
      drawShape('circle', x - r * 0.42, y, r * 0.2, '#fff');
      drawShape('square', x, y, r * 0.2, '#fff');
      drawShape('triangle', x + r * 0.42, y, r * 0.2, '#fff');
    } else if (id === 2 || id === 3) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x - r * 0.38, y + r * 0.02, r * 0.76, r * 0.34);
      ctx.fillRect(x - r * 0.22, y - r * 0.34, r * 0.44, r * 0.3);
      if (id === 3) {
        drawShape('circle', x, y - r * 0.19, r * 0.1, PALETTE.red.fill);
        drawShape('square', x, y + r * 0.19, r * 0.1, PALETTE.blue.fill);
      }
    } else {
      ctx.fillStyle = '#fff'; ctx.font = 'bold ' + Math.round(r * 0.9) + 'px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('∞', x, y + r * 0.04);
    }
  }

  // ---------- screens ----------
  function renderTitle() {
    drawWarehouse(false);
    drawForklift(title.x, title.lift, title.dir, title.crate, { moving: true, wheel: title.x / 18 });

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 76px ' + FONT;
    ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillText('Forklift Stack', W / 2 + 4, 106);
    ctx.fillStyle = '#1b2433'; ctx.fillText('Forklift Stack', W / 2, 100);
    ctx.font = '700 22px ' + FONT; ctx.fillStyle = '#3d4a63';
    ctx.fillText('Pick it up  •  Sort by color  •  Heavy boxes go at the bottom', W / 2, 152);

    const items = [
      { id: 1, x: 272, color: '#ef476f', lv: LEVELS[0] },
      { id: 2, x: 432, color: '#f77f00', lv: LEVELS[1] },
      { id: 3, x: 592, color: '#3a86ff', lv: LEVELS[2] },
      { id: 0, x: 752, color: '#20c997', lv: FREE },
    ];
    for (const it of items) {
      const y = 262;
      roundButton(it.x, y, 58, it.color, (x, yy, r) => levelIcon(it.id, x, yy, r), () => startLevel(it.lv));
      ctx.fillStyle = '#1b2433'; ctx.font = '800 20px ' + FONT; ctx.textAlign = 'center';
      ctx.fillText(it.lv.name, it.x, y + 84);
      if (it.id) {
        const st = progress.stars[it.id] || 0;
        for (let i = 0; i < 3; i++) drawStar(it.x - 26 + i * 26, y + 114, 11, i < st);
      }
    }

    // staff settings: press and hold
    roundButton(W - 34, 34, 22, '#5c677d', icons.gear, null, true);
    if (holdStart) {
      const p = Math.min(1, (performance.now() - holdStart) / 1500);
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(W - 34, 34, 28, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
    }
    if (KIOSK) {
      ctx.font = '600 14px ' + FONT; ctx.fillStyle = '#5c677d'; ctx.textAlign = 'left';
      ctx.fillText('Kiosk mode', 16, 28);
    }
  }

  function renderPlay() {
    const f = state.fork;
    drawWarehouse(true);
    drawForklift(f.x, f.lift, f.facing, f.carry, { moving: f.moving, wobble: f.wobble, wheel: f.wheel });

    // particles behind HUD
    drawParticles();

    // bubbles
    for (const b of bubbles) drawBubble(b);

    // helper hand
    if (state.hintIdle > 6 && !state.done) {
      const tgt = hintTarget();
      if (tgt) {
        const bob = Math.sin(state.t * 7) * 10;
        ctx.font = '54px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillText('👇', tgt.x, tgt.y - 10 + bob);
      }
    }

    // HUD
    ctx.fillStyle = 'rgba(27,36,51,0.85)';
    rr(12, 10, W - 24, 64, 18); ctx.fill();
    roundButton(48, 42, 25, '#5c677d', icons.home, goTitle);
    roundButton(112, 42, 25, '#5c677d', icons.restart, () => startLevel(state.level));
    roundButton(W - 48, 42, 25, Sound.on ? '#5c677d' : '#adb5bd', icons.sound, () => { Sound.on = !Sound.on; });

    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff'; ctx.font = '800 22px ' + FONT;
    ctx.fillText(state.level.name, 158, 42);
    if (state.level.free) {
      drawCrate({ color: 'wood', size: 'S' }, 560, 60, 0.6);
      ctx.fillStyle = '#fff'; ctx.font = '900 30px ' + FONT; ctx.textAlign = 'left';
      ctx.fillText('× ' + state.shipped, 590, 44);
    } else {
      const placed = bays().reduce((s, b) => s + b.stack.length, 0);
      const n = state.total, gap = 34, x0 = W / 2 + 40 - ((n - 1) * gap) / 2;
      for (let i = 0; i < n; i++) {
        rr(x0 + i * gap - 12, 30, 24, 24, 5);
        ctx.fillStyle = i < placed ? '#ffd166' : 'rgba(255,255,255,0.18)'; ctx.fill();
      }
    }

    // "next" window above the conveyor
    if (state.queue.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; rr(18, 110, 190, 100, 14); ctx.fill();
      ctx.strokeStyle = '#2b59c3'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = '#2b59c3'; ctx.font = '800 15px ' + FONT; ctx.textAlign = 'center';
      ctx.fillText('NEXT', 113, 126);
      state.queue.slice(0, 2).forEach((c, i) => drawCrate(c, 70 + i * 86, 200, 0.62));
    }

    if (state.done) renderDone();
  }

  function drawBubble(b) {
    const s = b.slot;
    const x = Math.max(100, Math.min(W - 100, s.x));
    const y = Math.max(190, FLOOR - stackTop(s) - 150);
    const a = Math.min(1, b.life * 2);
    ctx.save(); ctx.globalAlpha = a;
    ctx.fillStyle = '#fff'; rr(x - 84, y - 50, 168, 96, 18); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - 12, y + 44); ctx.lineTo(x, y + 64); ctx.lineTo(x + 12, y + 44); ctx.fill();
    ctx.strokeStyle = '#ef476f'; ctx.lineWidth = 4; rr(x - 84, y - 50, 168, 96, 18); ctx.stroke();
    if (b.kind === 'color') {
      drawShape(PALETTE[b.crate.color].shape, x - 40, y - 2, 22, PALETTE[b.crate.color].fill);
      ctx.fillStyle = '#1b2433'; ctx.font = '900 34px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('→', x + 2, y - 2);
      rr(x + 24, y - 24, 44, 44, 8); ctx.fillStyle = PALETTE[b.crate.color].fill; ctx.fill();
      drawShape(PALETTE[b.crate.color].shape, x + 46, y - 2, 12, '#fff');
    } else if (b.kind === 'heavy') {
      // big box on a small box: crossed out. Small box on a big box: ticked.
      ctx.fillStyle = '#e0a96d';
      ctx.fillRect(x - 64, y + 8, 26, 22); ctx.fillRect(x - 74, y - 30, 46, 36);
      ctx.fillRect(x + 22, y - 2, 46, 32); ctx.fillRect(x + 32, y - 28, 26, 24);
      ctx.strokeStyle = '#ef476f'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - 78, y - 34); ctx.lineTo(x - 26, y + 32); ctx.moveTo(x - 26, y - 34); ctx.lineTo(x - 78, y + 32); ctx.stroke();
      ctx.strokeStyle = '#20c997';
      ctx.beginPath(); ctx.moveTo(x - 6, y + 4); ctx.lineTo(x + 2, y + 14); ctx.lineTo(x + 16, y - 12); ctx.stroke();
      ctx.lineCap = 'butt';
    } else {
      ctx.fillStyle = '#e0a96d';
      for (let i = 0; i < 3; i++) ctx.fillRect(x - 20, y + 16 - i * 22, 40, 18);
      ctx.strokeStyle = '#ef476f'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - 40, y - 40); ctx.lineTo(x + 40, y + 36); ctx.stroke();
      ctx.lineCap = 'butt';
    }
    ctx.restore();
  }

  function renderDone() {
    const d = state.done;
    const a = Math.min(1, d.t * 2.5);
    ctx.fillStyle = 'rgba(15,22,36,' + (0.55 * a) + ')'; ctx.fillRect(0, 0, W, H);
    if (d.t < 0.2) return;
    const cy = 300 - (1 - Math.min(1, (d.t - 0.2) * 4)) * 40;
    ctx.fillStyle = '#fff'; rr(W / 2 - 250, cy - 150, 500, 330, 28); ctx.fill();
    ctx.fillStyle = '#1b2433'; ctx.font = '900 44px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Great stacking!', W / 2, cy - 100);
    for (let i = 0; i < 3; i++) {
      const pop = Math.max(0, Math.min(1, (d.t - 0.4 - i * 0.25) * 5));
      drawStar(W / 2 - 100 + i * 100, cy - 10, 40 * (0.6 + 0.4 * pop), i < d.stars && pop > 0);
    }
    const idx = LEVELS.indexOf(state.level);
    roundButton(W / 2 - 110, cy + 110, 40, '#5c677d', icons.home, goTitle);
    roundButton(W / 2, cy + 110, 40, '#f77f00', icons.restart, () => startLevel(state.level));
    if (idx >= 0 && idx < LEVELS.length - 1) roundButton(W / 2 + 110, cy + 110, 40, '#20c997', icons.play, () => startLevel(LEVELS[idx + 1]));
    else roundButton(W / 2 + 110, cy + 110, 40, '#20c997', (x, y, r) => levelIcon(0, x, y, r), () => startLevel(FREE));
  }

  function drawParticles() {
    for (const p of particles) {
      const a = Math.max(0, p.life / p.max);
      ctx.save(); ctx.globalAlpha = Math.min(1, a * 1.5);
      if (p.kind === 'star') { drawStar(p.x, p.y, p.r, true); }
      else if (p.kind === 'dot') { ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); }
      else { ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); }
      ctx.restore();
    }
  }

  function render() {
    buttons = [];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1b2433'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (window.innerHeight > window.innerWidth * 1.15 && oy > 50) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#c9d4e5'; ctx.font = '600 16px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('\u21BB  Turn your phone sideways for a bigger view', window.innerWidth / 2, oy / 2);
    }
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    if (state.screen === 'title') { renderTitle(); drawParticles(); }
    else renderPlay();
    ctx.restore();
  }

  // ---------- staff panel ----------
  const staff = document.getElementById('staff');
  function openStaff() {
    document.getElementById('sSound').textContent = 'Sound: ' + (Sound.on ? 'on' : 'off');
    document.getElementById('sInfo').textContent =
      'Returns to the start screen after ' + Math.round(IDLE_MS / 1000) + ' s without a touch.' + (KIOSK ? ' Kiosk mode: stars reset each session.' : '');
    staff.hidden = false;
  }
  document.getElementById('sSound').addEventListener('click', () => { Sound.on = !Sound.on; openStaff(); });
  document.getElementById('sReset').addEventListener('click', () => { progress = { stars: {} }; saveProgress(); });
  document.getElementById('sClose').addEventListener('click', () => { staff.hidden = true; lastInput = performance.now(); });

  // ---------- events ----------
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Sound.ensure();
    lastInput = performance.now();
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - ox) / scale, y = (e.clientY - r.top - oy) / scale;
    for (let i = buttons.length - 1; i >= 0; i--) {
      const b = buttons[i];
      if (Math.hypot(x - b.x, y - b.y) <= b.r + 8) {
        if (b.hold) { holdStart = performance.now(); return; }
        if (b.onTap) { Sound.tap(); b.onTap(); }
        return;
      }
    }
    if (state.screen === 'play' && !state.done) onSlot(slotAt(x, y));
  });
  window.addEventListener('pointerup', () => { holdStart = 0; });
  window.addEventListener('pointercancel', () => { holdStart = 0; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));

  // ---------- loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000) * SPEED;
    last = now;
    update(dt, now);
    render();
    requestAnimationFrame(frame);
  }

  resize();
  const lvParam = params.get('level');
  if (lvParam === 'free') startLevel(FREE);
  else if (lvParam && LEVELS[parseInt(lvParam, 10) - 1]) startLevel(LEVELS[parseInt(lvParam, 10) - 1]);
  requestAnimationFrame(frame);

  if (DEBUG) {
    window.__fs = {
      state, LEVELS, FREE, startLevel, goTitle, ruleCheck, hintTarget,
      tap(kind, i) { const s = kind === 'pickup' ? pickupSlot() : kind === 'park' ? parkSlot() : bays()[i]; onSlot(s); },
      tapAt(x, y) { onSlot(slotAt(x, y)); },
      step(sec) { for (let t = 0; t < sec; t += 1 / 60) update(1 / 60, performance.now()); },
    };
  }
})();

// "Phishermen" takeover: a short full-page animation over the mailbox tab when a check warns.
// Purely presentational. It shows which checks warned and where the values came from (live model
// or illustrative), and nothing else. Rendered in a closed shadow root on <html>, outside the
// message containers the adapters read, built with DOM APIs only (Trusted Types safe).
(function (root) {
  'use strict';
  const PHD = (root.PHD = root.PHD || {});

  // Cut-outs of the team (assets/phishermen, see tools/phishermen). Heights in vh, anchored to
  // the bottom edge; right-hand ones are mirrored so every rod points at the headline.
  const CREW = [
    { src: 'phisher-5.webp', w: 1173, h: 717, vh: 40, left: '-2vw', z: 4 },
    { src: 'phisher-2.webp', w: 520, h: 760, vh: 63, left: '19vw', z: 2 },
    { src: 'phisher-1.webp', w: 473, h: 760, vh: 55, center: true, z: 1 },
    { src: 'phisher-4.webp', w: 508, h: 760, vh: 61, right: '17vw', z: 2, flip: true },
    { src: 'phisher-3.webp', w: 476, h: 760, vh: 68, right: '-1vw', z: 3, flip: true },
  ];
  const ENTER_ORDER = [2, 0, 4, 1, 3]; // middle first, then outside-in pairs
  const FISH_COLORS = ['#ff8a3d', '#ffc23d', '#3dd6c6', '#ff5d73', '#9be15d', '#62b6ff'];
  const SOURCE_LABEL = { live_model: 'Live model', demo_model: 'Illustrative · Demo Model', demo_fallback: 'Illustrative · Demo fallback' };

  const CSS = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; contain: strict; }
    * { box-sizing: border-box; }
    .stage { position: absolute; inset: 0; overflow: hidden; cursor: pointer; user-select: none;
             font-family: system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
    .backdrop { position: absolute; inset: 0;
                background: radial-gradient(120% 90% at 50% 28%, rgba(22, 84, 128, .9) 0%, rgba(8, 36, 66, .95) 55%, rgba(3, 14, 28, .97) 100%); }
    .rays { position: absolute; inset: -20% -10% 0; opacity: .22; mix-blend-mode: screen;
            background: repeating-linear-gradient(100deg, transparent 0 7vw, rgba(170, 225, 255, .35) 7vw 9vw, transparent 9vw 16vw);
            mask-image: linear-gradient(to bottom, #000 0%, transparent 75%); animation: rays 9s linear infinite; }
    @keyframes rays { from { transform: translateX(0); } to { transform: translateX(16vw); } }
    .flash { position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 0 rgba(255, 60, 30, 0); }
    .shake { position: absolute; inset: 0; }
    .haul { position: absolute; inset: 0; }
    .ph { position: absolute; bottom: -3vh; }
    .ph.center { left: 50%; transform: translateX(-50%); }
    .enter, .sway { width: 100%; height: 100%; transform-origin: 50% 100%; }
    .sway { animation: sway 2.6s ease-in-out infinite alternate; }
    .ph:nth-child(2n) .sway { animation-duration: 2.1s; animation-direction: alternate-reverse; }
    @keyframes sway { from { transform: rotate(-1.6deg); } to { transform: rotate(1.6deg); } }
    .ph img { display: block; width: 100%; height: 100%; filter: drop-shadow(0 1.2vh 1.6vh rgba(0, 0, 0, .45)); }
    .ph img.flip { transform: scaleX(-1); }
    .bubbles, .burst { position: absolute; inset: 0; pointer-events: none; }
    .bubble { position: absolute; bottom: -4vh; border-radius: 50%;
              background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, .9), rgba(190, 235, 255, .25) 45%, rgba(190, 235, 255, .08) 70%);
              box-shadow: inset 0 0 0 1px rgba(220, 245, 255, .45); }
    .fish { position: absolute; left: 50%; top: 27vh; width: 3.4vw; min-width: 28px; height: auto; margin: -1vw 0 0 -1.7vw; }
    .waves { position: absolute; left: 0; bottom: 0; width: 200vw; height: 15vh; pointer-events: none; }
    .waves.back { bottom: 2vh; opacity: .55; animation: drift 7s linear infinite; }
    .waves.front { animation: drift 4.5s linear infinite reverse; }
    @keyframes drift { from { transform: translateX(0); } to { transform: translateX(-100vw); } }
    .title { position: absolute; left: 50%; top: 7vh; width: min(90vw, 980px); transform: translateX(-50%);
             display: flex; flex-direction: column; align-items: center; text-align: center; z-index: 10; }
    .kicker { display: inline-flex; align-items: center; gap: .6em; color: #ffd9cf; font: 600 clamp(12px, 1.25vw, 16px)/1 ui-monospace, "SF Mono", Menlo, monospace;
              letter-spacing: .28em; text-transform: uppercase; margin-bottom: 2.2vh; }
    .kicker svg { width: 1.3em; height: 1.3em; }
    .stamp { position: relative; padding: 2.2vh 3.4vw 2.4vh; background: #c8361c; color: #fff; border-radius: 10px;
             transform: rotate(-4deg); text-transform: uppercase;
             box-shadow: 0 0 0 .5vh #fff, 0 0 0 1.1vh #c8361c, 0 3vh 6vh rgba(0, 0, 0, .55), 0 0 12vh rgba(255, 70, 40, .45); }
    .stamp .big { display: block; font: 900 clamp(54px, 10vw, 150px)/.86 "Arial Black", "Helvetica Neue", Impact, system-ui, sans-serif; letter-spacing: -.01em;
                  text-shadow: 0 .4vh 0 rgba(0, 0, 0, .25); }
    .stamp .small { display: block; margin-top: 1.2vh; font: 800 clamp(18px, 2.6vw, 38px)/1 "Arial Black", "Helvetica Neue", system-ui, sans-serif; letter-spacing: .42em; padding-left: .42em; }
    .sub { margin-top: 4.2vh; color: #fff; font: 700 clamp(20px, 2.7vw, 38px)/1.15 system-ui, -apple-system, "Segoe UI", sans-serif;
           text-shadow: 0 2px 14px rgba(0, 0, 0, .6); min-height: 1.2em; }
    .chips { margin-top: 1.8vh; display: flex; gap: .6em; flex-wrap: wrap; justify-content: center; }
    .chip { font: 600 clamp(12px, 1.1vw, 15px)/1 system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; padding: .55em .8em; border-radius: 5px;
            background: rgba(200, 54, 28, .92); box-shadow: 0 0 0 1px rgba(255, 255, 255, .25); }
    .chip.src { background: rgba(255, 255, 255, .14); }
    .chip.src.ill { background: repeating-linear-gradient(135deg, rgba(241, 229, 200, .38) 0 6px, rgba(241, 229, 200, .16) 6px 12px); }
    .net { position: absolute; left: 0; bottom: 0; overflow: visible; pointer-events: none; z-index: 6; }
    .hint { position: absolute; right: 1.6vw; bottom: 1.4vh; z-index: 12; color: rgba(255, 255, 255, .7);
            font: 500 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .04em; }
  `;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  let active = null; // { host, timers, cleanup }
  let preloaded = null;

  function url(file) { return chrome.runtime.getURL(`assets/phishermen/${file}`); }

  PHD.preloadPhishermen = function preloadPhishermen() {
    if (preloaded) return preloaded;
    preloaded = Promise.all(CREW.map((c) => {
      const img = new Image();
      img.src = url(c.src);
      return img.decode().catch(() => {});
    }));
    return preloaded;
  };

  function el(doc, tag, cls, text) {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function svg(doc, tag, attrs) {
    const n = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    return n;
  }

  function wavePath(amp, base) {
    // Two identical periods across 200vw so a -100vw drift loops seamlessly.
    let d = `M0 ${base}`;
    for (let i = 0; i < 8; i++) d += ` q 150 ${i % 2 ? amp : -amp} 300 0`;
    return d + ' V 160 H 0 Z';
  }
  function waves(doc, cls, fill, amp, base) {
    const s = svg(doc, 'svg', { class: `waves ${cls}`, viewBox: '0 0 2400 160', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    s.append(svg(doc, 'path', { d: wavePath(amp, base), fill }));
    s.append(svg(doc, 'path', { d: wavePath(amp, base), fill: 'none', stroke: 'rgba(200,235,255,.35)', 'stroke-width': 3 }));
    return s;
  }

  function fishSvg(doc, color) {
    const s = svg(doc, 'svg', { class: 'fish', viewBox: '0 0 44 26', 'aria-hidden': 'true' });
    s.append(
      svg(doc, 'path', { d: 'M1 3 L12 13 L1 23 Q4 13 1 3Z', fill: color }),
      svg(doc, 'ellipse', { cx: 26, cy: 13, rx: 16, ry: 10, fill: color }),
      svg(doc, 'path', { d: 'M20 4 Q26 13 20 22', fill: 'none', stroke: 'rgba(0,0,0,.18)', 'stroke-width': 1.6 }),
      svg(doc, 'circle', { cx: 34, cy: 10, r: 3, fill: '#fff' }),
      svg(doc, 'circle', { cx: 35, cy: 10, r: 1.5, fill: '#14202b' }),
    );
    return s;
  }

  function warnIcon(doc) {
    const s = svg(doc, 'svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' });
    s.append(svg(doc, 'path', { fill: 'currentColor', d: 'M10 2.5 18.5 17h-17L10 2.5Zm-.9 5v5h1.8v-5H9.1Zm0 6.4v1.7h1.8v-1.7H9.1Z' }));
    return s;
  }

  function netSvg(doc, W, H) {
    const s = svg(doc, 'svg', { class: 'net', width: W, height: H, 'aria-hidden': 'true' });
    const defs = svg(doc, 'defs');
    const pat = svg(doc, 'pattern', { id: 'mesh', width: 30, height: 30, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pat.append(svg(doc, 'path', { d: 'M0 0 H30 M0 0 V30', stroke: 'rgba(236,226,198,.92)', 'stroke-width': 2.4, fill: 'none' }));
    pat.append(svg(doc, 'circle', { cx: 0, cy: 0, r: 2.6, fill: '#d9c99a' }));
    defs.append(pat);
    s.append(defs);
    // Hauling lines from the net corners up to one point far above the screen.
    const apexX = W / 2;
    const apexY = -H * 1.4;
    for (const x of [6, W * 0.33, W * 0.67, W - 6]) {
      s.append(svg(doc, 'line', { x1: x, y1: 10, x2: apexX, y2: apexY, stroke: '#cdbb88', 'stroke-width': 4, 'stroke-linecap': 'round' }));
    }
    // Slightly sagging mesh with a thick rope along the top.
    const sag = Math.min(40, H * 0.05);
    s.append(svg(doc, 'path', { d: `M0 10 Q ${W / 2} ${10 + sag} ${W} 10 V ${H} H 0 Z`, fill: 'url(#mesh)' }));
    s.append(svg(doc, 'path', { d: `M0 10 Q ${W / 2} ${10 + sag} ${W} 10`, fill: 'none', stroke: '#b89c5c', 'stroke-width': 9, 'stroke-linecap': 'round' }));
    s.append(svg(doc, 'path', { d: `M0 10 Q ${W / 2} ${10 + sag} ${W} 10`, fill: 'none', stroke: 'rgba(255,240,200,.5)', 'stroke-width': 2, 'stroke-dasharray': '10 8' }));
    return s;
  }

  function anim(node, keyframes, opts) {
    try { return node.animate(keyframes, { fill: 'both', ...opts }); } catch (_) { return null; }
  }

  PHD.stopPhishermen = function stopPhishermen(fade) {
    if (!active) return;
    const a = active;
    active = null;
    a.timers.forEach(clearTimeout);
    a.cleanup();
    if (fade && a.stage) {
      const f = anim(a.stage, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out' });
      setTimeout(() => a.host.remove(), 250);
      if (!f) a.host.remove();
    } else {
      a.host.remove();
    }
  };

  /**
   * info: { emailWarns: bool, destWarns: bool, sources: string[] } (sources of the warning checks)
   */
  PHD.playPhishermen = async function playPhishermen(info) {
    PHD.stopPhishermen(false);
    const doc = document;
    const token = {};
    active = { host: null, stage: null, timers: [], cleanup: () => {}, token };
    try { await Promise.race([PHD.preloadPhishermen(), new Promise((r) => setTimeout(r, 900))]); } catch (_) { /* play anyway */ }
    if (!active || active.token !== token) return; // stopped or replaced while loading

    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const W = innerWidth;
    const H = innerHeight;

    const host = doc.createElement('div');
    host.setAttribute('data-preclick-ui', 'phishermen');
    host.setAttribute('role', 'alert');
    host.setAttribute('aria-label', 'Pre-Click Check: phishing warning. Click or press Escape to dismiss.');
    const sr = host.attachShadow({ mode: 'closed' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      sr.adoptedStyleSheets = [sheet];
    } catch (_) {
      sr.append(el(doc, 'style', null, CSS));
    }

    const stage = el(doc, 'div', 'stage');
    const backdrop = el(doc, 'div', 'backdrop');
    const rays = el(doc, 'div', 'rays');
    const flash = el(doc, 'div', 'flash');
    const shake = el(doc, 'div', 'shake');
    const haul = el(doc, 'div', 'haul');
    const bubbles = el(doc, 'div', 'bubbles');
    const burst = el(doc, 'div', 'burst');

    // Crew
    const crewEls = CREW.map((c) => {
      const ph = el(doc, 'div', `ph${c.center ? ' center' : ''}`);
      const hVh = c.vh;
      ph.style.height = `${hVh}vh`;
      ph.style.width = `${(hVh * c.w) / c.h}vh`;
      ph.style.zIndex = String(c.z);
      if (c.left) ph.style.left = c.left;
      if (c.right) ph.style.right = c.right;
      const enter = el(doc, 'div', 'enter');
      const sway = el(doc, 'div', 'sway');
      const img = doc.createElement('img');
      img.src = url(c.src);
      img.alt = '';
      img.draggable = false;
      if (c.flip) img.className = 'flip';
      sway.append(img);
      enter.append(sway);
      ph.append(enter);
      haul.append(ph);
      return enter;
    });

    const net = reduce ? null : netSvg(doc, W, Math.round(H * 0.76));
    if (net) haul.append(net);

    // Headline
    const title = el(doc, 'div', 'title');
    const kicker = el(doc, 'div', 'kicker');
    kicker.append(warnIcon(doc), el(doc, 'span', null, 'Pre-Click Check'));
    const stamp = el(doc, 'div', 'stamp');
    stamp.append(el(doc, 'span', 'big', 'Phishing'), el(doc, 'span', 'small', 'Warning'));
    const sub = el(doc, 'div', 'sub', 'Nice try, phishermen.');
    const chips = el(doc, 'div', 'chips');
    if (info.emailWarns) chips.append(el(doc, 'span', 'chip', 'Email check warns'));
    if (info.destWarns) chips.append(el(doc, 'span', 'chip', 'Destination check warns'));
    for (const s of [...new Set(info.sources || [])]) {
      chips.append(el(doc, 'span', `chip src${s === 'live_model' ? '' : ' ill'}`, SOURCE_LABEL[s] || 'Model'));
    }
    title.append(kicker, stamp, sub, chips);

    const hint = el(doc, 'div', 'hint', 'Click or Esc to dismiss');

    shake.append(haul, title, burst);
    stage.append(backdrop, rays, bubbles, waves(doc, 'back', '#0f4a78', 26, 70), shake, waves(doc, 'front', '#082d4d', 34, 92), flash, hint);
    sr.append(stage);
    doc.documentElement.append(host);

    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); PHD.stopPhishermen(true); } };
    const onClick = (e) => { e.preventDefault(); e.stopPropagation(); PHD.stopPhishermen(true); };
    stage.addEventListener('click', onClick);
    addEventListener('keydown', onKey, true);
    active.host = host;
    active.stage = stage;
    active.cleanup = () => removeEventListener('keydown', onKey, true);
    const later = (ms, fn) => active.timers.push(setTimeout(fn, ms));

    // ------------------------------------------------------------ choreography
    anim(backdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: 'ease-out' });
    anim(rays, [{ opacity: 0 }, { opacity: 0.22 }], { duration: 900, delay: 200 });

    if (reduce) {
      for (const n of [title, ...crewEls]) anim(n, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
      later(4200, () => PHD.stopPhishermen(true));
      return;
    }

    // Red alarm pulse around the edges
    anim(flash, [
      { boxShadow: 'inset 0 0 0 0 rgba(255,60,30,0)' },
      { boxShadow: 'inset 0 0 14vmin 2vmin rgba(255,60,30,.85)', offset: 0.2 },
      { boxShadow: 'inset 0 0 4vmin 0 rgba(255,60,30,.2)', offset: 0.45 },
      { boxShadow: 'inset 0 0 14vmin 2vmin rgba(255,60,30,.75)', offset: 0.7 },
      { boxShadow: 'inset 0 0 0 0 rgba(255,60,30,0)' },
    ], { duration: 1500, easing: 'ease-in-out' });

    // Phishermen surface out of the water, one by one, with a springy overshoot
    ENTER_ORDER.forEach((idx, i) => {
      anim(crewEls[idx], [
        { transform: 'translateY(105%) rotate(0deg)', opacity: 1 },
        { transform: 'translateY(-7%) rotate(-3deg)', offset: 0.62 },
        { transform: 'translateY(2%) rotate(1.5deg)', offset: 0.82 },
        { transform: 'translateY(0) rotate(0deg)', opacity: 1 },
      ], { duration: 760, delay: 120 + i * 120, easing: 'cubic-bezier(.2,.75,.3,1)' });
    });

    // Headline: kicker, then the stamp slams down and the screen shakes
    anim(kicker, [{ opacity: 0, transform: 'translateY(-12px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 520, easing: 'ease-out' });
    anim(stamp, [
      { opacity: 0, transform: 'scale(3.2) rotate(-18deg)' },
      { opacity: 1, transform: 'scale(.92) rotate(-3deg)', offset: 0.7 },
      { opacity: 1, transform: 'scale(1) rotate(-4deg)' },
    ], { duration: 440, delay: 700, easing: 'cubic-bezier(.5,0,.75,0)' });
    later(1010, () => {
      anim(shake, [
        { transform: 'translate(0,0)' }, { transform: 'translate(-14px,9px)' }, { transform: 'translate(12px,-8px)' },
        { transform: 'translate(-8px,-6px)' }, { transform: 'translate(6px,5px)' }, { transform: 'translate(-3px,2px)' }, { transform: 'translate(0,0)' },
      ], { duration: 420, easing: 'linear', fill: 'none' });
      fishBurst(doc, burst, W, H);
    });
    anim(sub, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 1250, easing: 'cubic-bezier(.2,.8,.2,1)' });
    anim(chips, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 1420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    anim(hint, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 1800 });

    // Bubbles rising the whole time
    for (let i = 0; i < 22; i++) {
      const b = el(doc, 'div', 'bubble');
      const size = 6 + Math.random() * 22;
      b.style.width = b.style.height = `${size}px`;
      b.style.left = `${Math.random() * 100}vw`;
      bubbles.append(b);
      const dur = 2600 + Math.random() * 2600;
      const drift = (Math.random() - 0.5) * 80;
      anim(b, [
        { transform: 'translate(0,0)', opacity: 0 },
        { opacity: 0.9, offset: 0.15 },
        { transform: `translate(${drift}px, -${H + 60}px)`, opacity: 0.2 },
      ], { duration: dur, delay: Math.random() * 2000, iterations: Infinity, easing: 'ease-in', fill: 'none' });
    }

    // The net drops over the crew...
    const NET_AT = 2900;
    anim(net, [
      { transform: `translateY(${-H * 1.05}px)` },
      { transform: 'translateY(3%)', offset: 0.62 },
      { transform: 'translateY(-2.5%)', offset: 0.8 },
      { transform: 'translateY(0)' },
    ], { duration: 900, delay: NET_AT, easing: 'cubic-bezier(.45,0,.55,1)' });
    later(NET_AT + 560, () => {
      anim(haul, [{ transform: 'translateY(0)' }, { transform: 'translateY(1.2vh)' }, { transform: 'translateY(0)' }], { duration: 260, easing: 'ease-out', fill: 'none' });
      anim(sub, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }], { duration: 160, easing: 'ease-in' });
      later(170, () => {
        sub.textContent = `Caught all ${CREW.length}. Don’t take the bait.`;
        anim(sub, [{ opacity: 0, transform: 'scale(.85)' }, { opacity: 1, transform: 'scale(1.06)', offset: 0.6 }, { opacity: 1, transform: 'scale(1)' }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
    });

    // ...and everything gets reeled up and out of the screen
    const HAUL_AT = 4600;
    anim(haul, [
      { transform: 'translateY(0) rotate(0deg)' },
      { transform: 'translateY(2vh) rotate(.6deg)', offset: 0.18 },
      { transform: `translateY(${-H * 1.6}px) rotate(-2deg)` },
    ], { duration: 950, delay: HAUL_AT, easing: 'cubic-bezier(.55,0,.8,.4)' });
    anim(title, [{ opacity: 1, transform: 'translateX(-50%)' }, { opacity: 0, transform: 'translateX(-50%) translateY(-4vh) scale(.96)' }], { duration: 420, delay: HAUL_AT + 650, easing: 'ease-in' });
    later(HAUL_AT + 900, () => PHD.stopPhishermen(true));
  };

  function fishBurst(doc, layer, W, H) {
    const n = 34;
    for (let i = 0; i < n; i++) {
      const f = fishSvg(doc, FISH_COLORS[i % FISH_COLORS.length]);
      layer.append(f);
      // Mostly upward and sideways, then gravity pulls them down past the bottom edge.
      const ang = (-Math.PI / 2) + (Math.random() - 0.5) * Math.PI * 1.5;
      const dist = (0.22 + Math.random() * 0.33) * Math.max(W, H);
      const dx = Math.cos(ang) * dist;
      const dy = Math.sin(ang) * dist * 0.75;
      const face = dx >= 0 ? 1 : -1;
      const spin = (Math.random() - 0.5) * 540;
      const s = 0.7 + Math.random() * 0.9;
      const dur = 1700 + Math.random() * 900;
      anim(f, [
        { transform: `translate(0,0) scale(${0.2 * face}, .2) rotate(0deg)`, opacity: 0 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.6}px) scale(${s * face}, ${s}) rotate(${spin * 0.3}deg)`, opacity: 1, offset: 0.28 },
        { transform: `translate(${dx}px, ${dy * 0.7 + H * 0.15}px) scale(${s * face}, ${s}) rotate(${spin * 0.7}deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${dx * 1.15}px, ${H * 0.95}px) scale(${s * face}, ${s}) rotate(${spin}deg)`, opacity: 0.9 },
      ], { duration: dur, delay: Math.random() * 120, easing: 'cubic-bezier(.15,.6,.5,1)' });
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

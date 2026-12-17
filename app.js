/* ==========================================================================
   ABISSAL — app.js
   Sem bibliotecas. Tudo aqui é Vanilla JS: um canvas de oceano, uma descida
   guiada pela rolagem, interações de luz e um pequeno diário de bordo.
   ========================================================================== */
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const root = document.documentElement;
  const body = document.body;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const number = new Intl.NumberFormat('pt-BR');
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const desktopQuery = window.matchMedia('(min-width: 900px)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const BASE_TITLE = document.title;
  let reduced = reducedQuery.matches;

  // -------------------------------------------------------------------------
  // Estado compartilhado entre a interface, o canvas e os eventos
  // -------------------------------------------------------------------------
  const state = {
    viewportW: window.innerWidth,
    viewportH: window.innerHeight,
    maxScroll: 1,
    depth: 0,
    pointer: { x: window.innerWidth * 0.55, y: window.innerHeight * 0.45, active: false, last: -1e9, power: 0 },
  };

  // -------------------------------------------------------------------------
  // O oceano: fundo, raios de luz, plâncton e a luz do cursor
  // -------------------------------------------------------------------------
  const sea = (() => {
    const canvas = $('#sea');
    const ctx = canvas.getContext('2d', { alpha: false });
    let W = 0;
    let H = 0;
    let dpr = 1;
    let particles = [];
    let sparks = [];
    let ripples = [];
    let accent = [174, 247, 229];

    // sprite de brilho (um único degrade radial reaproveitado por todas as luzes)
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 96;
    const sx = sprite.getContext('2d');
    const sg = sx.createRadialGradient(48, 48, 0, 48, 48, 48);
    sg.addColorStop(0, 'rgba(255,255,255,1)');
    sg.addColorStop(0.18, 'rgba(223,255,247,.82)');
    sg.addColorStop(0.46, 'rgba(132,240,220,.22)');
    sg.addColorStop(1, 'rgba(90,210,200,0)');
    sx.fillStyle = sg;
    sx.fillRect(0, 0, 96, 96);

    const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    const mix = (a, b, t) => [
      Math.round(lerp(a[0], b[0], t)),
      Math.round(lerp(a[1], b[1], t)),
      Math.round(lerp(a[2], b[2], t)),
    ];

    function makeParticle(initial) {
      const z = Math.random();
      return {
        x: Math.random() * W,
        y: initial ? Math.random() * H : -14 - Math.random() * 80,
        z,
        r: lerp(0.55, 2.35, Math.pow(z, 1.7)),
        a: lerp(0.18, 0.58, Math.random()),
        tw: 0.00045 + Math.random() * 0.0017,
        phase: Math.random() * TAU,
        kind: Math.random() < 0.3 ? 1 : 0,
        vx: (Math.random() - 0.5) * 0.06,
        vy: lerp(0.015, 0.12, Math.random()),
        sway: Math.random() * TAU,
        swayAmp: 0.05 + Math.random() * 0.16,
        energy: 0,
      };
    }

    function initParticles() {
      const base = Math.round((W * H) / (W < 700 ? 13500 : 10000));
      const count = Math.round(clamp(base, 48, 190));
      particles = Array.from({ length: count }, () => makeParticle(true));
    }

    function resize() {
      const nw = document.documentElement.clientWidth || window.innerWidth;
      const nh = window.innerHeight;
      const nd = Math.min(window.devicePixelRatio || 1, 2);
      if (nw === W && nh === H && nd === dpr) return;
      W = nw;
      H = nh;
      dpr = nd;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
    }

    function setAccent(c) {
      accent = c;
    }

    function spawnTrail(x, y) {
      if (reduced) return;
      if (sparks.length > 180) sparks.shift();
      const n = Math.random() < 0.4 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        sparks.push({
          x: x + (Math.random() - 0.5) * 16,
          y: y + (Math.random() - 0.5) * 16,
          vx: (Math.random() - 0.5) * 0.5,
          vy: -0.15 - Math.random() * 0.5,
          size: 10 + Math.random() * 26,
          life: 1,
          ttl: 620 + Math.random() * 520,
        });
      }
    }

    function addRipple(x, y) {
      ripples.push({ x, y, life: 1 });
      if (ripples.length > 5) ripples.shift();
    }

    function drawRays(now, depth) {
      const strength = 1 - smoothstep(150, 900, depth);
      if (strength <= 0.01) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(W * 0.56, -H * 0.24);
      const count = W < 700 ? 5 : 7;
      for (let i = 0; i < count; i++) {
        const spread = W < 700 ? 0.2 : 0.13;
        const base = (i - (count - 1) / 2) * spread;
        const angle = base + Math.sin(now * 0.00008 + i * 1.7) * 0.022;
        const len = H * 1.55;
        const topW = Math.max(9, W * (0.011 + 0.012 * Math.abs(i - 2)));
        const botW = topW * (3.2 + (i % 3) * 0.55);
        const alpha = (0.05 + (i % 3) * 0.02) * strength;
        const grad = ctx.createLinearGradient(0, 0, 0, len);
        grad.addColorStop(0, `rgba(186,255,238,${alpha})`);
        grad.addColorStop(0.52, `rgba(120,232,214,${alpha * 0.42})`);
        grad.addColorStop(1, 'rgba(70,190,180,0)');
        ctx.save();
        ctx.rotate(angle);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(-topW, 0);
        ctx.lineTo(topW, 0);
        ctx.lineTo(botW, len);
        ctx.lineTo(-botW, len);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    function drawBackground(depth) {
      const t = clamp(depth / 10935);
      const k = Math.pow(t, 0.55);
      const top = mix([9, 63, 77], [1, 8, 14], k);
      const bottom = mix([2, 24, 36], [0, 3, 6], k);
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, rgb(top));
      grad.addColorStop(1, rgb(bottom));
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      const surface = 1 - smoothstep(80, 780, depth);
      if (surface > 0.01) {
        const pool = ctx.createRadialGradient(W * 0.56, -H * 0.28, 0, W * 0.56, -H * 0.28, H * 1.16);
        pool.addColorStop(0, `rgba(185,255,238,${0.3 * surface})`);
        pool.addColorStop(0.38, `rgba(110,230,208,${0.11 * surface})`);
        pool.addColorStop(1, 'rgba(80,190,180,0)');
        ctx.fillStyle = pool;
        ctx.fillRect(0, 0, W, H);
      }
    }

    function draw(now, dt) {
      if (!W || !H) return;
      const depth = state.depth;
      const pointer = state.pointer;

      drawBackground(depth);
      drawRays(now, depth);

      // a "força" da luz do cursor: sobe rápido ao mover, apaga devagar após ~2s parado
      const idle = now - pointer.last;
      const targetPower = pointer.active && idle < 2200 ? 1 : 0;
      if (dt > 0) pointer.power += (targetPower - pointer.power) * (1 - Math.exp(-dt / 380));

      const touchFade = 1;
      const frameScale = dt > 0 ? dt / 16.667 : 0;
      const deep = smoothstep(250, 2200, depth);
      const ambient = lerp(1, 0.42, smoothstep(0, 1800, depth));
      const radius = Math.max(118, Math.min(W, H) * 0.215);

      ctx.globalCompositeOperation = 'lighter';

      for (const p of particles) {
        if (frameScale > 0) {
          p.y += p.vy * frameScale;
          p.x += (p.vx + Math.sin(now * 0.00016 + p.sway) * p.swayAmp) * frameScale;
          if (p.y > H + 14) {
            p.y = -14;
            p.x = Math.random() * W;
          }
          if (p.x < -24) p.x = W + 24;
          else if (p.x > W + 24) p.x = -24;
        }

        let energy = 0;
        if (pointer.power > 0.001 && dt > 0) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const d2 = dx * dx + dy * dy;
          const rad = radius * (0.56 + p.z * 0.5);
          if (d2 < rad * rad) energy = (1 - Math.sqrt(d2) / rad) * pointer.power;
        }
        if (dt > 0) {
          p.energy += (energy - p.energy) * Math.min(1, dt / 120);
        }

        const tw = 0.5 + 0.5 * Math.sin(now * p.tw + p.phase);
        let alpha = p.a * ambient * (0.35 + 0.65 * tw) * (1 - deep * 0.3);
        if (p.kind === 1) alpha += p.a * Math.pow(tw, 6) * (0.5 + deep * 1.8);

        const glow = clamp(p.energy * 0.9 + (p.kind === 1 ? Math.pow(tw, 4) * 0.22 * (0.35 + deep) : 0) * (0.4 + p.energy), 0, 1);

        // halo
        if (glow > 0.015) {
          const size = (p.r * 8.5 + 15) * (0.8 + p.energy * 0.9);
          ctx.globalAlpha = glow;
          ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
        }

        // núcleo
        ctx.globalAlpha = clamp(alpha + p.energy * 0.42, 0, 1);
        ctx.fillStyle = p.energy > 0.1 ? '#f4fffc' : '#dffbf5';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.78 + p.energy * 0.6), 0, TAU);
        ctx.fill();
      }

      // halo suave ao redor do cursor (só onde já há poeira de plâncton)
      if (pointer.power > 0.01 && dt > 0) {
        const aura = Math.max(W, H) * 0.36;
        ctx.globalAlpha = 0.11 * pointer.power * touchFade;
        ctx.drawImage(sprite, pointer.x - aura / 2, pointer.y - aura / 2, aura, aura);
      }

      // trilha de faíscas
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life -= dt / s.ttl;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        if (dt > 0) {
          s.x += s.vx * frameScale;
          s.y += s.vy * frameScale;
          s.vy -= 0.002 * frameScale;
        }
        ctx.globalAlpha = Math.sin(Math.min(1, s.life) * Math.PI) * 0.55;
        ctx.drawImage(sprite, s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
      }

      // ondas de contato
      if (ripples.length) {
        ctx.globalCompositeOperation = 'lighter';
        for (let i = ripples.length - 1; i >= 0; i--) {
          const r = ripples[i];
          if (dt > 0) r.life -= dt / 920;
          if (r.life <= 0) {
            ripples.splice(i, 1);
            continue;
          }
          const ease = 1 - Math.pow(r.life, 3);
          const rad = 16 + ease * Math.min(W, H) * 0.22;
          ctx.globalAlpha = r.life * 0.33;
          ctx.strokeStyle = rgb(accent);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(r.x, r.y, rad, 0, TAU);
          ctx.stroke();
        }
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    resize();

    return { resize, setAccent, spawnTrail, addRipple, draw };
  })();

  // -------------------------------------------------------------------------
  // Medição da página e atualização da interface
  // -------------------------------------------------------------------------
  const zoneEls = $$('.zone[data-depth]');
  const markerEls = $$('[data-depth-marker], .zone[data-depth]');
  const manifestEl = $('#manifesto');
  const manifestWords = $$('#manifesto-text .w');
  const wordValues = new Array(manifestWords.length).fill(-1);
  const progressEl = $('#progress-line');
  const depthEl = $('#depth-value');
  const depthCompactEl = $('#depth-compact');
  const pressureEl = $('#pressure-value');
  const lightEl = $('#light-value');
  const depthFillEl = $('#depth-fill');
  const depthscaleEl = $('#depthscale');
  const diaryTopEl = $('#diario');
  const finaleTopEl = $('#fundo');

  const metrics = { markers: [], zones: [], manifest: { top: 0, range: 1 }, diaryTop: 0, finaleTop: 0 };
  const last = { depth: -1, pressure: -1, light: '', fill: '', dive: '', accent: '' };

  const ACCENT_STOPS = [
    [0, [174, 247, 229]],
    [200, [255, 227, 166]],
    [1000, [141, 228, 255]],
    [4000, [169, 191, 255]],
    [6000, [196, 169, 255]],
    [10935, [222, 250, 255]],
  ];

  function accentAt(depth) {
    for (let i = 0; i < ACCENT_STOPS.length - 1; i++) {
      const [da, ca] = ACCENT_STOPS[i];
      const [db, cb] = ACCENT_STOPS[i + 1];
      if (depth <= db) {
        const t = clamp((depth - da) / (db - da));
        return [
          Math.round(lerp(ca[0], cb[0], t)),
          Math.round(lerp(ca[1], cb[1], t)),
          Math.round(lerp(ca[2], cb[2], t)),
        ];
      }
    }
    return ACCENT_STOPS[ACCENT_STOPS.length - 1][1];
  }

  // A profundidade é interpolada entre as âncoras de cada capítulo: estar no
  // meio de uma zona significa estar na profundidade dela.
  function depthForScroll(y) {
    const m = metrics.markers;
    if (!m.length) return 0;
    if (y <= m[0].y) return m[0].depth;
    for (let i = 0; i < m.length - 1; i++) {
      const a = m[i];
      const b = m[i + 1];
      if (y <= b.y) {
        const t = clamp((y - a.y) / Math.max(1, b.y - a.y));
        return lerp(a.depth, b.depth, t);
      }
    }
    return m[m.length - 1].depth;
  }

  function measure() {
    const sy = window.scrollY;
    const ih = window.innerHeight;
    state.viewportW = window.innerWidth;
    state.viewportH = ih;
    state.maxScroll = Math.max(1, document.documentElement.scrollHeight - ih);

    metrics.markers = markerEls.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        depth: Number(el.dataset.depth ?? el.dataset.depthMarker),
        y: r.top + sy + Math.max(0, r.height - ih) / 2,
      };
    });

    metrics.zones = zoneEls.map((el) => {
      const r = el.getBoundingClientRect();
      return { el, top: r.top + sy, range: Math.max(1, r.height - ih), last: NaN };
    });

    const mr = manifestEl.getBoundingClientRect();
    metrics.manifest = { top: mr.top + sy, range: Math.max(1, mr.height - ih) };

    metrics.diaryTop = diaryTopEl.getBoundingClientRect().top + sy;
    metrics.finaleTop = finaleTopEl.getBoundingClientRect().top + sy;
    sea.resize();
  }

  function updateUI(now) {
    const y = window.scrollY || window.pageYOffset || 0;
    state.scrollY = y;

    progressEl.style.transform = `scaleX(${clamp(y / state.maxScroll).toFixed(4)})`;
    body.classList.toggle('is-scrolled', y > 14);
    body.classList.toggle('is-diving', y > state.viewportH * 0.58);
    body.classList.toggle('at-end', y > metrics.finaleTop - state.viewportH * 0.15);

    const depth = depthForScroll(y);
    state.depth = depth;

    const d = Math.round(depth);
    if (d !== last.depth) {
      depthEl.textContent = number.format(d);
      if (depthCompactEl) depthCompactEl.textContent = number.format(d);
      last.depth = d;
    }

    const pressure = Math.floor(depth / 10 + 1);
    if (pressure !== last.pressure) {
      pressureEl.textContent = `${number.format(pressure)} atm`;
      last.pressure = pressure;
    }

    let light;
    if (d < 1) light = '100%';
    else if (d >= 1000) light = '0%';
    else {
      const p = 100 * Math.exp(-depth / 38);
      light = p >= 1 ? `${Math.round(p)}%` : '<1%';
    }
    if (light !== last.light) {
      lightEl.textContent = light;
      last.light = light;
    }

    const fill = clamp(depth / 10935);
    const fillKey = fill.toFixed(4);
    if (fillKey !== last.fill) {
      depthFillEl.style.transform = `scaleX(${fillKey})`;
      last.fill = fillKey;
    }

    const dive = `${(Math.pow(fill, 0.55) * 100).toFixed(2)}%`;
    if (dive !== last.dive) {
      depthscaleEl.style.setProperty('--dive', dive);
      last.dive = dive;
    }

    const ac = accentAt(depth);
    const acKey = ac.join(' ');
    if (acKey !== last.accent) {
      root.style.setProperty('--accent-rgb', acKey);
      sea.setAccent(ac);
      last.accent = acKey;
    }

    if (!reduced) {
      // progresso de cada zona (o CSS usa --p para revelar e apagar o conteúdo)
      if (state.viewportW >= 900) {
        for (const z of metrics.zones) {
          let p = clamp((y - z.top) / z.range);
          p = Math.round(p * 1000) / 1000;
          if (p !== z.last) {
            z.el.style.setProperty('--p', p.toFixed(3));
            z.last = p;
          }
        }
      }

      // o manifesto acende palavra por palavra
      // 1.12 adianta o final: a última linha fica acesa por ~1/4 da rolagem antes do manifesto soltar.
      const mp = clamp(((y - metrics.manifest.top) / metrics.manifest.range) * 1.12);
      const n = manifestWords.length;
      for (let i = 0; i < n; i++) {
        const a = clamp(mp * n * 1.18 - i, 0, 1);
        const val = Math.round((0.12 + a * 0.88) * 100) / 100;
        if (val !== wordValues[i]) {
          manifestWords[i].style.setProperty('--a', String(val));
          wordValues[i] = val;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Laço de animação (e um caminho separado, sem movimento, para quem prefere)
  // -------------------------------------------------------------------------
  let loopId = 0;
  let looping = false;
  let lastTime = 0;
  let reducedRaf = 0;

  function tick(now) {
    if (!looping) return;
    const dt = Math.min(48, Math.max(8, now - lastTime));
    lastTime = now;
    updateUI(now);
    sea.draw(now, dt);
    loopId = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (reduced || looping) return;
    looping = true;
    lastTime = performance.now();
    loopId = window.requestAnimationFrame(tick);
  }

  function stopLoop() {
    looping = false;
    window.cancelAnimationFrame(loopId);
  }

  function reducedScroll() {
    if (reducedRaf) return;
    reducedRaf = window.requestAnimationFrame((now) => {
      reducedRaf = 0;
      updateUI(now);
      sea.draw(now, 0);
    });
  }

  function applyMotionPreference() {
    reduced = reducedQuery.matches;
    if (reduced) {
      stopLoop();
      window.addEventListener('scroll', reducedScroll, { passive: true });
      reducedScroll();
    } else {
      window.removeEventListener('scroll', reducedScroll);
      startLoop();
    }
  }

  // -------------------------------------------------------------------------
  // Ponteiro: faíscas, ondas e a luz que acende o plâncton
  // -------------------------------------------------------------------------
  let lastTrail = 0;

  window.addEventListener('pointermove', (event) => {
    const p = state.pointer;
    p.x = event.clientX;
    p.y = event.clientY;
    p.active = true;
    p.last = performance.now();
    if (reduced) return;
    const isTouch = event.pointerType === 'touch';
    if (!finePointer && !isTouch) return;
    if (nowMinus(lastTrail) > 15) {
      lastTrail = performance.now();
      sea.spawnTrail(event.clientX, event.clientY);
    }
  }, { passive: true });

  function nowMinus(t) {
    return performance.now() - t;
  }

  window.addEventListener('pointerdown', (event) => {
    const p = state.pointer;
    p.x = event.clientX;
    p.y = event.clientY;
    p.active = true;
    p.last = performance.now();
    const interactive = event.target instanceof Element && event.target.closest('a, button, input, textarea, select, label, summary, form');
    if (interactive) return;
    if (!reduced) sea.addRipple(event.clientX, event.clientY);
    if (sound && sound.enabled) sound.ping(0.7);
  }, { passive: true });

  document.documentElement.addEventListener('pointerleave', () => {
    state.pointer.active = false;
  });
  window.addEventListener('blur', () => {
    state.pointer.active = false;
  });

  // -------------------------------------------------------------------------
  // Botões magnéticos (só faz sentido com mouse; delicado, curto, opcional)
  // -------------------------------------------------------------------------
  function initMagnetic() {
    if (reduced || !finePointer) return;
    for (const el of $$('.is-magnetic')) {
      let raf = 0;
      let tx = 0;
      let ty = 0;
      const reset = () => {
        el.style.transform = '';
      };
      el.addEventListener('pointerenter', () => {
        el.style.willChange = 'transform';
      });
      el.addEventListener('pointermove', (event) => {
        const r = el.getBoundingClientRect();
        tx = clamp((event.clientX - (r.left + r.width / 2)) * 0.14, -10, 10);
        ty = clamp((event.clientY - (r.top + r.height / 2)) * 0.22, -8, 8);
        if (raf) return;
        raf = window.requestAnimationFrame(() => {
          raf = 0;
          el.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
        });
      });
      el.addEventListener('pointerleave', reset);
      el.addEventListener('focus', reset);
      el.addEventListener('blur', reset);
    }
  }

  // -------------------------------------------------------------------------
  // Revelações ao rolar (só o que está abaixo da dobra; nunca esconde o topo)
  // -------------------------------------------------------------------------
  function initReveals() {
    if (reduced || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

    const targets = $$('[data-reveal]');
    targets.forEach((el, index) => {
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.9 && r.bottom > 0) return;
      el.classList.add('will-reveal');
      el.style.setProperty('--reveal-delay', `${(index % 3) * 70}ms`);
      io.observe(el);
    });

    if (!desktopQuery.matches) {
      zoneEls.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top > window.innerHeight * 0.92 && r.bottom > 0) {
          el.classList.add('will-reveal');
          io.observe(el);
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Âncoras: rolar até o ponto "legível" de cada capítulo, não até a borda
  // -------------------------------------------------------------------------
  function scrollToSection(target, smooth) {
    const rect = target.getBoundingClientRect();
    const docTop = rect.top + window.scrollY;
    let top = docTop;
    if (target.id === 'inicio') top = 0;
    else if (target.id === 'manifesto') top = docTop + Math.max(0, rect.height - window.innerHeight) * 0.14;
    else if (target.classList.contains('zone')) top = docTop + Math.max(0, rect.height - window.innerHeight) * 0.42;
    window.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduced ? 'smooth' : 'auto' });
  }

  function initAnchors() {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      if (!link) return;
      const hash = link.getAttribute('href');
      if (!hash || hash === '#') return;
      let id;
      try { id = decodeURIComponent(hash.slice(1)); } catch { return; }
      const target = document.getElementById(id);
      if (!target) return;
      event.preventDefault();
      scrollToSection(target, true);
      if (target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
      try { history.pushState(null, '', hash); } catch { /* file:// */ }
    });

    window.addEventListener('popstate', () => {
      if (!location.hash) {
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      const target = document.getElementById(location.hash.slice(1));
      if (target) scrollToSection(target, false);
    });
  }

  function goToInitialHash() {
    if (!location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) scrollToSection(target, false);
  }

  // -------------------------------------------------------------------------
  // Som: uma atmosfera gerada ao vivo com Web Audio, sem um único arquivo
  // -------------------------------------------------------------------------
  const sound = (() => {
    const btn = $('#sound-toggle');
    if (!btn) return null;
    const label = $('.sound__label', btn);
    let ctx = null;
    let master = null;
    let pingBus = null;
    let built = false;
    let enabled = false;
    let pingTimer = 0;
    let pingTimeout = 0;

    function build() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);

        // drone: três senos graves que respiram devagar
        [55, 82.41, 110].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = freq;
          const g = ctx.createGain();
          g.gain.value = [0.05, 0.022, 0.011][i];
          const lfo = ctx.createOscillator();
          lfo.frequency.value = 0.032 + i * 0.017;
          const lfoGain = ctx.createGain();
          lfoGain.gain.value = g.gain.value * 0.45;
          lfo.connect(lfoGain);
          lfoGain.connect(g.gain);
          osc.connect(g);
          g.connect(master);
          osc.start();
          lfo.start();
        });

        // "pressão": ruído marrom filtrado, bem discreto
        const length = Math.floor(ctx.sampleRate * 4);
        const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let brown = 0;
        for (let i = 0; i < length; i++) {
          brown = (brown + 0.02 * (Math.random() * 2 - 1)) / 1.02;
          data[i] = brown * 3.2;
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        noise.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 150;
        filter.Q.value = 0.5;
        const noiseGain = ctx.createGain();
        noiseGain.gain.value = 0.07;
        noise.connect(filter);
        filter.connect(noiseGain);
        noiseGain.connect(master);
        noise.start();
        const filterLfo = ctx.createOscillator();
        filterLfo.frequency.value = 0.06;
        const filterLfoGain = ctx.createGain();
        filterLfoGain.gain.value = 42;
        filterLfo.connect(filterLfoGain);
        filterLfoGain.connect(filter.frequency);
        filterLfo.start();

        // eco para os pings
        pingBus = ctx.createGain();
        pingBus.gain.value = 1;
        pingBus.connect(master);
        const delay = ctx.createDelay(2);
        delay.delayTime.value = 0.62;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.32;
        const wet = ctx.createGain();
        wet.gain.value = 0.36;
        pingBus.connect(delay);
        delay.connect(feedback);
        feedback.connect(delay);
        delay.connect(wet);
        wet.connect(master);

        built = true;
        return true;
      } catch (error) {
        ctx = null;
        built = false;
        return false;
      }
    }

    function ping(strength = 1) {
      if (!ctx || !enabled || !pingBus) return;
      try {
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const start = 380 + Math.random() * 360;
        osc.frequency.setValueAtTime(start, t);
        osc.frequency.exponentialRampToValueAtTime(start * 1.75, t + 0.14);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.08 * strength, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.3);
        osc.connect(g);
        g.connect(pingBus);
        osc.start(t);
        osc.stop(t + 2.45);
      } catch (error) { /* o som é um luxo, não uma promessa */ }
    }

    async function enable() {
      if (!built && !build()) {
        btn.disabled = true;
        btn.title = 'Seu navegador não suporta Web Audio';
        return;
      }
      await ctx.resume();
      enabled = true;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0.62, ctx.currentTime, 1.1);
      btn.setAttribute('aria-pressed', 'true');
      btn.setAttribute('aria-label', 'Desligar som do abismo');
      if (label) label.textContent = 'Som';
      window.clearInterval(pingTimer);
      pingTimer = window.setInterval(() => {
        if (!document.hidden) ping(0.45 + Math.random() * 0.5);
      }, 9800);
      window.clearTimeout(pingTimeout);
      pingTimeout = window.setTimeout(() => ping(1), 720);
    }

    function disable() {
      enabled = false;
      if (master && ctx) master.gain.setTargetAtTime(0, ctx.currentTime, 0.45);
      window.clearInterval(pingTimer);
      window.clearTimeout(pingTimeout);
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', 'Ativar som do abismo');
      if (label) label.textContent = 'Som';
    }

    btn.addEventListener('click', async () => {
      try {
        if (enabled) disable();
        else await enable();
      } catch (error) {
        disable();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend();
      else if (enabled) ctx.resume();
    });

    return {
      ping,
      get enabled() { return enabled; },
    };
  })();

  // -------------------------------------------------------------------------
  // Diário de bordo: API Node quando existe; modo local em páginas estáticas
  // -------------------------------------------------------------------------
  const SAMPLES = [
    { id: 'exemplo-1', name: 'Equipe ABISSAL', message: 'A luz daqui não vem do Sol. Vem de quem resolveu descer.', at: null, sample: true },
    { id: 'exemplo-2', name: 'Lia', message: 'Nunca mais vou olhar para o mar do mesmo jeito. Ele é maior do que eu pensava.', at: null, sample: true },
    { id: 'exemplo-3', name: 'Tomás', message: 'Me perdi no escuro e achei um ponto de luz. Acho que era o cursor.', at: null, sample: true },
  ];
  const STORAGE_KEY = 'abissal:diario:v1';

  function initDiary() {
    const form = $('#diary-form');
    if (!form) return;
    const nameInput = $('#diary-name');
    const messageInput = $('#diary-message');
    const hpInput = $('#diary-website');
    const nameError = $('#name-error');
    const messageError = $('#message-error');
    const counter = $('#message-count');
    const submitBtn = $('#diary-submit');
    const statusEl = $('#diary-status');
    const listEl = $('#diary-list');
    const emptyEl = $('#diary-empty');
    const countEl = $('#diary-count');
    const modeEl = $('#diary-mode');
    const modeText = $('span', modeEl);
    const submitLabel = $('span', submitBtn);
    const API_URL = 'api/diary';

    let mode = 'loading';
    let entries = [];
    let submitting = false;

    nameInput.setAttribute('aria-describedby', 'name-error');
    messageInput.setAttribute('aria-describedby', 'message-error');

    function setMode(kind, text) {
      modeEl.dataset.state = kind;
      modeText.textContent = text;
    }

    function setStatus(text, kind = '') {
      statusEl.textContent = text;
      statusEl.dataset.state = kind;
    }

    function setFieldError(input, errorEl, message) {
      errorEl.textContent = message || '';
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        return false;
      }
      input.removeAttribute('aria-invalid');
      return true;
    }

    function validateField(which) {
      if (which === 'name' || which === 'all') {
        const value = nameInput.value.replace(/\s+/g, ' ').trim();
        const message = value.length < 2 ? 'Diga um nome — pelo menos 2 letras.' : value.length > 24 ? 'Use no máximo 24 caracteres.' : '';
        setFieldError(nameInput, nameError, message);
        if (message) return false;
      }
      if (which === 'message' || which === 'all') {
        const value = messageInput.value.replace(/\s+/g, ' ').trim();
        const message = value.length < 2 ? 'Escreva uma linha — pode ser curta.' : value.length > 140 ? 'Use no máximo 140 caracteres.' : '';
        setFieldError(messageInput, messageError, message);
        if (message) return false;
      }
      return true;
    }

    function validateAll() {
      const okName = validateField('name');
      const okMessage = validateField('message');
      return okName && okMessage;
    }

    function loadLocal() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string' && typeof e.message === 'string');
      } catch (error) {
        return [];
      }
    }

    function saveLocal(list) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 120)));
      } catch (error) { /* navegação privada ou cota: segue só em memória */ }
    }

    function sortEntries(list) {
      return list.slice().sort((a, b) => {
        const ta = a.at ? Date.parse(a.at) : 0;
        const tb = b.at ? Date.parse(b.at) : 0;
        return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
      });
    }

    function timeAgo(iso) {
      if (!iso) return '';
      const t = Date.parse(iso);
      if (Number.isNaN(t)) return 'agora';
      const diff = Math.max(0, Date.now() - t) / 1000;
      if (diff < 45) return 'agora';
      if (diff < 3600) return `há ${Math.max(1, Math.floor(diff / 60))} min`;
      if (diff < 86400) return `há ${Math.max(1, Math.floor(diff / 3600))} h`;
      if (diff < 86400 * 7) return `há ${Math.max(1, Math.floor(diff / 86400))} d`;
      try {
        return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(new Date(t)).replace('.', '');
      } catch (error) {
        return 'no diário';
      }
    }

    function initialsOf(name) {
      const first = name.trim().charAt(0);
      return (first || '?').toLocaleUpperCase('pt-BR');
    }

    function makeEntry(entry, markNew) {
      const li = document.createElement('li');
      li.className = 'diary-entry';
      if (entry.sample) li.classList.add('diary-entry--sample');
      if (markNew) li.classList.add('is-new');

      const meta = document.createElement('div');
      meta.className = 'diary-entry__meta';

      const avatar = document.createElement('span');
      avatar.className = 'diary-entry__avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = initialsOf(String(entry.name || ''));

      const name = document.createElement('span');
      name.className = 'diary-entry__name';
      name.textContent = entry.name;

      meta.append(avatar, name);

      if (entry.sample) {
        const tag = document.createElement('span');
        tag.className = 'diary-entry__tag';
        tag.textContent = 'exemplo';
        meta.append(tag);
      } else {
        const time = document.createElement('time');
        time.className = 'diary-entry__time';
        if (entry.at) time.dateTime = entry.at;
        time.textContent = timeAgo(entry.at);
        meta.append(time);
      }

      const text = document.createElement('p');
      text.className = 'diary-entry__text';
      text.textContent = entry.message;

      li.append(meta, text);
      return li;
    }

    function render(markId) {
      const ordered = sortEntries(entries);
      const fragment = document.createDocumentFragment();
      for (const entry of ordered) {
        fragment.append(makeEntry(entry, entry.id === markId));
      }
      listEl.replaceChildren(fragment);
      emptyEl.hidden = ordered.length > 0;
      listEl.hidden = ordered.length === 0;
      countEl.textContent = `${number.format(ordered.length)} ${ordered.length === 1 ? 'linha' : 'linhas'}`;
    }

    function setSubmitting(busy) {
      submitting = busy;
      submitBtn.disabled = busy;
      if (submitLabel) submitLabel.textContent = busy ? 'Registrando…' : 'Registrar no diário';
    }

    async function load() {
      if (window.location.protocol === 'file:') {
        mode = 'local';
        entries = [...loadLocal(), ...SAMPLES];
        setMode('local', 'Modo local · os registros ficam só neste navegador');
        render();
        return;
      }
      try {
        const response = await fetch(API_URL, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!data || !Array.isArray(data.entries)) throw new Error('Resposta inesperada');
        mode = 'remote';
        entries = data.entries;
        setMode('ready', 'Diário compartilhado · salvo aqui no servidor local');
        render();
      } catch (error) {
        mode = 'local';
        entries = [...loadLocal(), ...SAMPLES];
        setMode('local', 'Modo vitrine · os registros ficam só neste navegador');
        render();
      }
    }

    async function submit(event) {
      event.preventDefault();
      if (submitting) return;
      setStatus('');
      if (!validateAll()) {
        const invalid = form.querySelector('[aria-invalid="true"]');
        if (invalid) invalid.focus();
        return;
      }

      const name = nameInput.value.replace(/\s+/g, ' ').trim();
      const message = messageInput.value.replace(/\s+/g, ' ').trim();
      const payload = { name, message, website: hpInput ? hpInput.value : '' };

      setSubmitting(true);
      setStatus('Enviando sua linha…');
      try {
        if (mode === 'remote') {
          const response = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload),
          });
          let data = null;
          try { data = await response.json(); } catch (error) { data = null; }
          if (!response.ok) {
            if (response.status === 429) setStatus('Calma — espere alguns segundos antes de mandar outra linha.', 'error');
            else if (response.status === 400) setStatus((data && data.error) || 'Confira o nome e a mensagem.', 'error');
            else setStatus((data && data.error) || 'Não foi possível registrar. Tente de novo em instantes.', 'error');
            return;
          }
          if (data && data.entry) {
            entries = [data.entry, ...entries.filter((e) => e.id !== data.entry.id)];
            render(data.entry.id);
          } else {
            // honeypot: o servidor aceitou e ignorou; para a pessoa, tudo certo
            setStatus('Linha registrada.', 'success');
            form.reset();
            if (counter) counter.textContent = '0/140';
            return;
          }
        } else {
          const entry = {
            id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            name,
            message,
            at: new Date().toISOString(),
            sample: false,
          };
          const saved = loadLocal();
          saved.unshift(entry);
          saveLocal(saved);
          entries = [...saved, ...SAMPLES];
          render(entry.id);
        }
        form.reset();
        if (counter) counter.textContent = '0/140';
        setStatus('Linha registrada. Ela já está no diário.', 'success');
        if (nameError) nameError.textContent = '';
        if (messageError) messageError.textContent = '';
      } catch (error) {
        setStatus('Não consegui falar com o servidor. Verifique a conexão e tente novamente.', 'error');
      } finally {
        setSubmitting(false);
      }
    }

    nameInput.addEventListener('input', () => {
      if (nameInput.getAttribute('aria-invalid') === 'true') validateField('name');
    });
    messageInput.addEventListener('input', () => {
      if (counter) counter.textContent = `${messageInput.value.length}/140`;
      if (messageInput.getAttribute('aria-invalid') === 'true') validateField('message');
    });
    form.addEventListener('submit', submit);

    load();
  }

  // -------------------------------------------------------------------------
  // Responsividade e ciclo de vida
  // -------------------------------------------------------------------------
  let resizeRaf = 0;
  function onResize() {
    if (resizeRaf) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      measure();
      if (reduced) {
        updateUI(performance.now());
        sea.draw(performance.now(), 0);
      }
    });
  }

  window.addEventListener('resize', onResize, { passive: true });
  reducedQuery.addEventListener('change', () => {
    applyMotionPreference();
  });

  document.fonts?.ready.then(() => {
    measure();
    if (reduced) {
      updateUI(performance.now());
      sea.draw(performance.now(), 0);
    }
  }).catch(() => {});

  // arranque
  measure();
  initAnchors();
  initReveals();
  initMagnetic();
  initDiary();
  applyMotionPreference();
  updateUI(performance.now());
  if (reduced) sea.draw(performance.now(), 0);
  goToInitialHash();
  window.setTimeout(() => { measure(); goToInitialHash(); }, 120);
  window.setTimeout(() => { measure(); }, 900);
})();


(function () {
  const q = new URLSearchParams(location.search);
  const fig = document.getElementById("fig");
  const ctx = fig.getContext("2d");
  const img = new Image();
  let ready = false;
  img.onload = function () { ready = true; render(); };
  img.src = "assets/figure.png";

  // image geometry (source px)
  const IW = 864, IH = 1152;
  const HEAD_Y = 62, FEET_Y = 1012, BODY_CX = 400;
  const BODY_H = 540; // displayed body height when fully risen, px at 900 tall

  function ss(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  // timeline in viewport units u = scrollY / innerHeight
  function state(u) {
    const wave = ss(0.15, 1.2, u);
    const settle = ss(1.1, 2.2, u);
    const cellFade = 1 - ss(2.25, 3.0, u);
    const waterFade = 1 - ss(9.9, 10.9, u) * 0.45;

    // figure rise: 0 hidden, 1 fully risen
    const rise = ss(2.55, 4.2, u);
    // zoom progress 0..1
    const zoom = ss(4.7, 7.0, u);
    const figIn = ss(2.5, 2.8, u);
    const figOut = 1 - ss(5.95, 6.6, u);

    const cats = [
      { id: "c06", a: 7.15, b: 7.5, c: 8.0, d: 8.3 },
      { id: "c07", a: 8.0, b: 8.3, c: 8.8, d: 9.1 },
      { id: "c08", a: 8.8, b: 9.1, c: 9.6, d: 9.9 },
      { id: "c09", a: 9.6, b: 9.9, c: 10.4, d: 10.7 },
    ].map(function (c) { return { id: c.id, o: ss(c.a, c.b, u) * (1 - ss(c.c, c.d, u)) }; });

    const book = ss(10.6, 11.0, u);
    const hero = 1 - ss(0.25, 0.75, u);
    return { wave, settle, cellFade, waterFade, rise, zoom, figA: figIn * figOut, cats, book, hero };
  }

  function waterLineY(W, H, t, settle) {
    // horizon in uv: -0.20 (x=0). screen y from top.
    const hz = -0.20;
    const minS = Math.min(W, H);
    const fragY = hz * minS + 0.5 * H; // from bottom
    return H - fragY;
  }

  function render() {
    const W = window.innerWidth, H = window.innerHeight;
    const dpr = 1;
    if (fig.width !== W || fig.height !== H) { fig.width = W; fig.height = H; }
    const u = q.get("u") != null ? parseFloat(q.get("u")) : window.scrollY / H;
    const st = state(u);
    const t = 6.0 + u * 0.55;
    window.__t = t;
    window.__scrollState = { wave: st.wave, settle: st.settle };

    const wy = waterLineY(W, H, t, st.settle);
    const cx = W * 0.5;

    // figure transform
    const scale0 = BODY_H / (FEET_Y - HEAD_Y);
    const zoomScale = Math.pow(7.5, st.zoom); // 1 -> 7.5
    const s = scale0 * zoomScale;
    // zoom origin: chest of the risen figure, in screen space; camera pushes toward the upper body
    const feetRisen = wy - 4;
    const chestY = feetRisen - BODY_H * 0.62;
    // feet position during rise: starts well below water
    const feetNow = lerp(wy + BODY_H * 1.05, feetRisen, st.rise);
    // during zoom, scale about (cx, chestY): anchor point stays fixed
    const anchorY = lerp(feetNow, chestY, st.zoom > 0 ? 1 : 0);
    const anchorSrcY = lerp(FEET_Y, FEET_Y - (FEET_Y - HEAD_Y) * 0.62, st.zoom > 0 ? 1 : 0);
    // slight drift forward
    const bob = Math.sin(t * 0.7) * 2.0 * st.rise * (1 - st.zoom);

    window.__extra = {
      cellFade: st.cellFade,
      waterFade: st.waterFade,
      rippleX: (cx - W / 2) / Math.min(W, H),
      rippleAmp: st.figA * st.rise * (1 - st.zoom * 0.6),
    };
    if (window.__renderCell) window.__renderCell();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!ready || st.figA <= 0.001) { updateDom(st, u); return; }

    const dx = cx - BODY_CX * s;
    const dy = anchorY + bob - anchorSrcY * s;
    const dw = IW * s, dh = IH * s;

    // reflection on water (only visible part above water, mirrored), soft and faded
    if (st.settle > 0.5) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, wy, W, H - wy); ctx.clip();
      ctx.translate(0, wy); ctx.scale(1, -0.55); ctx.translate(0, -wy);
      ctx.globalAlpha = 0.22 * st.figA * (1 - st.zoom * 0.5);
      ctx.globalCompositeOperation = "lighter";
      ctx.filter = "blur(3px)";
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
      ctx.filter = "none";
    }

    // figure above the water line, with a soft dissolve at the waterline
    const off = document.createElement("canvas");
    off.width = W; off.height = H;
    const o = off.getContext("2d");
    o.globalCompositeOperation = "lighter";
    o.globalAlpha = st.figA;
    o.drawImage(img, dx, dy, dw, dh);
    // mask: keep above water, fade across ~26px around the waterline
    o.globalCompositeOperation = "destination-in";
    const g = o.createLinearGradient(0, wy - 34, 0, wy + 4);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    o.fillStyle = g;
    o.fillRect(0, 0, W, H);
    ctx.drawImage(off, 0, 0);

    // glow where the body meets the water
    const meet = st.figA * ss(0.35, 0.9, st.rise) * (1 - st.zoom);
    if (meet > 0.01) {
      const rg = ctx.createRadialGradient(cx, wy, 0, cx, wy, 150);
      rg.addColorStop(0, "rgba(150,210,255," + (0.32 * meet).toFixed(3) + ")");
      rg.addColorStop(1, "rgba(60,120,220,0)");
      ctx.save(); ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = rg; ctx.fillRect(cx - 160, wy - 160, 320, 320);
      ctx.restore();
    }
    updateDom(st, u);
  }

  function updateDom(st, u) {
    document.getElementById("hero").style.opacity = st.hero;
    st.cats.forEach(function (c) { document.getElementById(c.id).style.opacity = c.o; });
    document.getElementById("book").style.opacity = st.book;
    const apps = document.querySelector('#nav [data-k="apps"]');
    const inApps = st.cats.some(function (c) { return c.o > 0.5; });
    const vw = document.body.dataset.view || "apps";
    apps.className = vw === "apps" ? "on" : "";

    // category copy overlays (match comps)
    const copy = [
      { o: st.cats[0].o, n: "06", t: "Nerve repair" },
      { o: st.cats[1].o, n: "07", t: "Joint<br>degeneration" },
      { o: st.cats[2].o, n: "08", t: "Sports injury" },
      { o: st.cats[3].o, n: "09", t: "Osteoporosis" },
    ];
    const cp = document.getElementById("copy");
    let best = copy[0];
    copy.forEach(function (c) { if (c.o > best.o) best = c; });
    cp.style.opacity = best.o;
    document.getElementById("cey").innerHTML = best.n + " &nbsp;·&nbsp; Applications";
    document.getElementById("cti").innerHTML = best.t;

    // number label for review
    const labels = [
      [1.0, "10", "CELL"],
      [2.5, "11", "APPROACHING THE WATER"],
      [3.5, "12", "WATER SURFACE \u00b7 FIGURE BEGINNING TO RISE"],
      [4.9, "13", "FIGURE RISEN FROM THE WATER"],
      [6.2, "14", "FIGURE ZOOMING IN"],
      [7.15, "15", "FIGURE ZOOMED UNTIL ALMOST GONE"],
      [8.0, "06", "APPLICATIONS \u00b7 NERVE REPAIR"],
      [8.8, "07", "APPLICATIONS \u00b7 JOINT DEGENERATION"],
      [9.6, "08", "APPLICATIONS \u00b7 SPORTS INJURY"],
      [10.6, "09", "APPLICATIONS \u00b7 OSTEOPOROSIS"],
      [99, "16", "BOOK YOUR SERVICE"],
    ];
    let lab = labels[labels.length - 1];
    for (const L of labels) { if (u < L[0]) { lab = L; break; } }
    const num = document.getElementById("num");
    num.innerHTML = "<b>" + lab[1] + "</b>" + lab[2];
    if (q.get("labels") === "0") num.style.display = "none";
    window.__u = u;
  }

  window.addEventListener("scroll", render, { passive: true });
  window.addEventListener("resize", render);
  render();
})();

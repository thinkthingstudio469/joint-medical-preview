(function () {
  const canvas = document.getElementById("cell");
  if (!canvas) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: true,
    premultipliedAlpha: false,
  });

  if (!gl) {
    drawFallback();
    return;
  }

  const vertSrc = `
    attribute vec2 a_pos;
    void main() {
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const fragSrc = `
    precision highp float;

    uniform vec2 u_res;
    uniform float u_time;
    uniform float u_wave;
    uniform float u_settle;
    uniform vec2 u_pointer;
    uniform float u_active;
    uniform float u_radius;
    uniform vec2 u_center;
    uniform float u_cellFade;
    uniform float u_waterFade;
    uniform float u_ripple;
    uniform float u_rippleAmp;
    uniform vec2 u_wavePos[8];
    uniform float u_waveAmp[8];
    uniform float u_waveAge[8];
    uniform float u_waveSpeed[8];

    float hash(vec3 p) {
      p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }

    float noise(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n000 = hash(i);
      float n100 = hash(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash(i + vec3(1.0, 1.0, 1.0));
      float nx00 = mix(n000, n100, f.x);
      float nx10 = mix(n010, n110, f.x);
      float nx01 = mix(n001, n101, f.x);
      float nx11 = mix(n011, n111, f.x);
      return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
    }

    float fbm(vec3 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = p * 2.03 + vec3(1.7, 9.2, 3.1);
        a *= 0.5;
      }
      return v;
    }

    float stars(vec2 uv, float t, float scale, float cutoff, float size) {
      vec2 p = uv * scale;
      vec2 id = floor(p);
      vec2 f = fract(p) - 0.5;
      float rnd = hash(vec3(id, scale));
      vec2 drift = vec2(sin(t * 0.11 + rnd * 8.0), cos(t * 0.09 + rnd * 5.0)) * 0.16;
      float d = length(f - drift);
      float spark = smoothstep(size, 0.0, d) * step(cutoff, rnd);
      return spark * (0.7 + 0.3 * sin(t * 0.8 + rnd * 14.0));
    }

    float horizonAt(float x, float t, float settle) {
      float h = -0.20;
      h += sin(x * 3.4 + t * 0.22) * 0.024 * settle;
      h += sin(x * 7.8 - t * 0.31) * 0.012 * settle;
      h += sin(x * 13.0 + t * 0.17) * 0.006 * settle;
      return h;
    }

    vec3 spaceBackground(vec2 uv, float t, float wave, float settle) {
      vec3 col = vec3(0.012, 0.016, 0.03);
      col += vec3(0.025, 0.04, 0.08) * fbm(vec3(uv * 1.5, t * 0.015));
      float field = stars(uv + vec2(t * 0.006, -t * 0.003), t, 16.0, 0.8, 0.04);
      field += stars(uv - vec2(t * 0.01, t * 0.004), t, 30.0, 0.87, 0.03) * 0.75;
      col += vec3(0.72, 0.84, 1.0) * field;
      col += vec3(0.03, 0.06, 0.1) * sin(uv.y * 6.0 + uv.x * 2.0 + t * 0.15) * wave * 0.25;

      if (settle > 0.001) {
        float hz = horizonAt(uv.x, t, settle);
        float water = smoothstep(hz + 0.025, hz - 0.02, uv.y);
        float crest = smoothstep(0.018, 0.0, abs(uv.y - hz));
        float ripple = 0.5 + 0.5 * sin(uv.x * 14.0 + sin(uv.y * 8.0 + t * 0.3) + t * 0.25);
        vec3 liquid = mix(vec3(0.025, 0.06, 0.12), vec3(0.08, 0.18, 0.32), ripple * 0.55);
        col = mix(col, liquid, water * settle * u_waterFade);
        col += vec3(0.28, 0.55, 0.85) * crest * settle * 0.55 * u_waterFade;
      }
      return col;
    }

    float filaments(vec2 p, float radius, float t) {
      vec2 q = p / max(radius, 0.001);
      vec3 warp = vec3(
        fbm(vec3(q * 1.6, t * 0.03)),
        fbm(vec3(q * 1.6 + 4.2, t * 0.025)),
        t * 0.02
      );
      float n = fbm(vec3(q * 3.4 + warp.xy * 1.4, t * 0.04));
      float n2 = fbm(vec3(q * 6.2 - warp.yx * 1.1, t * 0.05 + 2.0));
      float web = smoothstep(0.028, 0.0, abs(n - 0.5));
      web += smoothstep(0.02, 0.0, abs(n2 - 0.48)) * 0.45;
      return web;
    }

    float tendrils(vec2 uv, vec2 center, float radius, float t, float disturb) {
      vec2 p = uv - center;
      float r = length(p);
      float ang = atan(p.y, p.x);
      float glow = 0.0;
      for (int i = 0; i < 18; i++) {
        float fi = float(i);
        float seed = hash(vec3(fi, 1.7, 4.2));
        float seed2 = hash(vec3(fi, 8.1, 0.6));
        float seed3 = hash(vec3(fi, 2.4, 7.7));
        float base = fi * 0.3491 + (seed - 0.5) * 0.85;
        float sway = sin(t * (0.16 + seed * 0.22) + fi * 1.3) * (0.04 + seed2 * 0.07);
        sway += sin(t * (0.09 + seed3 * 0.08) + seed * 8.0) * 0.035;
        float along = r - radius * 0.97;
        float curve = (seed2 - 0.5) * (along / max(radius, 0.001)) * (0.7 + seed3);
        curve += sin(along * (8.0 + seed * 5.0) + t * (0.22 + seed * 0.18) + fi) * (0.1 + disturb * 0.14) * (along / max(radius, 0.001));
        float a = base + sway;
        float da = abs(atan(sin(ang - a - curve), cos(ang - a - curve)));
        float len = radius * (0.1 + seed * 0.42 + seed3 * 0.1 + disturb * 0.07);
        float width = radius * (0.007 + seed2 * 0.005);
        float radial = da * max(r, 0.001);
        float line = exp(-pow(radial / max(width, 0.0008), 2.0));
        float span = smoothstep(len, len * 0.2, along) * smoothstep(-radius * 0.02, radius * 0.03, along);
        float tip = exp(-pow((along - len) / (radius * 0.03), 2.0)) * 0.8;
        float fade = 0.35 + 0.65 * seed;
        glow += (line * span + tip * line * span) * fade;
      }
      return glow;
    }

    float solarWind(vec2 uv, vec2 center, float radius, float t, float disturb) {
      vec2 p = uv - center;
      float r = length(p);
      float outside = r - radius;
      float band = (outside < -radius * 0.04 || outside > radius * 1.15) ? 0.0 : 1.0;
      float ang = atan(p.y, p.x);
      float n = fbm(vec3(cos(ang) * 1.4 + t * 0.04, sin(ang) * 1.4, outside * 5.5 + t * 0.08));
      float streak = fbm(vec3(cos(ang) * 2.2, sin(ang) * 2.2, t * 0.11));
      float burst = smoothstep(0.28, 0.68, n) * (0.45 + 0.55 * streak);
      float pulse = 0.55 + 0.45 * sin(t * (0.26 + streak * 0.32) + n * 4.2);
      float reach = exp(-max(outside, 0.0) * (1.8 + streak * 1.4));
      float lip = smoothstep(-radius * 0.05, radius * 0.015, outside);
      float wisp = smoothstep(0.48, 0.86, fbm(vec3(cos(ang) * 1.1, sin(ang) * 1.1 + outside * 3.0, t * 0.07)));
      float plume = 0.0;
      for (int i = 0; i < 6; i++) {
        float fi = float(i);
        float seed = hash(vec3(fi, 5.5, 1.9));
        float seed2 = hash(vec3(fi, 1.3, 8.4));
        float ang0 = seed * 6.28318 + sin(t * (0.07 + seed2 * 0.05) + fi) * 0.25;
        float da = abs(atan(sin(ang - ang0), cos(ang - ang0)));
        float len = radius * (0.28 + seed2 * 0.5);
        float lobe = exp(-pow(da / (0.22 + seed * 0.16), 2.0));
        float fall = exp(-max(outside, 0.0) / max(len, 0.001));
        float flicker = 0.45 + 0.55 * sin(t * (0.33 + seed * 0.25) + seed2 * 7.0);
        plume += lobe * fall * flicker * (0.25 + seed * 0.35);
      }
      return (burst * 0.7 + wisp * 0.45 + plume) * pulse * reach * lip * (1.2 + disturb * 0.4) * band;
    }

    float cursorWaves(vec2 uv) {
      float w = 0.0;
      for (int i = 0; i < 8; i++) {
        float age = u_waveAge[i];
        if (age < 0.0) continue;
        float spd = u_waveSpeed[i];
        float d = length(uv - u_wavePos[i]);
        float travel = age * mix(0.04, 0.13, spd);
        float thick = mix(0.016, 0.034, spd);
        float ring = exp(-pow((d - travel) / thick, 2.0));
        float fine = exp(-pow((d - travel * 0.42) / (thick * 0.6), 2.0)) * mix(0.85, 0.3, spd);
        float extra = spd * exp(-pow((d - travel * 1.28) / (thick * 1.15), 2.0));
        extra += spd * spd * exp(-pow((d - travel * 0.72) / thick, 2.0)) * 0.8;
        float env = exp(-age * mix(0.7, 0.38, spd)) * exp(-d * mix(5.2, 1.8, spd));
        w += (ring + fine + extra) * env * u_waveAmp[i] * (0.9 + spd * 0.7);
      }
      return w;
    }

    vec4 drawCell(vec2 uv, vec2 center, float radius, float t, float wave, float settle) {
      vec3 col = vec3(0.0);
      float alpha = 0.0;

      float wind = solarWind(uv, center, radius, t, wave);
      col += vec3(0.38, 0.82, 1.0) * wind * 1.25;
      col += vec3(0.62, 0.45, 1.0) * wind * wind * 0.35;
      alpha = max(alpha, wind * 0.7);

      float tend = tendrils(uv, center, radius, t, wave);
      col += vec3(0.4, 0.9, 1.0) * tend * 0.95;
      alpha = max(alpha, clamp(tend * 0.85, 0.0, 1.0));

      vec2 p = uv - center;
      float ang = atan(p.y, p.x);
      float r = length(p);
      float wobble = sin(ang * 2.0 + t * 0.21) * 0.008 + sin(ang * 5.0 - t * 0.17) * 0.005;
      wobble += wave * 0.028 * sin(ang * 4.0 + t * 0.45 + fbm(vec3(ang, t * 0.1, 1.0)) * 4.0);
      float edge = radius * (1.0 + wobble);

      if (r < edge * 1.03) {
        float z = sqrt(max(edge * edge - min(r, edge) * min(r, edge), 0.0));
        vec3 n = normalize(vec3(p, max(z, 0.0001)));
        float fres = pow(1.0 - max(n.z, 0.0), 1.55);

        vec3 body = vec3(0.03, 0.14, 0.28);
        float tissue = fbm(vec3(p * 5.5 / max(radius, 0.001), t * 0.03));
        body += vec3(0.04, 0.16, 0.28) * tissue;
        float web = filaments(p, radius, t);
        body += vec3(0.2, 0.7, 1.0) * web * (0.35 + fres * 0.25);
        body = mix(body, vec3(0.1, 0.36, 0.58), fres * 0.28);

        vec2 nuc = vec2(sin(t * 0.15) * 0.01, cos(t * 0.12) * 0.008) * radius;
        float nd = length(p - nuc);
        float nucR = radius * 0.36;
        float inNuc = smoothstep(nucR * 1.05, nucR * 0.78, nd);
        float nucShade = smoothstep(nucR, 0.0, nd);
        vec3 purple = mix(vec3(0.22, 0.08, 0.48), vec3(0.58, 0.32, 0.95), nucShade);
        float nucWeb = filaments(p - nuc, nucR, t + 3.0);
        purple += vec3(0.45, 0.3, 0.95) * nucWeb * 0.35;
        float core = smoothstep(nucR * 0.32, 0.0, nd);
        purple += vec3(0.95, 0.9, 1.0) * core * 1.15;
        purple += vec3(0.7, 0.55, 1.0) * smoothstep(nucR * 0.55, nucR * 0.18, nd) * 0.45;
        float nucRim = smoothstep(0.08, 0.0, abs(nd - nucR * 0.92));
        purple += vec3(0.55, 0.75, 1.0) * nucRim * 0.55;
        body = mix(body, purple, inNuc * 0.94);
        body += vec3(0.4, 0.25, 0.85) * smoothstep(nucR * 1.35, nucR * 0.7, nd) * 0.22;

        for (int i = 0; i < 6; i++) {
          float fi = float(i);
          float seed = hash(vec3(fi, 3.3, 1.1));
          float seed2 = hash(vec3(fi, 6.6, 2.2));
          float a = fi * 1.05 + seed * 0.8 + t * (0.035 + seed * 0.03);
          float orbit = radius * (0.46 + seed2 * 0.1);
          vec2 oc = vec2(cos(a), sin(a * 0.9 + seed)) * orbit;
          vec2 q = p - oc;
          float rot = a * 0.35 + seed;
          vec2 rq = vec2(q.x * cos(rot) - q.y * sin(rot), q.x * sin(rot) + q.y * cos(rot));
          vec2 axes = vec2(radius * (0.11 + seed * 0.03), radius * (0.055 + seed2 * 0.02));
          float oval = length(rq / axes);
          float organ = smoothstep(1.08, 0.62, oval);
          float organRim = smoothstep(0.16, 0.0, abs(oval - 0.9));
          vec3 mito = mix(vec3(0.08, 0.28, 0.48), vec3(0.25, 0.72, 0.95), smoothstep(1.0, 0.2, oval));
          body = mix(body, mito, organ * 0.72);
          body += vec3(0.45, 0.9, 1.0) * organRim * 0.7;
          body += vec3(0.2, 0.55, 0.8) * organ * 0.15;
        }

        float ripple = sin((p.x * 8.0 + p.y * 3.5) + t * 0.35 + tissue * 3.0);
        body += vec3(0.06, 0.14, 0.24) * ripple * wave;

        vec3 rim = vec3(0.4, 0.92, 1.0) * pow(fres, 0.72);
        body += rim * 1.05;
        body += vec3(0.65, 0.95, 1.0) * smoothstep(edge * 1.01, edge * 0.9, r) * smoothstep(edge * 0.78, edge * 0.96, r) * 0.35;

        if (u_active > 0.5) {
          float near = smoothstep(radius * 1.9, radius * 0.45, length(u_pointer - center));
          float local = exp(-pow(length(uv - u_pointer) / max(radius * 0.42, 0.001), 2.0));
          body += vec3(0.45, 0.9, 1.0) * near * local * 1.05;
          body += vec3(0.8, 0.6, 1.0) * near * local * 0.28;
        }

        float inside = smoothstep(edge * 1.03, edge * 0.97, r);
        col = mix(col, body, inside * 0.9);
        alpha = max(alpha, inside * 0.92);
      } else if (u_active > 0.5) {
        float near = smoothstep(radius * 1.7, radius * 0.9, length(u_pointer - center));
        float local = exp(-pow(length(uv - u_pointer) / max(radius * 0.5, 0.001), 2.0));
        float halo = smoothstep(radius * 1.2, radius * 0.98, r);
        col += vec3(0.35, 0.8, 1.0) * near * local * halo * 0.45;
      }

      return vec4(col, clamp(alpha, 0.0, 1.0));
    }

    void main() {
      vec2 frag = gl_FragCoord.xy;
      vec2 uv = (frag - 0.5 * u_res) / min(u_res.x, u_res.y);
      float wave = clamp(u_wave, 0.0, 1.0);
      float settle = clamp(u_settle, 0.0, 1.0);
      float t = u_time;

      vec2 center = u_center;
      center.x += sin(t * 0.19) * 0.007 + sin(t * 0.07) * 0.004;
      center.y += cos(t * 0.16) * 0.006 + sin(t * 0.09) * 0.003;
      float radius = u_radius * (1.0 + sin(t * 0.27) * 0.01 + sin(t * 0.13) * 0.005);

      vec3 col = spaceBackground(uv, t, wave, settle);
      float cellFade = clamp(u_cellFade, 0.0, 1.0);
      if (cellFade > 0.001) {
        vec4 cell = drawCell(uv, center, radius, t, wave * (1.0 - settle * 0.4), settle);
        col = mix(col, cell.rgb, cell.a * cellFade);
        col += cell.rgb * cell.a * 0.12 * cellFade;
      }

      float waves = cursorWaves(uv);
      waves = waves / (1.0 + waves * 0.55);
      col += vec3(0.48, 0.82, 1.0) * waves * 0.85;
      col += vec3(0.82, 0.93, 1.0) * waves * 0.22;

      if (settle > 0.001) {
        float hz = horizonAt(uv.x, t, settle);
        if (uv.y < hz + 0.01) {
          vec2 mirrored = vec2(uv.x, 2.0 * hz - uv.y);
          mirrored.x += sin(uv.y * 22.0 + t * 0.4) * 0.01 * settle;
          if (cellFade > 0.001) {
            vec4 reflected = drawCell(mirrored, center, radius, t, wave * 0.2, settle);
            float fade = smoothstep(hz, hz - 0.32, uv.y) * settle;
            col = mix(col, col * 0.4 + reflected.rgb * vec3(0.55, 0.75, 1.0), fade * reflected.a * 0.75 * cellFade * u_waterFade);
          }
          // subtle reflection of the figure's light on the water
          float depth = hz - uv.y;
          float spread = 0.10 + depth * 0.9;
          float streak = exp(-pow((uv.x - u_ripple) / spread, 2.0));
          float shimmer = 0.55 + 0.45 * sin(depth * 90.0 + sin(uv.x * 30.0 + t * 0.6) * 1.5 - t * 1.2);
          float fall = exp(-depth * 7.0);
          col += vec3(0.30, 0.58, 0.95) * streak * fall * shimmer * u_rippleAmp * settle * 0.42;
          // soft expanding rings where the figure meets the water
          float rr = length(vec2((uv.x - u_ripple) * 1.0, depth * 3.2));
          float ring = sin(rr * 70.0 - t * 1.6) * 0.5 + 0.5;
          ring = pow(ring, 6.0) * exp(-rr * 5.0);
          col += vec3(0.35, 0.62, 1.0) * ring * u_rippleAmp * settle * 0.35;
        } else {
          float up = uv.y - hz;
          float streak = exp(-pow((uv.x - u_ripple) / 0.16, 2.0)) * exp(-up * 9.0);
          col += vec3(0.25, 0.50, 0.9) * streak * u_rippleAmp * settle * 0.18;
        }
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  const vs = compile(gl.VERTEX_SHADER, vertSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    drawFallback();
    return;
  }

  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    drawFallback();
    return;
  }
  gl.useProgram(program);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const u = {
    res: gl.getUniformLocation(program, "u_res"),
    time: gl.getUniformLocation(program, "u_time"),
    wave: gl.getUniformLocation(program, "u_wave"),
    settle: gl.getUniformLocation(program, "u_settle"),
    pointer: gl.getUniformLocation(program, "u_pointer"),
    active: gl.getUniformLocation(program, "u_active"),
    radius: gl.getUniformLocation(program, "u_radius"),
    center: gl.getUniformLocation(program, "u_center"),
    cellFade: gl.getUniformLocation(program, "u_cellFade"),
    waterFade: gl.getUniformLocation(program, "u_waterFade"),
    ripple: gl.getUniformLocation(program, "u_ripple"),
    rippleAmp: gl.getUniformLocation(program, "u_rippleAmp"),
    wavePos: gl.getUniformLocation(program, "u_wavePos"),
    waveAmp: gl.getUniformLocation(program, "u_waveAmp"),
    waveAge: gl.getUniformLocation(program, "u_waveAge"),
    waveSpeed: gl.getUniformLocation(program, "u_waveSpeed"),
  };

  const pointer = { x: 0, y: 0, active: 0, speed: 0 };
  const waves = [];
  let last = null;
  let lastSpawn = 0;
  const start = performance.now();
  let raf = 0;

  function smoothstep(edge0, edge1, x) {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function scrollState() {
    return window.__scrollState || { wave: 0, settle: 0 };
  }

  function layout(wave, settle) {
    const mobile = window.innerWidth < 768;
    const base = mobile ? 0.36 : 0.31;
    const grown = base * (1.0 + wave * 0.38);
    const settled = mobile ? 0.2 : 0.18;
    const radius = grown * (1 - settle) + settled * settle;
    const cyTop = mobile ? 0.05 : 0.015;
    const cyEnd = -0.2 + settled * 0.72;
    return {
      radius: radius,
      cx: 0,
      cy: cyTop * (1 - settle) + cyEnd * settle,
    };
  }

  function toUv(clientX, clientY) {
    const minSide = Math.min(window.innerWidth, window.innerHeight);
    return {
      x: (clientX - window.innerWidth / 2) / minSide,
      y: (window.innerHeight / 2 - clientY) / minSide,
    };
  }

  function spawnWave(clientX, clientY, speed, now) {
    const uv = toUv(clientX, clientY);
    waves.push({
      x: uv.x,
      y: uv.y,
      amp: 0.48 + speed * 0.85,
      speed: speed,
      born: now,
    });
    if (waves.length > 8) waves.shift();
  }

  function setPointer(clientX, clientY, active, now) {
    const uv = toUv(clientX, clientY);
    pointer.x = uv.x;
    pointer.y = uv.y;
    pointer.active = active ? 1 : 0;

    if (last) {
      const dt = Math.max(8, now - last.t);
      const dist = Math.hypot(clientX - last.x, clientY - last.y);
      const instant = Math.min(1, dist / dt / 1.45);
      pointer.speed += (instant - pointer.speed) * 0.22;
      const gap = pointer.speed > 0.5 ? 22 : pointer.speed > 0.18 ? 40 : 64;
      if (active && dist > 0.8 && now - lastSpawn > gap) {
        spawnWave(clientX, clientY, pointer.speed, now);
        lastSpawn = now;
      }
    }
    last = { x: clientX, y: clientY, t: now };
    if (reduced) frame(now);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(window.innerWidth * dpr);
    const h = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  function frame(now) {
    resize();
    const clock = performance.now();
    const state = scrollState();
    const lay = layout(state.wave, state.settle);
    const t = window.__t != null ? window.__t : reduced ? 4.0 : (clock - start) / 1000;

    for (let i = waves.length - 1; i >= 0; i--) {
      if ((clock - waves[i].born) / 1000 > 3.2) waves.splice(i, 1);
    }

    const pos = new Float32Array(16);
    const amp = new Float32Array(8);
    const age = new Float32Array(8);
    const spd = new Float32Array(8);
    for (let i = 0; i < 8; i++) {
      const wave = waves[i];
      if (!wave) {
        age[i] = -1;
        continue;
      }
      pos[i * 2] = wave.x;
      pos[i * 2 + 1] = wave.y;
      amp[i] = wave.amp;
      age[i] = Math.max(0, (clock - wave.born) / 1000);
      spd[i] = wave.speed;
    }

    pointer.speed *= 0.97;

    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform1f(u.time, t);
    gl.uniform1f(u.wave, state.wave);
    gl.uniform1f(u.settle, state.settle);
    gl.uniform2f(u.pointer, pointer.x, pointer.y);
    gl.uniform1f(u.active, pointer.active);
    gl.uniform1f(u.radius, lay.radius);
    gl.uniform2f(u.center, lay.cx, lay.cy);
    const ex = window.__extra || {};
    gl.uniform1f(u.cellFade, ex.cellFade == null ? 1 : ex.cellFade);
    gl.uniform1f(u.waterFade, ex.waterFade == null ? 1 : ex.waterFade);
    gl.uniform1f(u.ripple, ex.rippleX || 0);
    gl.uniform1f(u.rippleAmp, ex.rippleAmp || 0);
    gl.uniform2fv(u.wavePos, pos);
    gl.uniform1fv(u.waveAmp, amp);
    gl.uniform1fv(u.waveAge, age);
    gl.uniform1fv(u.waveSpeed, spd);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!reduced) raf = requestAnimationFrame(frame);
  }

  window.addEventListener("resize", function () {
    if (reduced) frame(performance.now());
  });
  window.addEventListener(
    "scroll",
    function () {
      if (reduced) frame(performance.now());
    },
    { passive: true }
  );

  window.addEventListener(
    "pointermove",
    function (event) {
      setPointer(event.clientX, event.clientY, true, performance.now());
    },
    { passive: true }
  );
  window.addEventListener(
    "pointerdown",
    function (event) {
      setPointer(event.clientX, event.clientY, true, performance.now());
    },
    { passive: true }
  );
  window.addEventListener(
    "pointerup",
    function (event) {
      if (event.pointerType !== "mouse") {
        pointer.active = 0;
        if (reduced) frame(performance.now());
      }
    },
    { passive: true }
  );

  document.addEventListener("visibilitychange", function () {
    if (reduced) return;
    if (document.hidden) cancelAnimationFrame(raf);
    else raf = requestAnimationFrame(frame);
  });

  window.__renderCell = function () { frame(performance.now()); };
  frame(performance.now());

  function drawFallback() {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    function paint() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#05070b";
      ctx.fillRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h * 0.46;
      const r = Math.min(w, h) * 0.28;
      const g = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      g.addColorStop(0, "#d9c8ff");
      g.addColorStop(0.35, "#6a4ad0");
      g.addColorStop(0.8, "#1a6ea8");
      g.addColorStop(1, "#7fe7ff");
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
    }
    paint();
    window.addEventListener("resize", paint);
  }
})();

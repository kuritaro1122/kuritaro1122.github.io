// KuriTaro Lab — tiny isometric voxel renderer (Canvas 2D, no dependencies)
//
// Shows MagicaVoxel (.vox) models listed on the canvas:
//   <canvas id="voxel" data-models='[
//     {"src": "models/island.vox"},
//     {"src": "models/ship.vox", "y": 12, "bob": 0.5}
//   ]'></canvas>
// Per-model options (units = voxels, y = up):
//   x / y / z   offset from the centre
//   bob         up-and-down float amplitude; bobSpeed (rad/s, default 1.6)
//   orbit       circle the centre at this radius; speed (rad/s, default 0.4), phase (degrees)
//   forward     "+x" "-x" "+y" "-y" "+z" "-z": the model's front; an orbiting model then
//               turns to face the way it is moving
//   roll        spin around that front axis (rad/s; needs forward)
//   light       brightness multiplier for the model's colours (default 1)
// {"builtin": "island", "radius": 12} adds the procedural floating island.
// If no models are listed or loading fails, the built-in island scene is shown.
(() => {
  const canvas = document.getElementById("voxel");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const key = (x, y, z) => x + "," + y + "," + z;

  // =========================================================
  // .vox parser (MagicaVoxel)
  // =========================================================
  function parseVox(buf) {
    const dv = new DataView(buf);
    const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
    if (str(0, 4) !== "VOX ") throw new Error("not a .vox file");

    const sizes = [], models = [], nodes = {};
    let palette = null;

    const readDict = (o) => {
      const n = dv.getInt32(o, true); o += 4;
      const d = {};
      for (let i = 0; i < n; i++) {
        const kl = dv.getInt32(o, true); o += 4;
        const k = str(o, kl); o += kl;
        const vl = dv.getInt32(o, true); o += 4;
        d[k] = str(o, vl); o += vl;
      }
      return [d, o];
    };

    let o = 8; // after "VOX " + version
    // MAIN chunk header
    o += 12;
    while (o < buf.byteLength) {
      const id = str(o, 4);
      const len = dv.getInt32(o + 4, true);
      const childLen = dv.getInt32(o + 8, true);
      let p = o + 12;
      if (id === "SIZE") {
        sizes.push([dv.getInt32(p, true), dv.getInt32(p + 4, true), dv.getInt32(p + 8, true)]);
      } else if (id === "XYZI") {
        const n = dv.getInt32(p, true);
        const vox = new Uint8Array(buf, p + 4, n * 4);
        models.push(vox);
      } else if (id === "RGBA") {
        palette = [];
        for (let i = 0; i < 256; i++) {
          const r = dv.getUint8(p + i * 4), g = dv.getUint8(p + i * 4 + 1), b = dv.getUint8(p + i * 4 + 2);
          palette.push("#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1));
        }
      } else if (id === "nTRN") {
        const nid = dv.getInt32(p, true); p += 4;
        let attr; [attr, p] = readDict(p);
        const child = dv.getInt32(p, true); p += 4;
        p += 8; // reserved, layer
        const frames = dv.getInt32(p, true); p += 4;
        let f = {};
        if (frames > 0) [f, p] = readDict(p);
        nodes[nid] = { type: "T", child, t: f._t ? f._t.split(" ").map(Number) : [0, 0, 0], r: f._r ? Number(f._r) : null, hidden: attr._hidden === "1" };
      } else if (id === "nGRP") {
        const nid = dv.getInt32(p, true); p += 4;
        [, p] = readDict(p);
        const n = dv.getInt32(p, true); p += 4;
        const children = [];
        for (let i = 0; i < n; i++) children.push(dv.getInt32(p + i * 4, true));
        nodes[nid] = { type: "G", children };
      } else if (id === "nSHP") {
        const nid = dv.getInt32(p, true); p += 4;
        [, p] = readDict(p);
        const n = dv.getInt32(p, true); p += 4;
        const ms = [];
        for (let i = 0; i < n; i++) { ms.push(dv.getInt32(p, true)); p += 4; [, p] = readDict(p); }
        nodes[nid] = { type: "S", models: ms };
      }
      o += 12 + len + childLen;
    }

    const color = (i) => (palette ? palette[(i - 1) & 255] : "#c8cbe0");

    // rotation byte -> 3x3 matrix (rows)
    const rotMat = (r) => {
      const i0 = r & 3, i1 = (r >> 2) & 3, i2 = 3 - i0 - i1;
      const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      m[0][i0] = r & 16 ? -1 : 1;
      m[1][i1] = r & 32 ? -1 : 1;
      m[2][i2] = r & 64 ? -1 : 1;
      return m;
    };
    const mul = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
    const apply = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
    const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

    const out = [];
    const emit = (mi, R, T) => {
      const [sx, sy, sz] = sizes[mi];
      const v = models[mi];
      for (let i = 0; i < v.length; i += 4) {
        // MagicaVoxel pivots models around floor(size / 2)
        const local = [v[i] - Math.floor(sx / 2), v[i + 1] - Math.floor(sy / 2), v[i + 2] - Math.floor(sz / 2)];
        const w = apply(R, local);
        // MagicaVoxel is z-up; convert to y-up (x, z, -y)
        out.push({ x: w[0] + T[0], y: w[2] + T[2], z: -(w[1] + T[1]), c: color(v[i + 3]) });
      }
    };

    if (nodes[0]) {
      const walk = (id, R, T) => {
        const n = nodes[id];
        if (!n) return;
        if (n.type === "T") {
          if (n.hidden) return;
          const R2 = n.r != null ? mul(R, rotMat(n.r)) : R;
          const t = apply(R, n.t);
          walk(n.child, R2, [T[0] + t[0], T[1] + t[1], T[2] + t[2]]);
        } else if (n.type === "G") {
          n.children.forEach((c) => walk(c, R, T));
        } else if (n.type === "S") {
          n.models.forEach((m) => emit(m, R, T));
        }
      };
      walk(0, I, [0, 0, 0]);
    } else {
      models.forEach((_, i) => emit(i, I, [0, 0, 0]));
    }
    // round (rotated pivots can land on .5) and dedupe
    const map = new Map();
    for (const p of out) {
      p.x = Math.round(p.x); p.y = Math.round(p.y); p.z = Math.round(p.z);
      map.set(key(p.x, p.y, p.z), p);
    }
    return [...map.values()];
  }

  // =========================================================
  // built-in fallback scene
  // =========================================================
  let seed = 1122;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const C = {
    grass: "#7ed957", grass2: "#6cc447", dirt: "#9a6a3e", dirt2: "#86592f",
    stone: "#6f7591", stone2: "#5c6280", trunk: "#7a4e2a", leaf: "#3fae4a", leaf2: "#55c25a",
    flower: "#ff5fa2", flower2: "#ffd166", water: "#3fd6ff",
    hull: "#e9ecf7", hull2: "#b9bfd6", cockpit: "#3fd6ff", wing: "#ff5fa2", engine: "#b8ff3c",
  };

  function buildIsland(R = 8) {
    const map = new Map();
    const set = (x, y, z, c) => map.set(key(x, y, z), { x, y, z, c });
    const k = R / 8, tops = {};
    for (let x = -R; x <= R; x++) {
      for (let z = -R; z <= R; z++) {
        const d = Math.hypot(x, z) + Math.sin(x * 1.3 / k + z * 0.7 / k) * 0.6 * k;
        if (d > R) continue;
        let top = Math.round(1 + Math.sin(x * 0.5 / k) * 0.9 * k + Math.cos(z * 0.45 / k + 1) * 0.9 * k);
        if (d > R - 1.5) top = Math.min(top, 0);
        top = Math.max(0, top);
        const bottom = -Math.round((R - d) * 0.85 + 1 + rnd() * 1.4 * k);
        tops[x + "," + z] = top;
        for (let y = bottom; y <= top; y++) {
          let c;
          if (y === top) c = rnd() < 0.5 ? C.grass : C.grass2;
          else if (y >= top - 2) c = rnd() < 0.5 ? C.dirt : C.dirt2;
          else c = rnd() < 0.5 ? C.stone : C.stone2;
          set(x, y, z, c);
        }
      }
    }
    for (const [px, pz] of [[2, -1], [3, -1], [2, 0], [3, 0], [4, 0], [3, 1]]) {
      const x = Math.round(px * k), z = Math.round(pz * k);
      const t = tops[x + "," + z];
      if (t !== undefined) set(x, t, z, C.water);
    }
    for (const [qx, qz] of [[-4, -3], [-2, 4], [4, 4], [-5, 2], [5, -4], [0, -6]].slice(0, k > 1.4 ? 6 : 4)) {
      const tx = Math.round(qx * k), tz = Math.round(qz * k);
      const t = tops[tx + "," + tz];
      if (t === undefined) continue;
      for (let y = t + 1; y <= t + 3; y++) set(tx, y, tz, C.trunk);
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (let y = t + 3; y <= t + 4; y++)
            if (!(dx === 0 && dz === 0 && y === t + 3)) set(tx + dx, y, tz + dz, rnd() < 0.5 ? C.leaf : C.leaf2);
      set(tx, t + 5, tz, C.leaf2);
    }
    for (let i = 0; i < 14 * k * k; i++) {
      const x = Math.round((rnd() - 0.5) * 12 * k), z = Math.round((rnd() - 0.5) * 12 * k);
      const t = tops[x + "," + z];
      if (t === undefined || map.has(key(x, t + 1, z)) || map.get(key(x, t, z))?.c === C.water) continue;
      set(x, t + 1, z, rnd() < 0.5 ? C.flower : C.flower2);
    }
    return [...map.values()];
  }

  function buildShip() {
    const v = [];
    const add = (x, y, z, c, glow) => v.push({ x, y, z, c, glow });
    for (let x = -3; x <= 3; x++) add(x, 0, 0, C.hull);
    add(4, 0, 0, C.hull2);
    for (let x = -2; x <= 1; x++) add(x, 1, 0, C.hull2);
    add(1, 1, 0, C.cockpit); add(2, 1, 0, C.cockpit);
    add(-3, 1, 0, C.wing); add(-3, 2, 0, C.wing);
    for (const s of [-1, 1]) {
      add(0, 0, s, C.hull2); add(-1, 0, s, C.hull2);
      add(-1, 0, 2 * s, C.wing); add(-2, 0, 2 * s, C.wing);
      add(-2, 0, 3 * s, C.wing);
      add(-4, 0, s, C.engine, true);
    }
    add(-4, 0, 0, C.hull2);
    return v;
  }

  // =========================================================
  // scene objects
  // =========================================================
  const DIRS = { px: [1, 0, 0], nx: [-1, 0, 0], py: [0, 1, 0], pz: [0, 0, 1], nz: [0, 0, -1], ny: [0, -1, 0] };
  // 90° turns that bring each axis to +x (site axes, y = up)
  const TO_PX = {
    "+x": (v) => [v.x, v.y, v.z],
    "-x": (v) => [-v.x, v.y, -v.z],
    "+z": (v) => [v.z, v.y, -v.x],
    "-z": (v) => [-v.z, v.y, v.x],
    "+y": (v) => [v.y, -v.x, v.z],
    "-y": (v) => [-v.y, v.x, v.z],
  };
  function scaleHex(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (x) => Math.min(255, Math.round(x * k));
    return "#" + ((1 << 24) | (ch((n >> 16) & 255) << 16) | (ch((n >> 8) & 255) << 8) | ch(n & 255)).toString(16).slice(1);
  }
  function makeObject(voxels, opt = {}) {
    const turn = TO_PX[opt.forward];
    if (turn) voxels = voxels.map((v) => { const [x, y, z] = turn(v); return { ...v, x, y, z }; });
    if (opt.light && opt.light !== 1) voxels = voxels.map((v) => ({ ...v, c: scaleHex(v.c, opt.light) }));
    const solid = new Set(voxels.map((v) => key(v.x, v.y, v.z)));
    const visible = [];
    for (const v of voxels) {
      let open = false;
      if (v.hide && !turn) { // precomputed (the data leaves out enclosed voxels)
        open = true;
      } else {
        v.hide = {};
        for (const [k, d] of Object.entries(DIRS)) {
          v.hide[k] = solid.has(key(v.x + d[0], v.y + d[1], v.z + d[2]));
          if (!v.hide[k]) open = true;
        }
      }
      if (open) { prep(v); visible.push(v); } // fully enclosed voxels are never drawn
    }
    let rad = 0, rad3 = 0;
    for (const v of visible) {
      rad = Math.max(rad, Math.hypot(v.x, v.z) + 0.9);
      rad3 = Math.max(rad3, Math.hypot(v.x, v.y, v.z) + 0.9);
    }
    const roll = turn ? opt.roll || 0 : 0;
    return {
      voxels: visible, rad: roll ? rad3 : rad, rad3, roll,
      x: opt.x || 0, y: opt.y || 0, z: opt.z || 0, bob: opt.bob || 0, bobSpeed: opt.bobSpeed ?? 1.6,
      orbit: opt.orbit || 0, speed: opt.speed ?? 0.4, phase: ((opt.phase || 0) * Math.PI) / 180,
      face: !!turn,
      cs: { cx: new Float32Array(8), cy: new Float32Array(8), vis: [true, true, true, true, true, false], tone: [0, 1, 2, 3, 4, 5], m: new Float32Array(9), rolled: !!roll },
    };
  }
  // current offset of an object at time t (orbiting objects circle the centre)
  function place(o, t) {
    if (o.motion) { const m = o.motion(t); return [o.x + m[0], o.y + m[1], o.z + m[2]]; }
    const bob = reduce || !o.bob ? 0 : Math.sin(t * o.bobSpeed + o.phase) * o.bob;
    if (!o.orbit) return [o.x, o.y + bob, o.z];
    const a = o.phase + (reduce ? 0 : t * o.speed);
    return [o.x + Math.cos(a) * o.orbit, o.y + bob, o.z + Math.sin(a) * o.orbit];
  }

  // heading of an object that faces its direction of travel (0 = model as authored)
  function yawOf(o, t) {
    if (!o.face || !o.orbit) return 0;
    const a = o.phase + (reduce ? 0 : t * o.speed);
    return a + (o.speed >= 0 ? Math.PI / 2 : -Math.PI / 2);
  }

  let objects = [];
  let sparks = [];

  function useFallback() {
    objects = [makeObject(buildIsland()), makeObject(buildShip(), { y: 11, bob: 0.5 })];
    sparks = Array.from({ length: 10 }, (_, i) => ({
      a: (i / 10) * Math.PI * 2, r: 10 + rnd() * 3, y: -2 + rnd() * 8, sp: 0.2 + rnd() * 0.3,
      c: [C.flower, C.water, C.engine, C.flower2][i % 4], s: 0.45,
    }));
    for (const p of sparks) { p.v = { c: p.c, glow: true }; prep(p.v); }
    fit();
  }

  // bounds used to scale the scene to the canvas
  let rMax = 10, yMin = -8, yMax = 12;
  function fit() {
    rMax = 1; yMin = Infinity; yMax = -Infinity;
    for (const o of objects) {
      rMax = Math.max(rMax, Math.hypot(o.x, o.z) + o.orbit + o.rad);
      if (o.roll) {
        yMin = Math.min(yMin, o.y - o.bob - o.rad3);
        yMax = Math.max(yMax, o.y + o.bob + o.rad3);
      } else for (const v of o.voxels) {
        yMin = Math.min(yMin, v.y + o.y - o.bob - 0.5);
        yMax = Math.max(yMax, v.y + o.y + o.bob + 0.5);
      }
    }
    for (const p of sparks) rMax = Math.max(rMax, p.r + 0.5);
    resize();
  }

  // =========================================================
  // renderer
  // =========================================================
  const shadeCache = new Map();
  const SHADE = { py: 1, px: 0.62, nx: 0.86, pz: 0.74, nz: 0.9, ny: 0.5 };
  function shade(hex, face, glow) {
    const k = hex + face + (glow ? "g" : "");
    let s = shadeCache.get(k);
    if (s) return s;
    const n = parseInt(hex.slice(1), 16);
    const m = glow ? 1 : SHADE[face];
    s = `rgb(${((n >> 16) & 255) * m | 0},${((n >> 8) & 255) * m | 0},${(n & 255) * m | 0})`;
    shadeCache.set(k, s);
    return s;
  }
  // brightness given as a level 0..64 (used by rolling objects, whose faces turn smoothly)
  function shadeLv(hex, lv, glow) {
    const k = hex + "L" + lv + (glow ? "g" : "");
    let s = shadeCache.get(k);
    if (s) return s;
    const n = parseInt(hex.slice(1), 16);
    const m = glow ? 1 : lv / 64;
    s = `rgb(${((n >> 16) & 255) * m | 0},${((n >> 8) & 255) * m | 0},${(n & 255) * m | 0})`;
    shadeCache.set(k, s);
    return s;
  }

  let theta = 0.6;
  let phi = 0.62, cp = Math.cos(phi), sp = Math.sin(phi);
  const setTilt = (a) => { phi = a; cp = Math.cos(a); sp = Math.sin(a); };
  let W = 0, H = 0, S = 1, cx = 0, cy = 0, dpr = 1;

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    // projected extents for any rotation: x in [-r, r], screenY in [top, bottom]
    const top = -yMax * cp - rMax * sp, bottom = -yMin * cp + rMax * sp;
    S = Math.min((W * 0.92) / (2 * rMax), (H * 0.92) / (bottom - top));
    cx = W / 2;
    cy = H / 2 - ((top + bottom) / 2) * S;
  }

  // per-voxel shaded colours + hidden-face bitmask, computed once
  // face order: 0 top(py) 1 px 2 nx 3 pz 4 nz 5 bottom(ny, only seen on rolling objects)
  function prep(v) {
    const g = v.glow;
    v.sh = [shade(v.c, "py", g), shade(v.c, "px", g), shade(v.c, "nx", g), shade(v.c, "pz", g), shade(v.c, "nz", g), shade(v.c, "ny", g)];
    const h = v.hide || {};
    v.m = (h.py ? 1 : 0) | (h.px ? 2 : 0) | (h.nx ? 4 : 0) | (h.pz ? 8 : 0) | (h.nz ? 16 : 0) | (h.ny ? 32 : 0);
  }
  // cube corner index = (x>0) | (y>0)<<1 | (z>0)<<2
  const FACE = [[2, 3, 7, 6], [1, 3, 7, 5], [0, 2, 6, 4], [4, 5, 7, 6], [0, 1, 3, 2], [0, 1, 5, 4]];
  const NORMAL = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]];
  const DRAW_ORDER = [1, 2, 3, 4, 0]; // sides first, top last
  const ROLL_ORDER = [0, 1, 2, 3, 4, 5];
  // tiny voxels turning on every axis shimmer when neighbouring faces differ a lot in
  // brightness, so rolling objects get a softer light
  const ROLL_CONTRAST = 0.4;
  const SEAM_PX = 0.7;                // overlap in CSS px so anti-aliased face edges never let the background through
  const cxs = new Float32Array(8), cys = new Float32Array(8);
  const baseCS = { cx: cxs, cy: cys, vis: [true, true, true, true, true] };
  // project the 8 corners of a unit cube seen at angle a
  function corners(cs, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const h = 0.5 + SEAM_PX / S;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? h : -h, y = i & 2 ? h : -h, z = i & 4 ? h : -h;
      cs.cx[i] = (x * c - z * s) * S;
      cs.cy[i] = (-y * cp + (x * s + z * c) * sp) * S;
    }
    cs.vis[1] = s > 0; cs.vis[2] = s < 0; cs.vis[3] = c > 0; cs.vis[4] = c < 0;
  }

  // corners of a unit cube under model rotation m (3x3, row-major), seen at angle a;
  // also which faces point at the camera and which world-axis shade each face takes
  function cornersRot(cs, m, a) {
    const c = Math.cos(a), s = Math.sin(a), h = 0.5 + SEAM_PX / S;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? h : -h, y = i & 2 ? h : -h, z = i & 4 ? h : -h;
      const X = m[0] * x + m[1] * y + m[2] * z, Y = m[3] * x + m[4] * y + m[5] * z, Z = m[6] * x + m[7] * y + m[8] * z;
      cs.cx[i] = (X * c - Z * s) * S;
      cs.cy[i] = (-Y * cp + (X * s + Z * c) * sp) * S;
    }
    const vx = s * cp, vy = sp, vz = c * cp; // towards the camera
    for (let f = 0; f < 6; f++) {
      const [nx, ny, nz] = NORMAL[f];
      const X = m[0] * nx + m[1] * ny + m[2] * nz, Y = m[3] * nx + m[4] * ny + m[5] * nz, Z = m[6] * nx + m[7] * ny + m[8] * nz;
      cs.vis[f] = X * vx + Y * vy + Z * vz > 1e-4;
      // blend the fixed per-axis shades by how much the face points along each axis
      const b = X * X * (X > 0 ? SHADE.px : SHADE.nx) + Y * Y * (Y > 0 ? SHADE.py : SHADE.ny) + Z * Z * (Z > 0 ? SHADE.pz : SHADE.nz);
      cs.tone[f] = Math.round((0.92 + (b - 0.82) * ROLL_CONTRAST) * 64);
    }
  }

  // Static objects (no orbit / bob) are painted once into an offscreen layer and only
  // repainted when the camera angle or size changes; moving objects are painted every frame.
  const layer = document.createElement("canvas");
  const lctx = layer.getContext("2d");
  let layerKey = "";

  function collect(list, objs, t, c, s, withSparks) {
    let n = 0;
    const push = (v, x, y, z, k, ref, cs) => {
      const it = list[n] || (list[n] = {});
      it.v = v; it.x = x; it.y = y; it.z = z; it.k = k; it.cs = cs; it.spr = null;
      it.d = (x * s + z * c) * cp + y * sp;
      it.ref = ref; // depth of the owning object's centre (for layering)
      it.i = n;     // tie-break so equal depths keep a stable order
      n++;
    };
    for (const o of objs) {
      const [ox, oy, oz] = place(o, t);
      const ref = (ox * s + oz * c) * cp + oy * sp;
      // translation-only objects are drawn as one cached image (rolling ones only while still)
      if (o.sprite && !(o.rollAt && o.rollAt(t) !== 0)) {
        const it = list[n] || (list[n] = {});
        it.spr = o; it.x = ox; it.y = oy; it.z = oz; it.d = ref; it.ref = ref; it.i = n;
        n++;
        continue;
      }
      const vs = o.voxels;
      if (o.roll) {
        // roll about the front (+x) axis, then turn to the heading
        const yaw = yawOf(o, t), yc = Math.cos(yaw), ys = Math.sin(yaw);
        const r = o.rollAt ? o.rollAt(t) : reduce ? 0 : t * o.roll, rc = Math.cos(r), rs = Math.sin(r);
        const m = o.cs.m;
        m[0] = yc; m[1] = -ys * rs; m[2] = -ys * rc;
        m[3] = 0;  m[4] = rc;       m[5] = -rs;
        m[6] = ys; m[7] = yc * rs;  m[8] = yc * rc;
        cornersRot(o.cs, m, theta);
        for (let i = 0; i < vs.length; i++) {
          const v = vs[i];
          push(v, m[0] * v.x + m[1] * v.y + m[2] * v.z + ox, m[3] * v.x + m[4] * v.y + m[5] * v.z + oy, m[6] * v.x + m[7] * v.y + m[8] * v.z + oz, 1, ref, o.cs);
        }
      } else if (o.face) {
        const yaw = yawOf(o, t), yc = Math.cos(yaw), ys = Math.sin(yaw);
        corners(o.cs, theta + yaw);
        for (let i = 0; i < vs.length; i++) {
          const v = vs[i];
          push(v, v.x * yc - v.z * ys + ox, v.y + oy, v.x * ys + v.z * yc + oz, 1, ref, o.cs);
        }
      } else {
        const k = o.k || 1;
        for (let i = 0; i < vs.length; i++) { const v = vs[i]; push(v, v.x * k + ox, v.y * k + oy, v.z * k + oz, k, ref, baseCS); }
      }
    }
    if (withSparks) for (const p of sparks) {
      const a = p.a + (reduce ? 0 : t * p.sp);
      const x = Math.cos(a) * p.r, y = p.y + Math.sin(t + p.a) * 0.6, z = Math.sin(a) * p.r;
      push(p.v, x, y, z, p.s, (x * s + z * c) * cp + y * sp, baseCS);
    }
    list.length = n;
    list.sort((a, b) => a.d - b.d || a.i - b.i);
    return list;
  }

  // pre-drawn image of a whole object for the current camera angle and scale
  function spriteOf(o, c, s) {
    const key = theta.toFixed(4) + "|" + phi + "|" + S.toFixed(3) + "|" + dpr;
    if (o._key === key) return o._spr;
    const k = o.k || 1, r = Math.ceil((o.rad3 * k + 1.5) * S + 2);
    const cv = o._spr ? o._spr.cv : document.createElement("canvas");
    cv.width = cv.height = Math.ceil(2 * r * dpr);
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const items = [];
    for (const v of o.voxels) {
      const x = v.x * k, y = v.y * k, z = v.z * k;
      items.push({ v, x, y, z, k, cs: baseCS, spr: null, d: (x * s + z * c) * cp + y * sp });
    }
    items.sort((a, b) => a.d - b.d);
    const scx = cx, scy = cy;
    cx = r; cy = r;
    paint(g, items, 0, items.length, c, s);
    cx = scx; cy = scy;
    o._key = key; o._spr = { cv, r };
    return o._spr;
  }

  function paint(g, list, from, to, c, s) {
    for (let i = from; i < to; i++) {
      const it = list[i];
      if (it.spr) {
        const im = spriteOf(it.spr, c, s);
        const px = cx + (it.x * c - it.z * s) * S, py = cy + (-it.y * cp + (it.x * s + it.z * c) * sp) * S;
        g.drawImage(im.cv, px - im.r, py - im.r, im.r * 2, im.r * 2);
        continue;
      }
      const v = it.v, k = it.k, cs = it.cs, X = cs.cx, Y = cs.cy;
      const sx = cx + (it.x * c - it.z * s) * S;
      const sy = cy + (-it.y * cp + (it.x * s + it.z * c) * sp) * S;
      const rolled = cs.rolled === true;
      const order = rolled ? ROLL_ORDER : DRAW_ORDER;
      for (let j = 0; j < order.length; j++) {
        const f = order[j];
        if (!cs.vis[f] || v.m & (1 << f)) continue;
        const q = FACE[f];
        g.beginPath();
        g.moveTo(sx + X[q[0]] * k, sy + Y[q[0]] * k);
        g.lineTo(sx + X[q[1]] * k, sy + Y[q[1]] * k);
        g.lineTo(sx + X[q[2]] * k, sy + Y[q[2]] * k);
        g.lineTo(sx + X[q[3]] * k, sy + Y[q[3]] * k);
        g.closePath();
        g.fillStyle = rolled ? shadeLv(v.c, cs.tone[f], v.glow) : v.sh[f];
        g.fill();
      }
    }
  }

  const staticItems = [], dynItems = [];
  function draw(t) {
    if (!W) return;
    const c = Math.cos(theta), s = Math.sin(theta);
    corners(baseCS, theta);
    const statics = objects.filter((o) => !o.orbit && !o.bob && !o.motion);
    const movers = objects.filter((o) => o.orbit || o.bob || o.motion);

    // static layer
    const key = theta.toFixed(4) + "|" + phi + "|" + S.toFixed(3) + "|" + objects.length + "|" + canvas.width + "x" + canvas.height;
    if (key !== layerKey) {
      layerKey = key;
      layer.width = canvas.width; layer.height = canvas.height;
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lctx.clearRect(0, 0, W, H);
      collect(staticItems, statics, t, c, s, false);
      paint(lctx, staticItems, 0, staticItems.length, c, s);
    }
    // reference depth of the static layer = mean depth of its objects
    let ref = -Infinity;
    if (statics.length) {
      ref = 0;
      for (const o of statics) ref += (o.x * s + o.z * c) * cp + o.y * sp;
      ref /= statics.length;
    }

    collect(dynItems, movers, t, c, s, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // objects behind the static layer, then the layer, then objects in front
    const behind = dynItems.filter((it) => it.ref < ref);
    const front = dynItems.filter((it) => it.ref >= ref);
    paint(ctx, behind, 0, behind.length, c, s);
    if (statics.length) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(layer, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    paint(ctx, front, 0, front.length, c, s);
  }

  // =========================================================
  // interaction + loop
  // =========================================================
  let dragging = false, lastX = 0, vel = 0, time = 0;
  let taps = [];
  const countTap = () => {
    const now = performance.now();
    taps = taps.filter((x) => now - x < 1600);
    taps.push(now);
    if (taps.length >= 5) { taps = []; toggleBattle(); }
  };
  // secret: five quick taps toggle the golem battle. Counted on release, and only for
  // taps, not drags. Mouse/pen use pointer events; touch uses touch events, because iOS
  // swallows pointerup for fast repeated taps (it treats them as a double-tap gesture).
  let down = null;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true; lastX = e.clientX; vel = 0;
    freshAudio(); preload().catch(() => {}); // get the secret battle ready before the fifth tap
    down = e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerType !== "touch" && bgmSilentlyBroken()) reviveBgm(); // a tap may restart sound
    if (!down || e.pointerType === "touch") return;
    const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12 && performance.now() - down.t < 400;
    down = null;
    if (tap) countTap();
  });
  let touch = null, lastTouch = 0;
  canvas.addEventListener("touchstart", (e) => {
    freshAudio(); preload().catch(() => {});
    const p = e.changedTouches[0];
    touch = e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: performance.now() } : null;
  }, { passive: true });
  canvas.addEventListener("touchend", (e) => {
    const now = performance.now();
    if (now - lastTouch < 500) e.preventDefault(); // stop iOS double-tap zoom
    lastTouch = now;
    if (bgmSilentlyBroken()) reviveBgm(); // touchend is a user gesture, so iOS lets the sound restart here
    if (!touch) return;
    const p = e.changedTouches[0];
    const tap = Math.hypot(p.clientX - touch.x, p.clientY - touch.y) < 12 && now - touch.t < 400;
    touch = null;
    if (tap) countTap(); // touchend is a user gesture on iOS, so the BGM may start here
  }, { passive: false });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    theta -= dx * 0.01;
    vel = -dx * 0.01;
    if (reduce) draw(0);
  });
  const end = () => { dragging = false; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  let visible = true, last = performance.now();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);
  new ResizeObserver(() => { resize(); draw(time); }).observe(canvas);

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (visible && !document.hidden) {
      time += dt;
      if (!dragging) {
        vel *= 0.94;
        theta += vel + (reduce || objects.some((o) => !o.orbit && !o.bob && !o.motion) ? 0 : dt * 0.25);
        if (Math.abs(vel) < 1e-4) vel = 0;
      }
      draw(time);
    }
    if (!reduce) requestAnimationFrame(frame);
  }

  // =========================================================
  // secret: HyperNova ship vs the Ancient Golem, with its boss BGM
  // =========================================================
  let saved = null, battle = null, busy = false, session = 0, loading = null;
  let actx = null, bgm = null, bgmGain = null, bgmPending = false;
  let warnBytes = null, warnBuf = null, warnSrc = null;
  const BGM_VOL = 0.45, WARN_VOL = 0.6;

  // Fetch what the battle needs ahead of time (once the page has settled), so the fifth tap
  // can switch the scene and sound the warning at once, together.
  function preload() {
    if (loading) return loading;
    const scene = battle ? Promise.resolve() : buildBattle().then((b) => { battle = b; });
    // the boss-approach warning from HyperNova itself
    const sfx = warnBytes || warnBuf ? Promise.resolve() :
      fetch("assets/audio/hypernova-warning.mp3")
        .then((r) => { if (!r.ok) throw new Error("warning: HTTP " + r.status); return r.arrayBuffer(); })
        .then((ab) => { warnBytes = ab; })
        .catch((e) => console.warn("voxel: warning sound unavailable", e)); // the scene still works without it
    loading = Promise.all([scene, sfx]);
    loading.catch(() => { loading = null; }); // let a later tap try again
    return loading;
  }
  // Audio goes through Web Audio: once the context is unlocked by a tap, sound can start later
  // (when the warning ends) without another tap, which iOS would otherwise refuse.
  function setupAudio() {
    if (bgm) return;
    // iOS (Safari 17+): play as "ambient" audio, so the sound follows the silent switch
    // and mixes with whatever else is playing
    try { if (navigator.audioSession) navigator.audioSession.type = "ambient"; } catch {}
    bgm = new Audio("assets/audio/furious-golem.mp3"); bgm.loop = true; bgm.preload = "auto";
    const AC = window.AudioContext || window.webkitAudioContext;
    try { actx = AC ? new AC() : null; } catch { actx = null; }
    if (actx) {
      try {
        bgmGain = actx.createGain(); bgmGain.gain.value = 0;
        actx.createMediaElementSource(bgm).connect(bgmGain);
        bgmGain.connect(actx.destination);
      } catch (e) { bgmGain = null; }
    }
    if (!bgmGain) bgm.volume = BGM_VOL;
  }
  // Leaving for another app interrupts iOS audio, and the old context and BGM element may never
  // sound again. So after that they are thrown away and made afresh, from the next tap.
  let stale = false;
  function resetAudio() {
    try { if (bgm) bgm.pause(); } catch {}
    try { if (actx) actx.close(); } catch {}
    bgm = null; actx = null; bgmGain = null; warnSrc = null; // warnBuf is plain data, it works in a new context
    stale = false;
  }
  const audioDead = () => stale || (actx && actx.state !== "running" && actx.state !== "suspended");
  function freshAudio() { if (audioDead()) resetAudio(); setupAudio(); }
  // during the battle: is the BGM really going?
  const bgmSilentlyBroken = () => saved && !bgmPending && (stale || !bgm || bgm.paused || (actx && actx.state !== "running"));
  // bring the BGM back (from a tap, or when the page comes back if the browser allows it)
  function reviveBgm() {
    session++; bgmPending = false;
    stopWarning();
    resetAudio(); setupAudio();
    stale = true; // until it is known to be playing again
    const ctxOk = actx ? actx.resume().then(() => actx && actx.state === "running") : Promise.resolve(true);
    silenceBgm(false);
    Promise.all([ctxOk, bgm.play().then(() => true)])
      .then(([a, b]) => { if (a && b) stale = false; })
      .catch(() => {});
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (!bgm) return;
      session++; bgmPending = false;
      stopWarning();
      bgm.pause();
      stale = true;
    } else if (saved) {
      reviveBgm(); // works where no tap is needed; otherwise the next tap on the scene does it
    }
  });
  const silenceBgm = (on) => { if (bgmGain) bgmGain.gain.value = on ? 0 : BGM_VOL; else bgm.muted = on; };
  async function decodeWarning() {
    if (warnBuf || !actx || !warnBytes) return;
    const ab = warnBytes; warnBytes = null;
    try { warnBuf = await new Promise((res, rej) => actx.decodeAudioData(ab, res, rej)); }
    catch (e) { console.warn("voxel: warning sound unavailable", e); }
  }
  const startBgm = (token) => {
    if (!bgmPending || token !== session) return;
    bgmPending = false;
    bgm.currentTime = 0; silenceBgm(false);
  };
  function stopWarning() {
    const s = warnSrc; warnSrc = null;
    if (s) try { s.stop(); } catch {}
  }
  // the warning plays first, and the BGM comes in once it ends
  function playWarning(token) {
    stopWarning();
    if (!actx || !warnBuf) { startBgm(token); return; }
    const src = actx.createBufferSource();
    const gain = actx.createGain();
    src.buffer = warnBuf; gain.gain.value = WARN_VOL;
    src.connect(gain); gain.connect(actx.destination);
    src.onended = () => { if (warnSrc === src) { warnSrc = null; startBgm(token); } };
    src.start(); warnSrc = src;
    // if the audio context never got going, don't leave the BGM waiting forever
    setTimeout(() => startBgm(token), (warnBuf.duration + 1) * 1000);
  }
  const ui = document.querySelector(".stage__bgm");
  const ease = (u) => u * u * (3 - 2 * u);

  function voxelsOf(data, flat) {
    const out = [];
    // [x, y, z, colour, hidden-face bits (py px nx pz nz ny)]; enclosed voxels are already left out
    for (let i = 0; i < flat.length; i += 5) {
      const m = flat[i + 4];
      out.push({ x: flat[i], y: flat[i + 1], z: flat[i + 2], c: data.palette[flat[i + 3]],
        hide: { py: !!(m & 1), px: !!(m & 2), nx: !!(m & 4), pz: !!(m & 8), nz: !!(m & 16), ny: !!(m & 32) } });
    }
    return out;
  }
  // move voxels so their centre is the origin; returns that centre
  function centre(vs) {
    let x = 0, y = 0, z = 0;
    for (const v of vs) { x += v.x; y += v.y; z += v.z; }
    const n = vs.length || 1, cx0 = Math.round(x / n), cy0 = Math.round(y / n), cz0 = Math.round(z / n);
    for (const v of vs) { v.x -= cx0; v.y -= cy0; v.z -= cz0; }
    return [cx0, cy0, cz0];
  }

  async function buildBattle() {
    const [data, shipBuf] = await Promise.all([
      fetch("models/golem.json").then((r) => { if (!r.ok) throw new Error("golem.json: HTTP " + r.status); return r.json(); }),
      fetch("models/hypernova_player.vox").then((r) => { if (!r.ok) throw new Error("ship: HTTP " + r.status); return r.arrayBuffer(); }),
    ]);
    const GX = 24, GY = -60;            // golem placement (its front faces -x, towards the ship)
    const SX = -58, SY = 0;             // ship placement
    const PERIOD = 5.2;                 // each fist attacks once per period, half a period apart
    const STARTS = { L: 0.6, R: 3.2 };
    const phase = (t, start) => (((t - start) % PERIOD) + PERIOD) % PERIOD;
    const cycleStart = (t, start) => start + Math.floor((t - start) / PERIOD) * PERIOD;
    // ship: a slow weave, plus a quick dodge away from each incoming fist
    const weave = (t) => SY + Math.sin(t * 1.3) * 8 + Math.sin(t * 0.47) * 4;
    const dodgeOf = (t, start) => {
      const u = phase(t, start);
      // glide out of the line while the arm lines up, so the ship is clear before the fist arrives
      if (u < 0.45 || u > 3.0) return 0;
      const k = u < 1.1 ? ease((u - 0.45) / 0.65) : u < 2.1 ? 1 : 1 - ease((u - 2.1) / 0.9);
      const dir = Math.floor((t - start) / PERIOD) % 2 ? -1 : 1; // alternate up / down
      return dir * 34 * k; // the fist is ~22 voxels tall: get well clear of its path
    };
    const shipY = (t) => weave(t) + dodgeOf(t, STARTS.L) + dodgeOf(t, STARTS.R);

    // one attack, as in the game: the arm lines its fist up with the ship, then the fist
    // fires straight ahead spinning, comes back, and the arm returns to its place.
    // Returns [arm offset x, y, z, fist extra x, spin progress 0..1]
    const attack = (t, start, rest) => {
      const u = phase(t, start);
      const lockY = weave(cycleStart(t, start) + 0.8) - (GY + rest[1]); // aim where the ship is when the fist locks on
      const lockZ = -rest[2];
      const FWD = -30; // step out in front of the body before moving to the centre line
      const out = (k) => [FWD * Math.min(1, k * 1.6), lockY * k, lockZ * ease(Math.max(0, k * 1.6 - 0.6))];
      const reach = SX + 14 - (GX + rest[0] + FWD);
      if (u < 0.8) { const k = ease(u / 0.8); return [...out(k), 0, 0]; }                                  // line up
      if (u < 1.0) { const k = ease((u - 0.8) / 0.2); return [...out(1), 5 * k, 0]; }                        // wind up
      if (u < 1.3) { const k = ease((u - 1.0) / 0.3); return [...out(1), 5 + (reach - 5) * k, k * 0.4]; }     // fire
      if (u < 1.5) return [...out(1), reach, 0.4 + ((u - 1.3) / 0.2) * 0.1];                                // hold
      if (u < 2.4) { const k = ease((u - 1.5) / 0.9); return [...out(1), reach * (1 - k), 0.5 + k * 0.5]; } // fist returns
      if (u < 3.2) { const k = ease((u - 2.4) / 0.8); return [...out(1 - k), 0, 1]; }                        // arm returns
      return [0, 0, 0, 0, 1];
    };

    const objs = [];
    const bv = voxelsOf(data, data.parts.body);
    const b0 = centre(bv);
    const body = makeObject(bv, { x: GX + b0[0], y: GY + b0[1], z: b0[2] });
    objs.push(body);
    for (const [side, ph] of [["L", 0], ["R", Math.PI]]) {
      const start = STARTS[side];
      const sway = (t) => [Math.sin(t * 1.1 + ph) * 2.4, Math.sin(t * 1.6 + ph) * 4.4, 0];
      // centre each part where it really sits, so it layers correctly against the body
      const av = voxelsOf(data, data.parts["arm" + side]);
      const a0 = centre(av);
      const fv = voxelsOf(data, data.parts["fist" + side]);
      const c0 = centre(fv);
      // the arm (and the fist with it) sways while idle; the sway fades out while attacking
      const armAt = (t) => {
        const a = attack(t, start, c0), w = sway(t);
        const busy = Math.min(1, Math.hypot(a[0], a[1], a[2]) / 6);
        return [a[0] + w[0] * (1 - busy), a[1] + w[1] * (1 - busy), a[2]];
      };
      const arm = makeObject(av, { x: GX + a0[0], y: GY + a0[1], z: a0[2] });
      arm.motion = armAt; arm.sprite = true;
      const fist = makeObject(fv, { x: GX + c0[0], y: GY + c0[1], z: c0[2], forward: "+x", roll: 1 });
      fist.motion = (t) => { const m = armAt(t), a = attack(t, start, c0); return [m[0] + a[3], m[1], m[2]]; };
      fist.rollAt = (t) => { const p = attack(t, start, c0)[4]; return reduce || p <= 0 || p >= 1 ? 0 : p * Math.PI * 6; };
      fist.sprite = true;
      objs.push(arm, fist);
    }
    const ship = makeObject(parseVox(shipBuf), { x: SX, y: SY });
    ship.k = 0.8; // the boss should tower over the ship
    ship.sprite = true;
    ship.motion = (t) => [Math.sin(t * 0.9) * 2, shipY(t) - SY, 0];
    objs.push(ship);
    // the ship's shots
    const LEN = GX - 20 - (SX + 12);
    const SHOTS = 2;
    for (let i = 0; i < SHOTS; i++) {
      const sv = voxelsOf(data, data.parts.shot).map((v) => ({ x: v.x, y: v.y, z: v.z, c: v.c, glow: true }));
      centre(sv);
      const b = makeObject(sv, { x: SX + 12, y: SY });
      b.k = 1; b.sprite = true;
      b.motion = (t) => { const d = ((t * 90 + (i * LEN) / SHOTS) % LEN); return [d, shipY(t - d / 90) - SY, 0]; };
      objs.push(b);
    }
    return objs;
  }

  async function toggleBattle() {
    if (busy) return;
    if (saved) { // back to the normal scene
      objects = saved; saved = null;
      setTilt(0.62); theta = 0.6;
      session++; bgmPending = false;
      stopWarning();
      if (bgm) { bgm.pause(); bgm.currentTime = 0; }
      if (ui) ui.hidden = true;
      fit(); layerKey = ""; draw(time);
      return;
    }
    busy = true;
    const token = ++session;
    try {
      freshAudio();
      const ready = preload();
      // still inside the tap: unlock audio, as iOS only lets sound begin from a user gesture.
      // The BGM starts silent now and is turned up from the top once the warning ends.
      if (actx && actx.state !== "running") actx.resume().catch(() => {});
      bgmPending = true;
      silenceBgm(true);
      bgm.play().catch(() => {});
      await ready; // normally already loaded: preloading starts when the page settles
      await decodeWarning();
      saved = objects; objects = battle;
      setTilt(0.38); theta = -0.7; vel = 0; time = 0; // from behind the ship, looking at the golem's face
      if (ui) ui.hidden = false;
      fit(); layerKey = ""; draw(time);
      playWarning(token); // the scene and the warning start on the same frame
    } catch (e) {
      console.warn("voxel: secret scene failed", e);
      session++; bgmPending = false;
      stopWarning();
      if (bgm) bgm.pause();
    } finally { busy = false; }
  }
  if (ui) ui.querySelector("button")?.addEventListener("click", () => { if (saved) toggleBattle(); });

  async function init() {
    let list = [];
    try { list = JSON.parse(canvas.dataset.models || "[]"); } catch (e) { console.warn("data-models is not valid JSON", e); }
    if (list.length) {
      try {
        const loaded = await Promise.all(list.map(async (m) => {
          if (m.builtin === "island") return makeObject(buildIsland(m.radius || 8), m);
          const res = await fetch(m.src);
          if (!res.ok) throw new Error(m.src + ": HTTP " + res.status);
          return makeObject(parseVox(await res.arrayBuffer()), m);
        }));
        objects = loaded;
        sparks = [];
        fit();
      } catch (e) {
        console.warn("voxel: could not load models, showing built-in scene", e);
        useFallback();
      }
    } else {
      useFallback();
    }
    draw(0);
    if (!reduce) requestAnimationFrame(frame);
    // once the page has settled, quietly fetch the secret battle so the first time is instant too
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
    idle(() => preload().catch(() => {}), { timeout: 4000 });
  }

  init();
})();

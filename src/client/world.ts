import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildThing as buildModel, houseModel } from './models';
import {
  KINDS,
  MAP_HALF,
  ROADS,
  START_POWER,
  STORM_SECONDS,
  WALL_COLORS,
  HEAT_N,
  heatCenter,
  TRACK_MS,
  powerFor,
  reachFor,
  radiusFor,
  speedFor,
  tierFor,
  totalPoints,
  type Corner,
  type HouseStyle,
  type Kind,
  type Plot,
  type Thing,
} from '../shared/game';

export type StormTick = { pct: number; power: number; tier: string; timeLeft: number; blocked: Kind | null };
export type StormHandlers = {
  start: Corner;
  onSwallow: (t: Thing, newTier: string | null) => void;
  onTick: (s: StormTick) => void;
  /** track: flattened [t, x, z] samples; times: ms since start for each swallow (verified by the server). */
  onEnd: (seq: string[], ms: number, track: number[], times: number[]) => void;
};

type Entry = {
  t: Thing;
  obj: THREE.Group;
  state: 'idle' | 'fly' | 'chute' | 'landed' | 'gone';
  a: number;
  y: number;
  vx: number;
  vz: number;
};

const mobile = matchMedia('(max-width: 700px), (pointer: coarse)').matches;

export const createWorld = (host: HTMLElement) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.75 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = mobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color('#bfcbcf');
  scene.background = HORIZON;
  scene.fog = new THREE.Fog(HORIZON, 45, 130);
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 1500);
  cam.position.set(0, 30, 40);

  // Stormy gradient sky dome: bruised slate overhead, warm light at the horizon.
  let skyMat: THREE.ShaderMaterial;
  {
    skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new THREE.Color('#2f4a66') }, mid: { value: new THREE.Color('#6f8799') }, bottom: { value: HORIZON } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y, -0.2, 1.0); vec3 c = h < 0.3 ? mix(bottom, mid, smoothstep(-0.05, 0.3, h)) : mix(mid, top, smoothstep(0.3, 0.85, h)); gl_FragColor = vec4(c, 1.0); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), skyMat);
    dome.renderOrder = -1;
    scene.add(dome);
  }

  scene.add(new THREE.HemisphereLight('#d6e6ff', '#5d6b3c', 1.25));
  // Low, warm late-afternoon sun gives long, soft shadows.
  const sun = new THREE.DirectionalLight('#ffdcae', 3.1);
  sun.position.set(-22, 30, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 120 });
  scene.add(sun, sun.target);

  // ---------- materials and shapes ----------
  const matCache = new Map<string, THREE.MeshLambertMaterial>();
  const M = (c: string) => {
    let m = matCache.get(c);
    if (!m) matCache.set(c, (m = new THREE.MeshLambertMaterial({ color: c, flatShading: true })));
    return m;
  };
  const B = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  const G = {
    chute: new THREE.SphereGeometry(0.9, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), debris: B(0.25, 0.25, 0.25),
    pad: new THREE.RingGeometry(1.4, 2.0, 32),
  };

  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = !mobile;
    return o;
  };

  // ---------- ground: lawns, curbs, roads with markings, street lamps (all static, one mesh) ----------
  {
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshLambertMaterial({ color: '#5d8639' }));
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.02;
    grass.receiveShadow = true;
    scene.add(grass);
    const parts: { g: THREE.BufferGeometry; c: string; p: [number, number, number] }[] = [];
    const LAWNS = ['#6c9a44', '#64923f', '#73a14a'];
    const BLOCKS = [-32, -16, 0, 16, 32];
    BLOCKS.forEach((bx, i) =>
      BLOCKS.forEach((bz, j) => {
        const farm = bz === 32 && (bx === -32 || bx === -16);
        parts.push({ g: new THREE.BoxGeometry(13.6, 0.1, 13.6), c: '#c9c3b6', p: [bx, 0, bz] });
        parts.push({ g: new THREE.BoxGeometry(12.4, 0.06, 12.4), c: farm ? '#c8b45c' : LAWNS[(i + j) % 3]!, p: [bx, 0.04, bz] });
        if (farm) for (let r = -5; r <= 5; r += 1.25) parts.push({ g: new THREE.BoxGeometry(11.6, 0.1, 0.18), c: '#a8953f', p: [bx, 0.05, bz + r] });
      })
    );
    for (const r of ROADS) {
      for (const vert of [false, true]) {
        parts.push({ g: new THREE.BoxGeometry(vert ? 3 : 88, 0.04, vert ? 88 : 3), c: '#454b57', p: [vert ? r : 0, -0.01, vert ? 0 : r] });
        for (let t = -42; t <= 42; t += 3) {
          if (ROADS.some((q) => Math.abs(q - t) < 2)) continue;
          parts.push({ g: new THREE.BoxGeometry(vert ? 0.14 : 1.4, 0.05, vert ? 1.4 : 0.14), c: '#f2e7b8', p: [vert ? r : t, 0.0, vert ? t : r] });
        }
      }
      for (let t = -36; t <= 36; t += 12)
        for (const side of [-1, 1]) {
          const x = r + side * 1.95, z = t + 4;
          parts.push({ g: new THREE.CylinderGeometry(0.05, 0.07, 2.2, 6), c: '#3a404a', p: [x, 1.1, z] });
          parts.push({ g: new THREE.BoxGeometry(0.28, 0.16, 0.28), c: '#fff3c4', p: [x, 2.25, z] });
          parts.push({ g: new THREE.CylinderGeometry(0.05, 0.07, 2.2, 6), c: '#3a404a', p: [z, 1.1, x] });
          parts.push({ g: new THREE.BoxGeometry(0.28, 0.16, 0.28), c: '#fff3c4', p: [z, 2.25, x] });
        }
    }
    const geos = parts.map(({ g, c, p }) => {
      const geo = (g.index ? g.toNonIndexed() : g).translate(p[0], p[1], p[2]);
      geo.deleteAttribute('uv');
      const col = new THREE.Color(c);
      const n = geo.attributes.position!.count;
      const arr = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) arr.set([col.r, col.g, col.b], k * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geo;
    });
    const groundMesh = new THREE.Mesh(mergeGeometries(geos, false), new THREE.MeshLambertMaterial({ vertexColors: true }));
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);
  }

  const nameSprite = (name: string, mine: boolean) => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 112;
    const x = c.getContext('2d');
    if (x) {
      x.font = '700 52px "Hanken Grotesk", system-ui, sans-serif';
      const label = `u/${name}`.slice(0, 22);
      const w = Math.min(500, x.measureText(label).width + 48);
      x.fillStyle = mine ? '#ffd23f' : 'rgba(255,255,255,0.94)';
      x.beginPath();
      x.roundRect((512 - w) / 2, 14, w, 84, 42);
      x.fill();
      x.fillStyle = '#18202c';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(label, 256, 58);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
    s.scale.set(4.2, 0.92, 1);
    s.position.y = 4.2;
    s.renderOrder = 2;
    return s;
  };

  const house = (style: HouseStyle, wall: string, roof: string) => houseModel(style, wall, roof);

  let me: string | null = null;
  const buildThing = (t: Thing) => {
    const g = buildModel(t);
    if (t.k === 'house' && t.owner) g.add(nameSprite(t.owner.o, t.owner.o === me));
    return g;
  };

  // ---------- town ----------
  const town = new THREE.Group();
  scene.add(town);
  let entries: Entry[] = [];
  let total = 1;
  const setTown = (things: Thing[]) => {
    town.clear();
    entries = things.map((t) => {
      const obj = buildThing(t);
      town.add(obj);
      return { t, obj, state: 'idle', a: 0, y: 0, vx: 0, vz: 0 };
    });
    total = totalPoints(things) || 1;
  };

  // ---------- tornado ----------
  // Dust and debris particles, concentrated at the base where the storm meets the ground.
  const N = mobile ? 600 : 1100;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const pa = new Float32Array(N), ph = new Float32Array(N), pj = new Float32Array(N), ps = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pa[i] = Math.random() * 6.28;
    ph[i] = Math.pow(Math.random(), 2.2);
    pj[i] = (Math.random() - 0.5) * 0.8;
    ps[i] = 2 + Math.random() * 3;
    const c = 0.32 + Math.random() * 0.12;
    col.set([c * 1.05, c * 0.95, c * 0.8], i * 3);
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const softDot = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    if (x) {
      const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.5, 'rgba(255,255,255,.5)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr;
      x.fillRect(0, 0, 64, 64);
    }
    return new THREE.CanvasTexture(c);
  })();
  const funnelMat = new THREE.PointsMaterial({ vertexColors: true, map: softDot, size: 1, transparent: true, opacity: 0.75, depthWrite: false });
  const funnel = new THREE.Points(pg, funnelMat);
  funnel.frustumCulled = false;

  // The funnel itself: three twisting shells with a streaky, scrolling cloud texture.
  const streaks = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const x = c.getContext('2d');
    if (x) {
      x.fillStyle = '#000';
      x.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 260; i++) {
        const y = Math.random() * 256, len = 40 + Math.random() * 140, a = 0.15 + Math.random() * 0.6;
        const gx = x.createLinearGradient(0, 0, len, 0);
        gx.addColorStop(0, 'rgba(255,255,255,0)');
        gx.addColorStop(0.5, `rgba(255,255,255,${a})`);
        gx.addColorStop(1, 'rgba(255,255,255,0)');
        x.save();
        x.translate(Math.random() * 256, y);
        x.rotate(-0.35);
        x.fillStyle = gx;
        for (const dx of [-256, 0, 256]) x.fillRect(dx, 0, len, 3 + Math.random() * 7);
        x.restore();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  })();
  const shellGeo = new THREE.CylinderGeometry(1, 0.13, 1, 40, 10, true).translate(0, 0.5, 0);
  const shellBase = Float32Array.from(shellGeo.attributes.position!.array);
  const shells = [
    { color: '#5a534c', opacity: 0.85, scale: 1.0, spin: 1.7, rise: 0.45, rep: [3, 2] },
    { color: '#8c8379', opacity: 0.7, scale: 0.84, spin: 2.6, rise: 0.7, rep: [2, 3] },
    { color: '#3e3934', opacity: 0.5, scale: 1.14, spin: 1.1, rise: 0.3, rep: [4, 2] },
  ].map((d) => {
    const tex = streaks.clone();
    tex.needsUpdate = true;
    tex.repeat.set(d.rep[0]!, d.rep[1]!);
    const geo = shellGeo.clone();
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: d.color, alphaMap: tex, transparent: true, opacity: d.opacity, side: THREE.DoubleSide, depthWrite: false }));
    m.frustumCulled = false;
    scene.add(m);
    return { m, tex, geo, d };
  });
  // Rolling storm cloud on top, and a dark footprint on the ground.
  const cloud = new THREE.Group();
  {
    const cm = new THREE.MeshLambertMaterial({ color: '#a2a6ad', emissive: '#4a4e57', flatShading: true, transparent: true, opacity: 0.94 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), cm);
      puff.position.set(Math.cos(a) * 1.1, (i % 2) * 0.15, Math.sin(a) * 1.1);
      puff.scale.set(0.75 + (i % 3) * 0.12, 0.42, 0.75 + ((i + 1) % 3) * 0.12);
      cloud.add(puff);
    }
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 1), cm);
    core.scale.set(1, 0.45, 1);
    cloud.add(core);
    scene.add(cloud);
  }
  const footprint = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ color: '#1d1a17', transparent: true, opacity: 0.28, depthWrite: false }));
  footprint.rotation.x = -Math.PI / 2;
  footprint.position.y = 0.06;
  scene.add(funnel, footprint);

  // ---------- debris ----------
  const debris = Array.from({ length: 70 }, () => {
    const m = mesh(G.debris, M(['#8a5a44', '#c0392b', '#f6d7a7', '#4a4f5a', '#3f8f3a'][Math.floor(Math.random() * 5)]!));
    m.visible = false;
    scene.add(m);
    return { m, vx: 0, vy: 0, vz: 0, life: 0 };
  });
  let dIdx = 0;
  const burst = (x: number, z: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const d = debris[dIdx++ % debris.length]!;
      d.m.visible = true;
      d.m.position.set(x, 0.6, z);
      d.m.scale.setScalar(0.6 + Math.random() * 1.2);
      const a = Math.random() * 6.28, s = 3 + Math.random() * 5;
      d.vx = Math.cos(a) * s; d.vz = Math.sin(a) * s; d.vy = 4 + Math.random() * 6; d.life = 1.4;
    }
  };

  // ---------- build mode ----------
  const pads = new THREE.Group();
  scene.add(pads);
  const padMat = new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  const padSel = new THREE.MeshBasicMaterial({ color: '#ff4f5e', side: THREE.DoubleSide });
  let freePlots: Plot[] = [];
  let selected: string | null = null;
  let preview: THREE.Group | null = null;
  const marker = new THREE.Group();
  {
    const ring = new THREE.Mesh(new THREE.RingGeometry(3, 4, 40), new THREE.MeshBasicMaterial({ color: '#ff4f5e', transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.1;
    marker.add(ring);
    marker.visible = false;
    scene.add(marker);
  }
  let onPick: ((id: string | null) => void) | null = null;

  // ---------- storm map overlay ----------
  const HEAT_SPAN = MAP_HALF * 2 + 4;
  const heatCanvas = document.createElement('canvas');
  heatCanvas.width = heatCanvas.height = 512;
  const heatTex = new THREE.CanvasTexture(heatCanvas);
  heatTex.colorSpace = THREE.SRGBColorSpace;
  // Premultiplied alpha avoids dark fringes where the heat fades to transparent.
  heatTex.premultiplyAlpha = true;
  const heatMat = new THREE.MeshBasicMaterial({ map: heatTex, transparent: true, depthWrite: false, fog: false, blending: THREE.CustomBlending });
  heatMat.blendSrc = THREE.OneFactor;
  heatMat.blendDst = THREE.OneMinusSrcAlphaFactor;
  const heatPlane = new THREE.Mesh(new THREE.PlaneGeometry(HEAT_SPAN, HEAT_SPAN), heatMat);
  heatPlane.rotation.x = -Math.PI / 2;
  heatPlane.position.y = 0.2;
  heatPlane.renderOrder = 1;
  heatPlane.visible = false;
  scene.add(heatPlane);
  const toPx = (v: number) => ((v + HEAT_SPAN / 2) / HEAT_SPAN) * 512;
  const drawHeat = (heat: Record<string, number>, mine: number[]) => {
    const x = heatCanvas.getContext('2d');
    if (!x) return;
    x.clearRect(0, 0, 512, 512);
    const max = Math.max(1, ...Object.values(heat));
    const cellPx = 512 / HEAT_N;
    for (const [cell, n] of Object.entries(heat)) {
      const c = heatCenter(Number(cell));
      const t = Math.sqrt(Math.min(1, n / max));
      if (t < 0.15) continue;
      const px = toPx(c.x), pz = toPx(c.z), r = cellPx * (1.2 + t * 0.8);
      // calm yellow -> orange -> storm red
      const k = Math.min(1, t * 1.15);
      const gch = Math.round(k < 0.5 ? 210 - (210 - 128) * (k / 0.5) : 128 - (128 - 45) * ((k - 0.5) / 0.5));
      const bch = Math.round(k < 0.5 ? 63 - 23 * (k / 0.5) : 40 + 45 * ((k - 0.5) / 0.5));
      const col = `255,${gch},${bch}`;
      const g = x.createRadialGradient(px, pz, 0, px, pz, r);
      g.addColorStop(0, `rgba(${col},${0.25 + 0.6 * t})`);
      g.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = g;
      x.fillRect(px - r, pz - r, r * 2, r * 2);
    }
    if (mine.length >= 4) {
      x.lineJoin = x.lineCap = 'round';
      for (const [w, c] of [[9, 'rgba(16,20,28,0.85)'], [4.5, '#ffffff']] as const) {
        x.lineWidth = w;
        x.strokeStyle = c;
        x.beginPath();
        for (let i = 0; i + 1 < mine.length; i += 2) {
          const px = toPx(Number(mine[i])), pz = toPx(Number(mine[i + 1]));
          if (i === 0) x.moveTo(px, pz);
          else x.lineTo(px, pz);
        }
        x.stroke();
      }
      const ex = toPx(Number(mine[mine.length - 2])), ez = toPx(Number(mine[mine.length - 1]));
      x.fillStyle = '#ffd23f';
      x.beginPath();
      x.arc(ex, ez, 8, 0, Math.PI * 2);
      x.fill();
      x.strokeStyle = '#10141c';
      x.lineWidth = 3;
      x.stroke();
    }
    heatTex.needsUpdate = true;
  };

  // ---------- state ----------
  type Mode = 'demo' | 'storm' | 'idle' | 'build' | 'map';
  const topDown = () => mode === 'build' || mode === 'map';
  let mode: Mode = 'demo';
  const P = new THREE.Vector3(-12, 0, -8);
  const tgt = new THREE.Vector3();
  let track: number[] = [], times: number[] = [], lastSample = 0;
  let power = 2.6, score = 0, seq: string[] = [], t0 = 0, shake = 0, handlers: StormHandlers | null = null, ended = false;
  const camPos = new THREE.Vector3(0, 20, 30);
  const camLook = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  /** Camera framing tweaks, only used by local tooling to render promo shots. */
  const shot = { dist: 1, side: 0, lift: 0, lookX: 0, lookY: 0 };
  let steering = false;
  let joyMode = false, joyX = 0, joyY = 0;
  let panning = false, panMoved = false;
  const panStart = new THREE.Vector3(), panCenter = new THREE.Vector3(), buildCenter = new THREE.Vector3();
  /** Camera height for the top-down views: build zooms in, the storm map shows the whole town. */
  const viewH = () => {
    const a = Math.max(0.3, cam.aspect);
    if (mode === 'map') return Math.max(92 / (0.93 * a), (92 * (a >= 1 ? 1.35 : 1.08)) / 0.93);
    return (a < 1 ? 46 : 80) / (0.93 * a);
  };
  const buildViewWidth = () => 0.93 * viewH() * Math.max(0.3, cam.aspect);
  const joyDir = new THREE.Vector3();

  const toGround = (e: PointerEvent, out: THREE.Vector3) => {
    const b = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ndc, cam);
    return ray.ray.intersectPlane(plane, out);
  };
  const clampMap = (v: THREE.Vector3) => {
    v.x = Math.max(-MAP_HALF, Math.min(MAP_HALF, v.x));
    v.z = Math.max(-MAP_HALF, Math.min(MAP_HALF, v.z));
  };
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    if (mode === 'storm') {
      steering = true;
      joyMode = e.pointerType !== 'mouse';
      joyX = e.clientX;
      joyY = e.clientY;
      joyDir.set(0, 0, 0);
      if (!joyMode && toGround(e, tgt)) clampMap(tgt);
    } else if (topDown()) {
      panning = true;
      panMoved = false;
      joyX = e.clientX;
      joyY = e.clientY;
      if (toGround(e, panStart)) panCenter.copy(buildCenter);
    }
  });
  const pickAt = (e: PointerEvent) => {
    const hit = new THREE.Vector3();
    if (!toGround(e, hit)) return;
    let best: Plot | null = null, bd = 7;
    for (const p of freePlots) {
      const d = Math.hypot(p.x - hit.x, p.z - hit.z);
      if (d < bd) { bd = d; best = p; }
    }
    select(best ? best.id : null);
    onPick?.(selected);
  };
  el.addEventListener('pointermove', (e) => {
    if (topDown() && panning) {
      if (Math.hypot(e.clientX - joyX, e.clientY - joyY) > 8) panMoved = true;
      if (!panMoved) return;
      // Pan by the ground distance the finger moved, measured from the fixed start view.
      const b = el.getBoundingClientRect();
      const unitsPerPx = buildViewWidth() / b.width;
      buildCenter.set(panCenter.x - (e.clientX - joyX) * unitsPerPx, 0, panCenter.z - (e.clientY - joyY) * unitsPerPx);
      clampMap(buildCenter);
      return;
    }
    if (mode !== 'storm') return;
    if (steering && joyMode) {
      // Virtual joystick: drag direction from where the finger landed.
      const dx = e.clientX - joyX, dy = e.clientY - joyY, L = Math.hypot(dx, dy);
      if (L > 6) joyDir.set(dx / L, 0, dy / L).multiplyScalar(Math.min(1, L / 50));
    } else if (e.pointerType === 'mouse' && toGround(e, tgt)) clampMap(tgt);
  });
  el.addEventListener('pointerup', (e) => {
    if (mode === 'build' && panning && !panMoved) pickAt(e);
    panning = false;
  });
  const release = () => {
    steering = false;
    if (joyMode) { joyDir.set(0, 0, 0); tgt.copy(P); }
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  addEventListener('keydown', (e) => {
    if (mode !== 'storm') return;
    const d: Record<string, [number, number]> = { ArrowUp: [0, -5], ArrowDown: [0, 5], ArrowLeft: [-5, 0], ArrowRight: [5, 0], w: [0, -5], s: [0, 5], a: [-5, 0], d: [5, 0] };
    const v = d[e.key];
    if (v) {
      tgt.set(P.x + v[0], 0, P.z + v[1]);
      clampMap(tgt);
      e.preventDefault();
    }
  });

  const select = (id: string | null) => {
    selected = id;
    pads.children.forEach((c) => {
      if (c instanceof THREE.Mesh) c.material = c.userData.plot === id ? padSel : padMat;
    });
  };

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h, false);
    cam.aspect = w / Math.max(1, h);
    cam.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(host);
  resize();

  // ---------- frame loop ----------
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const tw = now / 1000;
    const R = radiusFor(power), Ht = 4 + Math.min(power, 6) * 4;
    const active = mode === 'demo' || mode === 'storm';
    let blocked: Kind | null = null;

    if (mode === 'demo') tgt.set(Math.sin(tw * 0.35) * 26, 0, Math.sin(tw * 0.47 + 1) * 26);
    const elapsed = (now - t0) / 1000;
    if (mode === 'storm' && !ended && elapsed >= STORM_SECONDS) {
      ended = true;
      mode = 'idle';
      // Close the route at the final moment so every swallow falls inside it.
      track.push(Math.round(Math.max(0, now - t0)), Math.round(P.x * 10) / 10, Math.round(P.z * 10) / 10);
      handlers?.onEnd(seq, now - t0, track, times);
    }
    if (mode === 'storm' && joyMode && steering && joyDir.lengthSq() > 0) {
      tgt.copy(P).addScaledVector(joyDir, 6);
      clampMap(tgt);
    }
    if (active) {
      const d = tgt.clone().sub(P);
      d.y = 0;
      const L = d.length();
      const spd = speedFor(power);
      if (L > 0.1) P.add(d.multiplyScalar(Math.min(1, (spd * dt) / L)));
    }

    for (const e of entries) {
      const o = e.obj, size = KINDS[e.t.k].size;
      if (e.state === 'gone' || e.state === 'landed') continue;
      if (e.state === 'fly') {
        e.a += dt * (5 + 2 / (1 + e.y));
        e.y += dt * (3.5 + power);
        const fr = (0.4 + Math.min(1, e.y / Ht) * 1.6) * R * 0.8;
        o.position.set(P.x + Math.cos(e.a) * fr, e.y, P.z + Math.sin(e.a) * fr);
        o.rotation.x += dt * 4;
        o.rotation.z += dt * 3;
        if (e.y > Ht * 0.85) {
          if (e.t.k === 'cow') {
            e.state = 'chute';
            o.rotation.set(0, Math.random() * 6, 0);
            o.position.set(Math.max(-38, Math.min(38, P.x + (Math.random() - 0.5) * 40)), Ht + 3, Math.max(-38, Math.min(38, P.z + (Math.random() - 0.5) * 40)));
            const c = new THREE.Mesh(G.chute, M(Math.random() < 0.5 ? '#ff4f5e' : '#ffffff'));
            c.position.y = 1.6;
            o.add(c);
            e.vx = (Math.random() - 0.5) * 1.2;
          } else {
            o.scale.multiplyScalar(0.88);
            if (o.scale.x < 0.05) { e.state = 'gone'; town.remove(o); }
          }
        }
        continue;
      }
      if (e.state === 'chute') {
        o.position.y -= dt * 1.7;
        o.position.x += e.vx * dt;
        o.rotation.z = Math.sin(tw * 2 + e.a) * 0.15;
        if (o.position.y <= 0) {
          o.position.y = 0;
          o.rotation.z = 0;
          const c = o.children[o.children.length - 1];
          if (c) o.remove(c);
          e.state = 'landed';
        }
        continue;
      }
      if (!active) continue;
      if (mode === 'demo' && e.t.owner) continue; // never wreck a real player's house in the attract demo
      const dx = o.position.x - P.x, dz = o.position.z - P.z;
      const dist = Math.hypot(dx, dz);
      const fits = size <= power + 1e-9;
      if (dist < (fits ? reachFor(power, size) : R * 1.15 + size * 0.3)) {
        if (fits) {
          e.state = 'fly';
          e.a = Math.atan2(dz, dx);
          e.y = 0;
          const before = tierFor(power).name;
          score += KINDS[e.t.k].pts;
          if (mode === 'storm') { seq.push(e.t.id); times.push(Math.round(Math.max(0, now - t0))); power = powerFor(score); }
          else power = Math.min(5.2, power + KINDS[e.t.k].pts * 0.0006);
          shake = Math.min(0.7, shake + size * 0.12);
          if (size >= 1.3) burst(o.position.x, o.position.z, Math.round(4 + size * 3));
          if (mode === 'storm') handlers?.onSwallow(e.t, tierFor(power).name !== before ? tierFor(power).name : null);
        } else {
          o.rotation.z = Math.sin(now / 30) * 0.06;
          blocked = e.t.k;
        }
      } else if (o.rotation.z !== 0) o.rotation.z = 0;
    }

    for (const d of debris) {
      if (d.life <= 0) continue;
      d.life -= dt;
      d.vy -= 18 * dt;
      d.m.position.x += d.vx * dt; d.m.position.y = Math.max(0.1, d.m.position.y + d.vy * dt); d.m.position.z += d.vz * dt;
      d.m.rotation.x += dt * 6; d.m.rotation.y += dt * 5;
      if (d.life <= 0) d.m.visible = false;
    }

    // tornado
    const showT = !topDown();
    if (scene.fog instanceof THREE.Fog) scene.fog.far = topDown() ? 600 : 130;
    heatPlane.visible = mode === 'map';
    if (mode === 'storm' && !ended && now - lastSample >= TRACK_MS) {
      lastSample = now;
      track.push(Math.round(Math.max(0, now - t0)), Math.round(P.x * 10) / 10, Math.round(P.z * 10) / 10);
    }
    funnel.visible = cloud.visible = footprint.visible = showT;
    for (const sh of shells) sh.m.visible = showT;
    if (showT) {
      for (let i = 0; i < N; i++) {
        const h = ph[i]!;
        pa[i] = pa[i]! + dt * ps[i]! * (1.8 - h * 0.6);
        const r = (0.35 + h * h * 1.9) * R + pj[i]! * (0.5 + h * 1.5) + (h < 0.08 ? R * (0.6 + Math.random() * 1.2) : 0);
        const lean = Math.sin(tw * 1.3 + h * 3) * 0.5 * h * R;
        pos[i * 3] = P.x + Math.cos(pa[i]!) * r + lean;
        pos[i * 3 + 1] = h * Ht * 0.9;
        pos[i * 3 + 2] = P.z + Math.sin(pa[i]!) * r;
      }
      pg.attributes.position!.needsUpdate = true;
      funnelMat.size = 0.3 + R * 0.3;
      // Bend each shell along its height so the funnel sways like a rope.
      for (const sh of shells) {
        const arr = sh.geo.attributes.position!.array as Float32Array;
        for (let v = 0; v < arr.length; v += 3) {
          const h = shellBase[v + 1]!;
          arr[v] = shellBase[v]! + Math.sin(tw * 1.3 + h * 3) * 0.28 * h;
          arr[v + 1] = h;
          arr[v + 2] = shellBase[v + 2]! + Math.cos(tw * 1.05 + h * 2.4) * 0.18 * h;
        }
        sh.geo.attributes.position!.needsUpdate = true;
        sh.m.scale.set(R * 1.15 * sh.d.scale, Ht, R * 1.15 * sh.d.scale);
        sh.m.position.set(P.x, 0, P.z);
        sh.m.rotation.y += dt * sh.d.spin;
        sh.tex.offset.y -= dt * sh.d.rise;
      }
      cloud.position.set(P.x + Math.sin(tw * 1.3 + 3) * 0.28 * R * 1.15, Ht * 0.98, P.z + Math.cos(tw * 1.05 + 2.4) * 0.18 * R * 1.15);
      cloud.scale.set(R * 0.95, R * 0.8, R * 0.95);
      cloud.rotation.y += dt * 0.6;
      footprint.position.set(P.x, 0.06, P.z);
      footprint.scale.setScalar(R * 1.6);
    }

    // camera
    shake *= 0.9;
    if (topDown()) {
      // Near top-down view, framed above the bottom sheet; drag pans, tap picks.
      const H = viewH();
      const look = new THREE.Vector3(buildCenter.x, 0, buildCenter.z + H * (mode === 'map' && cam.aspect >= 1 ? 0.1 : 0.2));
      camPos.lerp(new THREE.Vector3(look.x, H, look.z + H * 0.28), 0.12);
      camLook.lerp(look, 0.12);
      pads.children.forEach((c, i) => (c.position.y = 0.08 + Math.sin(tw * 3 + i) * 0.04));
      if (preview) preview.position.y = Math.max(0, preview.position.y - dt * 12);
      marker.rotation.y += dt;
    } else if (mode === 'idle') {
      const ang = tw * 0.12;
      camPos.lerp(new THREE.Vector3(P.x + Math.sin(ang) * 26, 18, P.z + Math.cos(ang) * 26), 0.03);
      camLook.lerp(new THREE.Vector3(P.x, 3, P.z), 0.05);
    } else {
      { const cp = Math.min(power, 6); camPos.lerp(new THREE.Vector3(P.x + shot.side, (6.5 + cp * 2.2) * shot.dist + shot.lift, P.z + (13 + cp * 4.4) * shot.dist), 0.06); }
      camLook.lerp(new THREE.Vector3(P.x + shot.lookX, Ht * 0.35 + shot.lookY, P.z), 0.1);
    }
    cam.position.set(camPos.x + (Math.random() - 0.5) * shake, camPos.y + (Math.random() - 0.5) * shake, camPos.z);
    cam.lookAt(camLook);
    sun.position.set(camLook.x - 22, 30, camLook.z + 18);
    const wantShadow = topDown() ? 52 : 26;
    if (sun.shadow.camera.right !== wantShadow) {
      Object.assign(sun.shadow.camera, { left: -wantShadow, right: wantShadow, top: wantShadow, bottom: -wantShadow });
      sun.shadow.camera.updateProjectionMatrix();
    }
    sun.target.position.copy(camLook);

    if (mode === 'storm' && handlers && !ended)
      handlers.onTick({ pct: Math.round((score / total) * 100), power, tier: tierFor(power).name, timeLeft: Math.max(0, STORM_SECONDS - elapsed), blocked });

    renderer.render(scene, cam);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  if (new URLSearchParams(location.search).has('mock'))
    Object.assign(window, {
      __fb: () => ({ x: P.x, z: P.z, power, score, mode, seq: seq.length }),
      __fbSteer: (x: number, z: number) => tgt.set(x, 0, z),
      __fbShot: (o: Partial<typeof shot>) => Object.assign(shot, o),
      __fbPower: (p: number) => (power = p),
      __fbSky: (top: string, mid: string, bottom: string) => {
        skyMat.uniforms.top!.value.set(top);
        skyMat.uniforms.mid!.value.set(mid);
        skyMat.uniforms.bottom!.value.set(bottom);
        HORIZON.set(bottom);
        if (scene.fog instanceof THREE.Fog) scene.fog.color.set(bottom);
      },
      __fbNames: (on: boolean) => town.traverse((o) => { if (o instanceof THREE.Sprite) o.visible = on; }),
      __fbThings: () => entries.filter((e) => e.state === 'idle').map((e) => ({ x: e.t.x, z: e.t.z, size: KINDS[e.t.k].size, pts: KINDS[e.t.k].pts })),
    });

  return {
    setUser: (name: string | null) => (me = name),
    showTown: setTown,
    demo: () => {
      mode = 'demo';
      power = 2.6;
      pads.clear(); marker.visible = false;
    },
    idle: () => (mode = 'idle'),
    storm: (h: StormHandlers) => {
      handlers = h;
      mode = 'storm';
      ended = false;
      power = START_POWER;
      score = 0;
      seq = [];
      track = [];
      times = [];
      lastSample = 0;
      P.set(h.start.x, 0, h.start.z);
      tgt.copy(P);
      camPos.set(P.x, 8, P.z + 14);
      t0 = performance.now();
      pads.clear(); marker.visible = false;
    },
    /** Shows tomorrow's town with free plots to build on. */
    build: (things: Thing[], free: Plot[], start: Corner, pick: (id: string | null) => void) => {
      setTown(things);
      mode = 'build';
      buildCenter.set(start.x * -0.3, 0, start.z * -0.3);
      freePlots = free;
      onPick = pick;
      selected = null;
      pads.clear();
      for (const p of free) {
        const ring = new THREE.Mesh(G.pad, padMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(p.x, 0.08, p.z);
        ring.userData.plot = p.id;
        pads.add(ring);
      }
      marker.position.set(start.x, 0, start.z);
      marker.visible = true;
      if (preview) { scene.remove(preview); preview = null; }
    },
    preview: (plot: Plot | null, style: HouseStyle, color: number, owner: string) => {
      if (preview) scene.remove(preview);
      preview = null;
      if (!plot) return;
      preview = house(style, WALL_COLORS[color] ?? '#fff', '#c0392b');
      preview.add(nameSprite(owner, true));
      preview.position.set(plot.x, 6, plot.z);
      scene.add(preview);
    },
    /** Storm map: every storm's route today as heat, plus this player's own route. */
    map: (things: Thing[], heat: Record<string, number>, mine: number[]) => {
      setTown(things);
      mode = 'map';
      buildCenter.set(0, 0, 0);
      pads.clear();
      marker.visible = false;
      drawHeat(heat, mine);
    },
    resize,
  };
};

export type World = ReturnType<typeof createWorld>;

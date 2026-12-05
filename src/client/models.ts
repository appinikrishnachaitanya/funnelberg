import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WALL_COLORS, type HouseStyle, type Thing } from '../shared/game';

// Every object is built from simple parts, then baked into ONE mesh with
// per-vertex colours. Far fewer draw calls means richer models and real
// shadows even on phones. Baked geometries are cached and shared.

export const MAT = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

type Part = {
  g: THREE.BufferGeometry;
  c: string;
  p?: [number, number, number];
  r?: [number, number, number];
  s?: [number, number, number];
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 8) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r: number, h: number, seg = 4) => new THREE.ConeGeometry(r, h, seg);
const ico = (r: number) => new THREE.IcosahedronGeometry(r, 0);

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpC = new THREE.Color();

const bake = (parts: Part[]) => {
  const geos = parts.map(({ g, c, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] }) => {
    let geo = g.index ? g.toNonIndexed() : g.clone();
    geo.deleteAttribute('uv');
    tmpQ.setFromEuler(tmpE.set(r[0], r[1], r[2]));
    tmpM.compose(new THREE.Vector3(...p), tmpQ, new THREE.Vector3(...s));
    geo.applyMatrix4(tmpM);
    tmpC.set(c);
    const n = geo.attributes.position!.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo = geo.toNonIndexed();
    return geo;
  });
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
};

const cache = new Map<string, THREE.BufferGeometry>();
const cached = (key: string, make: () => Part[]) => {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = bake(make())));
  return g;
};

// ---------- palette ----------
export const ROOFS = ['#d9553b', '#3d6fa8', '#7a4b35', '#3f8a5f', '#8a4f7d'];
const CARS = ['#ff4f5e', '#ffd23f', '#3fa7ff', '#f4f4f4', '#8e5cff', '#2ec4a6'];
const LEAVES = ['#4f9e3f', '#3f8a3a', '#6bb34a', '#5a9f52'];
const GLASS = '#bfe3ff', TRIM = '#fbf7ef', DOOR = '#6b3f2a', STONE = '#9c948a', DARK = '#2a2f38';

const shade = (hex: string, f: number) => '#' + new THREE.Color(hex).multiplyScalar(f).getHexString();

// ---------- houses ----------
const windowsOn = (w: number, d: number, y: number, rows: number[]): Part[] => {
  const out: Part[] = [];
  for (const yy of rows) {
    for (const x of [-w * 0.27, w * 0.27]) {
      out.push({ g: box(0.42, 0.42, 0.05), c: GLASS, p: [x, y + yy, d / 2 + 0.02] });
      out.push({ g: box(0.52, 0.08, 0.07), c: TRIM, p: [x, y + yy - 0.25, d / 2 + 0.03] });
    }
    for (const side of [-1, 1]) out.push({ g: box(0.05, 0.42, 0.42), c: GLASS, p: [side * (w / 2 + 0.02), y + yy, 0] });
  }
  return out;
};

export const houseGeo = (style: HouseStyle, wall: string, roof: string) =>
  cached(`house|${style}|${wall}|${roof}`, () => {
    if (style === 'tall') {
      return [
        { g: box(1.9, 0.18, 1.9), c: STONE, p: [0, 0.09, 0] },
        { g: box(1.8, 2.6, 1.8), c: wall, p: [0, 1.4, 0] },
        { g: box(1.92, 0.1, 1.92), c: TRIM, p: [0, 1.45, 0] },
        { g: cone(1.65, 1.1), c: roof, p: [0, 3.25, 0], r: [0, Math.PI / 4, 0] },
        { g: box(0.3, 0.9, 0.3), c: STONE, p: [0.5, 3.4, -0.3] },
        { g: box(0.48, 0.85, 0.06), c: DOOR, p: [0, 0.6, 0.92] },
        { g: box(0.7, 0.08, 0.35), c: TRIM, p: [0, 1.1, 1.05] },
        ...windowsOn(1.8, 1.8, 0.1, [0.95, 2.05]),
      ];
    }
    if (style === 'cabin') {
      return [
        { g: box(2.5, 0.2, 2.1), c: '#8a6a4e', p: [0, 0.1, 0.1] },
        { g: box(2.3, 1.3, 1.8), c: wall, p: [0, 0.85, 0] },
        ...[0.45, 0.85, 1.25].map((y): Part => ({ g: box(2.36, 0.06, 1.86), c: shade(wall, 0.78), p: [0, y, 0] })),
        { g: cyl(1.25, 1.25, 2.7, 3), c: roof, p: [0, 1.85, 0], r: [0, 0, Math.PI / 2], s: [1, 1, 0.9] },
        { g: box(0.36, 1.2, 0.36), c: STONE, p: [0.75, 2.2, -0.35] },
        { g: box(0.5, 0.8, 0.06), c: DOOR, p: [0, 0.6, 0.92] },
        { g: box(1.4, 0.06, 0.6), c: '#8a6a4e', p: [0, 0.22, 1.2] },
        ...windowsOn(2.3, 1.8, 0.2, [0.65]).filter((_, i) => i < 4),
      ];
    }
    return [
      { g: box(2.1, 0.16, 2.1), c: STONE, p: [0, 0.08, 0] },
      { g: box(2, 1.5, 2), c: wall, p: [0, 0.9, 0] },
      { g: cone(1.85, 1.15), c: roof, p: [0, 2.22, 0], r: [0, Math.PI / 4, 0] },
      { g: box(0.3, 0.8, 0.3), c: STONE, p: [-0.5, 2.5, 0.35] },
      { g: box(0.48, 0.8, 0.06), c: DOOR, p: [0, 0.56, 1.02] },
      { g: box(0.8, 0.06, 0.4), c: TRIM, p: [0, 0.18, 1.2] },
      ...windowsOn(2, 2, 0.1, [0.85]),
      { g: ico(0.32), c: LEAVES[1]!, p: [0.75, 0.3, 1.25] },
      { g: ico(0.26), c: LEAVES[2]!, p: [-0.8, 0.26, 1.25] },
    ];
  });

// ---------- other things ----------
const treeGeo = (v: number) =>
  cached(`tree|${v % 6}`, () => {
    const leaf = LEAVES[v % LEAVES.length]!, leaf2 = LEAVES[(v + 1) % LEAVES.length]!;
    if (v % 3 === 0)
      return [
        { g: cyl(0.1, 0.14, 0.6, 6), c: '#7a5232', p: [0, 0.3, 0] },
        { g: cone(0.8, 1.1, 7), c: '#2f7a45', p: [0, 0.95, 0] },
        { g: cone(0.62, 0.95, 7), c: '#3b8c50', p: [0, 1.5, 0] },
        { g: cone(0.42, 0.75, 7), c: '#48a05c', p: [0, 2.0, 0] },
      ];
    return [
      { g: cyl(0.11, 0.16, 0.8, 6), c: '#7a5232', p: [0, 0.4, 0] },
      { g: ico(0.68), c: leaf, p: [0, 1.25, 0] },
      { g: ico(0.48), c: leaf2, p: [0.38, 1.0, 0.15] },
      { g: ico(0.44), c: leaf2, p: [-0.32, 1.05, -0.2] },
      { g: ico(0.4), c: leaf, p: [0.05, 1.7, 0.1] },
    ];
  });

const carGeo = (v: number) =>
  cached(`car|${v % CARS.length}`, () => {
    const c = CARS[v % CARS.length]!;
    const parts: Part[] = [
      { g: box(1.5, 0.42, 0.74), c, p: [0, 0.38, 0] },
      { g: box(0.82, 0.38, 0.66), c, p: [-0.08, 0.78, 0] },
      { g: box(0.06, 0.3, 0.58), c: '#2b3f55', p: [0.34, 0.78, 0] },
      { g: box(0.06, 0.3, 0.58), c: '#2b3f55', p: [-0.5, 0.78, 0] },
      { g: box(0.7, 0.26, 0.68), c: '#2b3f55', p: [-0.08, 0.8, 0] },
      { g: box(0.06, 0.12, 0.6), c: '#fff4c2', p: [0.76, 0.42, 0] },
      { g: box(0.06, 0.1, 0.6), c: '#ff4f5e', p: [-0.76, 0.42, 0] },
    ];
    for (const x of [-0.48, 0.48]) for (const z of [-0.36, 0.36]) parts.push({ g: cyl(0.17, 0.17, 0.14, 10), c: DARK, p: [x, 0.17, z], r: [Math.PI / 2, 0, 0] });
    return parts;
  });

const cowGeo = () =>
  cached('cow', () => {
    const parts: Part[] = [
      { g: box(0.72, 0.38, 0.36), c: '#f7f5ee', p: [0, 0.44, 0] },
      { g: box(0.24, 0.2, 0.37), c: '#2a2a2a', p: [-0.12, 0.5, 0] },
      { g: box(0.26, 0.26, 0.26), c: '#2a2a2a', p: [0.46, 0.56, 0] },
      { g: box(0.12, 0.1, 0.2), c: '#f2b8c6', p: [0.6, 0.48, 0] },
      { g: box(0.05, 0.08, 0.05), c: '#e9e2cf', p: [0.42, 0.72, 0.1] },
      { g: box(0.05, 0.08, 0.05), c: '#e9e2cf', p: [0.42, 0.72, -0.1] },
    ];
    for (const [a, b] of [[-0.25, -0.12], [-0.25, 0.12], [0.25, -0.12], [0.25, 0.12]] as const) parts.push({ g: box(0.08, 0.26, 0.08), c: '#2a2a2a', p: [a, 0.13, b] });
    return parts;
  });

const smallGeo = (k: 'bin' | 'hay' | 'gnome', v: number) =>
  cached(`${k}|${v % 2}`, () => {
    if (k === 'bin') return [{ g: box(0.32, 0.44, 0.32), c: v % 2 ? '#3b6ea5' : '#3f8a5f', p: [0, 0.22, 0] }, { g: box(0.36, 0.06, 0.36), c: DARK, p: [0, 0.46, 0] }];
    if (k === 'hay') return [{ g: cyl(0.28, 0.28, 0.56, 10), c: '#e2b84b', p: [0, 0.28, 0], r: [0, 0, Math.PI / 2] }, { g: cyl(0.29, 0.29, 0.06, 10), c: '#c99a32', p: [0, 0.28, 0], r: [0, 0, Math.PI / 2] }];
    return [
      { g: box(0.2, 0.2, 0.16), c: v % 2 ? '#3f8a5f' : '#3d6fa8', p: [0, 0.12, 0] },
      { g: box(0.14, 0.1, 0.13), c: '#f2c9a0', p: [0, 0.27, 0] },
      { g: box(0.16, 0.08, 0.15), c: TRIM, p: [0, 0.22, 0.02] },
      { g: cone(0.12, 0.26, 6), c: '#ff4f5e', p: [0, 0.44, 0] },
    ];
  });

const barnGeo = () =>
  cached('barn', () => [
    { g: box(3, 2.2, 2.4), c: '#c0392b', p: [0, 1.1, 0] },
    { g: cyl(1.5, 1.5, 3.08, 3), c: '#5a4038', p: [0, 2.2, 0], r: [0, 0, Math.PI / 2] },
    { g: box(1.1, 1.5, 0.06), c: TRIM, p: [0, 0.75, 1.22] },
    { g: box(0.9, 1.3, 0.07), c: '#9e2f24', p: [0, 0.75, 1.23] },
    { g: box(0.08, 1.6, 0.08), c: TRIM, p: [0, 0.75, 1.27], r: [0, 0, 0.6] },
    { g: box(0.08, 1.6, 0.08), c: TRIM, p: [0, 0.75, 1.27], r: [0, 0, -0.6] },
    { g: box(0.5, 0.5, 0.06), c: TRIM, p: [0, 2.0, 1.22] },
    { g: cyl(0.55, 0.55, 3.4, 10), c: '#cfd5db', p: [1.95, 1.7, -0.4] },
    { g: cone(0.62, 0.6, 10), c: '#8c949c', p: [1.95, 3.7, -0.4] },
  ]);

const towerGeo = () =>
  cached('tower', () => {
    const parts: Part[] = [
      { g: cyl(1.32, 1.32, 1.7, 14), c: '#eef1f4', p: [0, 3.65, 0] },
      { g: cyl(1.36, 1.36, 0.12, 14), c: '#c0392b', p: [0, 3.2, 0] },
      { g: cone(1.45, 0.9, 14), c: '#c0392b', p: [0, 4.95, 0] },
      { g: box(0.08, 3.2, 0.3), c: '#7d8892', p: [0, 1.6, 0.95] },
    ];
    for (const [a, b] of [[-0.85, -0.85], [0.85, -0.85], [-0.85, 0.85], [0.85, 0.85]] as const) parts.push({ g: cyl(0.08, 0.1, 3, 6), c: '#7d8892', p: [a, 1.5, b] });
    parts.push({ g: box(1.9, 0.08, 0.08), c: '#7d8892', p: [0, 1.5, 0.85] }, { g: box(1.9, 0.08, 0.08), c: '#7d8892', p: [0, 1.5, -0.85] });
    return parts;
  });

const hallGeo = () =>
  cached('hall', () => {
    const parts: Part[] = [
      { g: box(5.6, 0.3, 4.6), c: STONE, p: [0, 0.15, 0] },
      { g: box(5, 2.8, 4), c: '#efe0bf', p: [0, 1.7, 0] },
      { g: box(5.2, 0.2, 4.2), c: TRIM, p: [0, 3.15, 0] },
      { g: box(1.5, 2.6, 1.5), c: TRIM, p: [0, 4.5, 0] },
      { g: cone(1.15, 1.5, 4), c: '#c0392b', p: [0, 6.55, 0], r: [0, Math.PI / 4, 0] },
      { g: cyl(0.48, 0.48, 0.06, 20), c: '#ffffff', p: [0, 4.9, 0.76], r: [Math.PI / 2, 0, 0] },
      { g: box(0.04, 0.34, 0.04), c: DARK, p: [0, 5.02, 0.8] },
      { g: box(1.2, 1.6, 0.06), c: DOOR, p: [0, 1.1, 2.02] },
      { g: box(2.6, 0.12, 0.7), c: STONE, p: [0, 0.36, 2.4] },
    ];
    for (const x of [-2, -1.2, 1.2, 2]) parts.push({ g: cyl(0.14, 0.16, 2.6, 8), c: TRIM, p: [x, 1.6, 2.15] });
    for (const x of [-1.8, 1.8]) for (const y of [1.3, 2.3]) parts.push({ g: box(0.5, 0.55, 0.05), c: GLASS, p: [x * 0.55, y, 2.02] });
    return parts;
  });

/** A destructible thing in town (name signs and parachutes are added by the world). */
export const buildThing = (t: Thing) => {
  const v = t.v;
  let geo: THREE.BufferGeometry;
  switch (t.k) {
    case 'house': {
      const o = t.owner;
      geo = houseGeo(
        o ? o.s : (['cottage', 'cottage', 'tall', 'cabin'] as const)[v % 4]!,
        o ? (WALL_COLORS[o.c] ?? '#ffffff') : WALL_COLORS[v % WALL_COLORS.length]!,
        ROOFS[(v >> 3) % ROOFS.length]!
      );
      break;
    }
    case 'tree': geo = treeGeo(v); break;
    case 'car': geo = carGeo(v); break;
    case 'cow': geo = cowGeo(); break;
    case 'bin': case 'hay': case 'gnome': geo = smallGeo(t.k, v); break;
    case 'barn': geo = barnGeo(); break;
    case 'tower': geo = towerGeo(); break;
    case 'hall': geo = hallGeo(); break;
  }
  const m = new THREE.Mesh(geo, MAT);
  const big = t.k !== 'bin' && t.k !== 'gnome' && t.k !== 'hay';
  m.castShadow = big;
  m.receiveShadow = t.k === 'hall' || t.k === 'house' || t.k === 'barn';
  const g = new THREE.Group();
  g.add(m);
  g.position.set(t.x, 0, t.z);
  g.rotation.y = t.r;
  return g;
};

export const houseModel = (style: HouseStyle, wall: string, roof: string) => {
  const g = new THREE.Group();
  const m = new THREE.Mesh(houseGeo(style, wall, roof), MAT);
  m.castShadow = true;
  g.add(m);
  return g;
};

import * as THREE from "three";
import type { Matter, Pic } from "@/lib/matter/matter";
import { LIGHT, createKit } from "@/lib/park/pieces";
import { underlineOf, type Park } from "../layout";
import type { Solid } from "../sim/world";
import { Captions } from "./captions";
import { Furniture } from "./furniture";
import { InkAtlas, InkMesh, inkColor, isPark, underlines, type Lay } from "./ink";
import { Letters } from "./letters";
import { Paper, bend } from "./paper";

/** From behind the page, so everything that stands up has a shaded side facing you. */
const SUN = new THREE.Vector3(LIGHT.dir[0], LIGHT.dir[1], -LIGHT.dir[2]).normalize();
const REACH = 11;
const SHADOW = 2048;

const topOf = (s: Solid, z: number) => {
  let h = 0;
  for (let i = 0; i < s.profile.length - 1; i++) {
    const [a, ha] = s.profile[i];
    const [b, hb] = s.profile[i + 1];
    if (z >= a && z <= b && b > a) h = Math.max(h, ha + ((hb - ha) * (z - a)) / (b - a));
  }
  return h;
};

/** The page as a place: paper, ink, and everything that has stood up out of it. */
export class ParkScene {
  readonly root = new THREE.Group();
  captions!: Captions;
  private kit = createKit();
  private atlas!: InkAtlas;
  private inks: InkMesh[] = [];
  private paper!: Paper;
  private letters!: Letters;
  private furniture!: Furniture;
  private header!: InkMesh;
  private logos: { geo: THREE.BufferGeometry; flat: Float32Array }[] = [];
  private sun = new THREE.DirectionalLight(0xffffff, LIGHT.sun);
  private k = -1;
  private v = new THREE.Vector3();

  constructor(private park: Park, private matter: Matter, private divider: { x: number } | null, private anisotropy: number) {}

  /** Makes it all, in steps short enough to fit between two frames. */
  *build(): Generator<void, void, void> {
    const { park, matter, divider } = this;
    const { world, scale } = park;
    const m = 1 / scale;
    this.atlas = new InkAtlas(matter.glyphs, this.anisotropy);
    yield;
    this.paper = new Paper(world.curl, this.kit.face, this.kit.steel);
    yield;
    this.letters = new Letters(world.letters, world.letterHeight, this.kit);
    yield;
    this.furniture = new Furniture(world, park.banner, scale, this.kit);
    yield;

    const onSolid = (x: number, y: number) =>
      world.solids.findIndex((s) => s.along === "z" && x * m > s.lo && x * m < s.hi && y * m > s.profile[0][0] && y * m < s.profile[s.profile.length - 1][0]);
    const lines = underlines(matter.glyphs, (g) => underlineOf(g)).filter((u) => !u.word);
    const count = matter.glyphs.length + lines.length + 1;
    const ground = this.sheet(count);
    this.header = this.sheet(matter.glyphs.filter((g) => g.block === "header").length + 20);
    const raised = new Map<number, InkMesh>();
    const on = (x: number, y: number) => {
      const i = onSolid(x, y);
      if (i < 0) return ground;
      let mesh = raised.get(i);
      if (!mesh) {
        mesh = this.sheet(count, this.furniture.solids[i]);
        raised.set(i, mesh);
      }
      return mesh;
    };
    for (const g of matter.glyphs) {
      if (g.role === "name") continue;
      const tint = inkColor(g.color);
      (g.block === "header" ? this.header : on(g.x + g.w / 2, g.y + g.h / 2)).glyph(g, tint);
    }
    for (const u of lines) on(u.x + u.w / 2, u.y).line(u.x, u.y, u.w, u.h, inkColor(u.color));
    if (divider) {
      // The line beside the side panel runs the length of the page, so it is painted on, up the curls and all.
      const { z0, z1, arc } = world.curl;
      const line = (from: number, to: number) => this.header.line(divider.x, from * scale, 1, (to - from) * scale, new THREE.Color("#000"));
      line(z0, z1);
      for (let i = 0; i < 8; i++) {
        line(z0 - (arc * (i + 1)) / 8, z0 - (arc * i) / 8);
        line(z1 + (arc * i) / 8, z1 + (arc * (i + 1)) / 8);
      }
    }
    yield;
    ground.lay((x, z, out) => out.set(x, 0, z));
    for (const [i, mesh] of raised) mesh.lay((x, z, out) => out.set(x, topOf(world.solids[i], z), z));

    for (const p of matter.pics) {
      if (isPark(p) || !p.w || (p.role === "streak" && p.el.tagName !== "svg")) continue;
      const i = onSolid(p.x + p.w / 2, p.y + p.h / 2);
      this.picture(p, p.block === "header", i < 0 ? this.root : this.furniture.solids[i], i < 0 ? 0 : topOf(world.solids[i], (p.y + p.h / 2) * m));
    }

    yield;
    const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
    const taken = [
      ...[...new Map(matter.glyphs.map((g) => [g.line, matter.glyphs.filter((o) => o.line === g.line)])).values()].map((l) =>
        box(l[0].x, l[0].y, l[l.length - 1].x + l[l.length - 1].w, l[0].y + l[0].h),
      ),
      ...world.groups.map((g) => box((g.x - g.hx) * scale, (g.z - g.hz) * scale - 4, (g.x + g.hx) * scale, (g.z + g.hz) * scale + 4)),
    ];
    const c = world.curl;
    if (divider) taken.push(box(divider.x - 6, c.z0 * scale, divider.x + 6, c.z1 * scale));
    this.captions = new Captions(this.atlas, taken, box(c.x0 * scale + 8, c.z0 * scale + 8, c.x1 * scale - 8, c.z1 * scale - 8), scale);
    this.root.add(this.captions.ink.mesh);
    this.inks.push(this.captions.ink);

    const { sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW, SHADOW);
    sun.shadow.radius = 3;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -REACH, right: REACH, top: REACH, bottom: -REACH, near: 1, far: 40 });
    this.root.add(new THREE.AmbientLight(0xffffff, LIGHT.ambient), sun, sun.target, this.paper.root, this.letters.root, this.furniture.root);
    this.curl(0);
  }

  /** Puts everything up or down at once. */
  stand(k: number) {
    const rise = new Float64Array(this.park.world.groups.length).fill(k);
    this.letters.update(rise);
    this.furniture.update(this.park.world, rise);
  }

  /** The shadows take up the most memory, and nobody is looking yet. */
  release() {
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  private sheet(capacity: number, parent: THREE.Object3D = this.root) {
    const mesh = new InkMesh(this.atlas, capacity, this.park.scale);
    parent.add(mesh.mesh);
    this.inks.push(mesh);
    return mesh;
  }

  /** Logos keep their own pixels. The one in the header has to bend with the page. */
  private picture(p: Pic, bends: boolean, parent: THREE.Object3D, h: number) {
    const m = 1 / this.park.scale;
    const geo = this.kit.keep(new THREE.PlaneGeometry(p.w * m, p.h * m, 1, bends ? 8 : 1).rotateX(-Math.PI / 2));
    geo.translate((p.x + p.w / 2) * m, h + 0.003, (p.y + p.h / 2) * m);
    const map = this.kit.keep(new THREE.CanvasTexture(p.canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const mat = this.kit.keep(
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    parent.add(mesh);
    if (bends) this.logos.push({ geo, flat: Float32Array.from(geo.attributes.position.array) });
  }

  /** Rolls the edges of the page up, and takes the header with them. */
  curl(k: number) {
    if (k === this.k) return;
    this.k = k;
    const c = this.park.world.curl;
    this.paper.roll(k);
    const place: Lay = (x, z, out) => bend(c, k, x, z, out);
    this.header.lay(place);
    for (const { geo, flat } of this.logos) {
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        bend(c, k, flat[i * 3], flat[i * 3 + 2], this.v);
        pos.setXYZ(i, this.v.x, this.v.y + 0.003, this.v.z);
      }
      pos.needsUpdate = true;
    }
  }

  /** `x`, `z` is what the camera is looking at: shadows are only drawn around there. */
  update(rise: ArrayLike<number>, x: number, z: number, dt: number) {
    this.letters.update(rise);
    this.furniture.update(this.park.world, rise);
    this.captions.step(dt);
    // Move the shadow by whole texels, or its edges crawl.
    const texel = (REACH * 2) / SHADOW;
    const { sun, v } = this;
    const side = Math.atan2(SUN.x, SUN.z);
    const u = x * Math.cos(side) - z * Math.sin(side);
    const w = (x * Math.sin(side) + z * Math.cos(side)) * SUN.y;
    const su = Math.round(u / texel) * texel;
    const sw = (Math.round(w / texel) * texel) / SUN.y;
    v.set(su * Math.cos(side) + sw * Math.sin(side), 0, -su * Math.sin(side) + sw * Math.cos(side));
    sun.target.position.copy(v);
    sun.position.copy(v).addScaledVector(SUN, 20);
  }

  dispose() {
    this.kit.dispose();
    this.atlas?.dispose();
    this.paper?.dispose();
    this.inks.forEach((i) => i.dispose());
    this.sun.shadow.dispose();
  }
}

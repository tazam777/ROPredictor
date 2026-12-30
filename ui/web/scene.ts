/* The Three.js scene: one membrane unit with its two inlets and two outlets. */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { StreamId, Unit } from "./model";

type V = [number, number, number];
export type LabelId = StreamId | "membrane";

export const SALT_STOPS = ["#67e8f9", "#3b82f6", "#6d28d9", "#be185d"];
export const SALT_MAX = 200; // ppt
const FLOW_MAX = 24; // GPM; the widest pipe
const stops = SALT_STOPS.map(s => new THREE.Color(s));
const IDLE = new THREE.Color("#a8b4c2");
const salt = (ppt: number | null) => {
  if (ppt === null) return IDLE.clone();
  const x = THREE.MathUtils.clamp(ppt / SALT_MAX, 0, 1) * (stops.length - 1), k = Math.min(Math.floor(x), stops.length - 2);
  return stops[k].clone().lerp(stops[k + 1], x - k);
};

const HALF = 4.2, AXIS = 2.6, R = 1.35; // membrane housing
const ROUTES: Record<StreamId, V[]> = {
  shell: [[-9.6, 0.8, 3.2], [-3, 0.8, 3.2], [-3, 0.8, 0], [-3, AXIS - R, 0]],
  bore: [[-9.6, 0.8, -3.2], [-5.9, 0.8, -3.2], [-5.9, AXIS, 0], [-HALF - 0.3, AXIS, 0]],
  brine: [[3, AXIS - R, 0], [3, 0.8, 0], [3, 0.8, 3.2], [9.2, 0.8, 3.2]],
  permeate: [[HALF + 0.3, AXIS, 0], [5.9, AXIS, 0], [5.9, 0.8, -3.2], [9.2, 0.8, -3.2]],
};
const TANKS: Record<StreamId, V> = {
  shell: [-10.4, 0, 3.2], bore: [-10.4, 0, -3.2], brine: [10.2, 0, 3.2], permeate: [10.2, 0, -3.2],
};
export const LABEL_BELOW = new Set<LabelId>(["shell", "brine"]);
const IDS = Object.keys(ROUTES) as StreamId[];
const DOTS = 30, DROPS = 90, LUT = 160;

function path(points: V[]) {
  const p = points.map(v => new THREE.Vector3(...v)), out = new THREE.CurvePath<THREE.Vector3>();
  let from = p[0];
  for (let k = 1; k < p.length - 1; k++) {
    const before = p[k].distanceTo(p[k - 1]), after = p[k].distanceTo(p[k + 1]), r = Math.min(0.7, before / 2, after / 2);
    const a = p[k].clone().lerp(p[k - 1], r / before), b = p[k].clone().lerp(p[k + 1], r / after);
    out.add(new THREE.LineCurve3(from, a));
    out.add(new THREE.QuadraticBezierCurve3(a, p[k], b));
    from = b;
  }
  out.add(new THREE.LineCurve3(from, p[p.length - 1]));
  return out;
}

type Lit = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
type Pipe = {
  mesh: Lit; water: Lit; dots: THREE.InstancedMesh; curve: THREE.CurvePath<THREE.Vector3>; lut: THREE.Vector3[];
  length: number; radius: number; speed: number; offset: number; colour: THREE.Color;
};

export class MembraneScene {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.5, 300);
  private controls: OrbitControls;
  private pipes = {} as Record<StreamId, Pipe>;
  private shafts = {} as Record<"shell" | "bore", { part: THREE.Group; speed: number }>;
  private shellWater!: Lit;
  private fibres!: Lit;
  private drops!: THREE.InstancedMesh;
  private dropCount = 0;
  private unit: Unit | null = null;
  private clock = 0;
  private frame = 0;
  private last = 0;
  private settle = 0;
  private visible = true;
  private size = { w: 0, h: 0 };
  private watchers: (() => void)[] = [];
  private still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(private host: HTMLElement, private onFrame: (place: (id: LabelId) => { x: number; y: number }) => void) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    const el = this.renderer.domElement;
    el.style.display = "block";
    el.setAttribute("aria-hidden", "true");
    host.appendChild(el);

    this.scene.background = new THREE.Color("#e6edf6");
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pm.dispose();
    const sun = new THREE.DirectionalLight("#fff6e8", 1.7);
    sun.position.set(-8, 18, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 12, bottom: -12, near: 1, far: 50 });
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, new THREE.HemisphereLight("#ffffff", "#b9c8d6", 0.6));

    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.45;
    this.controls.minDistance = 7;
    this.controls.enablePan = false;
    this.controls.addEventListener("change", () => this.wake());
    el.style.touchAction = "pan-y"; // a vertical swipe still scrolls the page on a phone
    host.addEventListener("wheel", this.onWheel, { capture: true });

    this.build();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    const io = new IntersectionObserver(e => { this.visible = e[e.length - 1].isIntersecting; this.wake(); });
    io.observe(host);
    this.watchers.push(() => ro.disconnect(), () => io.disconnect());
    this.resize();
  }

  // The wheel scrolls the page; ctrl/cmd + wheel (and trackpad pinch) zooms.
  private onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); };

  private mat(color: string, metalness = 0.1, roughness = 0.5, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
    return new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  }
  private add(g: THREE.BufferGeometry, m: THREE.MeshStandardMaterial, at: V, alongX = false, parent: THREE.Object3D = this.scene): Lit {
    const o = new THREE.Mesh(g, m);
    o.position.set(...at);
    if (alongX) o.rotation.z = -Math.PI / 2;
    o.castShadow = o.receiveShadow = true;
    parent.add(o);
    return o;
  }

  private build() {
    const steel = this.mat("#cfd6dc", 0.85, 0.3), dark = this.mat("#46525e", 0.4, 0.5);
    this.add(new THREE.BoxGeometry(26, 0.4, 12), this.mat("#f4f6f9", 0, 0.95), [0, -0.2, 0]).castShadow = false;

    for (const id of IDS) {
      const [x, , z] = TANKS[id];
      const water = this.add(new THREE.CylinderGeometry(1.12, 1.12, 1.7, 40), this.mat("#a8b4c2", 0.1, 0.25), [x, 1.1, z]);
      this.add(new THREE.CylinderGeometry(1.3, 1.3, 0.25, 40), dark, [x, 0.12, z]);
      this.add(new THREE.CylinderGeometry(1.2, 1.2, 2.2, 40, 1, true),
        this.mat("#ffffff", 0, 0.08, { transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }), [x, 1.3, z]).castShadow = false;
      this.add(new THREE.TorusGeometry(1.2, 0.06, 10, 48), steel, [x, 2.4, z]).rotation.x = Math.PI / 2;

      const curve = path(ROUTES[id]);
      const mesh = this.add(new THREE.TubeGeometry(curve, 90, 0.12, 14), this.mat("#a8b4c2", 0.05, 0.3, { transparent: true, opacity: 0.8 }), [0, 0, 0]);
      const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }), DOTS);
      dots.frustumCulled = false;
      this.scene.add(dots);
      this.pipes[id] = { mesh, water, dots, curve, lut: curve.getSpacedPoints(LUT), length: curve.getLength(), radius: 0.12, speed: 0, offset: 0, colour: IDLE.clone() };
    }

    for (const [id, z, s] of [["shell", 3.2, 1], ["bore", -3.2, 0.75]] as const) {
      const g = new THREE.Group();
      g.position.set(-7.2, 0, z);
      this.scene.add(g);
      const body = this.mat("#4f7fd9", 0.35, 0.4);
      this.add(new THREE.BoxGeometry(2 * s, 0.22, 1.2 * s), dark, [0, 0.11, 0], false, g);
      this.add(new THREE.CylinderGeometry(0.5 * s, 0.5 * s, 0.9 * s, 32), body, [0.55 * s, 0.8, 0], true, g);
      this.add(new THREE.CylinderGeometry(0.58 * s, 0.58 * s, 0.5 * s, 36), steel, [-0.6 * s, 0.8, 0], true, g);
      const shaft = new THREE.Group();
      shaft.position.set(-0.13 * s, 0.8, 0);
      for (let k = 0; k < 4; k++)
        this.add(new THREE.BoxGeometry(0.2 * s, 0.9 * s, 0.12 * s), this.mat("#f59e0b", 0.2, 0.5), [0, 0, 0], false, shaft).rotation.x = (k * Math.PI) / 4;
      g.add(shaft);
      this.shafts[id] = { part: shaft, speed: 0 };
    }

    // Housing: glass outside, shell-side water, and the hollow fibres (the bore side) inside.
    const glass = this.add(new THREE.CylinderGeometry(R, R, HALF * 2, 56, 1, true),
      this.mat("#ffffff", 0, 0.05, { transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }), [0, AXIS, 0], true);
    glass.castShadow = false;
    glass.renderOrder = 3;
    this.shellWater = this.add(this.tinted(new THREE.CylinderGeometry(R - 0.05, R - 0.05, HALF * 2, 56, 16, true)),
      this.mat("#ffffff", 0, 0.3, { vertexColors: true, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false }), [0, AXIS, 0], true);
    this.shellWater.renderOrder = 2;
    const at: [number, number][] = [[0, 0]];
    for (let ring = 1; ring <= 4; ring++)
      for (let k = 0; k < ring * 6; k++) at.push([Math.cos((k / (ring * 6)) * Math.PI * 2) * ring * 0.21, Math.sin((k / (ring * 6)) * Math.PI * 2) * ring * 0.21]);
    const fibre = this.tinted(new THREE.CylinderGeometry(0.075, 0.075, HALF * 2, 10, 16, true));
    const bundle = new THREE.InstancedMesh(fibre, this.mat("#ffffff", 0.05, 0.4, { vertexColors: true }), at.length);
    const m = new THREE.Matrix4();
    at.forEach(([x, z], k) => bundle.setMatrixAt(k, m.makeTranslation(x, 0, z)));
    bundle.position.set(0, AXIS, 0);
    bundle.rotation.z = -Math.PI / 2;
    this.scene.add(bundle);
    this.fibres = bundle as unknown as Lit;
    for (const x of [-HALF, HALF]) {
      this.add(new THREE.CylinderGeometry(R + 0.14, R + 0.14, 0.34, 56), steel, [x, AXIS, 0], true);
      this.add(new THREE.BoxGeometry(0.35, AXIS - R, 1.7), dark, [x * 0.93, (AXIS - R) / 2, 0]);
    }

    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.065, 10, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }), DROPS);
    this.drops.frustumCulled = false;
    this.scene.add(this.drops);
    this.paint(this.shellWater.geometry, IDLE, IDLE);
    this.paint(this.fibres.geometry, IDLE, IDLE);
  }

  private tinted(g: THREE.BufferGeometry) {
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
    return g;
  }
  /** Colours a cylinder from its inlet (left) end to its outlet end. */
  private paint(g: THREE.BufferGeometry, from: THREE.Color, to: THREE.Color) {
    const pos = g.attributes.position, col = g.attributes.color, c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      c.copy(from).lerp(to, (pos.getY(k) + HALF) / (HALF * 2));
      col.setXYZ(k, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  update(unit: Unit | null) {
    this.unit = unit;
    for (const id of IDS) {
      const p = this.pipes[id], s = unit?.streams[id], flow = Math.max(0, s?.flow ?? 0);
      const share = Math.min(1, flow / FLOW_MAX), radius = 0.07 + 0.3 * Math.sqrt(share);
      if (Math.abs(radius - p.radius) > 0.002) {
        p.radius = radius;
        p.mesh.geometry.dispose();
        p.mesh.geometry = new THREE.TubeGeometry(p.curve, 90, radius, 14);
      }
      p.speed = flow > 0 ? 0.7 + 3 * share : 0;
      p.colour = flow > 0 ? salt(s!.tds) : IDLE.clone();
      p.dots.count = flow > 0 ? Math.min(DOTS, Math.round(p.length / 0.8)) : 0;
    }
    const { shell, brine, bore, permeate } = this.pipes;
    this.paint(this.shellWater.geometry, shell.colour, brine.colour);
    // With no bore inlet flow, everything in the fibres is permeate.
    this.paint(this.fibres.geometry, bore.speed ? bore.colour : permeate.colour, permeate.colour);
    const spin = (kw: number | null | undefined) => (kw && kw > 0 ? 2 + 4 * Math.log10(1 + kw) : 0);
    this.shafts.shell.speed = spin(unit?.shellKw);
    this.shafts.bore.speed = bore.speed ? spin(unit?.boreKw) : 0;
    const crossing = Math.max(0, unit?.crossing ?? 0);
    this.dropCount = crossing > 0 ? Math.max(4, Math.round(DROPS * Math.min(1, crossing / 9))) : 0;
    this.wake();
  }

  resetView() {
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(12.6 / (half * this.camera.aspect), 6.4 / half) + 1.5;
    this.controls.target.set(0, 1, 0);
    this.controls.maxDistance = distance * 1.8;
    this.camera.position.copy(this.controls.target).addScaledVector(new THREE.Vector3(0, this.camera.aspect < 1.2 ? 0.95 : 0.7, 1).normalize(), distance);
    this.controls.update();
    this.wake();
  }
  zoom(by: number) {
    const v = this.camera.position.clone().sub(this.controls.target);
    v.setLength(THREE.MathUtils.clamp(v.length() * by, this.controls.minDistance, this.controls.maxDistance));
    this.camera.position.copy(this.controls.target).add(v);
    this.controls.update();
    this.wake();
  }
  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h || (w === this.size.w && h === this.size.h)) return;
    const changed = Math.abs(this.size.w / (this.size.h || 1) - w / h) > 0.15;
    this.size = { w, h };
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (changed) this.resetView();
    this.wake();
  }

  /* The loop stops when off screen or when nothing moves. */
  private wake() {
    this.settle = 40;
    if (!this.frame) { this.last = performance.now(); this.frame = requestAnimationFrame(this.tick); }
  }
  private tick = (now: number) => {
    this.frame = 0;
    if (!this.visible) return;
    const dt = THREE.MathUtils.clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    const running = !!this.unit && !this.still, ease = this.still ? 1 : 1 - Math.exp(-dt * 6);
    if (running) this.clock += dt;
    if (running) for (const s of Object.values(this.shafts)) s.part.rotation.x += s.speed * dt;

    const m = new THREE.Matrix4();
    for (const p of Object.values(this.pipes)) {
      p.mesh.material.color.lerp(p.colour, ease);
      p.water.material.color.lerp(p.colour, ease);
      if (running) p.offset = (p.offset + (p.speed * dt) / p.length) % 1;
      const size = p.radius * 0.5;
      for (let k = 0; k < p.dots.count; k++)
        p.dots.setMatrixAt(k, m.makeScale(size, size, size).setPosition(p.lut[Math.floor(((k / p.dots.count + p.offset) % 1) * LUT)]));
      p.dots.instanceMatrix.needsUpdate = true;
    }
    // Drops move from the shell side into the fibres.
    this.drops.count = this.dropCount;
    for (let k = 0; k < this.dropCount; k++) {
      const t = (this.clock * 0.35 + k * 0.618034) % 1, angle = k * 2.39996, r = 1.22 - 0.42 * t;
      const x = -HALF + 0.4 + ((k * 0.754878 + 0.5) % 1) * (HALF * 2 - 0.8), size = Math.sin(Math.PI * t);
      m.makeScale(size, size, size).setPosition(x, AXIS + Math.sin(angle) * r, Math.cos(angle) * r);
      this.drops.setMatrixAt(k, m);
    }
    this.drops.instanceMatrix.needsUpdate = true;

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    const v = new THREE.Vector3();
    this.onFrame(id => {
      if (id === "membrane") v.set(0, AXIS + R + 0.35, 0);
      // Back tanks are labelled above and front tanks below, so labels never cover each other.
      else if (LABEL_BELOW.has(id)) v.set(TANKS[id][0], 0, TANKS[id][2] + 1.5);
      else v.set(TANKS[id][0], 2.75, TANKS[id][2]);
      v.project(this.camera);
      return { x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h };
    });
    if (running || --this.settle > 0) this.frame ||= requestAnimationFrame(this.tick);
  };

  dispose() {
    cancelAnimationFrame(this.frame);
    this.visible = false;
    this.watchers.forEach(f => f());
    this.host.removeEventListener("wheel", this.onWheel, { capture: true });
    this.controls.dispose();
    this.scene.traverse(o => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

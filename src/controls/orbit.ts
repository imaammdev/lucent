import type { Camera } from '../scene/objects.js';
import type { Vec3 } from '../math/vec3.js';
import { v3 } from '../math/vec3.js';

export interface OrbitOptions {
  /** Spin slowly on its own. Degrees per second, or true for 12. */
  autoRotate?: boolean | number;
  /** 0..1, higher = more glide. Default 0.88. */
  damping?: number;
  minDistance?: number;
  maxDistance?: number;
  /** Orthographic cameras zoom by changing `camera.height` (world units on screen) within these. Default 0.5..200. */
  minHeight?: number;
  maxHeight?: number;
  /** Polar angle limits in degrees from straight up. Default 5..88 (stays above the floor). */
  minPolar?: number;
  maxPolar?: number;
  enableZoom?: boolean;
  enablePan?: boolean;
  /** Mouse wheel / pinch zoom without holding a key. Default true. */
  wheel?: boolean;
}

/**
 * Drag to orbit, right-drag or shift-drag to pan, wheel or pinch to zoom. With an orthographic camera,
 * zoom changes `camera.height` (how much fits on screen) instead of moving the camera closer.
 */
export class OrbitControls {
  autoRotate = 0;
  damping = 0.88;
  minDistance = 0.5;
  maxDistance = 60;
  minHeight = 0.5;
  maxHeight = 200;
  minPolar = 5;
  maxPolar = 88;
  enableZoom = true;
  enablePan = true;
  enabled = true;
  wheel = true;
  /** True once the user has dragged, panned or zoomed (automatic camera framing stops then). */
  interacted = false;

  private theta = 0;
  private phi = 0;
  private radius = 1;
  private vTheta = 0;
  private vPhi = 0;
  private vZoom = 0;
  private panV: Vec3 = [0, 0, 0];
  private pointers = new Map<number, { x: number; y: number }>();
  private mode: 'rotate' | 'pan' | null = null;
  private lastPinch = 0;
  private idleTime = 0;
  private cleanup: (() => void)[] = [];

  constructor(readonly camera: Camera, readonly element: HTMLElement, options: OrbitOptions = {}) {
    this.set(options);
    this.sync();
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      element.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => element.removeEventListener(type, fn as EventListener));
    };
    element.style.touchAction = 'none';
    on('pointerdown', (e) => {
      if (!this.enabled) return;
      element.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.mode = e.button === 2 || e.shiftKey || this.pointers.size === 2 ? 'pan' : 'rotate';
      this.lastPinch = this.pinchDistance();
      this.idleTime = 0;
      this.interacted = true;
    });
    on('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p || !this.enabled) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      const h = element.clientHeight || 1;
      if (this.pointers.size === 2) {
        const d = this.pinchDistance();
        if (this.lastPinch > 0 && this.enableZoom) this.vZoom += (this.lastPinch - d) / h * 2;
        this.lastPinch = d;
        if (this.enablePan) this.pan(dx / 2, dy / 2);
      } else if (this.mode === 'pan' && this.enablePan) this.pan(dx, dy);
      else if (this.mode === 'rotate') {
        this.vTheta -= (dx / h) * 2.4;
        this.vPhi -= (dy / h) * 2.4;
      }
      this.idleTime = 0;
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) this.mode = null;
    };
    on('pointerup', up);
    on('pointercancel', up);
    on('contextmenu', (e) => e.preventDefault());
    on('wheel', (e) => {
      if (!this.enabled || !this.enableZoom || !this.wheel) return;
      e.preventDefault();
      this.vZoom += Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100) * 0.0012;
      this.idleTime = 0;
      this.interacted = true;
    }, { passive: false });
  }

  set(o: OrbitOptions) {
    if (o.autoRotate !== undefined) this.autoRotate = o.autoRotate === true ? 12 : o.autoRotate === false ? 0 : o.autoRotate;
    if (o.damping !== undefined) this.damping = o.damping;
    if (o.minDistance !== undefined) this.minDistance = o.minDistance;
    if (o.maxDistance !== undefined) this.maxDistance = o.maxDistance;
    if (o.minHeight !== undefined) this.minHeight = o.minHeight;
    if (o.maxHeight !== undefined) this.maxHeight = o.maxHeight;
    if (o.minPolar !== undefined) this.minPolar = o.minPolar;
    if (o.maxPolar !== undefined) this.maxPolar = o.maxPolar;
    if (o.enableZoom !== undefined) this.enableZoom = o.enableZoom;
    if (o.enablePan !== undefined) this.enablePan = o.enablePan;
    if (o.wheel !== undefined) this.wheel = o.wheel;
  }

  private pinchDistance() {
    const ps = [...this.pointers.values()];
    return ps.length === 2 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
  }

  private pan(dx: number, dy: number) {
    const c = this.camera;
    const fwd = v3.normalize(v3.sub(c.target, c.position));
    const right = v3.normalize(v3.cross(fwd, [0, 1, 0]));
    const up = v3.cross(right, fwd);
    const h = this.element.clientHeight || 1;
    const scale = (c.orthographic ? c.height : 2 * this.radius * Math.tan((c.fov * Math.PI) / 360)) / h;
    this.panV = v3.add(this.panV, v3.add(v3.scale(right, -dx * scale), v3.scale(up, dy * scale)));
  }

  /** Read the camera's current position (call after moving it yourself). */
  sync() {
    const c = this.camera;
    const off = v3.sub(c.position, c.target);
    this.radius = v3.length(off) || 1;
    this.theta = Math.atan2(off[0], off[2]);
    this.phi = Math.acos(Math.max(-1, Math.min(1, off[1] / this.radius)));
  }

  update(dt: number) {
    const c = this.camera;
    const k = Math.pow(this.damping, dt * 60);
    this.idleTime += dt;
    if (this.autoRotate && this.pointers.size === 0 && this.idleTime > 1.5) {
      this.theta += ((this.autoRotate * Math.PI) / 180) * dt;
    }
    // Apply (1 - k) of the remaining motion each frame: total motion equals the input, with glide.
    const f = 1 - k;
    this.theta += this.vTheta * f;
    this.phi += this.vPhi * f;
    // Orthographic: moving closer changes nothing on screen, so zoom scales the view instead.
    if (c.orthographic) c.height = Math.max(this.minHeight, Math.min(this.maxHeight, c.height * Math.exp(this.vZoom * f)));
    else this.radius *= Math.exp(this.vZoom * f);
    c.target = v3.add(c.target, v3.scale(this.panV, f));
    this.vTheta *= k;
    this.vPhi *= k;
    this.vZoom *= k;
    this.panV = v3.scale(this.panV, k);
    const rad = Math.PI / 180;
    this.phi = Math.max(this.minPolar * rad, Math.min(this.maxPolar * rad, this.phi));
    if (!c.orthographic) this.radius = Math.max(this.minDistance, Math.min(this.maxDistance, this.radius));
    const s = Math.sin(this.phi);
    c.position = [
      c.target[0] + this.radius * s * Math.sin(this.theta),
      c.target[1] + this.radius * Math.cos(this.phi),
      c.target[2] + this.radius * s * Math.cos(this.theta),
    ];
  }

  dispose() {
    for (const c of this.cleanup) c();
    this.cleanup = [];
  }
}

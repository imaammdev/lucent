// Film helpers: titles and captions over the picture, and a shot list for the camera. Everything is driven by
// the scene clock, so it plays live and renders frame-exact with `lucent render`.
import type { App } from '../app.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { effect, read } from '../reactive.js';
import type { Node } from '../scene/node.js';
import { ease, type Ease } from './ease.js';

/** A layer over the canvas for text (sized to the canvas, ignores the mouse). */
function overlay(app: App): HTMLDivElement {
  const host = app.renderer.canvas.parentElement ?? document.body;
  if (host !== document.body && getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const layer = document.createElement('div');
  Object.assign(layer.style, { position: host === document.body ? 'fixed' : 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', zIndex: '10' });
  host.append(layer);
  return layer;
}

export interface TitleCard {
  /** When it appears, seconds. */
  at: number;
  /** When it's gone. Default: 4 s after it appears, or when the next card starts if that's sooner. */
  until?: number;
  /** The main line. */
  text: string;
  /** A small line above it ('Step 1', 'Chapter two'). */
  kicker?: string;
  /** A smaller line below it. */
  sub?: string;
}

export type TitleStyle = 'lower-third' | 'center' | 'caption' | 'top';

export interface TitleOptions {
  /** Where and how: 'lower-third' (default: bottom left, kicker above), 'center' (big, middle), 'caption' (subtitles: bottom centre on a dark band), 'top' (top left). */
  style?: TitleStyle;
  /** Text colour. Default white. */
  color?: string;
  /** Kicker colour. Default warm yellow. */
  accent?: string;
  /** Text size as a share of the picture height. Default 0.06 (0.04 for captions). */
  size?: number;
  /** CSS font family. Default system UI. */
  font?: string;
  /** A dark band or box behind the text, for busy or bright backgrounds. Default: on for captions, a soft shadow otherwise. */
  backdrop?: boolean;
  /** Fade time in and out, seconds. Default 0.4. */
  fade?: number;
}

/**
 * Text over the picture, timed to the scene:
 *
 * ```ts
 * titles(app, [
 *   { at: 0.5, kicker: 'Step 1', text: 'Pour the slab' },
 *   { at: 6, kicker: 'Step 2', text: 'Lay the bricks', sub: 'one course at a time' },
 * ])
 * titles(app, [{ at: 1, until: 3.5, text: 'First we mix the mortar.' }], { style: 'caption' })   // subtitles
 * ```
 * Sizes follow the picture, so the same titles fit 1920x1080 and vertical 1080x1920. Returns a function that removes them.
 */
export function titles(app: App, cards: readonly TitleCard[], options: TitleOptions = {}): () => void {
  const style = options.style ?? 'lower-third', caption = style === 'caption';
  const sorted = [...cards].sort((a, b) => a.at - b.at);
  const layer = overlay(app), box = document.createElement('div'), kick = document.createElement('div'), main = document.createElement('div'), sub = document.createElement('div');
  box.append(kick, main, sub);
  layer.append(box);
  const font = options.font ?? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', fade = options.fade ?? 0.4;
  const backdrop = options.backdrop ?? caption;
  const place: Record<TitleStyle, Partial<CSSStyleDeclaration>> = {
    'lower-third': { left: '5%', bottom: '8%', textAlign: 'left', maxWidth: '80%' },
    top: { left: '5%', top: '7%', textAlign: 'left', maxWidth: '80%' },
    center: { left: '50%', top: '50%', textAlign: 'center', maxWidth: '86%' },
    caption: { left: '50%', bottom: '7%', textAlign: 'center', maxWidth: '84%' },
  };
  Object.assign(box.style, { position: 'absolute', color: options.color ?? '#fff', fontFamily: font, lineHeight: '1.12', ...place[style] });
  Object.assign(kick.style, { fontWeight: '700', letterSpacing: '0.16em', textTransform: 'uppercase', color: options.accent ?? '#ffd21f' });
  Object.assign(main.style, { fontWeight: caption ? '600' : '800' });
  Object.assign(sub.style, { fontWeight: '500', opacity: '0.9' });
  const off = effect(() => {
    const t = read(app.time), h = layer.clientHeight || app.renderer.canvas.clientHeight || 720;
    const size = (options.size ?? (caption ? 0.04 : style === 'center' ? 0.085 : 0.06)) * h;
    let i = -1;
    sorted.forEach((c, k) => { if (t >= c.at) i = k; });
    const c = sorted[i];
    const end = c ? (c.until ?? Math.min(sorted[i + 1]?.at ?? Infinity, c.at + 4)) : 0;
    if (!c || t >= end) { box.style.opacity = '0'; return; }
    const a = Math.min(1, (t - c.at) / fade), b = Math.min(1, (end - t) / fade), k = Math.max(0, Math.min(a, b));
    kick.textContent = c.kicker ?? ''; kick.style.display = c.kicker ? 'block' : 'none';
    main.textContent = c.text;
    sub.textContent = c.sub ?? ''; sub.style.display = c.sub ? 'block' : 'none';
    kick.style.fontSize = `${size * 0.42}px`; kick.style.marginBottom = `${size * 0.18}px`;
    main.style.fontSize = `${size}px`;
    sub.style.fontSize = `${size * 0.5}px`; sub.style.marginTop = `${size * 0.2}px`;
    if (backdrop) Object.assign(box.style, { background: 'rgba(8,10,14,0.62)', padding: `${size * 0.3}px ${size * 0.55}px`, borderRadius: `${size * 0.22}px`, textShadow: 'none' });
    else box.style.textShadow = `0 ${size * 0.04}px ${size * 0.3}px rgba(0,0,0,0.55)`;
    const rise = (1 - ease('power2.out')(Math.min(1, a))) * size * 0.3;
    const centre = style === 'center' ? 'translate(-50%, -50%) ' : caption ? 'translateX(-50%) ' : '';
    box.style.transform = `${centre}translateY(${rise}px)`;
    box.style.opacity = String(k);
  });
  return () => { off(); layer.remove(); };
}

/** Subtitles: `captions(app, [{ at: 1, until: 3.5, text: 'First we mix the mortar.' }])`. Same as titles with style 'caption'. */
export function captions(app: App, lines: readonly TitleCard[], options: Omit<TitleOptions, 'style'> = {}): () => void {
  return titles(app, lines, { ...options, style: 'caption' });
}

type Place = Vec3 | Node | (() => Vec3);
const where = (p: Place): Vec3 => (typeof p === 'function' ? (p as () => Vec3)() : Array.isArray(p) ? (p as Vec3) : (p as Node).worldPosition);

export interface CameraPose {
  /** Camera position: a point, a node (to ride along with it), or a getter. */
  position: Place;
  /** What it looks at: a point, a node (to track it), or a getter. */
  target: Place;
  /** Field of view in degrees. Default: the camera's current fov. */
  fov?: number;
  /** Orthographic cameras: world units visible top to bottom (zoom). Default: the camera's current height. */
  height?: number;
}

export interface Shot {
  /** When the shot starts, seconds. It lasts until the next shot starts. */
  at: number;
  /** The camera at the start of the shot. */
  from: CameraPose;
  /** Where it moves to by the end of the shot (a dolly, push-in or pan). Leave out for a still shot. */
  to?: CameraPose;
  /** How the move eases. Default 'sine.inOut'. */
  ease?: Ease;
  /** How long the move takes, seconds. Default: the whole shot. */
  duration?: number;
}

export interface ShotOptions {
  /** How shots change: 'cut' (default), or 'fade' through black. */
  transition?: 'cut' | 'fade';
  /** Length of a fade, seconds. Default 0.6. */
  fadeTime?: number;
  /** Fade in from black at the start and out at the end of the last shot (needs `end`). Default false. */
  fadeEnds?: boolean;
  /** When the film ends, for the last shot's move and the closing fade. Default: last shot + 5 s. */
  end?: number;
}

/**
 * A shot list: the camera cuts (or fades) from shot to shot, and can move within a shot.
 *
 * ```ts
 * shots(app, [
 *   { at: 0, from: { position: [-6, 3, 9], target: [0, 1, 0] }, to: { position: [-3, 2, 6], target: [0, 1, 0] } },   // slow push-in
 *   { at: 4, from: { position: [1.5, 1.4, 2.2], target: worker } },                    // close-up, tracking the worker
 *   { at: 9, from: { position: [8, 5, 8], target: [0, 1.5, 0] }, to: { position: [-8, 5, 8], target: [0, 1.5, 0] } }, // sweep
 * ], { transition: 'fade', end: 14 })
 * ```
 * Turns off orbit controls. Returns a function that stops it.
 */
export function shots(app: App, list: readonly Shot[], options: ShotOptions = {}): () => void {
  if (app.controls) app.controls.enabled = false;
  const sorted = [...list].sort((a, b) => a.at - b.at);
  if (!sorted.length) return () => {};
  const end = options.end ?? sorted[sorted.length - 1].at + 5, fadeTime = options.fadeTime ?? 0.6, fades = options.transition === 'fade';
  let black: HTMLDivElement | null = null;
  if (fades || options.fadeEnds) {
    black = overlay(app);
    black.style.background = '#000';
    black.style.opacity = '0';
  }
  const offFrame = app.onFrame(({ time }) => {
    let i = 0;
    sorted.forEach((s, k) => { if (time >= s.at) i = k; });
    const s = sorted[i], next = sorted[i + 1]?.at ?? end;
    const dur = s.duration ?? next - s.at, k = s.to ? ease(s.ease ?? 'sine.inOut')(Math.max(0, Math.min(1, (time - s.at) / Math.max(1e-3, dur)))) : 0;
    const a = s.from, b = s.to ?? s.from;
    app.camera.position = v3.lerp(where(a.position), where(b.position), k);
    app.camera.target = v3.lerp(where(a.target), where(b.target), k);
    const fa = a.fov ?? app.camera.fov, fb = b.fov ?? fa;
    app.camera.fov = fa + (fb - fa) * k;
    const ha = a.height ?? app.camera.height, hb = b.height ?? ha;
    app.camera.height = ha + (hb - ha) * k;
    if (black) {
      let o = 0;
      const h = fadeTime / 2;
      if (fades) for (const c of sorted.slice(1)) o = Math.max(o, 1 - Math.abs(time - c.at) / h);
      if (options.fadeEnds) o = Math.max(o, 1 - (time - sorted[0].at) / h, 1 - (end - time) / h);
      black.style.opacity = String(Math.max(0, Math.min(1, o)));
    }
  });
  return () => { offFrame(); black?.remove(); };
}

export interface DepthOfFieldOptions {
  /** What's sharp: a node or point (the focus follows it), a distance in metres from the camera, or a getter of either. */
  focus: Vec3 | Node | number | (() => Vec3 | Node | number);
  /** How strong the blur is away from focus, 0..1. 0.3 is subtle, 0.6 cinematic, 1 a macro look. Default 0.5. Can be a getter (a focus pull). */
  blur?: number | (() => number);
  /** Depth of the sharp zone around the focus, metres. Default 0.6. */
  range?: number;
}

/**
 * A camera lens look: sharp at the focus, softly blurred in front and behind. Great for close-ups and product shots.
 *
 * ```ts
 * depthOfField(app, { focus: hero, blur: 0.6 })                  // keep the hero sharp wherever it goes
 * depthOfField(app, { focus: () => (app.time.value < 4 ? cup : plate) })   // rack focus between two things
 * ```
 * Returns a function that turns it off.
 */
export function depthOfField(app: App, options: DepthOfFieldOptions): () => void {
  const dof = app.renderer.post.dof;
  const update = () => {
    const f = options.focus;
    const v = typeof f === 'function' ? (f as () => Vec3 | Node | number)() : f;
    const cam = app.camera.position;
    let dist: number;
    if (typeof v === 'number') dist = v;
    else { const p = Array.isArray(v) ? (v as Vec3) : (v as Node).worldPosition; dist = Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]); }
    const b = typeof options.blur === 'function' ? options.blur() : options.blur ?? 0.5;
    Object.assign(dof, { enabled: b > 0, focus: Math.max(0.05, dist), blur: b, range: options.range ?? 0.6 });
  };
  update();
  const off = app.onFrame(update);   // after camera rigs registered earlier, so the focus distance matches this frame
  return () => { off(); dof.enabled = false; };
}

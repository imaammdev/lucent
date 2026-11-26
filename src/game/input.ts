// Input: named actions over keyboard, mouse and gamepad, read once per frame so presses never get lost.
import type { App } from '../app.js';

/**
 * Bindings for one action. Keyboard keys use `KeyboardEvent.code` names (`'KeyW'`, `'Space'`, `'ArrowLeft'`,
 * `'ShiftLeft'`); mouse buttons are `'mouse:left'`, `'mouse:right'`, `'mouse:middle'`; gamepad buttons are
 * `'pad:a'`, `'pad:b'`, `'pad:x'`, `'pad:y'`, `'pad:lb'`, `'pad:rb'`, `'pad:lt'`, `'pad:rt'`, `'pad:select'`,
 * `'pad:start'`, `'pad:up'`, `'pad:down'`, `'pad:left'`, `'pad:right'`, and stick directions
 * `'pad:lstick-left'`, `'pad:lstick-right'`, `'pad:lstick-up'`, `'pad:lstick-down'` (and `rstick`).
 */
export type Bindings = Record<string, string[]>;

/** Sensible defaults: move with WASD, arrows or the left stick; jump, fire, interact, pause. */
export const DEFAULT_BINDINGS: Bindings = {
  up: ['KeyW', 'ArrowUp', 'pad:up', 'pad:lstick-up'],
  down: ['KeyS', 'ArrowDown', 'pad:down', 'pad:lstick-down'],
  left: ['KeyA', 'ArrowLeft', 'pad:left', 'pad:lstick-left'],
  right: ['KeyD', 'ArrowRight', 'pad:right', 'pad:lstick-right'],
  jump: ['Space', 'pad:a'],
  fire: ['mouse:left', 'KeyJ', 'pad:rt', 'pad:x'],
  interact: ['KeyE', 'Enter', 'pad:b'],
  run: ['ShiftLeft', 'ShiftRight', 'pad:lb'],
  pause: ['Escape', 'KeyP', 'pad:start'],
};

const PAD_BUTTONS: Record<string, number> = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
const MOUSE: Record<number, string> = { 0: 'mouse:left', 1: 'mouse:middle', 2: 'mouse:right' };
const DEAD = 0.2;

export interface InputOptions {
  /** Actions and their bindings; merged over `DEFAULT_BINDINGS` (set an action to `[]` to remove it). */
  actions?: Bindings;
  /** Element whose pointer events count. Default: the app's canvas. */
  target?: HTMLElement;
}

/** The state of every action, refreshed at the start of each frame. */
export class Input {
  readonly bindings: Bindings;
  /** Pointer position over the target in pixels and as -1..1 (y up), and whether a button or finger is down. */
  readonly pointer = { x: 0, y: 0, nx: 0, ny: 0, down: false, inside: false };
  private raw = new Map<string, number>();       // binding → 0..1, from events and polling
  private forced = new Map<string, number>();    // action → 0..1, from set()
  private forcedTap = new Set<string>();         // actions set down since the last frame
  private now = new Map<string, number>();       // action → 0..1 this frame
  private before = new Map<string, number>();    // action → 0..1 last frame
  private pending = new Set<string>();           // bindings that went down since the last frame (even if released already)
  private stop: () => void;

  constructor(app: App, options: InputOptions = {}) {
    this.bindings = { ...DEFAULT_BINDINGS, ...(options.actions ?? {}) };
    const el = options.target ?? app.canvas;
    const down = (b: string) => { if (!this.raw.get(b)) this.pending.add(b); this.raw.set(b, 1); };
    const up = (b: string) => this.raw.set(b, 0);
    const bound = (code: string) => Object.values(this.bindings).some((list) => list.includes(code));
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (bound(e.code)) e.preventDefault();
      down(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => up(e.code);
    const onBlur = () => { for (const k of this.raw.keys()) this.raw.set(k, 0); };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      Object.assign(this.pointer, { x: e.clientX - r.left, y: e.clientY - r.top, nx: ((e.clientX - r.left) / r.width) * 2 - 1, ny: -(((e.clientY - r.top) / r.height) * 2 - 1), inside: true });
    };
    const pdown = (e: PointerEvent) => { move(e); this.pointer.down = true; down(MOUSE[e.button] ?? 'mouse:left'); };
    const pup = (e: PointerEvent) => { this.pointer.down = false; up(MOUSE[e.button] ?? 'mouse:left'); };
    const leave = () => { this.pointer.inside = false; };
    const menu = (e: Event) => { if (bound('mouse:right')) e.preventDefault(); };
    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    addEventListener('blur', onBlur);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', pdown);
    addEventListener('pointerup', pup);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('contextmenu', menu);
    const offFrame = app.onBeforeFrame(() => this.update());
    // Tools such as `lucent check --keys` find the page's inputs here.
    const g = globalThis as { __lucentInputs?: Input[] };
    (g.__lucentInputs ??= []).push(this);
    this.stop = () => {
      removeEventListener('keydown', onKeyDown); removeEventListener('keyup', onKeyUp); removeEventListener('blur', onBlur);
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerdown', pdown); removeEventListener('pointerup', pup);
      el.removeEventListener('pointerleave', leave); el.removeEventListener('contextmenu', menu);
      offFrame();
    };
  }

  /** Whether a gamepad is connected (show gamepad hints when it is). */
  gamepad = false;

  /** Read gamepads, then work out every action for this frame. */
  private update() {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = [...pads].find((p) => p && p.connected) ?? null;
    this.gamepad = !!pad;
    if (pad) {
      for (const [name, i] of Object.entries(PAD_BUTTONS)) {
        const v = pad.buttons[i]?.value ?? 0, key = `pad:${name}`;
        if (v > 0.5 && !this.raw.get(key)) this.pending.add(key);
        this.raw.set(key, v > 0.05 ? v : 0);
      }
      const ax = (i: number) => { const v = pad.axes[i] ?? 0; return Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD); };
      for (const [stick, xi, yi] of [['lstick', 0, 1], ['rstick', 2, 3]] as const) {
        this.raw.set(`pad:${stick}-left`, Math.max(0, -ax(xi))); this.raw.set(`pad:${stick}-right`, Math.max(0, ax(xi)));
        this.raw.set(`pad:${stick}-up`, Math.max(0, -ax(yi))); this.raw.set(`pad:${stick}-down`, Math.max(0, ax(yi)));
      }
    }
    this.before = this.now;
    this.now = new Map();
    for (const [action, list] of Object.entries(this.bindings)) {
      let v = Math.max(this.forced.get(action) ?? 0, this.forcedTap.has(action) ? 1 : 0);
      for (const b of list) v = Math.max(v, this.raw.get(b) ?? 0, this.pending.has(b) ? 1 : 0);
      this.now.set(action, v);
    }
    this.pending.clear();
    this.forcedTap.clear();
  }

  private check(action: string) {
    if (!(action in this.bindings)) throw new Error(`[lucent] input: no action "${action}". Actions: ${Object.keys(this.bindings).join(', ')}. Add it with input(app, { actions: { ${action}: ['KeyX'] } }).`);
  }

  /** True while the action is held. */
  held(action: string): boolean {
    this.check(action);
    return (this.now.get(action) ?? 0) > 0.5;
  }
  /** True only on the frame the action went down (a tap between frames still counts once). */
  pressed(action: string): boolean {
    this.check(action);
    return (this.now.get(action) ?? 0) > 0.5 && (this.before.get(action) ?? 0) <= 0.5;
  }
  /** True only on the frame the action was let go. */
  released(action: string): boolean {
    this.check(action);
    return (this.now.get(action) ?? 0) <= 0.5 && (this.before.get(action) ?? 0) > 0.5;
  }
  /** How far the action is pushed, 0..1 (analog triggers and sticks give values in between). */
  value(action: string): number {
    this.check(action);
    return this.now.get(action) ?? 0;
  }
  /** `positive` minus `negative`, -1..1: `axis('left', 'right')` for steering. */
  axis(negative: string, positive: string): number {
    return this.value(positive) - this.value(negative);
  }
  /** A 2D direction from up/down/left/right actions, length at most 1: `[x, y]` with y up. */
  stick(up = 'up', down = 'down', left = 'left', right = 'right'): [number, number] {
    let x = this.axis(left, right), y = this.axis(down, up);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return [x, y];
  }
  /** Press or release an action from code (tests, on-screen buttons, scripted demos). */
  set(action: string, down: boolean | number) {
    this.check(action);
    const v = typeof down === 'number' ? down : down ? 1 : 0;
    if (v > 0.5 && !(this.forced.get(action) ?? 0)) this.forcedTap.add(action);
    this.forced.set(action, v);
  }
  dispose() {
    this.stop();
  }
}

/**
 * Read player input as named actions:
 *
 * ```ts
 * const keys = input(app)                                   // up/down/left/right, jump, fire, interact, run, pause
 * app.onFrame(({ dt }) => {
 *   const [x, y] = keys.stick()                             // WASD, arrows or the gamepad's left stick
 *   player.position = [player.position[0] + x * 5 * dt, 0, player.position[2] - y * 5 * dt]
 *   if (keys.pressed('jump')) jump()
 * })
 * ```
 */
export function input(app: App, options: InputOptions = {}): Input {
  return new Input(app, options);
}

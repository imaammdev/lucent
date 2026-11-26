import { describe, expect, it, beforeEach } from 'vitest';
import { input } from '../src/game/input';

// A tiny stand-in for the window, the canvas and the app's frame loop.
const win = new EventTarget();
(globalThis as Record<string, unknown>).addEventListener = win.addEventListener.bind(win);
(globalThis as Record<string, unknown>).removeEventListener = win.removeEventListener.bind(win);
const key = (type: 'keydown' | 'keyup', code: string) => win.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));
function fakeApp() {
  const before = new Set<() => void>();
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }) });
  return { app: { canvas, onBeforeFrame: (f: () => void) => { before.add(f); return () => before.delete(f); } } as never, frame: () => before.forEach((f) => f()) };
}

describe('input', () => {
  let keys: ReturnType<typeof input>, frame: () => void;
  beforeEach(() => { const f = fakeApp(); keys = input(f.app); frame = f.frame; });

  it('held, pressed once, released once', () => {
    key('keydown', 'Space'); frame();
    expect(keys.held('jump')).toBe(true); expect(keys.pressed('jump')).toBe(true);
    frame();
    expect(keys.held('jump')).toBe(true); expect(keys.pressed('jump')).toBe(false);
    key('keyup', 'Space'); frame();
    expect(keys.released('jump')).toBe(true); expect(keys.held('jump')).toBe(false);
    keys.dispose();
  });
  it('a tap between two frames still counts as one press', () => {
    key('keydown', 'Space'); key('keyup', 'Space'); frame();
    expect(keys.pressed('jump')).toBe(true);
    frame(); expect(keys.pressed('jump')).toBe(false);
    keys.dispose();
  });
  it('stick and axis from WASD or arrows, normalised on diagonals', () => {
    key('keydown', 'KeyW'); key('keydown', 'ArrowRight'); frame();
    const [x, y] = keys.stick();
    expect(x).toBeCloseTo(Math.SQRT1_2); expect(y).toBeCloseTo(Math.SQRT1_2);
    expect(keys.axis('left', 'right')).toBe(1);
    key('keyup', 'KeyW'); key('keyup', 'ArrowRight'); keys.dispose();
  });
  it('custom actions, set() from code, and helpful errors', () => {
    const f = fakeApp(); const k = input(f.app, { actions: { boost: ['KeyB'] } });
    k.set('boost', true); f.frame();
    expect(k.pressed('boost')).toBe(true);
    k.set('boost', false); f.frame();
    expect(k.released('boost')).toBe(true);
    expect(() => k.held('dash')).toThrow(/no action "dash".*boost/);
    k.dispose(); keys.dispose();
  });
});

// Humanoid rigs: a ready-made, correctly built skeleton in chosen proportions, landmarks to model against,
// a body made of blob shapes you can recolour and reshape, and an optional face. The result plugs into
// model(): parts for the blueprint and shapes for a skin. motion() then animates it.
import { blob, type BlobShape } from '../geometry/blob.js';
import { lathe } from '../geometry/lathe.js';
import { sphere } from '../geometry/shapes.js';
import { unlit } from '../material/material.js';
import type { Geometry } from '../geometry/geometry.js';
import type { ColorInput } from '../math/color.js';
import type { Vec3 } from '../math/vec3.js';
import { m4 } from '../math/mat4.js';
import { quat } from '../math/quat.js';
import type { PartSpec } from '../model/model.js';

export type HumanoidStyle = 'chibi' | 'cartoon' | 'realistic';

/** Proportions as fractions of height (realistic adults are about 7.5 heads tall; chibi about 3). */
// `neck` is the visible neck length as a fraction of height; shoulders sit just below the head.
const STYLES: Record<HumanoidStyle, { heads: number; hip: number; knee: number; ankle: number; neck: number; shoulderHalf: number; hipHalf: number; arm: number; build: number }> = {
  chibi: { heads: 2.9, hip: 0.3, knee: 0.165, ankle: 0.045, neck: 0.012, shoulderHalf: 0.145, hipHalf: 0.075, arm: 0.27, build: 1.25 },
  cartoon: { heads: 4.6, hip: 0.41, knee: 0.22, ankle: 0.045, neck: 0.028, shoulderHalf: 0.13, hipHalf: 0.068, arm: 0.33, build: 1.1 },
  realistic: { heads: 7.5, hip: 0.5, knee: 0.27, ankle: 0.04, neck: 0.042, shoulderHalf: 0.115, hipHalf: 0.055, arm: 0.37, build: 1 },
};

export interface HumanoidOptions {
  /** Standing height in metres (feet to top of head). Default 1.2. */
  height?: number;
  /** Proportions: big-headed 'chibi', 'cartoon' (default) or 'realistic'. */
  style?: HumanoidStyle;
  /** Body thickness: 0.8 slim … 1 average … 1.4 chunky. Default 1. */
  build?: number;
  /** Colours of the body regions (blended softly where they meet). */
  colors?: { skin?: ColorInput; top?: ColorInput; bottom?: ColorInput; shoes?: ColorInput; soles?: ColorInput; hair?: ColorInput };
  /** How far the arms angle out in the rest pose, degrees. Default 35 (an A-pose; keeps arms off the body). */
  armAngle?: number;
  /** 'short' sleeves (default: top colour on the upper arm), 'long' (top colour to the wrist), or 'none'. */
  sleeves?: 'short' | 'long' | 'none';
  /** 'trousers' (default), 'shorts' (skin below the knee), 'skirt' (flares to the knee) or 'robe' (flares to the ankle, hiding the legs). */
  legwear?: 'trousers' | 'shorts' | 'skirt' | 'robe';
  /** A round belly, 0 (none) .. 1 (big). Default 0. */
  belly?: number;
}

/** Points on the skeleton in the model's frame (feet on the ground at y = 0, facing +z), for placing your own shapes. */
export interface Landmarks {
  head: Vec3; headTop: Vec3; headRadius: number; neck: Vec3; chest: Vec3; hips: Vec3;
  shoulderLeft: Vec3; elbowLeft: Vec3; wristLeft: Vec3; handLeft: Vec3;
  hipLeft: Vec3; kneeLeft: Vec3; ankleLeft: Vec3; toeLeft: Vec3;
  shoulderRight: Vec3; elbowRight: Vec3; wristRight: Vec3; handRight: Vec3;
  hipRight: Vec3; kneeRight: Vec3; ankleRight: Vec3; toeRight: Vec3;
  /** The face's front surface, for eyes and mouth: centre of the face. */
  face: Vec3;
}

export interface Humanoid {
  /** Skeleton parts for `model({ parts })`: hips, spine, chest, neck, head, and Left/Right shoulder, upperArm, forearm, hand, thigh, shin, foot. */
  parts: Record<string, PartSpec>;
  /** Where things are, in the model's frame. Right-side points are the left ones with x negated. */
  at: Landmarks;
  /** Body volumes as blob shapes in the model's frame. Edit, extend or recolour, then `blob(shapes)`. */
  shapes: BlobShape[];
  /** The body as one smooth, coloured skin (blob of `shapes`), ready for `skins: { body: { shape: rig.body(), material: { color: '#ffffff' } } }`. */
  body(options?: { detail?: number; extra?: BlobShape[] }): Geometry;
  /**
   * Face parts to add to `parts`: glossy eyes (white, iris, pupil, catchlight) with blinking lids, eyebrows, a nose,
   * a smile and rosy cheeks. Colours and sizes can be changed; set a feature to `false` to leave it out.
   */
  face(options?: { iris?: ColorInput; eye?: ColorInput; pupil?: ColorInput; lid?: ColorInput; brows?: ColorInput | false; nose?: ColorInput | false; mouth?: ColorInput | false; smile?: number; blush?: boolean | ColorInput; size?: number }): Record<string, PartSpec>;
  /** A hairstyle part to add to `parts`: 'short', 'spiky', 'bob', 'long', 'ponytail', 'curly' or 'bald'. */
  hair(style?: 'short' | 'spiky' | 'bob' | 'long' | 'ponytail' | 'curly' | 'bald', color?: ColorInput): Record<string, PartSpec>;
  /** A hood up over the head (rain jacket, hoodie, parka) with the face showing, and drawstrings; use it instead of hair, or with a fringe: `...rig.hood('#f08a1c')`. */
  hood(color?: ColorInput, options?: { strings?: ColorInput | false }): Record<string, PartSpec>;
  /** Proportion numbers used, metres. */
  size: { height: number; headRadius: number; legLength: number; armLength: number };
  /**
   * Turn a point in the model's frame (e.g. from `at`) into a part's own frame at rest, for `position` of things you
   * attach: `beanie: { parent: 'head', shape, position: rig.local('head', [0, rig.at.headTop - 0.05, 0]) }`.
   */
  local(part: string, point: Vec3): Vec3;
}

const mirrorX = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * A humanoid skeleton and body in chosen proportions:
 *
 * ```ts
 * const rig = humanoid({ height: 1.1, style: 'chibi', colors: { skin: '#f0c29e', top: '#2fa58f', bottom: '#34467a', shoes: '#f4f1ea' } })
 * const hero = model({
 *   parts: { ...rig.parts, ...rig.face(), cap: { parent: 'head', shape: myCap, position: [0, rig.size.headRadius * 0.5, 0] } },
 *   skins: { body: { shape: rig.body(), material: { color: '#ffffff', roughness: 0.5 } } },
 * })
 * motion(hero, { speed: () => player.speed })   // idle, walk, run, look and blink, all automatic
 * ```
 */
export function humanoid(options: HumanoidOptions = {}): Humanoid {
  const H = options.height ?? 1.2;
  const st = STYLES[options.style ?? 'cartoon'];
  if (!st) throw new Error(`[lucent] humanoid style must be 'chibi', 'cartoon' or 'realistic', got "${options.style}".`);
  const build = (options.build ?? 1) * st.build;
  const A = ((options.armAngle ?? 35) * Math.PI) / 180;
  const hh = H / st.heads, headR = hh * 0.5;
  const hipY = H * st.hip, kneeY = H * st.knee, ankleY = H * st.ankle;
  const shoulderY = H - headR * 1.9 - H * st.neck, neckTop = shoulderY + H * st.neck * 0.7;
  const sx = H * st.shoulderHalf, hx = H * st.hipHalf;
  const upper = H * st.arm * 0.52, fore = H * st.arm * 0.48;
  const chestY = hipY + (shoulderY - hipY) * 0.62, spineY = hipY + (shoulderY - hipY) * 0.25;
  const dir: Vec3 = [Math.sin(A), -Math.cos(A), 0];
  const along = (p: Vec3, d: number): Vec3 => [p[0] + dir[0] * d, p[1] + dir[1] * d, p[2] + dir[2] * d];

  const at: Landmarks = {
    head: [0, H - headR, 0.01 * H], headTop: [0, H, 0.01 * H], headRadius: headR, neck: [0, shoulderY, 0], chest: [0, chestY, 0], hips: [0, hipY, 0],
    shoulderLeft: [sx, shoulderY - (st.heads > 6 ? 0.045 : 0.02) * H, 0], elbowLeft: [0, 0, 0], wristLeft: [0, 0, 0], handLeft: [0, 0, 0],
    hipLeft: [hx, hipY - 0.02 * H, 0], kneeLeft: [hx, kneeY, 0.008 * H], ankleLeft: [hx, ankleY, 0], toeLeft: [hx, 0.02 * H, 0.1 * H * (st.heads < 4 ? 0.9 : 1)],
    face: [0, H - headR * 1.05, 0.01 * H + headR * 0.97],
    // Right side: filled in below by mirroring the left.
    shoulderRight: [0, 0, 0], elbowRight: [0, 0, 0], wristRight: [0, 0, 0], handRight: [0, 0, 0],
    hipRight: [0, 0, 0], kneeRight: [0, 0, 0], ankleRight: [0, 0, 0], toeRight: [0, 0, 0],
  };
  at.elbowLeft = along(at.shoulderLeft, upper);
  at.wristLeft = along(at.elbowLeft, fore);
  at.handLeft = along(at.wristLeft, H * 0.035);
  for (const k of ['shoulder', 'elbow', 'wrist', 'hand', 'hip', 'knee', 'ankle', 'toe'] as const) {
    (at as unknown as Record<string, Vec3>)[`${k}Right`] = mirrorX((at as unknown as Record<string, Vec3>)[`${k}Left`]);
  }

  // Skeleton: positions are relative to each parent's pivot. Limb frames are turned to lie along the limb.
  const parts: Record<string, PartSpec> = {
    hips: { position: at.hips },
    spine: { parent: 'hips', position: [0, spineY - hipY, 0], joint: { type: 'hinge', axis: 'x', min: -30, max: 40 } },
    chest: { parent: 'spine', position: [0, chestY - spineY, 0], joint: { type: 'turn', min: -40, max: 40 } },
    neck: { parent: 'chest', position: [0, shoulderY - chestY, 0], joint: { type: 'turn', min: -80, max: 80 } },
    head: { parent: 'neck', position: [0, neckTop - shoulderY, 0], joint: { type: 'hinge', axis: 'x', min: -35, max: 35 } },
    shoulderLeft: { parent: 'chest', position: sub(at.shoulderLeft, [0, chestY, 0]), joint: { type: 'hinge', axis: 'x', min: -170, max: 80 }, mirror: 'x' },
    upperArmLeft: { parent: 'shoulderLeft', rotation: [0, 0, A], joint: { type: 'hinge', axis: 'z', min: -50, max: 150 } },
    forearmLeft: { parent: 'upperArmLeft', position: [0, -upper, 0], joint: { type: 'hinge', axis: 'x', min: -150, max: 0 } },
    handLeft: { parent: 'forearmLeft', position: [0, -fore, 0], joint: { type: 'hinge', axis: 'x', min: -60, max: 60 } },
    thighLeft: { parent: 'hips', position: sub(at.hipLeft, at.hips), joint: { type: 'hinge', axis: 'x', min: -100, max: 60 }, mirror: 'x' },
    shinLeft: { parent: 'thighLeft', position: [0, at.kneeLeft[1] - at.hipLeft[1], at.kneeLeft[2]], joint: { type: 'hinge', axis: 'x', min: 0, max: 150 } },
    footLeft: { parent: 'shinLeft', position: [0, ankleY - kneeY, -at.kneeLeft[2]], joint: { type: 'hinge', axis: 'x', min: -40, max: 50 } },
  };

  // Body volumes (model frame). Chunkier styles get rounder limbs.
  const c = options.colors ?? {};
  const skin = c.skin ?? '#f0c29e', top = c.top ?? '#4b7bd6', bottom = c.bottom ?? '#3a3f55', shoes = c.shoes ?? '#f2efe8';
  const t = H * 0.01 * build * (st.heads > 6 ? 0.82 : 1); // thickness unit (realistic bodies are slimmer)
  // Legs never touch each other (or the skin would merge them): thighs stay thinner than the hip spacing allows.
  const thigh = Math.min(5.6 * t, hx * 0.78);
  const hk = st.heads < 4 ? 1.12 : 1; // chunkier hands on big-headed styles
  const sleeves = options.sleeves ?? 'short', legwear = options.legwear ?? 'trousers', belly = Math.max(0, Math.min(1, options.belly ?? 0));
  const upperColor = sleeves === 'none' ? skin : top, foreColor = sleeves === 'long' ? top : skin;
  const arm = (sgn: 1 | -1) => {
    const s = sgn > 0 ? (p: Vec3) => p : mirrorX;
    return [
      // A rounded shoulder in the shirt colour, so the top colour reaches all the way to the neck.
      { sphere: s([at.shoulderLeft[0] * (st.heads > 6 ? 0.8 : 0.88), at.shoulderLeft[1] + (st.heads > 6 ? -0.8 : 0.6) * t, 0]), radius: (st.heads > 6 ? 4.0 : 4.8) * t, color: top },
      { capsule: [s(at.shoulderLeft), s(at.elbowLeft)] as [Vec3, Vec3], radius: [4.4 * t, 3.8 * t] as [number, number], color: upperColor },
      { capsule: [s(at.elbowLeft), s(at.wristLeft)] as [Vec3, Vec3], radius: [3.7 * t, 3.1 * t] as [number, number], color: foreColor },
      // A mitten hand along the arm (flatter front to back) with a thumb pointing forward and in.
      { ellipsoid: s(at.handLeft), radii: [3.5 * t * hk, 4.6 * t * hk, 2.7 * t * hk] as Vec3, rotation: [0, 0, sgn * A] as Vec3, color: skin },
      { capsule: [s(along(at.handLeft, -0.6 * t * hk)), s([at.handLeft[0] - 1.6 * t * hk * dir[1] * -1 - 1.2 * t * hk, at.handLeft[1] + 0.4 * t * hk, at.handLeft[2] + 2.6 * t * hk])] as [Vec3, Vec3], radius: [1.4 * t * hk, 1.1 * t * hk] as [number, number], color: skin },
    ] as BlobShape[];
  };
  const leg = (sgn: 1 | -1) => {
    const s = sgn > 0 ? (p: Vec3) => p : mirrorX;
    const footC: Vec3 = [at.ankleLeft[0], ankleY * 0.75, at.toeLeft[2] * 0.45];
    return [
      { capsule: [s(at.hipLeft), s(at.kneeLeft)] as [Vec3, Vec3], radius: [thigh, thigh * 0.82] as [number, number], color: bottom },
      { capsule: [s(at.kneeLeft), s(at.ankleLeft)] as [Vec3, Vec3], radius: [thigh * 0.82, thigh * 0.64] as [number, number], color: legwear === 'shorts' || legwear === 'skirt' ? skin : bottom },
      { ellipsoid: s(footC), radii: [4.2 * t, Math.max(ankleY * 0.85, 2.5 * t), at.toeLeft[2] * 0.75] as Vec3, color: shoes },
      // A darker sole under the shoe.
      { ellipsoid: s([footC[0], Math.max(ankleY * 0.2, 0.6 * t), footC[2]]), radii: [4.5 * t, Math.max(ankleY * 0.25, 0.9 * t), at.toeLeft[2] * 0.8] as Vec3, color: c.soles ?? '#3a3b42' },
    ] as BlobShape[];
  };
  const torsoH = shoulderY - hipY;
  const shapes: BlobShape[] = [
    { ellipsoid: [0, chestY - torsoH * 0.05, 0], radii: [sx * 0.95, torsoH * 0.5, 9 * t], color: top },
    { ellipsoid: [0, hipY + torsoH * 0.06, 0], radii: [hx * 1.75, torsoH * 0.3, 8.4 * t], color: bottom },
    { capsule: [[0, shoulderY - 0.02 * H, 0], [0, neckTop + headR * 0.3, 0]], radius: Math.max(3.6 * t, headR * 0.32), color: skin },
    { sphere: at.head, radius: headR, color: skin },
    ...arm(1), ...arm(-1), ...leg(1), ...leg(-1),
  ];
  if (belly > 0) shapes.push({ ellipsoid: [0, hipY + torsoH * 0.38, 5 * t * belly], radii: [sx * (0.8 + 0.25 * belly), torsoH * (0.3 + 0.12 * belly), 9 * t * (1 + 0.6 * belly)], color: top });
  if (legwear === 'skirt' || legwear === 'robe') {
    // A flared cone from the waist; a robe reaches the ankles and hides the legs.
    const hemY = legwear === 'robe' ? ankleY + H * 0.02 : kneeY + (hipY - kneeY) * 0.15;
    const hemR = hx * 2 + thigh * (legwear === 'robe' ? 1.4 : 1.15);
    shapes.push({ cone: [[0, hipY + torsoH * 0.14, 0], [0, hemY, 0]], radius: [hx * 1.55, hemR], round: thigh * 0.25, color: bottom });
  }

  const size = { height: H, headRadius: headR, legLength: hipY, armLength: upper + fore };
  // Rest-pose frames of every part, by composing positions and rotations down the chain.
  const frames = new Map<string, Float32Array>();
  const frameOf = (name: string): Float32Array => {
    let f = frames.get(name);
    if (f) return f;
    const p = parts[name];
    if (!p) throw new Error(`[lucent] humanoid.local: no part "${name}". Parts: ${Object.keys(parts).join(', ')}.`);
    const own = m4.compose(m4.create(), p.position ?? [0, 0, 0], quat.fromEuler(p.rotation ?? [0, 0, 0]), [1, 1, 1]);
    f = p.parent ? m4.multiply(m4.create(), frameOf(p.parent), own) : own;
    frames.set(name, f);
    return f;
  };
  const local = (part: string, point: Vec3): Vec3 => {
    const base = part.replace(/Right$/, 'Left'), mirrored = base !== part;
    const p = mirrored ? mirrorX(point) : point;
    return m4.transformPoint(m4.invert(m4.create(), frameOf(base))!, p) as Vec3;
  };
  return {
    parts, at, shapes, size, local,
    body: (o = {}) => blob([...shapes, ...(o.extra ?? [])], { smooth: H * (st.heads > 6 ? 0.022 : 0.035), detail: o.detail ?? H * 0.0095, colorBlend: H * 0.0025 }),
    face: (o = {}) => {
      const r = headR, k = o.size ?? 1;
      const pivotY = neckTop;
      // Head centre relative to the head pivot (the neck top). Features sit on the sphere's surface.
      const hc: Vec3 = [at.head[0], at.head[1] - pivotY, at.head[2]];
      const onHead = (x: number, y: number, sink = 0): Vec3 => {
        const dy = y - hc[1];
        return [x, y, hc[2] + Math.sqrt(Math.max(0, r * r - x * x - dy * dy)) - sink];
      };
      const chibiLike = st.heads < 4, realistic = st.heads > 6;
      const eyeR = r * k * (chibiLike ? 0.2 : realistic ? 0.11 : 0.17);
      const ex = r * (chibiLike ? 0.38 : 0.36), ey = hc[1] + r * (chibiLike ? -0.02 : 0.04);
      const skinC = c.skin ?? '#f0c29e', hairC: ColorInput = o.brows === undefined || o.brows === false ? c.hair ?? '#3b2a20' : o.brows;
      const glossy = (color: ColorInput) => ({ color, roughness: 0.08, clearcoat: 1 });
      const face: Record<string, PartSpec> = {
        // Eye: a white ball sunk into the head, an iris and pupil on its front, and a catchlight.
        eyeLeft: { parent: 'head', shape: sphere(eyeR, 32, 16), material: glossy(o.eye ?? '#ffffff'), position: onHead(ex, ey, eyeR * 0.5), mirror: 'x' },
        // Iris and pupil are flattened discs lying on the eyeball's front curve (their rims meet its surface).
        irisLeft: { parent: 'eyeLeft', outline: false, shape: sphere(eyeR * 0.66, 32, 16), material: glossy(o.iris ?? '#5b3b26'), position: [0, -eyeR * 0.03, eyeR * 0.76], shapeScale: [1, 1, 0.5] },
        pupilLeft: { parent: 'eyeLeft', outline: false, shape: sphere(eyeR * 0.36, 24, 12), material: glossy(o.pupil ?? '#111216'), position: [0, -eyeR * 0.03, eyeR * 0.95], shapeScale: [1, 1, 0.45] },
        // Catchlights sit on the same side of both eyes (light comes from one direction), so they are not mirrored.
        glintLeft: { parent: 'eyeLeft', outline: false, mirror: false, shape: sphere(eyeR * 0.16, 16, 8), material: unlit({ color: '#ffffff' }), position: [eyeR * 0.24, eyeR * 0.26, eyeR * 1.05] },
        glintRight: { parent: 'eyeRight', outline: false, shape: sphere(eyeR * 0.16, 16, 8), material: unlit({ color: '#ffffff' }), position: [eyeR * 0.24, eyeR * 0.26, eyeR * 1.05] },
        // Eyelid: tucked up behind the eye, swings down over it to blink (0 open, 150 closed).
        lidLeft: { parent: 'eyeLeft', outline: false, shape: lathe([[eyeR * 1.08, 0], [eyeR * 1.06, eyeR * 0.2], [eyeR * 0.7, eyeR * 0.92], [0, eyeR * 1.08]], { smooth: true }), material: { color: o.lid ?? skinC, roughness: 0.6 }, rotation: [-1.05, 0, 0], joint: { type: 'hinge', axis: 'x', min: 0, max: 150 } },
      };
      if (o.brows !== false) {
        // Eyebrows: a soft arch above each eye.
        const bw = eyeR * 1.05, by = ey + eyeR * (chibiLike ? 1.55 : 1.65);
        const p0 = onHead(ex - bw * 0.95, by - eyeR * 0.12, -r * 0.01), p1 = onHead(ex, by + eyeR * 0.12, -r * 0.01), p2 = onHead(ex + bw * 0.85, by - eyeR * 0.05, -r * 0.01);
        const rel = (p: Vec3): Vec3 => [p[0] - p1[0], p[1] - p1[1], p[2] - p1[2]];
        face.browLeft = { parent: 'head', outline: false, shape: blob([{ capsule: [rel(p0), [0, 0, 0]], radius: [r * 0.025, r * 0.035] }, { capsule: [[0, 0, 0], rel(p2)], radius: [r * 0.035, r * 0.02] }], { smooth: r * 0.02, detail: r * 0.008 }), material: { color: hairC, roughness: 0.7 }, position: p1, mirror: 'x' };
      }
      if (o.nose !== false) face.nose = { parent: 'head', outline: false, shape: sphere(r * (realistic ? 0.11 : 0.075), 24, 12), material: { color: o.nose ?? skinC, roughness: 0.55 }, position: onHead(0, hc[1] - r * (chibiLike ? 0.2 : 0.16), r * 0.035), shapeScale: [1, 0.85, 1] };
      if (o.mouth !== false) {
        // A smile: a gentle arc of three short segments.
        const mw = r * (chibiLike ? 0.2 : 0.24), my = hc[1] - r * (chibiLike ? 0.4 : 0.42), lift = mw * (o.smile ?? 0.45);
        const c0 = onHead(0, my, r * 0.012);
        const pt = (x: number) => { const p = onHead(x, my + lift * (x / mw) ** 2, r * 0.012); return [p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]] as Vec3; };
        face.mouth = { parent: 'head', outline: false, shape: blob([
          { capsule: [pt(-mw), pt(-mw * 0.4)], radius: r * 0.022 }, { capsule: [pt(-mw * 0.4), pt(mw * 0.4)], radius: r * 0.026 }, { capsule: [pt(mw * 0.4), pt(mw)], radius: r * 0.022 },
        ], { smooth: r * 0.02, detail: r * 0.007 }), material: { color: o.mouth ?? '#6b2a26', roughness: 0.45 }, position: c0 };
      }
      const blush = o.blush ?? !realistic;
      if (blush) face.cheekLeft = { parent: 'head', outline: false, shape: sphere(r * 0.13, 24, 12), material: { color: blush === true ? '#f59a92' : blush, roughness: 0.85 }, position: onHead(r * 0.52, hc[1] - r * 0.2, r * 0.045), shapeScale: [1, 0.6, 0.35], mirror: 'x' };
      return face;
    },
    hood: (color: ColorInput = c.top ?? '#f08a1c', options: { strings?: ColorInput | false } = {}): Record<string, PartSpec> => {
      const r = headR, hc: Vec3 = [at.head[0], at.head[1] - neckTop, at.head[2]];
      const P = (x: number, y: number, z: number): Vec3 => [hc[0] + x * r, hc[1] + y * r, hc[2] + z * r];
      const shell = blob([
        { ellipsoid: P(0, 0.1, -0.14), radii: [r * 1.2, r * 1.18, r * 1.18] },
        { capsule: [P(0, -0.55, -0.45), P(0, -1.25, -0.5)], radius: [r * 0.95, r * 1.05] },       // falls to the shoulders behind
        { ellipsoid: P(0, -0.12, 0.95), radii: [r * 0.78, r * 0.98, r * 0.85], subtract: true, smooth: r * 0.08 },   // the face opening
        { ellipsoid: P(0, -1.3, 0.35), radii: [r * 0.7, r * 0.55, r * 0.7], subtract: true, smooth: r * 0.05 },      // room for the chin
      ], { smooth: r * 0.14, detail: r * 0.04 });
      const parts: Record<string, PartSpec> = { hood: { parent: 'head', shape: shell, material: { color, roughness: 0.62 } } };
      if (options.strings !== false) {
        const sc = options.strings ?? '#f2efe6';
        parts.hoodString = { parent: 'head', outline: false, shape: blob([{ capsule: [[0, 0, 0], [r * -0.02, -r * 0.7, r * 0.08]], radius: r * 0.028 }, { sphere: [r * -0.02, -r * 0.72, r * 0.08], radius: r * 0.05 }], { detail: r * 0.01 }), material: { color: sc, roughness: 0.7 }, position: P(0.36, -1.12, 0.5), mirror: 'x' };
      }
      return parts;
    },
    hair: (style = 'short', color = c.hair ?? '#3b2a20'): Record<string, PartSpec> => {
      if (style === 'bald') return {};
      const r = headR, hc: Vec3 = [at.head[0], at.head[1] - neckTop, at.head[2]];
      const P = (x: number, y: number, z: number): Vec3 => [hc[0] + x * r, hc[1] + y * r, hc[2] + z * r];
      // Every style starts from a cap over the top and back, with the face cut away.
      const cap: BlobShape[] = [
        { ellipsoid: P(0, 0.12, -0.08), radii: [r * 1.09, r * 1.0, r * 1.06] },
        { ellipsoid: P(0, -0.42, 0.62), radii: [r * 1.05, r * 0.92, r * 0.8], subtract: true, smooth: r * 0.06 },
      ];
      const fringe: BlobShape[] = [-0.42, 0, 0.42].map((x, i) => ({ ellipsoid: P(x, 0.62 - Math.abs(x) * 0.25, 0.74 - Math.abs(x) * 0.18), radii: [r * 0.34, r * 0.2, r * 0.18], rotation: [0.5, 0, (i - 1) * -0.35] as Vec3 }));
      const shapes: Record<string, BlobShape[]> = {
        short: [...cap, ...fringe],
        spiky: [...cap, ...[[-0.5, 0.75, 0.2], [-0.15, 0.95, 0.25], [0.25, 0.92, 0.2], [0.55, 0.7, 0.15], [0, 0.85, -0.35], [-0.45, 0.6, -0.5], [0.45, 0.6, -0.5]].map(([x, y, z]) => ({ capsule: [P(x * 0.7, y * 0.7, z * 0.7), P(x * 1.25, y * 1.35 + 0.15, z * 1.2 + 0.05)] as [Vec3, Vec3], radius: [r * 0.26, r * 0.03] as [number, number] }))],
        bob: [...cap, ...fringe, { ellipsoid: P(0, -0.25, -0.12), radii: [r * 1.13, r * 0.75, r * 1.0] }, { ellipsoid: P(0, -0.55, 0.62), radii: [r * 0.95, r * 0.75, r * 0.7], subtract: true, smooth: r * 0.05 }],
        long: [...cap, ...fringe, { ellipsoid: P(0, -0.25, -0.12), radii: [r * 1.13, r * 0.75, r * 1.0] }, { ellipsoid: P(0, -0.55, 0.62), radii: [r * 0.95, r * 0.75, r * 0.7], subtract: true, smooth: r * 0.05 }, { capsule: [P(0, -0.3, -0.55), P(0, -1.5, -0.6)], radius: [r * 0.85, r * 0.55] }],
        ponytail: [...cap, ...fringe, { sphere: P(0, 0.45, -0.95), radius: r * 0.26 }, { capsule: [P(0, 0.35, -1.05), P(0, -0.65, -1.2)], radius: [r * 0.3, r * 0.1] }],
        curly: [...cap, ...Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * Math.PI * 2, b = i % 2 ? 0.55 : 0.2; return { sphere: P(Math.cos(a) * 0.92 * Math.cos(b), 0.2 + Math.sin(b) * 0.9, Math.sin(a) * 0.92 * Math.cos(b) - 0.1), radius: r * 0.3 } as BlobShape; }).filter((sh) => (sh as { sphere: Vec3 }).sphere[2] - hc[2] < r * 0.45)],
      };
      const list = shapes[style];
      if (!list) throw new Error(`[lucent] humanoid.hair: style must be one of ${Object.keys(shapes).join(', ')} or 'bald', got "${style}".`);
      return { hair: { parent: 'head', shape: blob(list, { smooth: r * 0.12, detail: r * 0.035 }), material: { color, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3 } } };
    },
  };
}


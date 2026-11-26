// Models: objects assembled from named parts, with joints that move them. A blueprint is plain data:
// materials, then parts with a shape, a parent, a place, and optionally a joint, a mirror twin or an
// attachment to another part's surface. The same structure builds a car, a plane, an excavator or a character.
import { Geometry } from '../geometry/geometry.js';
import { Material, StandardMaterial, looks, type StandardOptions } from '../material/material.js';
import type { ColorInput } from '../math/color.js';
import { m4 } from '../math/mat4.js';
import { quat, type Quat } from '../math/quat.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { Group, type Node } from '../scene/node.js';
import { Mesh } from '../scene/objects.js';
import { surfaceCaster, sideRay } from '../geometry/hit.js';

/** A material: a name from the blueprint's `materials`, a `looks` name ('chrome', 'gold'…), a hex colour, options, or a Material. */
export type MaterialRef = string | StandardOptions | Material;

export type Axis = 'x' | 'y' | 'z' | Vec3;

export interface JointSpec {
  /**
   * - `'hinge'`: swings about `axis` (degrees), like a door, an elbow or an excavator boom. Default axis x.
   * - `'turn'`: a hinge about y, like a turret, a cab, a steering wheel pivot or a neck.
   * - `'spin'`: turns freely about `axis` with no limits, like a wheel (axis x) or a propeller (axis z).
   * - `'slide'`: moves along `axis` in metres, like a piston, a drawer or a forklift mast.
   */
  type: 'hinge' | 'turn' | 'spin' | 'slide';
  axis?: Axis;
  /** Lowest value: degrees for hinge/turn, metres for slide. */
  min?: number;
  /** Highest value. */
  max?: number;
  /** Starting value. Default 0 (clamped into min..max). */
  value?: number;
}

export interface PartSpec {
  /** The part's mesh: any geometry (`loft`, `lathe`, `extrude`, `sweep`, `blob`, `roundedBox`…). Leave it out for an empty pivot. */
  shape?: Geometry;
  /** Default: the blueprint's `default` material. */
  material?: MaterialRef;
  /** The part this one is attached to and moves with. Default: the model itself. */
  parent?: string;
  /** Where this part's pivot (its joint) sits, in the parent's frame, metres. Default [0, 0, 0]. */
  position?: Vec3;
  /** Fixed rotation of the part's frame relative to its parent, Euler radians. Default [0, 0, 0]. */
  rotation?: Vec3;
  /** Move the shape relative to the pivot (e.g. a boom's mesh starts at its hinge and extends forward). */
  shapeOffset?: Vec3;
  /** Rotate the shape relative to the pivot, Euler radians (e.g. [0, 0, Math.PI / 2] turns a lathe wheel's axle to x). */
  shapeRotation?: Vec3;
  /** Scale the shape: a number or [x, y, z]. */
  shapeScale?: number | Vec3;
  /** How it moves relative to its parent. */
  joint?: JointSpec;
  /**
   * `'x'` also builds a mirror twin on the other side (x negated), with all its child parts. Names swap
   * Left↔Right (`wheelLeft` makes `wheelRight`), otherwise get `Mirror` appended. +x is the model's left.
   * `false` on a part inside a mirrored branch keeps it on this side only (a prop held in one hand). To put a part
   * on the twin side only, name the twin as its parent: `pan: { parent: 'handRight', … }`.
   */
  mirror?: 'x' | false;
  /**
   * Place the pivot on the parent's surface instead of at `position`: look at the parent from `side` and
   * find its surface at `at` (two coordinates on that view: x,y for front/back; z,y for left/right; x,z for top/bottom).
   */
  attach?: {
    side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
    at: [number, number];
    /** Push in (+) or out (−) from the surface, metres. Default 0. */
    inset?: number;
    /** Turn the part so its +z points out of the surface. Default false. */
    align?: boolean;
  };
  castShadow?: boolean;
  /**
   * Extra meshes that sit exactly with this part's shape (same pivot, offset and rotation) and move with it,
   * each with its own material: `surfaceLine` door seams and trims, decals, bolts, windows.
   */
  details?: { shape: Geometry; material?: MaterialRef; castShadow?: boolean }[];
  /** Draw an ink outline around this part's shape: `true`, or `{ color, width }` (width in metres). Overrides the blueprint's `outline`. */
  outline?: boolean | OutlineSpec;
}

export interface OutlineSpec {
  /** Default '#1b1c22'. */
  color?: ColorInput;
  /** Metres. Default 0.008. */
  width?: number;
}

export interface Blueprint {
  /** The model's name (shown by `lucent check --model`). Default 'model'. */
  name?: string;
  /** Named materials for the parts to use. */
  materials?: Record<string, MaterialRef>;
  /** The material for parts that don't name one. Default a light grey plastic. */
  default?: MaterialRef;
  /** The parts, by name. Parents can be listed before or after their children. */
  parts: Record<string, PartSpec>;
  /** Ink outlines on every part with a shape and every skin (a cartoon look). Parts can opt out with `outline: false`. */
  outline?: boolean | OutlineSpec;
  /**
   * Smooth skins: one shape (usually a `blob` of the whole body) that bends with the parts like skin over bones.
   * Model it in the rest pose (every joint at its starting value), in the model's frame. Weights are automatic:
   * each vertex follows the parts nearest to it, blending smoothly near joints.
   */
  skins?: Record<string, SkinSpec>;
}

export interface SkinSpec {
  shape: Geometry;
  material?: MaterialRef;
  /** The parts it may follow. Default: every part. */
  bones?: string[];
  /** How softly it blends between parts near a joint, 0.1 (tight) .. 0.6 (soft). Default 0.3. */
  smooth?: number;
  /** Ink outline around the skin: `true` or `{ color, width }`. Default: the blueprint's `outline`. */
  outline?: boolean | OutlineSpec;
  castShadow?: boolean;
}

const outlineCache = new Map<string, Material>();
function outlineMaterial(spec: boolean | OutlineSpec | undefined): Material | null {
  if (!spec) return null;
  const o = spec === true ? {} : spec;
  const key = `${String(o.color ?? '')}|${o.width ?? ''}`;
  let m = outlineCache.get(key);
  if (!m) outlineCache.set(key, (m = looks.outline(o.color, o.width)));
  return m;
}

/** A joint you can move: set `value` (degrees, or metres for a slide), or animate it. */
export class Joint {
  private v = 0;
  constructor(
    readonly name: string,
    readonly type: JointSpec['type'],
    readonly axis: Vec3,
    readonly min: number,
    readonly max: number,
    private readonly node: Group,
  ) {}

  /** Degrees for hinge, turn and spin; metres for slide. Clamped to min..max. */
  get value() {
    return this.v;
  }
  set value(x: number) {
    if (!Number.isFinite(x)) throw new Error(`[lucent] joint "${this.name}" got ${x}; it needs a number.`);
    this.v = this.type === 'spin' ? x : Math.max(this.min, Math.min(this.max, x));
    if (this.type === 'slide') this.node.position = v3.scale(this.axis, this.v);
    else this.node.quaternion = quat.fromAxisAngle(this.axis, (this.v * Math.PI) / 180);
  }
  /** Same as `value`, for readability on hinges. */
  get angle() {
    return this.value;
  }
  set angle(x: number) {
    this.value = x;
  }
}

/** A built model: a Group you add to the scene, with its parts, meshes and joints by name. */
export class Model extends Group {
  /**
   * Each part's node, placed at the part's `position` in its parent. Setting `parts.name.position` or `.rotation`
   * replaces the blueprint's values (they are not added). Joints move the part on top of this.
   */
  readonly parts: Record<string, Group> = {};
  /** Each part's mesh, for parts with a shape. */
  readonly meshes: Record<string, Mesh> = {};
  /** Each moving part's joint. */
  readonly joints: Record<string, Joint> = {};

  /** Set several joints at once: `model.pose({ boom: 30, stick: -60 })`. */
  pose(values: Record<string, number>) {
    for (const [name, v] of Object.entries(values)) {
      const j = this.joints[name];
      if (!j) throw new Error(`[lucent] pose: no joint "${name}". Joints: ${Object.keys(this.joints).join(', ') || 'none'}.`);
      j.value = v;
    }
    return this;
  }
}

const axisVec = (a: Axis | undefined, fallback: Vec3): Vec3 => {
  if (a === undefined) return fallback;
  if (a === 'x') return [1, 0, 0];
  if (a === 'y') return [0, 1, 0];
  if (a === 'z') return [0, 0, 1];
  if (Array.isArray(a) && a.length === 3 && v3.length(a) > 1e-9) return v3.normalize(a);
  throw new Error(`[lucent] joint axis must be 'x', 'y', 'z' or a [x, y, z] direction, got ${JSON.stringify(a)}.`);
};

const mirroredGeometry = new WeakMap<Geometry, Geometry>();
/** The same geometry reflected across x = 0, with normals and winding fixed so it faces outward. */
function mirrorGeometry(g: Geometry): Geometry {
  let m = mirroredGeometry.get(g);
  if (m) return m;
  const p = new Float32Array(g.positions), n = new Float32Array(g.normals);
  for (let i = 0; i < p.length; i += 3) { p[i] = -p[i]; n[i] = -n[i]; }
  const idx = g.indices instanceof Uint32Array ? new Uint32Array(g.indices) : new Uint16Array(g.indices);
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  m = new Geometry(p, n, new Float32Array(g.uvs), idx, g.colors);
  mirroredGeometry.set(g, m);
  return m;
}

const swapSide = (name: string) => {
  const swapped = name.replace(/Left|Right|left|right/g, (s) => ({ Left: 'Right', Right: 'Left', left: 'right', right: 'left' })[s]!);
  return swapped !== name ? swapped : `${name}Mirror`;
};

const mirrorVec = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const mirrorEuler = (e: Vec3): Vec3 => [e[0], -e[1], -e[2]];
/** A rotation axis reflects like a pseudovector, so equal angles on both sides make mirror-image motion. */
const mirrorAxis = (a: Vec3): Vec3 => [a[0], -a[1], -a[2]];

const close = (names: string[], wanted: string) => {
  const near = names.filter((n) => n.toLowerCase().includes(wanted.toLowerCase().slice(0, 3)));
  return (near.length ? near : names).slice(0, 8).join(', ');
};

/**
 * Build an object from a blueprint: named parts with shapes, each placed in its parent and optionally moving on a joint.
 *
 * ```ts
 * const excavator = model({
 *   materials: { paint: { color: '#f2b705', roughness: 0.45 }, rubber: { color: '#161616', roughness: 0.9 } },
 *   parts: {
 *     trackLeft: { shape: roundedBox(0.6, 0.8, 3.4, 0.3), material: 'rubber', position: [1.1, 0.4, 0], mirror: 'x' },
 *     cab:   { shape: roundedBox(2.2, 1.4, 2.4, 0.1), material: 'paint', position: [0, 0.9, 0], shapeOffset: [0, 0.7, 0], joint: { type: 'turn' } },
 *     boom:  { parent: 'cab', shape: boomPlate, material: 'paint', position: [0.4, 1.0, 1.0], joint: { type: 'hinge', axis: 'x', min: -60, max: 30 } },
 *   },
 * })
 * app.add(excavator)
 * excavator.joints.boom.value = -30
 * animate(excavator.joints.cab, { value: keyframes(app.time, [[0, 0], [3, 90]]) })
 * ```
 */
export function model(bp: Blueprint): Model {
  if (!bp || typeof bp.parts !== 'object') throw new Error('[lucent] model() needs { parts: { name: { shape, … } } }.');
  const names = Object.keys(bp.parts);
  if (!names.length) throw new Error('[lucent] model() needs at least one part.');

  // Materials, resolved once and shared.
  const matCache = new Map<string, Material>();
  const resolveMat = (ref: MaterialRef | undefined, part: string, named = true): Material => {
    if (ref === undefined) return resolveMat(bp.default ?? { color: '#d9d7d2', roughness: 0.45 }, part);
    if (ref instanceof Material) return ref;
    if (typeof ref === 'string') {
      let m = named ? matCache.get(ref) : undefined;
      if (m) return m;
      // A named material may itself be a looks name or colour (`chrome: 'chrome'`): resolve that one level down.
      if (named && bp.materials && ref in bp.materials) m = resolveMat(bp.materials[ref], part, false);
      else if (ref in looks) m = (looks as Record<string, () => Material>)[ref]();
      else if (/^#|^rgb|^hsl/.test(ref)) m = new StandardMaterial({ color: ref, roughness: 0.45 });
      else throw new Error(`[lucent] part "${part}": unknown material "${ref}". Use one of your materials (${Object.keys(bp.materials ?? {}).join(', ') || 'none'}), a looks name (${Object.keys(looks).join(', ')}), a hex colour, or options.`);
      if (named) matCache.set(ref, m);
      return m;
    }
    return new StandardMaterial(ref);
  };

  // Mirror twins' names (twin → the part it copies), so a part can name a twin as its parent.
  const inMirroredBranch = (n: string): boolean => {
    const seen = new Set<string>(); // a broken blueprint may loop; the loop check below reports it
    for (let up: string | undefined = n; up !== undefined && !seen.has(up); up = bp.parts[up]?.parent) {
      seen.add(up);
      if (bp.parts[up]?.mirror === 'x') return true;
    }
    return false;
  };
  const twinOf = new Map<string, string>();
  for (const n of names) if (inMirroredBranch(n) && bp.parts[n].mirror !== false) twinOf.set(swapSide(n), n);
  const known = [...names, ...twinOf.keys()];
  // Check the tree: parents exist, no cycles, no mirror inside a mirrored branch.
  for (const [name, p] of Object.entries(bp.parts)) {
    if (p.parent !== undefined && !(p.parent in bp.parts) && !twinOf.has(p.parent)) {
      throw new Error(`[lucent] part "${name}" has parent "${p.parent}", which isn't a part. Parts: ${close(known, p.parent)}.`);
    }
    const seen = new Set([name]);
    let up = p.parent !== undefined && twinOf.has(p.parent) ? twinOf.get(p.parent) : p.parent;
    while (up !== undefined) {
      if (seen.has(up)) throw new Error(`[lucent] parts form a loop: ${[...seen, up].join(' → ')}.`);
      seen.add(up);
      if (p.mirror && bp.parts[up].mirror) throw new Error(`[lucent] part "${name}" has mirror, but its ancestor "${up}" is already mirrored (children are mirrored with it).`);
      up = bp.parts[up].parent;
    }
    if (p.joint) {
      const j = p.joint;
      if (!['hinge', 'turn', 'spin', 'slide'].includes(j.type)) throw new Error(`[lucent] part "${name}": joint type must be 'hinge', 'turn', 'spin' or 'slide', got "${j.type}".`);
      if (j.min !== undefined && j.max !== undefined && j.min > j.max) throw new Error(`[lucent] part "${name}": joint min (${j.min}) is above max (${j.max}).`);
    }
    if (p.shape !== undefined && !(p.shape instanceof Geometry)) {
      throw new Error(`[lucent] part "${name}": shape must be a geometry, e.g. roundedBox(1, 1, 1), loft({...}), lathe([...]).`);
    }
  }

  const out = new Model();
  out.name = bp.name ?? 'model';
  const jointNodes: Record<string, Group> = {};
  const children = new Map<string | undefined, string[]>();
  for (const n of names) {
    const k = bp.parts[n].parent;
    children.set(k, [...(children.get(k) ?? []), n]);
  }

  /** The frame a part's shape sits in, relative to its joint node. */
  const shapeMatrix = (p: PartSpec, mirrored: boolean) => {
    const off = p.shapeOffset ?? [0, 0, 0], rot = p.shapeRotation ?? [0, 0, 0];
    const s = p.shapeScale === undefined ? [1, 1, 1] : typeof p.shapeScale === 'number' ? [p.shapeScale, p.shapeScale, p.shapeScale] : p.shapeScale;
    return m4.compose(m4.create(), mirrored ? mirrorVec(off) : off, quat.fromEuler(mirrored ? mirrorEuler(rot) : rot), s as Vec3);
  };

  const build = (name: string, parentNode: Group, parentName: string | undefined, mirrored: boolean) => {
    const p = bp.parts[name];
    const id = mirrored ? swapSide(name) : name;
    if (out.parts[id]) throw new Error(`[lucent] two parts are called "${id}" (a mirror twin's name clashes). Rename one.`);
    const pivot = new Group();
    pivot.name = id;
    let pos: Vec3 = p.position ? [...p.position] : [0, 0, 0];
    let rotation: Vec3 = p.rotation ? [...p.rotation] : [0, 0, 0];
    let alignQ: Quat | null = null;

    if (p.attach) {
      const parent = parentName !== undefined ? bp.parts[parentName] : undefined;
      if (!parent?.shape) throw new Error(`[lucent] part "${name}" attaches to its parent's surface, but ${parentName ? `"${parentName}" has no shape` : 'it has no parent part'}.`);
      const { side, at } = p.attach;
      if (!['front', 'back', 'left', 'right', 'top', 'bottom'].includes(side)) throw new Error(`[lucent] part "${name}": attach.side must be front, back, left, right, top or bottom.`);
      // Work in the unmirrored frame, then mirror the result if this is the twin.
      const [origin, dir] = sideRay(side, at);
      const hit = surfaceCaster(parent.shape, shapeMatrix(parent, false))(origin, dir);
      if (!hit) throw new Error(`[lucent] part "${name}": nothing of "${parentName}" is at ${JSON.stringify(at)} seen from the ${side}. Check the coordinates against its size.`);
      pos = v3.add(hit.point, v3.scale(hit.normal, -(p.attach.inset ?? 0)));
      if (p.attach.align) {
        const z = hit.normal, x0 = Math.abs(z[1]) > 0.99 ? [1, 0, 0] as Vec3 : v3.normalize(v3.cross([0, 1, 0], z));
        alignQ = quat.fromAxes(x0, v3.cross(z, x0), z);
      }
    }
    if (mirrored) {
      pos = mirrorVec(pos);
      rotation = mirrorEuler(rotation);
      if (alignQ) alignQ = [alignQ[0], -alignQ[1], -alignQ[2], alignQ[3]];
    }
    pivot.position = pos;
    const base = quat.fromEuler(rotation);
    pivot.quaternion = alignQ ? quat.multiply(alignQ, base) : base;
    parentNode.add(pivot);

    // The joint node turns or slides; the shape and child parts ride on it.
    const jointNode = new Group();
    pivot.add(jointNode);
    out.parts[id] = pivot;
    jointNodes[id] = jointNode;
    if (p.joint) {
      const j = p.joint;
      let axis = axisVec(j.type === 'turn' ? (j.axis ?? 'y') : j.axis, j.type === 'spin' || j.type === 'hinge' ? [1, 0, 0] : [0, 0, 1]);
      if (mirrored) axis = j.type === 'slide' ? mirrorVec(axis) : mirrorAxis(axis);
      const joint = new Joint(id, j.type, axis, j.min ?? -Infinity, j.max ?? Infinity, jointNode);
      joint.value = j.value ?? Math.max(j.min ?? -Infinity, Math.min(j.max ?? Infinity, 0));
      out.joints[id] = joint;
    }
    if (p.shape) {
      const geo = mirrored ? mirrorGeometry(p.shape) : p.shape;
      const mesh = new Mesh(geo, resolveMat(p.material, name));
      mesh.name = id;
      if (p.castShadow !== undefined) mesh.castShadow = p.castShadow;
      mesh.matrix = shapeMatrix(p, mirrored);
      jointNode.add(mesh);
      out.meshes[id] = mesh;
      const ol = outlineMaterial(p.outline ?? bp.outline);
      if (ol) {
        const edge = new Mesh(geo, ol);
        edge.name = `${id}Outline`;
        edge.castShadow = false;
        edge.matrix = mesh.matrix;
        jointNode.add(edge);
      }
    }
    (p.details ?? []).forEach((d, i) => {
      if (!(d.shape instanceof Geometry)) throw new Error(`[lucent] part "${name}": details[${i}].shape must be a geometry.`);
      const mesh = new Mesh(mirrored ? mirrorGeometry(d.shape) : d.shape, resolveMat(d.material, name));
      mesh.name = `${id}Detail${i}`;
      if (d.castShadow !== undefined) mesh.castShadow = d.castShadow;
      mesh.matrix = shapeMatrix(p, mirrored);
      jointNode.add(mesh);
      out.meshes[mesh.name] = mesh;
    });
    for (const c of children.get(name) ?? []) {
      if (mirrored && bp.parts[c].mirror === false) continue; // stays on the original side only
      if (bp.parts[c].mirror !== 'x') build(c, jointNode, name, mirrored);
      else {
        build(c, jointNode, name, false);
        build(c, jointNode, name, true);
      }
    }
    // Parts that name this twin as their parent: built here once, unmirrored.
    if (mirrored) for (const c of children.get(id) ?? []) build(c, jointNode, name, false);
  };
  for (const n of children.get(undefined) ?? []) {
    build(n, out, undefined, false);
    if (bp.parts[n].mirror) build(n, out, undefined, true);
  }
  for (const [name, spec] of Object.entries(bp.skins ?? {})) {
    if (out.meshes[name]) throw new Error(`[lucent] skin "${name}" has the same name as a part.`);
    const skin = (out.meshes[name] = buildSkin(name, spec, out, jointNodes, resolveMat(spec.material, name)));
    const ol = outlineMaterial(spec.outline ?? bp.outline);
    if (ol) {
      const edge = new Mesh(skin.geometry, ol);   // shares the deforming geometry, so it bends with the skin
      edge.name = `${name}Outline`;
      edge.castShadow = false;
      out.add(edge);
    }
  }
  return out;
}

/**
 * A mesh that bends with the model's parts. Each vertex gets up to four bones, weighted by its distance to
 * each bone's segments (pivot to children, pivot to its shape) relative to that bone's thickness, so a vertex
 * on the surface of a thin arm and one on a thick torso are judged alike. Deformed on the CPU before each draw.
 */
function buildSkin(name: string, spec: SkinSpec, model: Model, jointNodes: Record<string, Group>, material: Material): Mesh {
  if (!(spec.shape instanceof Geometry)) throw new Error(`[lucent] skin "${name}": shape must be a geometry, e.g. blob([...]).`);
  const all = Object.keys(jointNodes);
  const names = spec.bones ?? all;
  for (const b of names) if (!jointNodes[b]) throw new Error(`[lucent] skin "${name}": bone "${b}" isn't a part. Parts: ${close(all, b)}.`);
  model.updateWorld();
  const toModel = m4.invert(m4.create(), model.worldMatrix)!;
  const rest = (n: Group) => m4.multiply(m4.create(), toModel, n.worldMatrix);

  // Each bone's segments in the model frame: pivot → each child's pivot, and pivot → its own shape's centre.
  type Bone = { name: string; node: Group; segs: [Vec3, Vec3][]; invBind: Float32Array };
  const bones: Bone[] = [];
  for (const b of names) {
    const node = jointNodes[b], R = rest(node), start: Vec3 = [R[12], R[13], R[14]];
    const segs: [Vec3, Vec3][] = [];
    for (const c of node.children) {
      if (c instanceof Mesh && c.geometry) {
        const sc = m4.transformPoint(m4.multiply(m4.create(), toModel, c.worldMatrix), c.geometry.boundingSphere.center);
        segs.push([start, sc]);
      } else {
        const id = all.find((n) => jointNodes[n].parent === c);
        if (id && names.includes(id)) { const C = rest(jointNodes[id]); segs.push([start, [C[12], C[13], C[14]]]); }
      }
    }
    const hasLength = segs.some(([a, c]) => v3.distance(a, c) > 1e-4);
    if (!segs.length) segs.push([start, start]);
    if (!hasLength && !node.children.some((c) => c instanceof Mesh)) {
      // A bare pivot sitting on its child (a shoulder with its arm): the child bone covers it.
      if (node.children.some((c) => all.some((n) => jointNodes[n].parent === c && names.includes(n)))) continue;
    }
    bones.push({ name: b, node, segs, invBind: m4.invert(m4.create(), R)! });
  }
  if (!bones.length) throw new Error(`[lucent] skin "${name}" has no bones to follow.`);
  // A bone with no length (an end bone like a shin, a finger or a tail tip whose children sit at its pivot)
  // would capture nothing beyond its pivot: extend it the way its parent bone points, by the parent's length.
  const byNode = new Map(bones.map((b) => [b.node, b] as const));
  for (const b of bones) {
    if (b.segs.some(([a, c]) => v3.distance(a, c) > 1e-4)) continue;
    let up: Node | null = b.node.parent?.parent ?? null, parentBone: (typeof bones)[number] | undefined;
    while (up && !(parentBone = byNode.get(up as Group))) up = up.parent;
    if (!parentBone) continue;
    const start = b.segs[0][0];
    const longest = parentBone.segs.reduce((m, s) => (v3.distance(s[0], s[1]) > v3.distance(m[0], m[1]) ? s : m));
    const len = v3.distance(longest[0], longest[1]);
    if (len < 1e-4) continue;
    const dir = v3.normalize(v3.sub(start, longest[0]));
    const d = v3.length(dir) > 1e-6 ? dir : v3.normalize(v3.sub(longest[1], longest[0]));
    b.segs = [[start, v3.add(start, v3.scale(d, len))]];
  }

  const segDist = (p: Vec3, [a, b]: [Vec3, Vec3]) => {
    const ab = v3.sub(b, a), t = Math.max(0, Math.min(1, v3.dot(v3.sub(p, a), ab) / (v3.dot(ab, ab) || 1)));
    return v3.distance(p, v3.add(a, v3.scale(ab, t)));
  };
  const src = spec.shape, n = src.vertexCount, P = src.positions;
  const dist = new Float32Array(n * bones.length);
  for (let i = 0; i < n; i++) {
    const p: Vec3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    bones.forEach((b, j) => { dist[i * bones.length + j] = Math.min(...b.segs.map((s) => segDist(p, s))); });
  }
  // Thickness of each bone: the median distance of the vertices nearest to it.
  const near: number[][] = bones.map(() => []);
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let j = 1; j < bones.length; j++) if (dist[i * bones.length + j] < dist[i * bones.length + best]) best = j;
    near[best].push(dist[i * bones.length + best]);
  }
  const radius = near.map((d) => { if (!d.length) return 0.05; d.sort((a, b) => a - b); return Math.max(0.01, d[Math.floor(d.length / 2)]); });
  const soft = Math.max(0.05, spec.smooth ?? 0.3);
  const bi = new Uint16Array(n * 4), bw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const scored = bones.map((_, j) => ({ j, d: dist[i * bones.length + j] / radius[j] })).sort((a, b) => a.d - b.d).slice(0, 4);
    // Influences under 2% are dropped (and the rest renormalised): most vertices then follow one or two bones.
    const raw = scored.map((s) => Math.exp(-(s.d - scored[0].d) / soft));
    const total = raw.reduce((a, b) => a + b, 0);
    const w = raw.map((x) => (x / total < 0.02 ? 0 : x));
    const sum = w.reduce((a, b) => a + b, 0);
    scored.forEach((s, k) => { bi[i * 4 + k] = s.j; bw[i * 4 + k] = w[k] / sum; });
  }

  const geo = new Geometry(new Float32Array(src.positions), new Float32Array(src.normals), src.uvs, src.indices, src.colors);
  const mesh = new Mesh(geo, material);
  mesh.name = name;
  if (spec.castShadow !== undefined) mesh.castShadow = spec.castShadow;
  // All bone matrices in one flat array (16 floats each), compared with last frame's to skip work when still.
  const M = new Float32Array(bones.length * 16), last = new Float32Array(bones.length * 16).fill(NaN);
  const tmp = m4.create(), cur = m4.create(), inv = m4.create();
  mesh.beforeRender = () => {
    m4.invert(inv, model.worldMatrix);
    let moved = false;
    for (let j = 0; j < bones.length; j++) {
      m4.multiply(cur, inv, bones[j].node.worldMatrix);
      m4.multiply(tmp, cur, bones[j].invBind);
      for (let k = 0; k < 16; k++) {
        const v = tmp[k];
        if (last[j * 16 + k] !== v) { moved = true; last[j * 16 + k] = v; }
        M[j * 16 + k] = v;
      }
    }
    if (!moved) return;
    const RP = src.positions, RN = src.normals, OP = geo.positions, ON = geo.normals;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0, p = 0, q = 0; i < n; i++, p += 3, q += 4) {
      const x = RP[p], y = RP[p + 1], z = RP[p + 2], nx = RN[p], ny = RN[p + 1], nz = RN[p + 2];
      let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
      for (let k = 0; k < 4; k++) {
        const w = bw[q + k];
        if (w === 0) continue;
        const o = bi[q + k] * 16;
        px += w * (M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12]);
        py += w * (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]);
        pz += w * (M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14]);
        qx += w * (M[o] * nx + M[o + 4] * ny + M[o + 8] * nz);
        qy += w * (M[o + 1] * nx + M[o + 5] * ny + M[o + 9] * nz);
        qz += w * (M[o + 2] * nx + M[o + 6] * ny + M[o + 10] * nz);
      }
      const l = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1);
      OP[p] = px; OP[p + 1] = py; OP[p + 2] = pz;
      ON[p] = qx * l; ON[p + 1] = qy * l; ON[p + 2] = qz * l;
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
      if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
    }
    // Bounds from the box measured in the loop (no second pass), then upload.
    geo.boundingSphere = { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
    geo.version++;
  };
  model.add(mesh);
  return mesh;
}

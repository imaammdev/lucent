import { m4, type Mat4 } from '../math/mat4.js';
import { quat, type Quat } from '../math/quat.js';
import { v3, type Vec3 } from '../math/vec3.js';

export interface FrameInfo {
  /** Seconds since start. */
  time: number;
  /** Seconds since the last frame. */
  dt: number;
  frame: number;
}

let structure = 0;
/** @internal Bumped whenever any node gains or loses a child (auto camera framing watches it). */
export const structureVersion = () => structure;

/** @internal A position worked out from other nodes each frame (`onTopOf`, `nextTo`, `onGround`). */
export interface NodePlacement {
  (): Vec3;
}

// Method syntax makes the parameter bivariant, so a Mesh callback fits a Node slot.
export type FrameCallback<T> = { cb(self: T, info: FrameInfo): void }['cb'];

/** Anything that sits in the scene: has a transform and children. */
export class Node {
  name = '';
  /** Position relative to the parent. */
  position: Vec3 = [0, 0, 0];
  /** Euler rotation in radians (XYZ order). Ignored when `quaternion` is set. */
  rotation: Vec3 = [0, 0, 0];
  /** Overrides `rotation` when set. */
  quaternion: Quat | null = null;
  scale: Vec3 = [1, 1, 1];
  visible = true;
  /** Set this to drive the transform from a matrix (e.g. loaded models). */
  matrix: Mat4 | null = null;

  readonly worldMatrix: Mat4 = m4.create();
  readonly localMatrix: Mat4 = m4.create();
  parent: Node | null = null;
  readonly children: Node[] = [];
  onFrame: FrameCallback<this> | null = null;
  /** Free-form data. */
  userData: Record<string, unknown> = {};
  /**
   * A placement (`onTopOf(table)`, `nextTo(desk, 'left')`, `onGround([x, z])`) that sets `position` every frame from
   * the current bounds of this node and the ones it refers to. Set it with `place(node, …)` or `position: onTopOf(…)`.
   */
  placement: NodePlacement | null = null;

  private disposers: (() => void)[] = [];

  add(...nodes: (Node | null | undefined | false)[]): this {
    for (const n of nodes) {
      if (!n) continue;
      n.parent?.remove(n);
      n.parent = this;
      this.children.push(n);
      structure++;
    }
    return this;
  }

  remove(...nodes: Node[]): this {
    for (const n of nodes) {
      const i = this.children.indexOf(n);
      if (i >= 0) {
        this.children.splice(i, 1);
        n.parent = null;
        structure++;
      }
    }
    return this;
  }

  /** Visit this node and all descendants. Return false to skip a subtree. */
  traverse(fn: (n: Node) => void | boolean) {
    if (fn(this) === false) return;
    for (const c of this.children) c.traverse(fn);
  }

  find(name: string): Node | undefined {
    let hit: Node | undefined;
    this.traverse((n) => {
      if (!hit && n.name === name) hit = n;
      return !hit;
    });
    return hit;
  }

  updateWorld(parentMatrix?: Mat4) {
    if (this.matrix) m4.copy(this.localMatrix, this.matrix);
    else m4.compose(this.localMatrix, this.position, this.quaternion ?? quat.fromEuler(this.rotation), this.scale);
    if (parentMatrix) m4.multiply(this.worldMatrix, parentMatrix, this.localMatrix);
    else m4.copy(this.worldMatrix, this.localMatrix);
    for (const c of this.children) c.updateWorld(this.worldMatrix);
  }

  /** Rotate so the local +Z axis points at a world-space point. */
  lookAt(target: Vec3, up: Vec3 = [0, 1, 0]): this {
    const p = this.worldPosition;
    const z = v3.normalize(v3.sub(target, p));
    const u: Vec3 = Math.abs(v3.dot(z, up)) > 0.999 ? [0, 0, 1] : up;
    const x = v3.normalize(v3.cross(u, z));
    const y = v3.cross(z, x);
    this.quaternion = quat.fromAxes(x, y, z);
    return this;
  }

  get worldPosition(): Vec3 {
    return m4.getTranslation(this.worldMatrix);
  }

  /** Register cleanup to run on dispose (used by reactive props). */
  own(fn: (() => void) | undefined) {
    if (fn) this.disposers.push(fn);
  }

  dispose() {
    for (const d of this.disposers) d();
    this.disposers = [];
    for (const c of this.children) c.dispose();
  }
}

export class Group extends Node {}

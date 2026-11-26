// Lucent: a WebGPU-first 3D library that looks good by default.

export { createApp, App, type AppOptions, type SunOptions, type FrameHandler } from './app.js';
export { mesh, group, instanced, sun, pointLight, type MeshProps, type NodeProps, type InstancedProps, type InstanceData } from './dsl.js';

export { signal, computed, effect, batch, untracked, read, isSignal, type Signal, type ReadonlySignal, type MaybeReactive } from './reactive.js';

export * from './math/index.js';
export * from './geometry/index.js';

export {
  Material, StandardMaterial, UnlitMaterial, standard, unlit, looks,
  type StandardOptions, type MaterialOptions, type Side, type BlendMode, type Slot,
} from './material/material.js';
export { Texture, loadTexture, canvasTexture, checkerTexture, type TextureOptions } from './material/texture.js';

export { Node, Group, type FrameInfo, type FrameCallback } from './scene/node.js';
export { Mesh, InstancedMesh, PerspectiveCamera, DirectionalLight, PointLight, type PointerHit, type PointerHandler } from './scene/objects.js';
export { Scene, type GroundOptions, type FogOptions } from './scene/scene.js';
export { Environment, ENVIRONMENTS, type EnvironmentOptions, type EnvironmentPreset, type SoftBox } from './scene/environment.js';
export { raycast, rayFromCamera, type Ray, type Hit } from './scene/raycast.js';

export { Renderer, type RendererOptions, type RenderInfo } from './renderer/renderer.js';
export { getDevice, isWebGPUSupported, WebGPUUnsupportedError } from './renderer/device.js';
export type { PostOptions, ToneMapping } from './renderer/post.js';

export { OrbitControls, type OrbitOptions } from './controls/orbit.js';
export { loadGLTF, parseGLTF, fitToGround, type GltfResult } from './loaders/gltf.js';

export const VERSION = '0.1.0';

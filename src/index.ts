// Lucent: a WebGPU-first 3D library that looks good by default.

export { createApp, App, resolveEnvironment, type AppOptions, type SunOptions, type FrameHandler, type EnvironmentInput } from './app.js';
export {
  mesh, group, instanced, sun, pointLight, spotLight, areaLight,
  type MeshProps, type NodeProps, type InstancedProps, type InstanceData, type SunProps, type PointLightProps, type SpotLightProps, type AreaLightProps,
} from './dsl.js';

export { signal, computed, effect, batch, untracked, read, isSignal, type Signal, type ReadonlySignal, type MaybeReactive } from './reactive.js';

export * from './math/index.js';
export * from './geometry/index.js';

export {
  Material, StandardMaterial, UnlitMaterial, standard, unlit, looks,
  type StandardOptions, type MaterialOptions, type Side, type BlendMode, type Slot,
} from './material/material.js';
export { Texture, loadTexture, canvasTexture, checkerTexture, type TextureOptions, type TextureData } from './material/texture.js';

export { Node, Group, type FrameInfo, type FrameCallback } from './scene/node.js';
export { Mesh, InstancedMesh, PerspectiveCamera, type PointerHit, type PointerHandler } from './scene/objects.js';
export { Camera, OrthographicCamera } from './scene/objects.js';
export { Light, DirectionalLight, PointLight, SpotLight, RectAreaLight, kelvin, type ShadowSettings, type AnyLight } from './scene/lights.js';
export { Scene, type GroundOptions, type GroundPattern, type FogOptions, type CloudOptions } from './scene/scene.js';
export { Environment, ENVIRONMENTS, type EnvironmentOptions, type EnvironmentPreset, type SoftBox } from './scene/environment.js';
export { raycast, rayFromCamera, type Ray, type Hit } from './scene/raycast.js';

export { Renderer, type RendererOptions, type RenderInfo } from './renderer/renderer.js';
export { getDevice, isWebGPUSupported, WebGPUUnsupportedError } from './renderer/device.js';
export type { PostOptions, ToneMapping } from './renderer/post.js';
export type { Antialias, PostAntialias } from './renderer/aa.js';
export { Highlight, type HighlightOptions } from './scene/highlight.js';

export { OrbitControls, type OrbitOptions } from './controls/orbit.js';
export * from './anim/index.js';
export { input, Input, DEFAULT_BINDINGS, type Bindings, type InputOptions } from './game/input.js';
export { weather, type Weather, type WeatherOptions } from './fx/weather.js';
export { humanoid, type Humanoid, type HumanoidOptions, type HumanoidStyle, type Landmarks } from './char/humanoid.js';
export { motion, Motion, type MotionOptions, type Gesture, type Posture } from './char/motion.js';
export { sound, synth, Sound, SYNTHS, type SynthName, type PlayOptions, type LoopOptions, type Loop } from './game/sound.js';
export { physics, World, Body, Character, type BodyOptions, type CharacterOptions, type WorldOptions, type Hit as PhysicsHit, type ShapeKind } from './game/physics.js';
export { model, Model, Joint, type Blueprint, type PartSpec, type JointSpec, type MaterialRef, type Axis, type SkinSpec } from './model/model.js';
export { loadGLTF, parseGLTF, fitToGround, type GltfResult, type GltfOptions } from './loaders/gltf.js';
export { setDecoders, DRACO_DECODER_PATH, KTX2_TRANSCODER_PATH, type DecoderOptions, type DracoDecoderOptions, type KTX2TranscoderOptions, type DecoderModule } from './loaders/decoders.js';
export { loadKTX2, type KTX2LoadOptions } from './loaders/ktx2.js';
export { loadHDR, parseHDR, type HDRImage } from './loaders/hdr.js';
export type { AOOptions } from './renderer/ao.js';
export { lines, points, type LinesProps, type PointsProps, type DashOptions } from './dsl.js';
export { Lines, Points, Primitive, type LinePoints, type PointPositions, type PrimitiveBlending } from './scene/primitives.js';
export { wireframe, type WireframeOptions } from './geometry/wireframe.js';
export { sprite, sprites, text, type SpriteProps, type SpritesProps, type TextProps, type TextOutline } from './dsl.js';
export { Sprites, type SpriteAttributes } from './scene/primitives.js';
export { Text } from './scene/text.js';
export { layoutText, type TextAlign, type TextAnchor, type TextLayout, type LayoutOptions } from './text/layout.js';

export const VERSION = '0.2.0';
export { GltfClip, GltfMorph, type ClipPlayOptions, type GltfTrack, type GltfPath, type GltfInterpolation } from './loaders/gltf-anim.js';
export { RenderTarget, type RenderTargetOptions } from './renderer/render-target.js';
export { RenderTexture } from './material/texture.js';
export { Mirror, MirrorCamera, type MirrorOptions } from './scene/mirror.js';
export { pickPrimitives, type PrimitiveHit, type PickPrimitivesOptions } from './scene/pick-primitives.js';
export {
  bounds, onTopOf, nextTo, onGround, place, row, grid, ring, stack, isPlacement, Arrangement,
  type Bounds, type Placement, type OnTopOfOptions, type NextToOptions, type OnGroundOptions, type RowOptions, type GridOptions, type RingOptions, type StackOptions,
} from './scene/layout.js';
export { fitCamera, viewDirection, type View, type FitResult } from './scene/fit.js';
export type { CameraOptions, FitOptions, FitTarget } from './app.js';

// The option names each public call accepts. `keysOf<T>()` makes the compiler check every list against its type,
// so adding an option to an interface without adding it here (or the reverse) fails the typecheck.
import type { AppOptions, SunOptions } from './app.js';
import type { AreaLightProps, DashOptions, InstancedProps, LinesProps, MeshProps, NodeProps, PointLightProps, PointsProps, SpotLightProps, SpriteProps, SpritesProps, SunProps, TextOutline, TextProps } from './dsl.js';
import type { KeyframeOptions, TweenOptions } from './anim/keyframes.js';
import type { MaterialOptions, StandardOptions } from './material/material.js';
import type { PostOptions } from './renderer/post.js';
import type { AOOptions } from './renderer/ao.js';
import type { CloudOptions, FogOptions, GroundOptions } from './scene/scene.js';
import type { OrbitOptions } from './controls/orbit.js';
import type { Group } from './scene/node.js';
import type { GridOptions, NextToOptions, OnGroundOptions, OnTopOfOptions, RingOptions, RowOptions, StackOptions } from './scene/layout.js';
import type { CameraOptions, FitOptions } from './app.js';
import { keysOf, optionSet } from './options.js';

const NODE = ['name', 'position', 'rotation', 'quaternion', 'scale', 'visible', 'children', 'onFrame', 'ref'] as const;
const POINTER = ['onClick', 'onPointerEnter', 'onPointerLeave', 'onPointerMove'] as const;
const LIGHT = [...NODE, 'color', 'temperature', 'intensity', 'castShadow', 'layers', 'mapSize', 'shadowSoftness'] as const;
const PRIMITIVE = [...NODE, ...POINTER, 'color', 'opacity', 'transparent', 'blending', 'depthTest', 'depthWrite', 'fog', 'renderOrder'] as const;
const ARRANGE = ['name', 'position', 'rotation', 'scale', 'visible', 'gap'] as const;
const MATERIAL = ['color', 'opacity', 'transparent', 'blending', 'side', 'map', 'depthWrite', 'displacement', 'fog', 'alphaTest'] as const;

export const KEYS = {
  group: optionSet('group()', keysOf<NodeProps<Group>>()([...NODE])),
  mesh: optionSet('mesh()', keysOf<MeshProps>()([...NODE, ...POINTER, 'geometry', 'material', 'castShadow', 'receiveShadow', 'renderOrder'])),
  instanced: optionSet('instanced()', keysOf<InstancedProps>()([...NODE, ...POINTER, 'geometry', 'material', 'castShadow', 'receiveShadow', 'renderOrder', 'count', 'each', 'animate'])),
  sun: optionSet('sun()', keysOf<SunProps>()([...LIGHT, 'target', 'angle', 'cascades'])),
  pointLight: optionSet('pointLight()', keysOf<PointLightProps>()([...LIGHT, 'range', 'radius', 'bulb'])),
  spotLight: optionSet('spotLight()', keysOf<SpotLightProps>()([...LIGHT, 'target', 'angle', 'penumbra', 'range', 'radius'])),
  areaLight: optionSet('areaLight()', keysOf<AreaLightProps>()([...LIGHT, 'target', 'width', 'height', 'range', 'panel'])),
  lines: optionSet('lines()', keysOf<LinesProps>()([...PRIMITIVE, 'points', 'segments', 'closed', 'colors', 'width', 'worldUnits', 'dashed'])),
  dashed: optionSet('lines() dashed', keysOf<DashOptions>()(['dash', 'gap', 'offset'])),
  points: optionSet('points()', keysOf<PointsProps>()([...PRIMITIVE, 'positions', 'colors', 'sizes', 'size', 'sizeAttenuation', 'softness', 'map'])),
  sprite: optionSet('sprite()', keysOf<SpriteProps>()([...PRIMITIVE, 'map', 'size', 'sizeAttenuation', 'center', 'alphaTest', 'grid', 'frame'])),
  sprites: optionSet('sprites()', keysOf<SpritesProps>()([...PRIMITIVE, 'map', 'size', 'sizeAttenuation', 'center', 'alphaTest', 'grid', 'positions', 'colors', 'sizes', 'frames', 'rotations'])),
  text: optionSet('text()', keysOf<TextProps>()([...PRIMITIVE, 'size', 'font', 'weight', 'style', 'align', 'anchor', 'maxWidth', 'lineHeight', 'outline', 'billboard', 'sizeAttenuation'])),
  textOutline: optionSet('text() outline', keysOf<TextOutline>()(['width', 'color', 'opacity'])),
  unlit: optionSet('unlit()', keysOf<MaterialOptions>()([...MATERIAL])),
  standard: optionSet('standard()', keysOf<StandardOptions>()([...MATERIAL, 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'clearcoat',
    'clearcoatRoughness', 'normalMap', 'normalScale', 'metalRoughnessMap', 'occlusionFromMetalRoughness', 'emissiveMap', 'envIntensity',
    'specularIntensity', 'flatShading', 'transmission', 'ior', 'thickness'])),
  tween: optionSet('tween()', keysOf<TweenOptions>()(['start', 'duration', 'ease', 'loop'])),
  keyframes: optionSet('keyframes()', keysOf<KeyframeOptions>()(['ease', 'loop', 'delay'])),
  app: optionSet('createApp()', keysOf<AppOptions>()(['exposure', 'toneMapping', 'antialias', 'bloom', 'vignette', 'grain', 'sunRays', 'environment', 'ao',
    'background', 'backgroundBlur', 'ground', 'fog', 'clouds', 'sun', 'camera', 'controls', 'pixelRatio', 'samples', 'pauseWhenHidden', 'fallback', 'autoplay'])),
  camera: optionSet('createApp() camera', keysOf<CameraOptions>()(['position', 'target', 'fov', 'orthographic', 'height', 'isometric', 'fit', 'view', 'margin'])),
  fit: optionSet('app.fit()', keysOf<FitOptions>()(['view', 'margin'])),
  onTopOf: optionSet('onTopOf()', keysOf<OnTopOfOptions>()(['at', 'gap', 'inset'])),
  nextTo: optionSet('nextTo()', keysOf<NextToOptions>()(['gap', 'offset'])),
  onGround: optionSet('onGround()', keysOf<OnGroundOptions>()(['gap'])),
  row: optionSet('row()', keysOf<RowOptions>()([...ARRANGE, 'axis', 'align'])),
  grid: optionSet('grid()', keysOf<GridOptions>()([...ARRANGE, 'columns'])),
  ring: optionSet('ring()', keysOf<RingOptions>()([...ARRANGE, 'radius', 'face', 'start', 'around'])),
  stack: optionSet('stack()', keysOf<StackOptions>()([...ARRANGE])),
  appSun: optionSet('createApp() sun', keysOf<SunOptions>()(['intensity', 'color', 'temperature', 'direction', 'angle', 'mapSize', 'cascades', 'castShadow'])),
  bloom: optionSet('createApp() bloom', keysOf<Extract<PostOptions['bloom'], object>>()(['strength', 'radius'])),
  ao: optionSet('createApp() ao', keysOf<AOOptions>()(['radius', 'intensity'])),
  fog: optionSet('createApp() fog', keysOf<FogOptions>()(['color', 'density', 'height'])),
  ground: optionSet('createApp() ground', keysOf<GroundOptions>()(['y', 'color', 'radius', 'roughness', 'pattern', 'wet'])),
  clouds: optionSet('createApp() clouds', keysOf<CloudOptions>()(['cover', 'color', 'speed', 'direction'])),
  controls: optionSet('createApp() controls', keysOf<OrbitOptions>()(['autoRotate', 'damping', 'minDistance', 'maxDistance', 'minHeight', 'maxHeight',
    'minPolar', 'maxPolar', 'enableZoom', 'enablePan', 'wheel'])),
};


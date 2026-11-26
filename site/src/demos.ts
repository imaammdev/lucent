// Registry of demo modules, their source text, and their metadata.
export interface DemoMeta { title: string; blurb: string; tags: string[] }
export type DemoModule = { default: (el: HTMLElement) => Promise<unknown> };

export const HIDDEN: string[] = [];
export const ORDER = ['hello', 'playground', 'characters', 'animation', 'shapes', 'excavator', 'coupe', 'character', 'lighting', 'area-lights', 'many-lights', 'shaders', 'materials', 'instances', 'reactive', 'interaction', 'environments', 'model', 'drive'];

export const META: Record<string, DemoMeta> = {
  lighting: { title: "Lighting lab", blurb: "HDRIs with automatic sun extraction, contact-hardening soft shadows, color temperature and ambient occlusion. Drag the sliders.", tags: ["hdri", "pcss", "gtao", "kelvin"] },
  'area-lights': { title: "Area lights", blurb: "Glowing panels that cast soft shadows, a spot with a soft cone and a bulb with a real radius. Toggle and resize them.", tags: ["rect lights", "spot", "shadows"] },
  'many-lights': { title: "512 lights", blurb: "Hundreds of moving point lights, sorted into view-space clusters by a compute shader, so each pixel only shades nearby lights.", tags: ["clustered", "compute", "performance"] },
  animation: { title: "Animation", blurb: "Keyframes, eases, paths and camera rigs. Every motion is a function of time, so drag the timeline to any moment.", tags: ["keyframes", "paths", "camera", "seek"] },
  shapes: { title: "Modelling shapes", blurb: "Loft a body from profiles, spin a lathe outline, extrude a flat outline, sweep along a path, and blend solids into a smooth blob.", tags: ["loft", "lathe", "extrude", "sweep", "blob"] },
  excavator: { title: "Excavator", blurb: "A model built from a blueprint: named parts, a mirrored track, a surface-attached beacon, and hinge, turn and spin joints animated through a dig cycle.", tags: ["model", "joints", "blueprint"] },
  coupe: { title: "Coupe", blurb: "A car built from a blueprint: lofted body with arches, see-through glass with seats inside, door seams, trims and a racing stripe drawn on the surface, and alloy wheels extruded with holes.", tags: ["model", "glass", "surfaceLine", "extrude holes"] },
  character: { title: "Character", blurb: "One smooth skin over an invisible skeleton: it bends at the shoulders, elbows, hips and knees as the character walks and waves. Weights are automatic.", tags: ["skinning", "model", "blob"] },
  playground: { title: "Playground", blurb: "A tiny game: run and jump with WASD or a gamepad, push crates, kick balls, climb the ramp and collect the coins. Input, physics and a follow camera.", tags: ["game", "input", "physics"] },
  characters: { title: "Characters", blurb: "Three humanoids from one rig helper in chibi, cartoon and realistic proportions, with faces, brought to life by motion(): breathing, blinking, a walk matched to speed, looking around and waving.", tags: ["characters", "rig", "motion", "skinning"] },
  hello: { title: "Hello, light", blurb: "Three objects and zero lighting code. Studio light, soft shadows and the floor are on by default.", tags: ["basics"] },
  shaders: { title: "Shader graphs", blurb: "Noise displacement and a cosine palette, written as typed TypeScript expressions and compiled to WGSL.", tags: ["shaders", "node graphs", "wgsl"] },
  materials: { title: "Materials", blurb: "Roughness across, metalness down, then the ready-made looks: car paint, ceramic, gold, chrome.", tags: ["materials", "pbr"] },
  instances: { title: "Instances", blurb: "6,400 rounded boxes in one draw call, each moved and tinted every frame. Hover one.", tags: ["performance", "instancing", "picking"] },
  reactive: { title: "Reactive props", blurb: "Sliders write to signals; props read them. Change a value and only what depends on it updates.", tags: ["signals", "ui"] },
  interaction: { title: "Pointer events", blurb: "onClick, onPointerEnter and onPointerLeave on meshes, with signals for state. Click the shapes.", tags: ["interaction", "picking", "signals"] },
  environments: { title: "Environments", blurb: "Studio, sunset, neon, overcast, midnight. Each preset sets reflections, ambient light, the key light and the floor.", tags: ["lighting", "environment"] },
  model: { title: "glTF model", blurb: "A GLB with base color, normal, metal-roughness and emissive maps, sized to the floor in one call. Model: BoomBox (Khronos, CC0).", tags: ["gltf", "textures"] },
  drive: { title: "Drive", blurb: "An arcade car on a generated circuit, all made in code. WASD or arrows to drive, Space to handbrake; C for camera, N for night with working headlights, P for paint, R to reset.", tags: ["game", "spot lights", "input"] },
};

export const modules = import.meta.glob<DemoModule>('../examples/demos/*.ts');
export const sources = import.meta.glob<string>('../examples/demos/*.ts', { query: '?raw', import: 'default' });
export const path = (name: string) => `../examples/demos/${name}.ts`;

import { Geometry } from '../geometry/geometry.js';
import { Color } from '../math/color.js';
import { Material, StandardMaterial } from '../material/material.js';
import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { InstancedMesh, Mesh, type Camera } from '../scene/objects.js';
import { DirectionalLight, Light, type AnyLight } from '../scene/lights.js';
import type { Scene } from '../scene/scene.js';
import type { Node } from '../scene/node.js';
import { getDevice } from './device.js';
import { TextureCache } from './gpu-textures.js';
import { IBL, ENV_LEVELS } from './ibl.js';
import { LightSystem, sphereInFrustum, type Bounds } from './lighting.js';
import { PostProcess, type PostOptions } from './post.js';
import { getProgram } from './programs.js';
import { BACKGROUND_SHADER, CLUSTER, GROUND_SHADER } from './wgsl.js';
import { AmbientOcclusion, type AOOptions } from './ao.js';
import { Primitive } from '../scene/primitives.js';
import { PrimitiveRenderer } from './primitives.js';
import type { RenderTarget } from './render-target.js';
import { SkinningPass } from './skinning.js';
import { resolveAntialias } from './aa.js';
import type { Highlight } from '../scene/highlight.js';
import { HighlightRenderer, HIGHLIGHT_MASK_FORMAT, HIGHLIGHT_MASK_SHADER } from './highlight.js';

const FRAME_BYTES = 544;
const OBJECT_FLOATS = 72;
const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';

export interface RendererOptions extends PostOptions {
  canvas: HTMLCanvasElement;
  /** Cap on devicePixelRatio. Default 2. */
  pixelRatio?: number;
  /** 4 = MSAA on, 1 = off. Default 4 with `antialias: 'msaa'` (the default), else 1. */
  samples?: 1 | 4;
  /** Screen-space ambient occlusion (GTAO). Default on. */
  ao?: boolean | AOOptions;
}

/** Everything sized to one view: the canvas, or a render target. Swapped in while that view is drawn. */
interface Surface {
  width: number;
  height: number;
  hdrTex: GPUTexture | null;
  msaaTex: GPUTexture | null;
  depthTex: GPUTexture | null;
  sceneTex: GPUTexture | null;
  sceneDepthTex: GPUTexture | null;
  sizeGeneration: number;
  frameBindGroup: GPUBindGroup | null;
  frameKey: string;
  ao: AmbientOcclusion;
  post: PostProcess;
}
const SURFACE_KEYS = [
  'width', 'height', 'hdrTex', 'msaaTex', 'depthTex', 'sceneTex', 'sceneDepthTex',
  'sizeGeneration', 'frameBindGroup', 'frameKey', 'ao', 'post',
] as const satisfies readonly (keyof Surface)[];

interface TargetGPU {
  surface: Surface;
  /** The target's own texture (also `target.texture.gpu`). */
  texture: GPUTexture;
  /** Mip 0 of it, as the tone-mapped (LDR) or linear (HDR) picture is written. */
  output: GPUTextureView;
}

interface MeshGPU {
  buffer: GPUBuffer;
  bindGroup: GPUBindGroup | null;
  bindKey: string;
  instanceBuffer: GPUBuffer | null;
  instanceCapacity: number;
}

export interface RenderInfo {
  drawCalls: number;
  triangles: number;
  pipelines: number;
  lights: number;
  shadowViews: number;
  envBakes: number;
  /** CPU time spent in render(), ms. */
  cpuMs: number;
  /** Skinned/morphed meshes re-deformed on the GPU in the last frame. */
  skinned: number;
}

/**
 * The WebGPU renderer. Usually created for you by `createApp`;
 * use it directly for full control of the frame loop.
 */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly context: GPUCanvasContext;
  readonly format: GPUTextureFormat;
  readonly post: PostProcess;
  readonly textures: TextureCache;
  readonly ibl: IBL;
  readonly lights: LightSystem;
  readonly ao: AmbientOcclusion;
  pixelRatio: number;
  readonly samples: 1 | 4;
  /**
   * Deform skinned and morphing meshes in a GPU compute pass (default), only on frames where their bones or
   * morph weights moved. `false` skins on the CPU instead (slower; mainly for comparing the two).
   */
  gpuSkinning = true;
  private skinning: SkinningPass;
  info: RenderInfo = { drawCalls: 0, triangles: 0, pipelines: 0, lights: 0, shadowViews: 0, envBakes: 0, cpuMs: 0, skinned: 0 };

  width = 0;
  height = 0;

  private frameBuffer: GPUBuffer;
  private frameData = new ArrayBuffer(FRAME_BYTES);
  private objectData = new ArrayBuffer(OBJECT_FLOATS * 4);
  readonly frameLayout: GPUBindGroupLayout;
  private shadowFrameLayout: GPUBindGroupLayout;
  readonly objectLayout: GPUBindGroupLayout;
  private mainLayout: GPUPipelineLayout;
  private shadowLayout: GPUPipelineLayout;
  private envLayout: GPUPipelineLayout;
  private modules = new Map<string, GPUShaderModule>();
  private pipelines = new Map<string, GPURenderPipeline>();
  private identityInstance: GPUBuffer;
  private shadowCmp: GPUSampler;
  private envSampler: GPUSampler;
  private clampSampler: GPUSampler;
  private frameBindGroup: GPUBindGroup | null = null;
  private frameKey = '';
  private shadowBindGroup: GPUBindGroup | null = null;
  private shadowKey = '';
  private msaaTex: GPUTexture | null = null;
  private hdrTex: GPUTexture | null = null;
  private depthTex: GPUTexture | null = null;
  private sceneTex: GPUTexture | null = null;
  private sceneDepthTex: GPUTexture | null = null;
  private sizeGeneration = 0;
  private backgroundPipeline: GPURenderPipeline;
  private groundPipeline: GPURenderPipeline;
  /** Lines and points. */
  private primitives: PrimitiveRenderer;
  private targets = new Map<RenderTarget, TargetGPU>();
  /** Selection highlights (`app.highlight`). */
  private highlights = new Set<Highlight>();
  private highlighter: HighlightRenderer | null = null;

  static async create(options: RendererOptions): Promise<Renderer> {
    const device = await getDevice();
    return new Renderer(device, options);
  }

  constructor(readonly device: GPUDevice, options: RendererOptions) {
    this.canvas = options.canvas;
    this.pixelRatio = options.pixelRatio ?? 2;
    const aa = resolveAntialias(options);
    this.samples = aa.samples;
    const ctx = this.canvas.getContext('webgpu');
    if (!ctx) throw new Error('[lucent] could not get a WebGPU context for the canvas');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: 'premultiplied' });

    this.textures = new TextureCache(device);
    this.post = new PostProcess(device, this.format, this.textures.black);
    this.post.configure(options);
    this.post.antialias = aa.post;
    this.ibl = new IBL(device);
    this.lights = new LightSystem(device);

    const F = GPUShaderStage.FRAGMENT;
    const VF = GPUShaderStage.VERTEX | F;
    const storage = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: F, buffer: { type: 'read-only-storage' } });
    this.frameLayout = device.createBindGroupLayout({
      label: 'lucent frame',
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        storage(1), storage(2), storage(3), storage(4), storage(5),
        { binding: 6, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 7, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 8, visibility: F, sampler: { type: 'comparison' } },
        { binding: 9, visibility: F, texture: { viewDimension: 'cube' } },
        { binding: 10, visibility: F, sampler: {} },
        { binding: 11, visibility: F, texture: {} },
        { binding: 12, visibility: F, texture: {} },
        { binding: 13, visibility: F, sampler: {} },
        { binding: 15, visibility: F, texture: {} },
        { binding: 16, visibility: F, texture: { sampleType: 'depth' } },
      ],
    });
    this.shadowFrameLayout = device.createBindGroupLayout({
      label: 'lucent shadow frame',
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        { binding: 14, visibility: GPUShaderStage.VERTEX, buffer: { hasDynamicOffset: true, minBindingSize: 64 } },
      ],
    });
    this.objectLayout = device.createBindGroupLayout({
      label: 'lucent object',
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        { binding: 1, visibility: VF, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: F, texture: {} },
        { binding: 3, visibility: F, texture: {} },
        { binding: 4, visibility: F, texture: {} },
        { binding: 5, visibility: F, texture: {} },
        { binding: 6, visibility: F, sampler: {} },
      ],
    });
    this.mainLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.objectLayout] });
    this.shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [this.shadowFrameLayout, this.objectLayout] });
    this.envLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout] });

    this.frameBuffer = device.createBuffer({ size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'lucent frame' });
    this.identityInstance = device.createBuffer({ size: 80, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const ident = new Float32Array(20);
    ident.set(m4.create());
    ident.set([1, 1, 1, 1], 16);
    device.queue.writeBuffer(this.identityInstance, 0, ident);

    this.shadowCmp = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
    this.envSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
    this.clampSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.ao = new AmbientOcclusion(device, this, options.ao ?? true);

    const bg = device.createShaderModule({ code: BACKGROUND_SHADER, label: 'lucent background' });
    this.backgroundPipeline = device.createRenderPipeline({
      label: 'lucent background',
      layout: this.envLayout,
      vertex: { module: bg, entryPoint: 'vs_fullscreen' },
      fragment: { module: bg, entryPoint: 'fs', targets: [{ format: HDR_FORMAT }] },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'always' },
      multisample: { count: this.samples },
    });
    const ground = this.module(GROUND_SHADER, 'lucent ground');
    this.groundPipeline = device.createRenderPipeline({
      label: 'lucent ground',
      layout: this.envLayout,
      vertex: { module: ground, entryPoint: 'vs' },
      fragment: {
        module: ground, entryPoint: 'fs',
        targets: [{ format: HDR_FORMAT, blend: {
          color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
        } }],
      },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: this.samples },
    });
    this.skinning = new SkinningPass(device);
    this.primitives = new PrimitiveRenderer(device, this.frameLayout, this.textures, { color: HDR_FORMAT, depth: DEPTH_FORMAT, samples: this.samples }, (code, label) => this.module(code, label));
  }

  /** Match the canvas's CSS size. Called every frame; cheap when nothing changed. */
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.pixelRatio);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (w === this.width && h === this.height && this.hdrTex) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    for (const t of [this.msaaTex, this.hdrTex, this.depthTex, this.sceneTex, this.sceneDepthTex]) t?.destroy();
    Object.assign(this, this.viewTextures(w, h));
    this.sizeGeneration++;
    this.post.resize(this.hdrTex!);
    this.ao.resize(w, h);
  }

  /** The HDR, MSAA, depth and glass-copy textures for a view of this size. */
  private viewTextures(w: number, h: number) {
    return {
      hdrTex: this.device.createTexture({
        size: [w, h], format: HDR_FORMAT, label: 'lucent hdr',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }),
      // What glass sees through: a copy of the opaque scene, taken before transparent things are drawn.
      sceneTex: this.device.createTexture({ size: [w, h], format: HDR_FORMAT, label: 'lucent scene colour', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }),
      sceneDepthTex: this.device.createTexture({ size: [w, h], format: 'depth32float', label: 'lucent scene depth', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }),
      msaaTex: this.samples > 1
        ? this.device.createTexture({ size: [w, h], format: HDR_FORMAT, sampleCount: this.samples, usage: GPUTextureUsage.RENDER_ATTACHMENT })
        : null,
      depthTex: this.device.createTexture({ size: [w, h], format: DEPTH_FORMAT, sampleCount: this.samples, usage: GPUTextureUsage.RENDER_ATTACHMENT }),
    };
  }

  // ---------------------------------------------------------------- render targets

  /** Draw a render target before each frame (`app.renderTarget` does this for you). */
  addRenderTarget(t: RenderTarget) {
    if (this.targets.has(t)) return;
    const { width: w, height: h } = t;
    const textures = this.viewTextures(w, h);
    const ao = new AmbientOcclusion(this.device, this, t.ao ? { radius: this.ao.radius, intensity: this.ao.intensity } : false);
    ao.resize(w, h);
    const post = new PostProcess(this.device, 'rgba8unorm', this.textures.black);
    post.resize(textures.hdrTex);
    // LDR: stored as sRGB and read back as linear colour; written through a plain view, as the
    // composite pass already encodes sRGB. HDR: the linear picture as is.
    const levels = t.mipmaps ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const texture = this.device.createTexture({
      size: [w, h], label: 'lucent render target', mipLevelCount: levels,
      format: t.hdr ? HDR_FORMAT : 'rgba8unorm-srgb', viewFormats: t.hdr ? [] : ['rgba8unorm'],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
    });
    const output = texture.createView({ format: t.hdr ? HDR_FORMAT : 'rgba8unorm', baseMipLevel: 0, mipLevelCount: 1 });
    t.texture.version++;
    t.texture.gpu = { texture, version: t.texture.version, device: this.device };
    t.owner = this;
    this.targets.set(t, {
      surface: { width: w, height: h, ...textures, sizeGeneration: 0, frameBindGroup: null, frameKey: '', ao, post },
      texture, output,
    });
  }

  /** Stop drawing a render target and free its GPU memory. */
  removeRenderTarget(t: RenderTarget) {
    const g = this.targets.get(t);
    if (!g) return;
    this.targets.delete(t);
    const s = g.surface;
    for (const tex of [s.hdrTex, s.msaaTex, s.depthTex, s.sceneTex, s.sceneDepthTex, g.texture]) tex?.destroy();
    s.ao.dispose();
    s.post.dispose();
    // Materials showing it rebind (to black) on their next draw.
    t.texture.gpu = null;
    t.texture.version++;
    if (t.owner === this) t.owner = null;
  }

  /** Swap a view's sized resources in (or back out). Rendering is synchronous, so the canvas's are back before anyone looks. */
  private swapSurface(s: Surface) {
    const self = this as unknown as Record<string, unknown>;
    const other = s as unknown as Record<string, unknown>;
    for (const k of SURFACE_KEYS) [self[k], other[k]] = [other[k], self[k]];
  }

  private renderTargets(scene: Scene, time: number) {
    for (const [t, g] of this.targets) {
      if (!t.enabled || t.frames++ % t.every !== 0) continue;
      const s = t.scene ?? scene;
      if (s !== scene) s.updateWorld();
      if (t.prepare && !t.prepare()) continue;
      // Same exposure and tone mapping as the main view; bloom, vignette and grain only with `post: true`.
      const p = g.surface.post, m = this.post;
      p.exposure = m.exposure;
      p.toneMapping = m.toneMapping;
      p.bloomEnabled = t.post && m.bloomEnabled;
      p.bloomStrength = m.bloomStrength;
      p.bloomRadius = m.bloomRadius;
      p.vignette = t.post ? m.vignette : 0;
      p.grain = t.post ? m.grain : 0;
      p.antialias = m.antialias;
      const hidden = new Set(t.hide);
      this.swapSurface(g.surface);
      try {
        this.renderView(s, t.camera, time, g.output, (n) => t.excludes(n, hidden), t.hdr ? g.texture : null);
      } finally {
        this.swapSurface(g.surface);
      }
      if (g.texture.mipLevelCount > 1) this.textures.generateMips(g.texture, g.texture.format, g.texture.mipLevelCount);
    }
  }

  // ---------------------------------------------------------------- highlights

  /** Draw a selection highlight (`app.highlight` does this for you). */
  addHighlight(h: Highlight) {
    this.highlights.add(h);
    h.owner = this;
  }

  removeHighlight(h: Highlight) {
    this.highlights.delete(h);
    if (h.owner === this) h.owner = null;
  }

  private ensureFrameBindGroup() {
    const key = `${this.ibl.generation}|${this.lights.generation}|${this.ao.generation}|${this.sizeGeneration}`;
    if (this.frameBindGroup && key === this.frameKey) return;
    const L = this.lights;
    this.frameBindGroup = this.device.createBindGroup({
      layout: this.frameLayout,
      label: 'lucent frame',
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 1, resource: { buffer: L.lightsBuffer } },
        { binding: 2, resource: { buffer: L.viewsBuffer } },
        { binding: 3, resource: { buffer: L.clusterCounts } },
        { binding: 4, resource: { buffer: L.clusterIndices } },
        { binding: 5, resource: { buffer: this.ibl.sh } },
        { binding: 6, resource: L.sunAtlas.createView({ dimension: '2d-array' }) },
        { binding: 7, resource: L.localAtlas.createView({ dimension: '2d-array' }) },
        { binding: 8, resource: this.shadowCmp },
        { binding: 9, resource: this.ibl.cube.createView({ dimension: 'cube' }) },
        { binding: 10, resource: this.envSampler },
        { binding: 11, resource: this.ibl.dfg.createView() },
        { binding: 12, resource: this.ao.view },
        { binding: 13, resource: this.clampSampler },
        { binding: 15, resource: this.sceneTex!.createView() },
        { binding: 16, resource: this.sceneDepthTex!.createView() },
      ],
    });
    this.frameKey = key;
  }

  private ensureShadowBindGroup() {
    const key = `${this.lights.generation}`;
    if (this.shadowBindGroup && key === this.shadowKey) return;
    this.shadowBindGroup = this.device.createBindGroup({
      layout: this.shadowFrameLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 14, resource: { buffer: this.lights.camBuffer, size: 64 } },
      ],
    });
    this.shadowKey = key;
  }

  // ---------------------------------------------------------------- frame

  render(scene: Scene, camera: Camera, time = 0) {
    const t0 = performance.now();
    this.resize();
    this.info.drawCalls = 0;
    this.info.triangles = 0;
    this.info.skinned = 0;
    if (this.targets.size) {
      // Render targets first (mirrors read the main camera's position).
      scene.updateWorld();
      if (!camera.parent) camera.updateWorld();
      this.renderTargets(scene, time);
    }
    this.renderView(scene, camera, time, this.context.getCurrentTexture().createView(), null, null);
    this.info.cpuMs = performance.now() - t0;
  }

  /**
   * Draw one view and tone map it into `output`, or copy its linear HDR picture into `hdrOut`.
   * `skip` leaves nodes out (render targets use it so a screen never draws itself).
   */
  private renderView(scene: Scene, camera: Camera, time: number, output: GPUTextureView, skip: ((n: Node) => boolean) | null, hdrOut: GPUTexture | null) {
    const main = !skip;
    scene.updateWorld();
    if (!camera.parent) camera.updateWorld();
    camera.updateMatrices(this.width / this.height);

    const meshes: Mesh[] = [];
    const lights: AnyLight[] = [];
    const prims: Primitive[] = [];
    const visit = (n: Node) => {
      if (!n.visible || skip?.(n)) return;
      if (n instanceof Mesh) {
        if (n.skin) n.skin.gpu = this.gpuSkinning;
        n.beforeRender?.();
        meshes.push(n);
      }
      else if (n instanceof Primitive) prims.push(n);
      else if (n instanceof Light && n.intensity > 0) lights.push(n as AnyLight);
      for (const c of n.children) visit(c);
    };
    visit(scene);

    if (this.ibl.update(scene.environment)) this.info.envBakes++;
    const casters = meshes.filter((m) => m.castShadow && !m.material.transparent);
    this.lights.prepare(lights, camera, this.bounds(casters));
    this.ensureFrameBindGroup();
    this.writeFrame(scene, camera, time);
    for (const m of meshes) this.prepareMesh(m);
    const dpr = Math.min(window.devicePixelRatio || 1, this.pixelRatio);
    for (const p of prims) this.primitives.prepare(p, dpr);

    const enc = this.device.createCommandEncoder({ label: main ? 'lucent frame' : 'lucent render target' });

    // Skins first: every pass below draws the deformed vertex buffers.
    this.skinning.encode(enc, meshes);
    this.info.skinned += this.skinning.dispatches;

    this.lights.encodeClusters(enc, this.frameBuffer);

    // Shadow maps: one pass per view, casters culled to the view.
    if (this.lights.views.length) {
      this.ensureShadowBindGroup();
      const L = this.lights;
      L.views.forEach((view, i) => {
        const atlas = view.atlas === 'sun' ? L.sunAtlas : L.localAtlas;
        const pass = enc.beginRenderPass({
          label: 'lucent shadow',
          colorAttachments: [],
          depthStencilAttachment: {
            view: atlas.createView({ dimension: '2d', baseArrayLayer: view.layer, arrayLayerCount: 1 }),
            depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
          },
        });
        pass.setBindGroup(0, this.shadowBindGroup!, [i * 256]);
        for (const m of casters) {
          const s = this.worldSphere(m);
          if (sphereInFrustum(view.planes, s.center, s.radius)) this.draw(pass, m, true);
        }
        pass.end();
      });
    }

    const opaque: Mesh[] = [];
    const blended: { m: Mesh; d: number }[] = [];
    const viewPos = camera.worldPosition;
    for (const m of meshes) {
      if (m.material.transparent) {
        const c = m4.transformPoint(m.worldMatrix, m.geometry.boundingSphere.center);
        blended.push({ m, d: v3.distance(c, viewPos) });
      } else opaque.push(m);
    }
    opaque.sort((a, b) => a.renderOrder - b.renderOrder || a.material.id - b.material.id);
    blended.sort((a, b) => a.m.renderOrder - b.m.renderOrder || b.d - a.d);
    // Lines and points: opaque ones right after opaque meshes, blended ones last, back to front.
    const primDepth = (p: Primitive) => v3.distance(m4.transformPoint(p.worldMatrix, p.boundingSphere.center), viewPos);
    const solidPrims = prims.filter((p) => !p.blended).sort((a, b) => a.renderOrder - b.renderOrder);
    const blendedPrims = prims.filter((p) => p.blended).map((p) => ({ p, d: primDepth(p) })).sort((a, b) => a.p.renderOrder - b.p.renderOrder || b.d - a.d);

    const transparent = scene.background === 'transparent';
    // Selection highlights in this view, with the meshes they outline.
    const lit = [...this.highlights].filter((h) => h.active && (main || h.renderTargets) && !hdrOut)
      .map((h) => ({ h, meshes: h.collect(meshes) })).filter((x) => x.meshes.length);
    // Depth + normal prepass and GTAO.
    const wetGround = scene.ground.enabled && (scene.ground.wet >= 0 ? scene.ground.wet : scene.environment.wet) > 0;
    if (this.ao.enabled || this.post.dof.enabled || this.post.sunRays > 0 || wetGround || lit.length) this.ao.render(enc, opaque, scene.ground.enabled, (pass, m) => this.draw(pass, m, false, true));
    // Wet ground traces reflections through depth: give it a copy it can read while the main pass draws.
    if (wetGround && this.ao.depthTexture) enc.copyTextureToTexture({ texture: this.ao.depthTexture }, { texture: this.sceneDepthTex! }, [this.width, this.height]);

    // Glass that transmits needs the finished opaque picture: end the pass there, copy it, and carry on.
    // Wet ground mirrors the scene, so it's drawn after the copy too.
    const refracts = wetGround || blended.some(({ m }) => m.material instanceof StandardMaterial && m.material.transmission > 0);
    const target = (load: boolean, keep: boolean): GPURenderPassDescriptor => ({
      label: 'lucent main',
      colorAttachments: [{
        view: (this.msaaTex ?? this.hdrTex!).createView(),
        resolveTarget: this.msaaTex ? this.hdrTex!.createView() : undefined,
        loadOp: load ? 'load' : 'clear', storeOp: this.msaaTex && !keep ? 'discard' : 'store', clearValue: [0, 0, 0, 0],
      }],
      depthStencilAttachment: { view: this.depthTex!.createView(), depthClearValue: 1, depthLoadOp: load ? 'load' : 'clear', depthStoreOp: keep ? 'store' : 'discard' },
    });
    let pass = enc.beginRenderPass(target(false, refracts));
    pass.setBindGroup(0, this.frameBindGroup!);
    if (!transparent) {
      pass.setPipeline(this.backgroundPipeline);
      pass.draw(3);
    }
    for (const m of opaque) this.draw(pass, m, false);
    for (const p of solidPrims) if (this.primitives.draw(pass, p)) this.info.drawCalls++;
    if (scene.ground.enabled && !wetGround) {
      pass.setPipeline(this.groundPipeline);
      pass.setBindGroup(0, this.frameBindGroup!);
      pass.draw(6);
    }
    if (refracts) {
      pass.end();
      enc.copyTextureToTexture({ texture: this.hdrTex! }, { texture: this.sceneTex! }, [this.width, this.height]);
      pass = enc.beginRenderPass(target(true, false));
      pass.setBindGroup(0, this.frameBindGroup!);
      if (wetGround) {
        pass.setPipeline(this.groundPipeline);
        pass.draw(6);
      }
    }
    for (const { m } of blended) this.draw(pass, m, false);
    if (blendedPrims.length) {
      pass.setBindGroup(0, this.frameBindGroup!);
      for (const { p } of blendedPrims) if (this.primitives.draw(pass, p)) this.info.drawCalls++;
    }
    pass.end();

    if (hdrOut) {
      enc.copyTextureToTexture({ texture: this.hdrTex! }, { texture: hdrOut }, [this.width, this.height]);
      this.device.queue.submit([enc.finish()]);
      return;
    }
    if (main && (this.post.sunRays > 0 || this.post.dof.enabled) && this.ao.depthTexture && prims.length) {
      // Lines, points, sprites and text aren't in the depth prepass (they'd darken things in the AO). Add the solid
      // ones (text too, though it's blended) now, after AO, so depth of field focuses on them and they block sun rays like the meshes around them.
      const pass = enc.beginRenderPass({
        label: 'lucent primitive depth',
        colorAttachments: [],
        depthStencilAttachment: { view: this.ao.depthTexture.createView(), depthLoadOp: 'load', depthStoreOp: 'store' },
      });
      pass.setBindGroup(0, this.frameBindGroup!);
      for (const p of prims) this.primitives.drawDepth(pass, p);
      pass.end();
    }
    if (main && this.post.sunRays > 0 && this.ao.depthTexture) {
      // Where the sun is on screen, and whether it's in front of the camera.
      const sunLight = lights.find((l) => l instanceof DirectionalLight) as DirectionalLight | undefined;
      const dir = sunLight ? sunLight.direction : scene.environment.sunDirection;
      const far = [viewPos[0] + dir[0] * 1000, viewPos[1] + dir[1] * 1000, viewPos[2] + dir[2] * 1000, 1];
      const vp = camera.viewProjection, cx = vp[0] * far[0] + vp[4] * far[1] + vp[8] * far[2] + vp[12], cy = vp[1] * far[0] + vp[5] * far[1] + vp[9] * far[2] + vp[13], cw = vp[3] * far[0] + vp[7] * far[1] + vp[11] * far[2] + vp[15];
      const fwd = v3.normalize([camera.target[0] - viewPos[0], camera.target[1] - viewPos[1], camera.target[2] - viewPos[2]]);
      const facing = Math.max(0, Math.min(1, (v3.dot(fwd, dir) + 0.1) / 0.5));
      const col = sunLight ? sunLight.color : scene.environment.sunColor;
      const m = Math.max(col.r, col.g, col.b, 1e-3);
      this.post.sun = { uv: cw > 0 ? [cx / cw * 0.5 + 0.5, 0.5 - cy / cw * 0.5] : [0.5, -1], facing: cw > 0 ? facing : 0, color: [col.r / m, col.g / m, col.b / m] };
      this.post.renderRays(enc, this.ao.depthTexture);
    }
    if (main && this.post.dof.enabled && this.ao.depthTexture) {
      this.post.camera = { near: camera.near, far: camera.far, orthographic: camera.orthographic };
      this.post.renderDof(enc, this.ao.depthTexture);
    }
    const depth = this.ao.depthTexture;
    const overlay = lit.length && depth
      ? (e: GPUCommandEncoder, ldr: GPUTextureView) => {
        this.highlighter ??= new HighlightRenderer(this.device);
        this.highlighter.render(e, ldr, this.width, this.height, depth, lit, time, main ? dpr : 1, (pass, m, kind) => {
          pass.setBindGroup(0, this.frameBindGroup!);
          this.draw(pass, m, false, false, kind);
        });
      }
      : null;
    this.post.render(enc, output, time, transparent, overlay);
    this.device.queue.submit([enc.finish()]);
    if (!main) return;
    this.info.pipelines = this.pipelines.size + this.primitives.pipelineCount;
    this.info.lights = lights.length;
    this.info.shadowViews = this.lights.views.length;
  }

  /** Bounding sphere of a mesh (with its instances) in world space. */
  worldSphere(m: Mesh): Bounds {
    const s = m instanceof InstancedMesh ? m.boundingSphere : m.geometry.boundingSphere;
    return {
      center: m4.transformPoint(m.worldMatrix, s.center),
      radius: s.radius * m4.maxScale(m.worldMatrix) * (m.material.nodes.displacement ? 1.5 : 1),
    };
  }

  private bounds(meshes: Mesh[]): Bounds | null {
    if (!meshes.length) return null;
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) {
      const s = this.worldSphere(m);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], s.center[k] - s.radius);
        max[k] = Math.max(max[k], s.center[k] + s.radius);
      }
    }
    return { center: v3.lerp(min, max, 0.5), radius: Math.max(0.25, v3.distance(min, max) / 2) };
  }

  private writeFrame(scene: Scene, camera: Camera, time: number) {
    const f = new Float32Array(this.frameData);
    const u = new Uint32Array(this.frameData);
    const env = scene.environment;
    f.set(camera.viewProjection, 0);
    f.set(camera.view, 16);
    f.set(camera.projection, 32);
    f.set(camera.inverseViewProjection, 48);
    f.set(m4.invert(m4.create(), camera.projection)!, 64);
    const cp = camera.worldPosition;
    f.set([cp[0], cp[1], cp[2], time], 80);
    f.set([this.width, this.height, 1 / this.width, 1 / this.height], 84);
    const rot = (-env.rotation * Math.PI) / 180;
    f.set([env.intensity, Math.cos(rot), Math.sin(rot), ENV_LEVELS - 1], 88);
    const bg = scene.background;
    if (bg === 'environment') f.set([0, 0, 0, 0], 92);
    else if (bg === 'transparent') f.set([0, 0, 0, 2], 92);
    else f.set([bg.r, bg.g, bg.b, 1], 92);
    const g = scene.ground;
    f.set([scene.backgroundBlur ?? env.backgroundBlur, scene.backgroundIntensity, g.y, g.enabled ? g.radius : 0], 96);
    const gc = g.color ?? env.ground;
    f.set([gc.r, gc.g, gc.b, g.roughness], 100);
    const fc = scene.fog.color ?? env.horizon;
    f.set([fc.r, fc.g, fc.b, scene.fog.density], 104);
    const near = Math.max(camera.near, 0.05);
    const far = Math.min(camera.far, 300);
    const logRatio = Math.log(far / near);
    f.set([near, far, CLUSTER.z / logRatio, (-CLUSTER.z * Math.log(near)) / logRatio], 108);
    u.set([CLUSTER.x, CLUSTER.y, CLUSTER.z, CLUSTER.max], 112);
    u.set([this.lights.dirCount, this.lights.total, this.ao.enabled ? 1 : 0, 0], 116);
    f.set(this.lights.cascades, 120);
    const wet = g.enabled ? (g.wet >= 0 ? g.wet : env.wet) : 0;
    f.set([this.ao.intensity, env.sweep, wet, scene.fog.height], 124);
    // Clouds: the scene's own, or the environment's; drifting with time.
    const sc = scene.clouds, ec = env.clouds;
    const cover = sc === false ? 0 : sc?.cover ?? ec?.cover ?? 0;
    const cc = sc && sc.color !== undefined ? Color.from(sc.color) : ec?.color ?? new Color(1, 1, 1);
    const speed = sc ? sc.speed ?? 12 : 12, dir = ((sc ? sc.direction ?? 30 : 30) * Math.PI) / 180;
    // Orthographic fog starts half a picture-height in front of what the camera looks at (see lc_fog).
    const fogStart = camera.orthographic ? Math.max(0, v3.distance(camera.worldPosition, camera.target) - camera.height / 2) : 0;
    f.set([cover, speed * Math.sin(dir), -speed * Math.cos(dir), fogStart], 128);
    const pattern = { none: 0, forest: 1, grass: 2, dirt: 3, sand: 4 }[g.pattern] ?? 0;
    f.set([cc.r, cc.g, cc.b, pattern], 132);
    this.device.queue.writeBuffer(this.frameBuffer, 0, this.frameData);
  }

  // ---------------------------------------------------------------- objects

  /** `storage`: the vertex buffer is also written by the skinning compute pass. */
  private uploadGeometry(g: Geometry, storage = false) {
    if (g.gpu && g.gpu.device === this.device && storage && !g.gpu.storage) {
      g.gpu.vertex.destroy();
      g.gpu.index.destroy();
      g.gpu = null;
    }
    if (g.gpu && g.gpu.device === this.device) {
      if ((g.gpu.version ?? 0) !== g.version) {
        this.device.queue.writeBuffer(g.gpu.vertex, 0, g.interleaved());
        g.gpu.version = g.version;
      }
      return g.gpu;
    }
    const data = g.interleaved();
    const vertex = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | (storage ? GPUBufferUsage.STORAGE : 0) });
    this.device.queue.writeBuffer(vertex, 0, data);
    const idx = g.indices;
    const bytes = Math.ceil(idx.byteLength / 4) * 4;
    const index = this.device.createBuffer({ size: Math.max(4, bytes), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    if (idx.byteLength % 4 === 0) this.device.queue.writeBuffer(index, 0, idx);
    else {
      const padded = new Uint16Array(bytes / 2);
      padded.set(idx as Uint16Array);
      this.device.queue.writeBuffer(index, 0, padded);
    }
    g.gpu = { vertex, index, format: idx instanceof Uint32Array ? 'uint32' : 'uint16', device: this.device, version: g.version, storage };
    return g.gpu;
  }

  private prepareMesh(m: Mesh) {
    this.uploadGeometry(m.geometry, SkinningPass.uses(m));
    let gpu = m.gpu as MeshGPU | null;
    if (!gpu) {
      gpu = {
        buffer: this.device.createBuffer({ size: OBJECT_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
        bindGroup: null, bindKey: '', instanceBuffer: null, instanceCapacity: 0,
      };
      m.gpu = gpu;
    }
    if (m instanceof InstancedMesh && m.dirty) {
      if (!gpu.instanceBuffer || gpu.instanceCapacity < m.count) {
        gpu.instanceBuffer?.destroy();
        gpu.instanceBuffer = this.device.createBuffer({ size: Math.max(80, m.count * 80), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        gpu.instanceCapacity = m.count;
        gpu.bindKey = '';
      }
      this.device.queue.writeBuffer(gpu.instanceBuffer, 0, m.data);
      m.dirty = false;
    }

    const mat = m.material;
    const std = mat instanceof StandardMaterial ? mat : null;
    const map = this.textures.get(mat.map, this.textures.white);
    const normal = this.textures.get(std?.normalMap ?? null, this.textures.flatNormal);
    const orm = this.textures.get(std?.metalRoughnessMap ?? null, this.textures.white);
    const emissive = this.textures.get(std?.emissiveMap ?? null, this.textures.white);
    const sampler = this.textures.sampler(mat.map ?? std?.normalMap ?? null);
    const key = `${mat.map?.id}:${mat.map?.version}|${std?.normalMap?.id}:${std?.normalMap?.version}|${std?.metalRoughnessMap?.id}|${std?.emissiveMap?.id}:${std?.emissiveMap?.version}|${gpu.instanceCapacity}`;
    if (gpu.bindKey !== key || !gpu.bindGroup) {
      gpu.bindGroup = this.device.createBindGroup({
        layout: this.objectLayout,
        entries: [
          { binding: 0, resource: { buffer: gpu.buffer } },
          { binding: 1, resource: { buffer: gpu.instanceBuffer ?? this.identityInstance } },
          { binding: 2, resource: map.createView() },
          { binding: 3, resource: normal.createView() },
          { binding: 4, resource: orm.createView() },
          { binding: 5, resource: emissive.createView() },
          { binding: 6, resource: sampler },
        ],
      });
      gpu.bindKey = key;
    }

    const o = new Float32Array(this.objectData);
    const ou = new Uint32Array(this.objectData);
    o.set(m.worldMatrix, 0);
    o.set([mat.color.r, mat.color.g, mat.color.b, mat.opacity], 16);
    if (std) {
      const e = std.emissive.scale(std.emissiveIntensity);
      o.set([e.r, e.g, e.b, mat.fog ? 1 : 0], 20);
      o.set([std.roughness, std.metalness, std.clearcoat, std.clearcoatRoughness], 24);
      o.set([std.envIntensity, std.normalMap ? std.normalScale : 0, std.occlusionFromMetalRoughness ? 1 : 0, std.specularIntensity], 28);
    } else {
      o.set([0, 0, 0, mat.fog ? 1 : 0], 20);
      o.fill(0, 24, 32);
    }
    const rep = mat.map?.options.repeat ?? [1, 1];
    o.set([rep[0], rep[1], std ? std.transmission : 0, std ? std.thickness : 0], 32);
    ou.set([m.lightMask >>> 0, m.receiveShadow ? 1 : 0, std ? Math.round(std.ior * 1000) : 1500, Math.round(mat.alphaTest * 1000)], 36);
    const program = getProgram(mat);
    program.uniforms.forEach((un, i) => o.set(un.read(), 40 + i * 4));
    this.device.queue.writeBuffer(gpu.buffer, 0, this.objectData);
  }

  module(code: string, label = 'lucent material') {
    let mod = this.modules.get(code);
    if (!mod) {
      mod = this.device.createShaderModule({ code, label });
      mod.getCompilationInfo().then((info) => {
        for (const msg of info.messages) {
          if (msg.type === 'error') console.error(`[lucent] shader error in ${label} (line ${msg.lineNum}): ${msg.message}\n${code.split('\n')[msg.lineNum - 1] ?? ''}`);
        }
      });
      this.modules.set(code, mod);
    }
    return mod;
  }

  /** Pipelines: main pass, shadow (depth only), prepass (depth + view normal), or a highlight mask. */
  private pipeline(mat: Material, shadow: boolean, prepass = false, mask?: 'any' | 'visible'): GPURenderPipeline {
    const program = getProgram(mat);
    const depthWrite = mat.depthWrite ?? !mat.transparent;
    const cull: GPUCullMode = mat.side === 'double' ? 'none' : mat.side === 'back' ? 'front' : 'back';
    const kind = mask ? `H${mask}` : shadow ? 'S' : prepass ? 'P' : 'M';
    const key = `${kind}|${cull}|${mat.transparent ? mat.blending : 'opaque'}|${depthWrite}|${program.code}`;
    let p = this.pipelines.get(key);
    if (p) return p;
    const module = this.module(program.code);
    const vertex: GPUVertexState = {
      module,
      entryPoint: shadow ? (mat.alphaTest > 0 ? 'vs_shadow_cut' : 'vs_shadow') : 'vs',
      buffers: [{
        arrayStride: 48,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x2' },
          { shaderLocation: 3, offset: 32, format: 'float32x4' },
        ],
      }],
    };
    if (mask) {
      // The material's own vertex stage, so skins, instances and displacement match the prepass depth exactly.
      const visible = mask === 'visible';
      p = this.device.createRenderPipeline({
        label: `lucent highlight mask (${mask})`,
        layout: this.mainLayout,
        vertex,
        fragment: {
          module: this.module(HIGHLIGHT_MASK_SHADER, 'lucent highlight mask'), entryPoint: 'fs_mask',
          targets: [{ format: HIGHLIGHT_MASK_FORMAT, writeMask: visible ? GPUColorWrite.RED : GPUColorWrite.GREEN }],
        },
        primitive: { topology: 'triangle-list', cullMode: cull },
        depthStencil: {
          format: 'depth32float', depthWriteEnabled: false, depthCompare: visible ? 'less-equal' : 'always',
          depthBias: visible ? -16 : 0, depthBiasSlopeScale: visible ? -0.5 : 0,
        },
      });
    } else if (shadow) {
      p = this.device.createRenderPipeline({
        label: 'lucent shadow',
        layout: this.shadowLayout,
        vertex,
        fragment: mat.alphaTest > 0 ? { module, entryPoint: 'fs_shadow', targets: [] } : undefined,
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 1, depthBiasSlopeScale: 1.5 },
      });
    } else if (prepass) {
      p = this.device.createRenderPipeline({
        label: 'lucent prepass',
        layout: this.mainLayout,
        vertex,
        fragment: { module, entryPoint: 'fs_prepass', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list', cullMode: cull },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      });
    } else {
      let blend: GPUBlendState | undefined;
      if (mat.transparent) {
        blend = mat.blending === 'additive'
          ? { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } }
          : mat.blending === 'glass'
            // Glass: its reflection adds at full strength; what's behind shows through, dimmed by the opacity.
            ? { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }
            : { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
      }
      p = this.device.createRenderPipeline({
        label: `lucent ${mat.kind}`,
        layout: this.mainLayout,
        vertex,
        fragment: { module, entryPoint: 'fs', targets: [{ format: HDR_FORMAT, blend }] },
        primitive: { topology: 'triangle-list', cullMode: cull },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: 'less' },
        multisample: { count: this.samples, alphaToCoverageEnabled: mat.alphaTest > 0 && this.samples > 1 && !mat.transparent },
      });
    }
    this.pipelines.set(key, p);
    return p;
  }

  private draw(pass: GPURenderPassEncoder, m: Mesh, shadow: boolean, prepass = false, mask?: 'any' | 'visible') {
    const gpu = m.gpu as MeshGPU;
    const g = m.geometry.gpu!;
    pass.setPipeline(this.pipeline(m.material, shadow, prepass, mask));
    if (prepass) pass.setBindGroup(0, this.frameBindGroup!);
    pass.setBindGroup(1, gpu.bindGroup!);
    pass.setVertexBuffer(0, g.vertex);
    pass.setIndexBuffer(g.index, g.format);
    const instances = m instanceof InstancedMesh ? m.count : 1;
    pass.drawIndexed(m.geometry.indices.length, instances);
    this.info.drawCalls++;
    this.info.triangles += (m.geometry.indices.length / 3) * instances;
  }

  /** The frame uniform buffer (read by the AO passes). */
  get frameUniform() {
    return this.frameBuffer;
  }

  /** Bind group 0 for passes that read the frame (used by the AO module). */
  get frameGroup() {
    return this.frameBindGroup!;
  }

  dispose() {
    for (const t of [...this.targets.keys()]) t.dispose();
    this.post.dispose();
    this.frameBuffer.destroy();
    this.lights.dispose();
    this.ibl.dispose();
    this.ao.dispose();
    this.highlighter?.dispose();
    for (const h of [...this.highlights]) this.removeHighlight(h);
    this.msaaTex?.destroy();
    this.hdrTex?.destroy();
    this.depthTex?.destroy();
    this.context.unconfigure();
  }
}

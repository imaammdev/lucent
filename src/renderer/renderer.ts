import { Geometry } from '../geometry/geometry.js';
import { Material, StandardMaterial } from '../material/material.js';
import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { InstancedMesh, Mesh, DirectionalLight, PointLight, type PerspectiveCamera } from '../scene/objects.js';
import type { Scene } from '../scene/scene.js';
import type { Node } from '../scene/node.js';
import { getDevice } from './device.js';
import { TextureCache } from './gpu-textures.js';
import { PostProcess, type PostOptions } from './post.js';
import { getProgram } from './programs.js';
import { BACKGROUND_SHADER, GROUND_SHADER, MAX_POINT_LIGHTS, MAX_SOFTBOXES } from './wgsl.js';

const FRAME_FLOATS = 208;
const OBJECT_FLOATS = 68;
const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';

export interface RendererOptions extends PostOptions {
  canvas: HTMLCanvasElement;
  /** Cap on devicePixelRatio. Default 2. */
  pixelRatio?: number;
  /** 4 = MSAA on (default), 1 = off. */
  samples?: 1 | 4;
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
  /** CPU time spent in render(), ms. */
  cpuMs: number;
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
  pixelRatio: number;
  readonly samples: 1 | 4;
  info: RenderInfo = { drawCalls: 0, triangles: 0, pipelines: 0, cpuMs: 0 };

  width = 0;
  height = 0;

  private frameBuffer: GPUBuffer;
  private frameData = new Float32Array(FRAME_FLOATS);
  private objectData = new Float32Array(OBJECT_FLOATS);
  private frameLayout: GPUBindGroupLayout;
  private shadowFrameLayout: GPUBindGroupLayout;
  private objectLayout: GPUBindGroupLayout;
  private mainLayout: GPUPipelineLayout;
  private shadowLayout: GPUPipelineLayout;
  private envLayout: GPUPipelineLayout;
  private modules = new Map<string, GPUShaderModule>();
  private pipelines = new Map<string, GPURenderPipeline>();
  private identityInstance: GPUBuffer;
  private shadowMap: GPUTexture;
  private shadowSize = 0;
  private shadowSampler: GPUSampler;
  private frameBindGroup!: GPUBindGroup;
  private shadowBindGroup: GPUBindGroup;
  private msaaTex: GPUTexture | null = null;
  private hdrTex: GPUTexture | null = null;
  private depthTex: GPUTexture | null = null;
  private backgroundPipeline: GPURenderPipeline;
  private groundPipeline: GPURenderPipeline;
  private lightViewProj = m4.create();

  static async create(options: RendererOptions): Promise<Renderer> {
    const device = await getDevice();
    return new Renderer(device, options);
  }

  constructor(readonly device: GPUDevice, options: RendererOptions) {
    this.canvas = options.canvas;
    this.pixelRatio = options.pixelRatio ?? 2;
    this.samples = options.samples ?? 4;
    const ctx = this.canvas.getContext('webgpu');
    if (!ctx) throw new Error('[lucent] could not get a WebGPU context for the canvas');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: 'premultiplied' });

    this.textures = new TextureCache(device);
    this.post = new PostProcess(device, this.format, this.textures.black);
    this.post.configure(options);

    const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.frameLayout = device.createBindGroupLayout({
      label: 'lucent frame',
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      ],
    });
    this.shadowFrameLayout = device.createBindGroupLayout({
      label: 'lucent shadow frame',
      entries: [{ binding: 0, visibility: VF, buffer: {} }],
    });
    this.objectLayout = device.createBindGroupLayout({
      label: 'lucent object',
      entries: [
        { binding: 0, visibility: VF, buffer: {} },
        { binding: 1, visibility: VF, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ],
    });
    this.mainLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.objectLayout] });
    this.shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [this.shadowFrameLayout, this.objectLayout] });
    this.envLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout] });

    this.frameBuffer = device.createBuffer({ size: FRAME_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'lucent frame' });
    this.identityInstance = device.createBuffer({ size: 80, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const ident = new Float32Array(20);
    ident.set(m4.create());
    ident.set([1, 1, 1, 1], 16);
    device.queue.writeBuffer(this.identityInstance, 0, ident);

    this.shadowSampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
    this.shadowMap = this.createShadowMap(1);
    this.shadowBindGroup = device.createBindGroup({ layout: this.shadowFrameLayout, entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }] });

    const bg = device.createShaderModule({ code: BACKGROUND_SHADER, label: 'lucent background' });
    this.backgroundPipeline = device.createRenderPipeline({
      label: 'lucent background',
      layout: this.envLayout,
      vertex: { module: bg, entryPoint: 'vs_fullscreen' },
      fragment: { module: bg, entryPoint: 'fs', targets: [{ format: HDR_FORMAT }] },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'always' },
      multisample: { count: this.samples },
    });
    const ground = device.createShaderModule({ code: GROUND_SHADER, label: 'lucent ground' });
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
  }

  private createShadowMap(size: number) {
    this.shadowMap?.destroy();
    this.shadowSize = size;
    this.shadowMap = this.device.createTexture({
      size: [size, size], format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.frameBindGroup = this.device.createBindGroup({
      layout: this.frameLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 1, resource: this.shadowMap.createView() },
        { binding: 2, resource: this.shadowSampler },
      ],
    });
    return this.shadowMap;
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
    this.msaaTex?.destroy();
    this.hdrTex?.destroy();
    this.depthTex?.destroy();
    this.hdrTex = this.device.createTexture({
      size: [w, h], format: HDR_FORMAT, label: 'lucent hdr',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.msaaTex = this.samples > 1
      ? this.device.createTexture({ size: [w, h], format: HDR_FORMAT, sampleCount: this.samples, usage: GPUTextureUsage.RENDER_ATTACHMENT })
      : null;
    this.depthTex = this.device.createTexture({ size: [w, h], format: DEPTH_FORMAT, sampleCount: this.samples, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    this.post.resize(this.hdrTex);
  }

  // ---------------------------------------------------------------- frame

  render(scene: Scene, camera: PerspectiveCamera, time = 0) {
    const t0 = performance.now();
    this.resize();
    scene.updateWorld();
    if (!camera.parent) camera.updateWorld();
    camera.updateMatrices(this.width / this.height);

    const meshes: Mesh[] = [];
    let sun: DirectionalLight | null = null;
    const points: PointLight[] = [];
    const visit = (n: Node) => {
      if (!n.visible) return;
      if (n instanceof Mesh) meshes.push(n);
      else if (n instanceof DirectionalLight) sun ??= n;
      else if (n instanceof PointLight && points.length < MAX_POINT_LIGHTS) points.push(n);
      for (const c of n.children) visit(c);
    };
    visit(scene);

    const casters = sun && (sun as DirectionalLight).castShadow ? meshes.filter((m) => m.castShadow && !m.material.transparent) : [];
    const shadows = casters.length > 0;
    if (shadows) this.fitShadow(sun!, casters);
    this.writeFrame(scene, camera, sun, points, shadows, time);

    // Per-object uniforms and resources.
    for (const m of meshes) this.prepareMesh(m);

    const enc = this.device.createCommandEncoder({ label: 'lucent frame' });
    this.info.drawCalls = 0;
    this.info.triangles = 0;

    if (shadows) {
      const size = sun!.shadow.mapSize;
      if (size !== this.shadowSize) this.createShadowMap(size);
      const pass = enc.beginRenderPass({
        label: 'lucent shadow',
        colorAttachments: [],
        depthStencilAttachment: { view: this.shadowMap.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
      });
      pass.setBindGroup(0, this.shadowBindGroup);
      for (const m of casters) this.draw(pass, m, true);
      pass.end();
    }

    const transparent = scene.background === 'transparent';
    const viewPos = camera.worldPosition;
    const opaque: Mesh[] = [];
    const blended: { m: Mesh; d: number }[] = [];
    for (const m of meshes) {
      if (m.material.transparent) {
        const c = m4.transformPoint(m.worldMatrix, m.geometry.boundingSphere.center);
        blended.push({ m, d: v3.distance(c, viewPos) });
      } else opaque.push(m);
    }
    opaque.sort((a, b) => a.renderOrder - b.renderOrder || a.material.id - b.material.id);
    blended.sort((a, b) => a.m.renderOrder - b.m.renderOrder || b.d - a.d);

    const pass = enc.beginRenderPass({
      label: 'lucent main',
      colorAttachments: [{
        view: (this.msaaTex ?? this.hdrTex!).createView(),
        resolveTarget: this.msaaTex ? this.hdrTex!.createView() : undefined,
        loadOp: 'clear', storeOp: this.msaaTex ? 'discard' : 'store', clearValue: [0, 0, 0, 0],
      }],
      depthStencilAttachment: { view: this.depthTex!.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    });
    pass.setBindGroup(0, this.frameBindGroup);
    if (!transparent) {
      pass.setPipeline(this.backgroundPipeline);
      pass.draw(3);
    }
    for (const m of opaque) this.draw(pass, m, false);
    if (scene.ground.enabled) {
      pass.setPipeline(this.groundPipeline);
      pass.setBindGroup(0, this.frameBindGroup);
      pass.draw(6);
    }
    for (const { m } of blended) this.draw(pass, m, false);
    pass.end();

    this.post.render(enc, this.context.getCurrentTexture().createView(), time, transparent);
    this.device.queue.submit([enc.finish()]);
    this.info.pipelines = this.pipelines.size;
    this.info.cpuMs = performance.now() - t0;
  }

  private fitShadow(sun: DirectionalLight, casters: Mesh[]) {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const m of casters) {
      const s = m instanceof InstancedMesh ? m.boundingSphere : m.geometry.boundingSphere;
      const c = m4.transformPoint(m.worldMatrix, s.center);
      const r = s.radius * m4.maxScale(m.worldMatrix) * (m.material.nodes.displacement ? 1.5 : 1);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], c[k] - r);
        max[k] = Math.max(max[k], c[k] + r);
      }
    }
    const center: Vec3 = v3.lerp(min, max, 0.5);
    const radius = Math.max(0.5, v3.distance(min, max) / 2) * 1.05;
    const L = sun.direction;
    const eye = v3.add(center, v3.scale(L, radius * 2));
    const up: Vec3 = Math.abs(L[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const view = m4.lookAt(m4.create(), eye, center, up);
    const proj = m4.ortho(m4.create(), -radius, radius, -radius, radius, radius * 0.5, radius * 3.5);
    m4.multiply(this.lightViewProj, proj, view);
  }

  private writeFrame(scene: Scene, camera: PerspectiveCamera, sun: DirectionalLight | null, points: PointLight[], shadows: boolean, time: number) {
    const f = this.frameData;
    const env = scene.environment;
    f.set(camera.viewProjection, 0);
    f.set(camera.view, 16);
    f.set(camera.inverseViewProjection, 32);
    f.set(this.lightViewProj, 48);
    const cp = camera.worldPosition;
    f.set([cp[0], cp[1], cp[2], time], 64);
    if (sun) {
      f.set([...sun.direction, sun.intensity], 68);
      f.set([sun.color.r, sun.color.g, sun.color.b, shadows ? 1 : 0], 72);
      const s = sun.shadow;
      // Bias is in depth units; scale it with the shadow frustum so it stays sensible at any scene size.
      f.set([1 / s.mapSize, s.softness, s.bias, s.normalBias], 76);
    } else {
      f.fill(0, 68, 80);
    }
    f.set([env.zenith.r, env.zenith.g, env.zenith.b, env.intensity], 80);
    f.set([env.horizon.r, env.horizon.g, env.horizon.b, scene.backgroundBlur], 84);
    f.set([env.nadir.r, env.nadir.g, env.nadir.b, scene.backgroundIntensity], 88);
    const g = scene.ground;
    const gc = g.color ?? env.ground;
    f.set([gc.r, gc.g, gc.b, g.enabled ? g.radius : 0], 92);
    const fc = scene.fog.color ?? env.horizon;
    f.set([fc.r, fc.g, fc.b, scene.fog.density], 96);
    f.set([this.width, this.height, 1 / this.width, 1 / this.height], 100);
    const boxes = env.softboxes.slice(0, MAX_SOFTBOXES);
    f.set([points.length, boxes.length, g.y, g.roughness], 104);
    const bg = scene.background;
    if (bg === 'environment') f.set([0, 0, 0, 0], 108);
    else if (bg === 'transparent') f.set([0, 0, 0, 2], 108);
    else f.set([bg.r, bg.g, bg.b, 1], 108);
    boxes.forEach((b, i) => {
      f.set([b.dir[0], b.dir[1], b.dir[2], b.size[0], b.color.r, b.color.g, b.color.b, b.size[1]], 112 + i * 8);
    });
    points.forEach((p, i) => {
      const wp = p.worldPosition;
      const c = p.color.scale(p.intensity);
      f.set([wp[0], wp[1], wp[2], p.range, c.r, c.g, c.b, 0], 144 + i * 8);
    });
    this.device.queue.writeBuffer(this.frameBuffer, 0, f);
  }

  // ---------------------------------------------------------------- objects

  private uploadGeometry(g: Geometry) {
    if (g.gpu && g.gpu.device === this.device) return g.gpu;
    const data = g.interleaved();
    const vertex = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertex, 0, data);
    const idx = g.indices;
    // writeBuffer needs a multiple of 4 bytes
    const bytes = Math.ceil(idx.byteLength / 4) * 4;
    const index = this.device.createBuffer({ size: Math.max(4, bytes), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    if (idx.byteLength % 4 === 0) this.device.queue.writeBuffer(index, 0, idx);
    else {
      const padded = new Uint16Array(bytes / 2);
      padded.set(idx as Uint16Array);
      this.device.queue.writeBuffer(index, 0, padded);
    }
    g.gpu = { vertex, index, format: idx instanceof Uint32Array ? 'uint32' : 'uint16', device: this.device };
    return g.gpu;
  }

  private prepareMesh(m: Mesh) {
    this.uploadGeometry(m.geometry);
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
    const key = `${mat.map?.id}:${mat.map?.version}|${std?.normalMap?.id}:${std?.normalMap?.version}|${std?.metalRoughnessMap?.id}|${std?.emissiveMap?.id}|${gpu.instanceCapacity}`;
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

    const o = this.objectData;
    o.set(m.worldMatrix, 0);
    o.set([mat.color.r, mat.color.g, mat.color.b, mat.opacity], 16);
    if (std) {
      const e = std.emissive.scale(std.emissiveIntensity);
      o.set([e.r, e.g, e.b, mat.fog ? 1 : 0], 20);
      o.set([std.roughness, std.metalness, std.clearcoat, std.clearcoatRoughness], 24);
      o.set([std.envIntensity, std.normalMap ? std.normalScale : 0, std.occlusionFromMetalRoughness ? 1 : 0, m.receiveShadow ? 1 : 0], 28);
    } else {
      o.set([0, 0, 0, mat.fog ? 1 : 0], 20);
      o.fill(0, 24, 32);
    }
    const rep = mat.map?.options.repeat ?? [1, 1];
    o.set([rep[0], rep[1], 0, 0], 32);
    const program = getProgram(mat);
    program.uniforms.forEach((u, i) => o.set(u.read(), 36 + i * 4));
    this.device.queue.writeBuffer(gpu.buffer, 0, o);
  }

  private module(code: string) {
    let mod = this.modules.get(code);
    if (!mod) {
      mod = this.device.createShaderModule({ code, label: 'lucent material' });
      mod.getCompilationInfo().then((info) => {
        for (const msg of info.messages) {
          if (msg.type === 'error') console.error(`[lucent] shader error (line ${msg.lineNum}): ${msg.message}\n${code.split('\n')[msg.lineNum - 1] ?? ''}`);
        }
      });
      this.modules.set(code, mod);
    }
    return mod;
  }

  private pipeline(mat: Material, shadow: boolean): GPURenderPipeline {
    const program = getProgram(mat);
    const depthWrite = mat.depthWrite ?? !mat.transparent;
    const cull: GPUCullMode = mat.side === 'double' ? 'none' : mat.side === 'back' ? 'front' : 'back';
    const key = `${shadow ? 'S' : 'M'}|${cull}|${mat.transparent ? mat.blending : 'opaque'}|${depthWrite}|${program.code}`;
    let p = this.pipelines.get(key);
    if (p) return p;
    const module = this.module(program.code);
    const vertex: GPUVertexState = {
      module,
      entryPoint: shadow ? 'vs_shadow' : 'vs',
      buffers: [{
        arrayStride: 32,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x2' },
        ],
      }],
    };
    if (shadow) {
      p = this.device.createRenderPipeline({
        label: 'lucent shadow',
        layout: this.shadowLayout,
        vertex,
        primitive: { topology: 'triangle-list', cullMode: mat.side === 'front' ? 'back' : 'none' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2 },
      });
    } else {
      let blend: GPUBlendState | undefined;
      if (mat.transparent) {
        blend = mat.blending === 'additive'
          ? { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } }
          : { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
      }
      p = this.device.createRenderPipeline({
        label: `lucent ${mat.kind}`,
        layout: this.mainLayout,
        vertex,
        fragment: { module, entryPoint: 'fs', targets: [{ format: HDR_FORMAT, blend }] },
        primitive: { topology: 'triangle-list', cullMode: cull },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: 'less' },
        multisample: { count: this.samples },
      });
    }
    this.pipelines.set(key, p);
    return p;
  }

  private draw(pass: GPURenderPassEncoder, m: Mesh, shadow: boolean) {
    const gpu = m.gpu as MeshGPU;
    const g = m.geometry.gpu!;
    pass.setPipeline(this.pipeline(m.material, shadow));
    pass.setBindGroup(1, gpu.bindGroup!);
    pass.setVertexBuffer(0, g.vertex);
    pass.setIndexBuffer(g.index, g.format);
    const instances = m instanceof InstancedMesh ? m.count : 1;
    pass.drawIndexed(m.geometry.indices.length, instances);
    this.info.drawCalls++;
    this.info.triangles += (m.geometry.indices.length / 3) * instances;
  }

  dispose() {
    this.post.dispose();
    this.frameBuffer.destroy();
    this.shadowMap.destroy();
    this.msaaTex?.destroy();
    this.hdrTex?.destroy();
    this.depthTex?.destroy();
    this.context.unconfigure();
  }
}

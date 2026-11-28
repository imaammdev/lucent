import { RenderTexture, isTextureData, type Texture, type TextureData } from '../material/texture.js';
import { FULLSCREEN } from './wgsl.js';

const MIP_SHADER = /* wgsl */ `
${FULLSCREEN}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment fn fs(in: FsOut) -> @location(0) vec4f { return textureSample(src, samp, in.uv); }
`;

/** Uploads textures, builds mipmaps, and caches samplers and fallback textures. */
export class TextureCache {
  private mipPipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  private mipModule: GPUShaderModule;
  private linear: GPUSampler;
  private samplers = new Map<string, GPUSampler>();
  readonly white: GPUTexture;
  readonly flatNormal: GPUTexture;
  readonly black: GPUTexture;

  constructor(private device: GPUDevice) {
    this.mipModule = device.createShaderModule({ code: MIP_SHADER, label: 'lucent mipmaps' });
    this.linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    this.white = this.solid([255, 255, 255, 255]);
    this.flatNormal = this.solid([128, 128, 255, 255]);
    this.black = this.solid([0, 0, 0, 0], 'rgba16float');
  }

  private solid(rgba: number[], format: GPUTextureFormat = 'rgba8unorm') {
    const t = this.device.createTexture({ size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    if (format === 'rgba8unorm') this.device.queue.writeTexture({ texture: t }, new Uint8Array(rgba), { bytesPerRow: 4 }, [1, 1]);
    else this.device.queue.writeTexture({ texture: t }, new Uint16Array(4), { bytesPerRow: 8 }, [1, 1]);
    return t;
  }

  sampler(t: Texture | null): GPUSampler {
    const o = t?.options;
    const wrap: GPUAddressMode = !o || o.wrap === 'repeat' ? 'repeat' : o.wrap === 'mirror' ? 'mirror-repeat' : 'clamp-to-edge';
    const nearest = !!o?.nearest;
    const key = `${wrap}|${nearest}`;
    let s = this.samplers.get(key);
    if (!s) {
      const f: GPUFilterMode = nearest ? 'nearest' : 'linear';
      s = this.device.createSampler({
        addressModeU: wrap, addressModeV: wrap,
        magFilter: f, minFilter: f, mipmapFilter: nearest ? 'nearest' : 'linear',
        maxAnisotropy: nearest ? 1 : 8,
      });
      this.samplers.set(key, s);
    }
    return s;
  }

  /** Returns the GPU texture, uploading it if new or changed. */
  get(t: Texture | null, fallback: GPUTexture): GPUTexture {
    if (!t) return fallback;
    if (t.gpu && t.gpu.version === t.version && t.gpu.device === this.device) return t.gpu.texture;
    // Render targets are drawn by the renderer, never uploaded; black until (or after) they exist.
    if (t instanceof RenderTexture) return t.gpu?.device === this.device ? t.gpu.texture : this.black;
    t.gpu?.texture.destroy();
    if (isTextureData(t.source)) return this.upload(t, t.source);
    const format: GPUTextureFormat = t.options.srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const w = t.width, h = t.height;
    const mipLevelCount = t.options.mipmaps ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const texture = this.device.createTexture({
      size: [w, h], format, mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const src = t.source;
    if (typeof ImageData !== 'undefined' && src instanceof ImageData) {
      this.device.queue.writeTexture({ texture }, src.data, { bytesPerRow: w * 4 }, [w, h]);
    } else {
      this.device.queue.copyExternalImageToTexture({ source: src as GPUCopyExternalImageSource }, { texture }, [w, h]);
    }
    if (mipLevelCount > 1) this.generateMips(texture, format, mipLevelCount);
    t.gpu = { texture, version: t.version, device: this.device };
    return texture;
  }

  /** Upload GPU-ready pixels (raw or block-compressed) with the mip levels they carry. */
  private upload(t: Texture, data: TextureData): GPUTexture {
    const base = data.format;
    const format = (t.options.srgb && SRGB_TWIN.test(base) ? `${base}-srgb` : base) as GPUTextureFormat;
    const { w: bw, h: bh, bytes } = blockInfo(base);
    const compressed = bw > 1;
    const feature = compressed ? FORMAT_FEATURE.find(([prefix]) => base.startsWith(prefix))?.[1] : undefined;
    if (feature && !this.device.features.has(feature)) {
      throw new Error(`[lucent] this GPU can't use ${base} textures (no '${feature}'); load KTX2/Basis files through loadKTX2 or loadGLTF, which pick a format the GPU supports`);
    }
    const w = data.width, h = data.height;
    if (w % bw || h % bh) throw new Error(`[lucent] a ${base} texture must be a multiple of ${bw}×${bh} pixels, but this one is ${w}×${h}`);
    const generate = !compressed && t.options.mipmaps && data.levels.length === 1;
    const mipLevelCount = generate ? Math.floor(Math.log2(Math.max(w, h))) + 1 : t.options.mipmaps ? data.levels.length : 1;
    const texture = this.device.createTexture({
      size: [w, h], format, mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (compressed ? 0 : GPUTextureUsage.RENDER_ATTACHMENT),
    });
    const levels = generate ? 1 : mipLevelCount;
    for (let l = 0; l < levels; l++) {
      const cols = Math.ceil(Math.max(1, w >> l) / bw), rows = Math.ceil(Math.max(1, h >> l) / bh);
      this.device.queue.writeTexture(
        { texture, mipLevel: l }, data.levels[l] as Uint8Array<ArrayBuffer>,
        { bytesPerRow: cols * bytes, rowsPerImage: rows }, [cols * bw, rows * bh],
      );
    }
    if (generate && mipLevelCount > 1) this.generateMips(texture, format, mipLevelCount);
    t.gpu = { texture, version: t.version, device: this.device };
    return texture;
  }

  /** @internal Rebuild mip levels 1..n from level 0 (also used for render targets each time they're drawn). */
  generateMips(texture: GPUTexture, format: GPUTextureFormat, levels: number) {
    let pipeline = this.mipPipelines.get(format);
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: this.mipModule, entryPoint: 'vs_fullscreen' },
        fragment: { module: this.mipModule, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      this.mipPipelines.set(format, pipeline);
    }
    const enc = this.device.createCommandEncoder();
    for (let i = 1; i < levels; i++) {
      const bg = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView({ baseMipLevel: i - 1, mipLevelCount: 1 }) },
          { binding: 1, resource: this.linear },
        ],
      });
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: texture.createView({ baseMipLevel: i, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    }
    this.device.queue.submit([enc.finish()]);
  }
}

/** Formats that have an sRGB twin named `${format}-srgb`. */
const SRGB_TWIN = /^(rgba8unorm|bgra8unorm|bc[1237]-rgba-unorm|etc2-(rgb8|rgb8a1|rgba8)unorm|astc-\d+x\d+-unorm)$/;

const FORMAT_FEATURE: [string, GPUFeatureName][] = [
  ['bc', 'texture-compression-bc'], ['etc2', 'texture-compression-etc2'], ['eac', 'texture-compression-etc2'], ['astc', 'texture-compression-astc'],
];

/** Block width/height in pixels and bytes per block (a pixel counts as a 1×1 block). */
export function blockInfo(format: string): { w: number; h: number; bytes: number } {
  const astc = /^astc-(\d+)x(\d+)-/.exec(format);
  if (astc) return { w: +astc[1], h: +astc[2], bytes: 16 };
  if (/^(bc[14]-|etc2-rgb8unorm|etc2-rgb8a1unorm|eac-r11)/.test(format)) return { w: 4, h: 4, bytes: 8 };
  if (/^(bc|etc2|eac)/.test(format)) return { w: 4, h: 4, bytes: 16 };
  if (/^(rgba8|bgra8|rgba8snorm)/.test(format)) return { w: 1, h: 1, bytes: 4 };
  if (/^(rg8|r16)/.test(format)) return { w: 1, h: 1, bytes: 2 };
  if (/^r8/.test(format)) return { w: 1, h: 1, bytes: 1 };
  if (/^rgba16/.test(format)) return { w: 1, h: 1, bytes: 8 };
  if (/^rgba32/.test(format)) return { w: 1, h: 1, bytes: 16 };
  throw new Error(`[lucent] texture format ${format} isn't supported for TextureData; use rgba8unorm or a BC/ETC2/ASTC format`);
}

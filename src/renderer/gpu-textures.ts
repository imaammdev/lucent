import { RenderTexture, type Texture } from '../material/texture.js';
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

export interface TextureOptions {
  /** Color data (base color, emissive) is sRGB; data maps (normal, roughness) are linear. Default true. */
  srgb?: boolean;
  /** Repeat (default) or clamp at the edges. */
  wrap?: 'repeat' | 'clamp' | 'mirror';
  /** Generate mipmaps. Default true. */
  mipmaps?: boolean;
  /** Pixel-art look. */
  nearest?: boolean;
  /** UV tiling. */
  repeat?: [number, number];
}

/**
 * Pixels already laid out for the GPU, with their mip levels: raw RGBA8 or block-compressed
 * (what `loadKTX2` and glTF KTX2 textures produce).
 */
export interface TextureData {
  width: number;
  height: number;
  /**
   * A linear WebGPU format such as 'rgba8unorm', 'bc7-rgba-unorm', 'etc2-rgba8unorm' or
   * 'astc-4x4-unorm'. Its '-srgb' twin is used when the texture is sRGB.
   */
  format: GPUTextureFormat;
  /** Level 0 first, then each smaller mip (half the size, rounded down, at least 1 pixel). */
  levels: Uint8Array[];
}

export type TextureSource = ImageBitmap | HTMLCanvasElement | OffscreenCanvas | HTMLImageElement | ImageData | TextureData;

/** True for `TextureData` (GPU-ready pixels) rather than an image or canvas. */
export const isTextureData = (s: TextureSource): s is TextureData => 'levels' in s && 'format' in s;

let nextTextureId = 1;

/** An image on the GPU. Create with `loadTexture(url)` or `new Texture(canvas)`. */
export class Texture {
  readonly id = nextTextureId++;
  readonly options: Required<Omit<TextureOptions, 'repeat'>> & { repeat: [number, number] };
  /** Bumped when the image changes, so the renderer re-uploads it. */
  version = 0;
  /** @internal */
  gpu: { texture: GPUTexture; version: number; device: GPUDevice } | null = null;

  constructor(public source: TextureSource, options: TextureOptions = {}) {
    this.options = {
      srgb: options.srgb ?? true,
      wrap: options.wrap ?? 'repeat',
      mipmaps: options.mipmaps ?? true,
      nearest: options.nearest ?? false,
      repeat: options.repeat ?? [1, 1],
    };
  }

  get width() {
    return this.source.width;
  }

  get height() {
    return this.source.height;
  }

  /** Call after drawing to a canvas source. */
  needsUpdate() {
    this.version++;
  }

  dispose() {
    this.gpu?.texture.destroy();
    this.gpu = null;
  }
}

/**
 * A texture the renderer draws into (`app.renderTarget(...).texture`). Its pixels live only on the GPU;
 * use it as `map` or `emissiveMap` like any other texture.
 */
export class RenderTexture extends Texture {
  /** @internal called by `dispose()`: releases the render target that owns this texture. */
  onDispose: (() => void) | null = null;

  constructor(width: number, height: number, options: TextureOptions = {}) {
    // No image: the size stands in for one. The renderer allocates and fills the GPU texture itself.
    super({ width, height } as unknown as TextureSource, { wrap: 'clamp', ...options });
  }

  /** Nothing to upload: the renderer redraws it every frame. */
  override needsUpdate() {}

  /** Stops the render target that draws this texture and frees its GPU memory. */
  override dispose() {
    this.onDispose?.();
  }
}

export async function loadTexture(url: string, options?: TextureOptions): Promise<Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[lucent] couldn't load texture ${url}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  return new Texture(bitmap, options);
}

/** Draw a texture with the 2D canvas API. */
export function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void, options?: TextureOptions): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  return new Texture(canvas, options);
}

/** A checkerboard, handy for showing UVs and scale. */
export function checkerTexture(a = '#e9e7e2', b = '#cfccc4', cells = 8, size = 512): Texture {
  return canvasTexture(size, size, (ctx) => {
    const s = size / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        ctx.fillStyle = (x + y) % 2 ? b : a;
        ctx.fillRect(x * s, y * s, s, s);
      }
    }
  });
}

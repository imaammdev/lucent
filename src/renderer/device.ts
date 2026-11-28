let devicePromise: Promise<GPUDevice> | null = null;

export class WebGPUUnsupportedError extends Error {
  constructor(reason: string) {
    super(`[lucent] WebGPU is not available: ${reason}`);
    this.name = 'WebGPUUnsupportedError';
  }
}

export const isWebGPUSupported = () => typeof navigator !== 'undefined' && 'gpu' in navigator;

/** Texture-compression features Lucent turns on when the adapter offers them. */
export const COMPRESSION_FEATURES: GPUFeatureName[] = ['texture-compression-bc', 'texture-compression-etc2', 'texture-compression-astc'];

/** One GPUDevice shared by every Lucent canvas on the page. */
export function getDevice(): Promise<GPUDevice> {
  if (devicePromise) return devicePromise;
  devicePromise = (async () => {
    if (!isWebGPUSupported()) throw new WebGPUUnsupportedError('this browser has no navigator.gpu');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new WebGPUUnsupportedError('no GPU adapter was found');
    // Compressed texture formats (for KTX2 / Basis textures), whichever this GPU has.
    const requiredFeatures = COMPRESSION_FEATURES.filter((f) => adapter.features.has(f));
    const device = await adapter.requestDevice({ requiredFeatures });
    device.addEventListener('uncapturederror', (e) => {
      console.error('[lucent] GPU error:', (e as GPUUncapturedErrorEvent).error.message);
    });
    device.lost.then((info) => {
      console.warn('[lucent] GPU device lost:', info.message);
      devicePromise = null;
    });
    return device;
  })();
  devicePromise.catch(() => (devicePromise = null));
  return devicePromise;
}

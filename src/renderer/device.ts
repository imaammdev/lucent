let devicePromise: Promise<GPUDevice> | null = null;

export class WebGPUUnsupportedError extends Error {
  constructor(reason: string) {
    super(`[lucent] WebGPU is not available: ${reason}`);
    this.name = 'WebGPUUnsupportedError';
  }
}

export const isWebGPUSupported = () => typeof navigator !== 'undefined' && 'gpu' in navigator;

/** One GPUDevice shared by every Lucent canvas on the page. */
export function getDevice(): Promise<GPUDevice> {
  if (devicePromise) return devicePromise;
  devicePromise = (async () => {
    if (!isWebGPUSupported()) throw new WebGPUUnsupportedError('this browser has no navigator.gpu');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new WebGPUUnsupportedError('no GPU adapter was found');
    const device = await adapter.requestDevice();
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

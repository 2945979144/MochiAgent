type CaptureHandler = () => string | null;

let activeCaptureHandler: CaptureHandler | null = null;

export function registerLive3DCaptureHandler(handler: CaptureHandler | null): void {
  activeCaptureHandler = handler;
}

/**
 * Captures a PNG data URL of the live 3D bedroom stage from the user's current
 * orbited / zoomed 3D camera angle. Returns `null` if WebGL capture is unavailable.
 */
export function captureLive3DStageSnapshot(): string | null {
  if (!activeCaptureHandler) return null;
  try {
    const dataUrl = activeCaptureHandler();
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') && dataUrl.length > 1024) {
      return dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

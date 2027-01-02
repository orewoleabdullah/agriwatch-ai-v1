import type { ImageQualityMetrics } from '../types';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const ACCEPTED_MEDIA_TYPES =
  'video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp';
export const DEFAULT_FRAME_MAX_WIDTH = 800;
export const DEFAULT_JPEG_QUALITY = 0.75;
export const ANALYSIS_IMAGE_MAX_WIDTH = 1024;
export const ANALYSIS_IMAGE_QUALITY = 0.82;
export const THUMBNAIL_MAX_WIDTH = 480;
export const THUMBNAIL_JPEG_QUALITY = 0.6;

/**
 * Computes proportional target dimensions so the longest edge (width OR height)
 * never exceeds `maxEdge` (default 1024px for still/manual analysis). Never upscales smaller images.
 */
export function computeResizedDimensions(
  srcW: number,
  srcH: number,
  maxEdge = ANALYSIS_IMAGE_MAX_WIDTH
): { width: number; height: number } {
  const safeW = Number.isFinite(srcW) && srcW > 0 ? srcW : maxEdge;
  const safeH = Number.isFinite(srcH) && srcH > 0 ? srcH : Math.round(maxEdge * 0.5625);
  const safeMax = Math.max(1, Math.round(maxEdge));
  const longest = Math.max(safeW, safeH);
  const scale = longest > safeMax ? safeMax / longest : 1;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Converts a base64 `data:` image URL into a binary Blob ready for Supabase Storage upload.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = String(dataUrl || '').split(',');
  if (parts.length !== 2 || !parts[0].startsWith('data:')) {
    throw new Error('Invalid image data URL.');
  }
  const mimeMatch = parts[0].match(/^data:([^;]+);base64$/i);
  const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

export interface ExtractedFrame {
  frameIndex: number;
  timestampSec: number;
  label: string;
  base64: string;
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  imageQuality?: ImageQualityMetrics;
}

/**
 * Lightweight Stage-1 Image Quality Gate:
 * Estimates mean luminance (0-255) and rough Laplacian edge variance on a downsampled pass
 * to warn users about dark or blurry frames before calling Vision AI.
 */
export function computeImageQualityMetrics(canvas: HTMLCanvasElement): ImageQualityMetrics | undefined {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 4 || canvas.height < 4) return undefined;

  const sampleW = Math.min(160, canvas.width);
  const sampleH = Math.min(120, canvas.height);
  const tmp = document.createElement('canvas');
  tmp.width = sampleW;
  tmp.height = sampleH;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!tctx) return undefined;
  tctx.drawImage(canvas, 0, 0, sampleW, sampleH);

  let data: Uint8ClampedArray;
  try {
    data = tctx.getImageData(0, 0, sampleW, sampleH).data;
  } catch {
    return undefined;
  }

  const pixelCount = sampleW * sampleH;
  const gray = new Float32Array(pixelCount);
  let sumLum = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    gray[i] = lum;
    sumLum += lum;
  }
  const brightness = sumLum / pixelCount;

  // Discrete 4-neighbor Laplacian variance (measures sharpness/edges)
  let lapSum = 0;
  let lapSqSum = 0;
  let n = 0;
  for (let y = 1; y < sampleH - 1; y += 1) {
    for (let x = 1; x < sampleW - 1; x += 1) {
      const c = y * sampleW + x;
      const lap = gray[c - 1] + gray[c + 1] + gray[c - sampleW] + gray[c + sampleW] - 4 * gray[c];
      lapSum += lap;
      lapSqSum += lap * lap;
      n += 1;
    }
  }
  const meanLap = n > 0 ? lapSum / n : 0;
  const blurVariance = n > 0 ? Math.max(0, lapSqSum / n - meanLap * meanLap) : 0;

  const isDark = brightness < 48;
  const isBlurry = blurVariance < 55;
  const warnings: string[] = [];
  if (isDark) warnings.push(`low lighting (brightness ${Math.round(brightness)}/255)`);
  if (isBlurry) warnings.push(`possible motion blur or low focus (sharpness ${Math.round(blurVariance)})`);

  return {
    meanBrightness: Number(brightness.toFixed(1)),
    edgeVariance: Number(blurVariance.toFixed(1)),
    isDark,
    isBlurry,
    warning:
      warnings.length > 0
        ? `Image quality check: ${warnings.join(' and ')} — count accuracy may be reduced. You can still inspect or upload a clearer frame.`
        : undefined,
  };
}

export type MediaValidationResult =
  | { valid: true; kind: 'video' | 'image'; normalizedMime: string }
  | { valid: false; error: string };

export function validateMediaFile(file: Pick<File, 'name' | 'type' | 'size'>): MediaValidationResult {
  if (!file || !file.name) {
    return { valid: false, error: 'No file selected. Please choose a video or image file.' };
  }
  if (file.size === 0) {
    return { valid: false, error: `"${file.name}" appears to be empty (0 bytes).` };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      error: `"${file.name}" is ${formatFileSize(file.size)}, which exceeds the 50 MB upload limit. Compress or trim the file and try again.`,
    };
  }

  const mime = (file.type || '').toLowerCase();
  if (ALLOWED_VIDEO_MIMES.has(mime) || (!mime && VIDEO_EXT_RE.test(file.name))) {
    return {
      valid: true,
      kind: 'video',
      normalizedMime: mime || guessMimeFromExtension(file.name),
    };
  }
  if (ALLOWED_IMAGE_MIMES.has(mime) || (!mime && IMAGE_EXT_RE.test(file.name))) {
    return {
      valid: true,
      kind: 'image',
      normalizedMime: mime || guessMimeFromExtension(file.name),
    };
  }

  // Fallback by extension when OS sends a generic MIME like application/octet-stream
  if (mime === 'application/octet-stream') {
    if (VIDEO_EXT_RE.test(file.name)) {
      return { valid: true, kind: 'video', normalizedMime: guessMimeFromExtension(file.name) };
    }
    if (IMAGE_EXT_RE.test(file.name)) {
      return { valid: true, kind: 'image', normalizedMime: guessMimeFromExtension(file.name) };
    }
  }

  return {
    valid: false,
    error: `Unsupported file type "${file.type || file.name}". Accepted formats: MP4, WebM, MOV, JPG, PNG, or WebP.`,
  };
}

function guessMimeFromExtension(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatVideoTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function computeEvenSampleTimestamps(durationSec: number, desiredCount: number): number[] {
  const count = Math.max(1, Math.min(5, Math.round(desiredCount || 1)));
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [0];
  }
  if (durationSec <= 0.5) {
    return [Number((durationSec * 0.5).toFixed(2))];
  }
  if (durationSec < 1.5) {
    return [0.15, Number((durationSec * 0.5).toFixed(2)), Number(Math.max(0.2, durationSec - 0.15).toFixed(2))];
  }
  // Stay slightly inside video boundaries to avoid blank black intro/outro frames
  const start = Math.min(durationSec * 0.08, 1.0);
  const end = Math.max(durationSec * 0.92, durationSec - 1.0);
  const span = Math.max(0.2, end - start);

  const times: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const divisor = count === 1 ? 1 : count - 1;
    const t = count === 1 ? start + span / 2 : start + (span * i) / divisor;
    times.push(Number(t.toFixed(2)));
  }
  return times;
}

export function waitForVideoReady(
  video: HTMLVideoElement,
  timeoutMs = 10000
): Promise<{ durationSec: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawMetadata = video.readyState >= 1;
    let sawData = video.readyState >= 2;

    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('loadeddata', onData);
      video.removeEventListener('canplay', onData);
      video.removeEventListener('error', onError);
      window.clearTimeout(timeout);
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const rawDuration = video.duration;
      const durationSec = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
      resolve({
        durationSec,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
      });
    };

    const onMetadata = () => {
      sawMetadata = true;
      if (sawData || video.readyState >= 2) finishSuccess();
    };

    const onData = () => {
      sawData = true;
      if (sawMetadata || video.readyState >= 2) finishSuccess();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          'Could not decode video file. Try an H.264 MP4 or WebM file, or ensure the file is not corrupted.'
        )
      );
    };

    const timeout = window.setTimeout(() => {
      if (settled) return;
      if (video.readyState >= 1 && video.videoWidth > 0) {
        finishSuccess();
        return;
      }
      settled = true;
      cleanup();
      reject(
        new Error(
          'Timed out waiting for video metadata and first frame to load. Try a smaller or H.264 MP4 file.'
        )
      );
    }, timeoutMs);

    if (video.readyState >= 2 && video.videoWidth > 0) {
      finishSuccess();
      return;
    }

    video.addEventListener('loadedmetadata', onMetadata);
    video.addEventListener('loadeddata', onData);
    video.addEventListener('canplay', onData);
    video.addEventListener('error', onError);
  });
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeDuration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const safeTime = Number.isFinite(timeSec) ? timeSec : 0;
    const target =
      safeDuration > 0 ? Math.max(0, Math.min(safeTime, Math.max(0, safeDuration - 0.05))) : 0;

    if (Math.abs(video.currentTime - target) < 0.05 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;

    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      window.clearTimeout(timeout);
    };

    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Unable to seek video to ${target.toFixed(1)}s.`));
    };

    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, 6000);

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = target;
  });
}

export async function extractVideoFrames(
  videoUrl: string,
  frameCount = 4,
  maxWidth = DEFAULT_FRAME_MAX_WIDTH,
  onProgress?: (current: number, total: number) => void
): Promise<ExtractedFrame[]> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;

  const readyPromise = waitForVideoReady(video, 12000);
  video.load();
  const meta = await readyPromise;

  const srcW = meta.width || video.videoWidth || DEFAULT_FRAME_MAX_WIDTH;
  const srcH = meta.height || video.videoHeight || 360;
  const { width: targetW, height: targetH } = computeResizedDimensions(srcW, srcH, maxWidth);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for video frame extraction.');
  }

  const timestamps = computeEvenSampleTimestamps(meta.durationSec, frameCount);
  const frames: ExtractedFrame[] = [];

  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    onProgress?.(i + 1, timestamps.length);
    await seekVideo(video, ts);
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', DEFAULT_JPEG_QUALITY);
    const base64 = dataUrl.split(',')[1] || '';
    const imageQuality = computeImageQualityMetrics(canvas);
    frames.push({
      frameIndex: i,
      timestampSec: ts,
      label: `Frame ${i + 1} (${formatVideoTimestamp(ts)})`,
      base64,
      dataUrl,
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
      imageQuality,
    });
  }

  // Release temporary detached video element
  video.removeAttribute('src');
  video.load();

  return frames;
}

export async function loadAndResizeImageUrl(
  imageUrl: string,
  maxWidth = ANALYSIS_IMAGE_MAX_WIDTH,
  label = 'CAM-01 Uploaded Image',
  jpegQuality = ANALYSIS_IMAGE_QUALITY,
  preferredMime?: string
): Promise<ExtractedFrame> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Timed out loading uploaded image preview.'));
    }, 10000);
    el.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve(el);
    };
    el.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      reject(new Error('Failed to decode uploaded image. Try a JPG, PNG, or WebP file.'));
    };
    el.src = imageUrl;
  });

  const normalizedMime: 'image/jpeg' | 'image/png' | 'image/webp' =
    preferredMime === 'image/webp' || preferredMime === 'image/png'
      ? preferredMime
      : 'image/jpeg';

  // Preserve exact original bytes and MIME type (e.g., image/webp) when already within maxEdge and <= 4 MB
  const srcW = img.naturalWidth || maxWidth;
  const srcH = img.naturalHeight || 450;
  if (
    preferredMime &&
    (preferredMime === 'image/webp' || preferredMime === 'image/png' || preferredMime === 'image/jpeg') &&
    Math.max(srcW, srcH) <= maxWidth &&
    (imageUrl.startsWith('blob:') || imageUrl.startsWith('data:'))
  ) {
    try {
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      if (blob.size > 0 && blob.size <= 4 * 1024 * 1024) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed reading image bytes.'));
          reader.readAsDataURL(blob);
        });
        const actualMime =
          blob.type === 'image/webp' || blob.type === 'image/png' || blob.type === 'image/jpeg'
            ? blob.type
            : normalizedMime;
        const canvas = document.createElement('canvas');
        canvas.width = srcW;
        canvas.height = srcH;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, srcW, srcH);
        const imageQuality = computeImageQualityMetrics(canvas);
        const cleanBase64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
        const fixedDataUrl = dataUrl.startsWith(`data:${actualMime};base64,`)
          ? dataUrl
          : `data:${actualMime};base64,${cleanBase64}`;
        return {
          frameIndex: 0,
          timestampSec: 0,
          label,
          base64: cleanBase64,
          dataUrl: fixedDataUrl,
          mimeType: actualMime,
          width: srcW,
          height: srcH,
          imageQuality,
        };
      }
    } catch {
      // Fall through to canvas resize preserving preferred MIME
    }
  }

  const frame = await resizeImageElementToJpeg(img, maxWidth, jpegQuality, normalizedMime);
  return { ...frame, label };
}

export async function resizeImageElementToJpeg(
  img: HTMLImageElement,
  maxWidth = ANALYSIS_IMAGE_MAX_WIDTH,
  jpegQuality = ANALYSIS_IMAGE_QUALITY,
  preferredMime: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg'
): Promise<ExtractedFrame> {
  const srcW = img.naturalWidth || ANALYSIS_IMAGE_MAX_WIDTH;
  const srcH = img.naturalHeight || 450;
  const { width: targetW, height: targetH } = computeResizedDimensions(srcW, srcH, maxWidth);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context for image resizing.');
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  let dataUrl =
    preferredMime === 'image/png'
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL(preferredMime, jpegQuality);
  let actualMime: 'image/jpeg' | 'image/png' | 'image/webp' = preferredMime;
  if (!dataUrl.startsWith(`data:${preferredMime};base64,`)) {
    dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    actualMime = 'image/jpeg';
  }
  const imageQuality = computeImageQualityMetrics(canvas);
  return {
    frameIndex: 0,
    timestampSec: 0,
    label: 'Uploaded Frame',
    base64: dataUrl.split(',')[1] || '',
    dataUrl,
    mimeType: actualMime,
    width: targetW,
    height: targetH,
    imageQuality,
  };
}

export async function createCompressedThumbnail(
  sourceDataUrl: string,
  maxWidth = THUMBNAIL_MAX_WIDTH,
  quality = THUMBNAIL_JPEG_QUALITY
): Promise<string> {
  if (!sourceDataUrl) return '';
  try {
    const thumb = await loadAndResizeImageUrl(sourceDataUrl, maxWidth, 'Thumbnail', quality);
    return thumb.dataUrl;
  } catch (err) {
    console.warn('[AgriWatch Storage] Could not compress thumbnail; falling back to empty thumbnail.', err);
    return '';
  }
}

export function computeContainedRect(
  containerW: number,
  containerH: number,
  mediaW?: number,
  mediaH?: number
): { x: number; y: number; width: number; height: number } {
  if (!mediaW || !mediaH || mediaW <= 0 || mediaH <= 0 || containerW <= 0 || containerH <= 0) {
    return { x: 0, y: 0, width: containerW, height: containerH };
  }
  const containerRatio = containerW / containerH;
  const mediaRatio = mediaW / mediaH;
  if (mediaRatio > containerRatio) {
    const width = containerW;
    const height = width / mediaRatio;
    return { x: 0, y: (containerH - height) / 2, width, height };
  }
  const height = containerH;
  const width = height * mediaRatio;
  return { x: (containerW - width) / 2, y: 0, width, height };
}

export function captureFrameFromVideoElement(
  video: HTMLVideoElement,
  maxWidth = DEFAULT_FRAME_MAX_WIDTH,
  label = 'CAM-01 Live Snapshot',
  jpegQuality = DEFAULT_JPEG_QUALITY
): ExtractedFrame {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error('Camera feed is not ready yet. Ensure the video metadata has loaded and a frame is visible.');
  }
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  const { width: targetW, height: targetH } = computeResizedDimensions(srcW, srcH, maxWidth);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas context to capture camera frame.');
  }
  ctx.drawImage(video, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
  const base64 = dataUrl.split(',')[1] || '';
  const imageQuality = computeImageQualityMetrics(canvas);

  return {
    frameIndex: 0,
    timestampSec: Number.isFinite(video.currentTime) ? Number(video.currentTime.toFixed(1)) : 0,
    label,
    base64,
    dataUrl,
    mimeType: 'image/jpeg',
    width: targetW,
    height: targetH,
    imageQuality,
  };
}

export function formatWebcamError(err: unknown): {
  message: string;
  isExpectedRejection: boolean;
} {
  const errName =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const errMessage =
    err instanceof Error
      ? err.message
      : err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';
  const lower = errMessage.toLowerCase();

  if (
    errName === 'NotAllowedError' ||
    errName === 'PermissionDeniedError' ||
    lower.includes('permission denied') ||
    lower.includes('permission dismissed')
  ) {
    return {
      message:
        'Camera access was denied or blocked by browser or frame permissions. Allow camera access in your browser site settings and retry, or click Upload Media to analyze a video or still image instead.',
      isExpectedRejection: true,
    };
  }

  if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
    return {
      message:
        'No camera was detected on this device. Connect a webcam or click Upload Media to analyze a video or still image instead.',
      isExpectedRejection: true,
    };
  }

  if (errName === 'NotReadableError' || errName === 'TrackStartError') {
    return {
      message:
        'Your camera is already in use by another app or tab. Close the other camera app and try again, or upload a video or still image.',
      isExpectedRejection: true,
    };
  }

  if (errName === 'SecurityError') {
    return {
      message:
        'Camera access requires a secure HTTPS connection and allowed frame permissions. Upload a video or still image instead.',
      isExpectedRejection: true,
    };
  }

  if (errName === 'OverconstrainedError') {
    return {
      message:
        'This camera does not support the requested video settings. Try again or upload a video or still image instead.',
      isExpectedRejection: true,
    };
  }

  return {
    message: `${errMessage || 'Unable to access webcam.'} You can upload a video or image instead.`,
    isExpectedRejection: false,
  };
}


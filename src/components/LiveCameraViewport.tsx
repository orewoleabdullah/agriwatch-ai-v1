import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Eye,
  EyeOff,
  FileImage,
  FileVideo,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ScanLine,
  Upload,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import type {
  AnalysisStatus,
  ImageQualityMetrics,
  StreamSourceKind,
  UploadedMediaMeta,
  VisionAnalysis,
} from '../types';
import {
  ACCEPTED_MEDIA_TYPES,
  computeContainedRect,
  formatFileSize,
  formatVideoTimestamp,
  waitForVideoReady,
} from '../lib/videoFrames';
import { useElapsedSeconds } from '../lib/useElapsedTimer';

interface LiveCameraViewportProps {
  cameraId?: string;
  streamSource: StreamSourceKind | null;
  streamUrl: string | null;
  streamLabel: string;
  uploadedMedia: UploadedMediaMeta | null;
  webcamStream: MediaStream | null;
  monitoringActive: boolean;
  captureIntervalSec: number;
  secondsToNextCapture: number;
  inspecting: boolean;
  analysisStatus?: AnalysisStatus;
  rateLimitCooldownSec?: number;
  latestAnalysis?: VisionAnalysis;
  geminiConfigured: boolean;
  errorMessage: string | null;
  imageQualityWarning?: ImageQualityMetrics | null;
  compact?: boolean;
  viewMode?: 'simple' | 'technical';
  onUploadVideoLoop: (file: File) => void;
  onStartWebcam: () => void;
  onStopStream: () => void;
  onToggleMonitoring: () => void;
  onChangeInterval: (sec: number) => void;
  onInspectNow: () => void;
  onDismissError: () => void;
  onBindVideoElement: (el: HTMLVideoElement | null) => void;
  onMediaMetadataReady?: (patch: Partial<UploadedMediaMeta>) => void;
  onMediaError?: (message: string) => void;
}

export function LiveCameraViewport({
  cameraId = 'CAM-01',
  streamSource,
  streamUrl,
  streamLabel,
  uploadedMedia,
  webcamStream,
  monitoringActive,
  captureIntervalSec,
  secondsToNextCapture,
  inspecting,
  analysisStatus = 'idle',
  rateLimitCooldownSec = 0,
  latestAnalysis,
  geminiConfigured,
  errorMessage,
  imageQualityWarning = null,
  compact = false,
  viewMode = 'technical',
  onUploadVideoLoop,
  onStartWebcam,
  onStopStream,
  onToggleMonitoring,
  onChangeInterval,
  onInspectNow,
  onDismissError,
  onBindVideoElement,
  onMediaMetadataReady,
  onMediaError,
}: LiveCameraViewportProps) {
  const [showOverlay, setShowOverlay] = useState(true);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [snapshotSize, setSnapshotSize] = useState<{ width: number; height: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [clockText, setClockText] = useState(() => formatWatermarkClock(new Date()));
  const isBusy = inspecting || analysisStatus === 'extracting' || analysisStatus === 'analyzing';
  const elapsedSec = useElapsedSeconds(isBusy);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatWatermarkClock(new Date())), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Reset cached image dimensions whenever a new photo/video/stream is loaded
  useEffect(() => {
    setSnapshotSize(null);
  }, [streamUrl, streamSource]);

  // Track exact rendered stage dimensions so inner image/video + overlay wrapper excludes letterbox bars
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => {
      const r = node.getBoundingClientRect();
      setStageSize((prev) =>
        Math.round(prev.width) === Math.round(r.width) && Math.round(prev.height) === Math.round(r.height)
          ? prev
          : { width: r.width, height: r.height }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  // Attach MediaStream or uploaded video URL, explicitly call load(), and wait for loadedmetadata + loadeddata
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    let cancelled = false;

    if (streamSource === 'webcam' && webcamStream) {
      setMediaLoading(false);
      el.srcObject = webcamStream;
      el.removeAttribute('src');
      el.play().catch((err) => {
        console.warn('[AgriWatch Media] Webcam autoplay warning:', err);
      });
      return;
    }

    if (streamSource === 'video_loop' && streamUrl) {
      setMediaLoading(true);
      el.srcObject = null;
      el.src = streamUrl;
      el.load();

      waitForVideoReady(el, 12000)
        .then((meta) => {
          if (cancelled) return;
          setMediaLoading(false);
          onMediaMetadataReady?.({
            durationSec: meta.durationSec,
            width: meta.width,
            height: meta.height,
          });
          el.play().catch((err) => {
            console.warn('[AgriWatch Media] Video autoplay prevented; user can inspect paused frame:', err);
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setMediaLoading(false);
          const msg =
            err instanceof Error
              ? err.message
              : 'Could not load uploaded video. Try an H.264 MP4 or WebM file.';
          console.error('[AgriWatch Media] Video load failed:', msg, err);
          onMediaError?.(msg);
        });

      return () => {
        cancelled = true;
      };
    }

    setMediaLoading(false);
    el.srcObject = null;
    el.removeAttribute('src');
  }, [streamSource, webcamStream, streamUrl, onMediaMetadataReady, onMediaError]);

  // Expose mounted video ref upward so App's live interval captures from the playing feed
  useEffect(() => {
    onBindVideoElement(videoRef.current);
    return () => onBindVideoElement(null);
  }, [onBindVideoElement, streamSource, streamUrl, webcamStream]);

  const isContinuousStreamForRect = streamSource === 'video_loop' || streamSource === 'webcam';
  const resolvedMediaW = isContinuousStreamForRect
    ? videoRef.current?.videoWidth || uploadedMedia?.width || undefined
    : snapshotSize?.width || uploadedMedia?.width || undefined;
  const resolvedMediaH = isContinuousStreamForRect
    ? videoRef.current?.videoHeight || uploadedMedia?.height || undefined
    : snapshotSize?.height || uploadedMedia?.height || undefined;

  const hasExactRect =
    stageSize.width > 0 &&
    stageSize.height > 0 &&
    Boolean(resolvedMediaW && resolvedMediaH && resolvedMediaW > 0 && resolvedMediaH > 0);
  const innerRect = hasExactRect
    ? computeContainedRect(stageSize.width, stageSize.height, resolvedMediaW, resolvedMediaH)
    : null;

  // Draw Zone A / B / C (Left / Center / Right) grid + latest Gemini bounding boxes directly over exact media bounds
  const drawOverlay = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!showOverlay || !latestAnalysis) return;

    // Canvas is mounted inside the exact rendered image/video box, so normalized 0-1000 maps 1:1 to [0..w, 0..h]
    const rect = { x: 0, y: 0, width: w, height: h };

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(rect.x + rect.width / 3, rect.y);
    ctx.lineTo(rect.x + rect.width / 3, rect.y + rect.height);
    ctx.moveTo(rect.x + (rect.width * 2) / 3, rect.y);
    ctx.lineTo(rect.x + (rect.width * 2) / 3, rect.y + rect.height);
    ctx.stroke();
    ctx.setLineDash([]);

    const dist = latestAnalysis.distribution;
    const isNarrow = rect.width < 380;
    const zoneNames = [
      { label: isNarrow ? 'A' : 'ZONE A · L', pct: dist?.percentages.left },
      { label: isNarrow ? 'B' : 'ZONE B · C', pct: dist?.percentages.center },
      { label: isNarrow ? 'C' : 'ZONE C · R', pct: dist?.percentages.right },
    ];
    ctx.font = isNarrow
      ? '600 10px "IBM Plex Mono", monospace'
      : '600 11px "IBM Plex Mono", monospace';
    zoneNames.forEach((z, idx) => {
      const cx = rect.x + (rect.width / 3) * idx + rect.width / 6;
      const text = z.pct !== undefined ? `${z.label} ${z.pct}%` : z.label;
      const padX = isNarrow ? 8 : 14;
      const pillH = isNarrow ? 18 : 20;
      const tw = Math.min(rect.width / 3 - 4, ctx.measureText(text).width + padX);
      const labelY = rect.y + rect.height - (isNarrow ? 16 : 20);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(cx - tw / 2, labelY - pillH / 2, tw, pillH);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, labelY);
    });

    const detections = latestAnalysis.detections ?? [];
    for (const det of detections) {
      const [ymin, xmin, ymax, xmax] = det.box_2d;
      const y = rect.y + (ymin / 1000) * rect.height;
      const x = rect.x + (xmin / 1000) * rect.width;
      const bh = Math.max(12, ((ymax - ymin) / 1000) * rect.height);
      const bw = Math.max(12, ((xmax - xmin) / 1000) * rect.width);

      const isDropping = det.label === 'dropping_anomaly';
      const isClustered =
        !isDropping && dist && dist.maxZonePct > 65 && det.zone === dist.dominantZone;
      const color = isDropping ? '#DC2626' : isClustered ? '#F59E0B' : '#16A34A';
      ctx.strokeStyle = color;
      ctx.lineWidth = isNarrow ? 1.5 : 2;
      ctx.strokeRect(x, y, bw, bh);

      ctx.fillStyle = isDropping
        ? 'rgba(220, 38, 38, 0.14)'
        : isClustered
        ? 'rgba(245, 158, 11, 0.14)'
        : 'rgba(22, 163, 74, 0.1)';
      ctx.fillRect(x, y, bw, bh);

      const confPct = `${Math.round(det.confidence * 100)}%`;
      const tag = isNarrow
        ? isDropping
          ? `drop ${confPct}`
          : confPct
        : `${isDropping ? 'dropping_anomaly' : 'chicken'} ${confPct}`;
      ctx.font = isNarrow ? '600 9px Inter, sans-serif' : '600 11px Inter, sans-serif';
      const lh = isNarrow ? 13 : 16;
      const lw = ctx.measureText(tag).width + (isNarrow ? 6 : 8);
      const lx = Math.max(rect.x, Math.min(x, rect.x + rect.width - lw));
      const ly = y > rect.y + lh + 2 ? y - lh : y;
      ctx.fillStyle = color;
      ctx.fillRect(lx, ly, lw, lh);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, lx + (isNarrow ? 3 : 4), ly + lh / 2);
    }

    ctx.restore();
  }, [latestAnalysis, showOverlay, innerRect?.width, innerRect?.height]);

  useEffect(() => {
    drawOverlay();
  }, [drawOverlay]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadVideoLoop(file);
    }
    // Always reset value so selecting the same or a new file fires onChange reliably
    e.target.value = '';
  };

  const hasLiveStream = Boolean(streamSource && (streamUrl || webcamStream));
  const isContinuousStream = streamSource === 'video_loop' || streamSource === 'webcam';
  const hasUploadedImage = streamSource === 'image_upload' && Boolean(streamUrl);
  const canInspect = (isContinuousStream || hasUploadedImage) && !inspecting && !mediaLoading;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden shadow-[0_1px_8px_rgba(11,43,24,0.03)]">
      {/* Top CCTV Control Header */}
      <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-xs font-semibold text-slate-900">{cameraId}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span
            className={`text-xs font-medium inline-flex items-center gap-1.5 ${
              isContinuousStream && monitoringActive
                ? 'text-green-700'
                : hasLiveStream
                ? 'text-amber-700'
                : 'text-slate-500'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isContinuousStream && monitoringActive
                  ? 'bg-green-600'
                  : hasLiveStream
                  ? 'bg-amber-500'
                  : 'bg-slate-300'
              }`}
            />
            {isContinuousStream && monitoringActive
              ? `LIVE · Next ${secondsToNextCapture}s`
              : hasUploadedImage
              ? 'IMAGE READY'
              : hasLiveStream
              ? 'FEED PAUSED'
              : 'STANDBY'}
          </span>
          {streamLabel && hasLiveStream && (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                ·
              </span>
              <span className="hidden sm:inline text-xs text-slate-500 truncate max-w-[180px]">
                {streamLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_MEDIA_TYPES}
            onChange={handleFileChange}
            className="hidden"
            id={`cctv-upload-${compact ? 'home' : 'mon'}`}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0B2B18] hover:bg-gray-50 cursor-pointer whitespace-nowrap transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Media</span>
          </button>
          <button
            type="button"
            onClick={streamSource === 'webcam' ? onStopStream : onStartWebcam}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
              streamSource === 'webcam'
                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : 'border-gray-200 bg-white text-[#0B2B18] hover:bg-gray-50'
            }`}
          >
            {streamSource === 'webcam' ? (
              <>
                <VideoOff className="w-3.5 h-3.5" />
                <span>Stop Cam</span>
              </>
            ) : (
              <>
                <Video className="w-3.5 h-3.5" />
                <span>Webcam</span>
              </>
            )}
          </button>
          {(hasLiveStream || latestAnalysis?.imageSrc) && (
            <button
              type="button"
              onClick={() => setShowOverlay((v) => !v)}
              aria-label={showOverlay ? 'Hide zone and box overlay' : 'Show zone and box overlay'}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-1.5 py-1 cursor-pointer"
            >
              {showOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Immediate Uploaded File Feedback Strip */}
      {uploadedMedia && hasLiveStream && streamSource !== 'webcam' && (
        <div
          data-testid="uploaded-media-info"
          className="px-4 py-2 bg-emerald-50/70 border-b border-emerald-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950"
        >
          <div className="flex items-center gap-2 min-w-0">
            {uploadedMedia.kind === 'video' ? (
              <FileVideo className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            ) : (
              <FileImage className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            )}
            <span className="font-medium truncate max-w-[240px] sm:max-w-[360px]">
              {uploadedMedia.name}
            </span>
            <span aria-hidden="true" className="text-emerald-400">
              ·
            </span>
            <span className="font-mono tabular-nums text-emerald-800 whitespace-nowrap">
              {formatFileSize(uploadedMedia.sizeBytes)}
            </span>
            {uploadedMedia.width && uploadedMedia.height ? (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-emerald-400">
                  ·
                </span>
                <span className="hidden sm:inline font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                  {uploadedMedia.width}×{uploadedMedia.height}
                </span>
              </>
            ) : null}
            {uploadedMedia.kind === 'video' &&
            uploadedMedia.durationSec !== undefined &&
            uploadedMedia.durationSec > 0 ? (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-emerald-400">
                  ·
                </span>
                <span className="hidden sm:inline font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                  {formatVideoTimestamp(uploadedMedia.durationSec)}
                </span>
              </>
            ) : null}
            {mediaLoading && (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Loading preview…</span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onStopStream}
            className="text-[11px] font-medium text-emerald-800 hover:text-red-700 cursor-pointer whitespace-nowrap"
          >
            Remove
          </button>
        </div>
      )}

      {/* Live Video / Image Preview + Exact-Bounds Canvas Overlay Stage */}
      <div
        ref={stageRef}
        className={`relative bg-slate-950 flex items-center justify-center overflow-hidden ${
          hasLiveStream || latestAnalysis?.imageSrc
            ? 'aspect-video'
            : 'min-h-[275px] sm:min-h-0 sm:aspect-video'
        }`}
      >
        {/* Exact rendered media wrapper: img/video AND canvas share identical bounds (zero letterbox offset) */}
        <div
          data-testid="media-exact-bounds"
          className={
            innerRect && (hasLiveStream || latestAnalysis?.imageSrc)
              ? 'absolute'
              : 'relative w-full h-full flex items-center justify-center'
          }
          style={
            innerRect && (hasLiveStream || latestAnalysis?.imageSrc)
              ? {
                  left: `${innerRect.x}px`,
                  top: `${innerRect.y}px`,
                  width: `${innerRect.width}px`,
                  height: `${innerRect.height}px`,
                }
              : undefined
          }
        >
          {isContinuousStream ? (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              controls={streamSource === 'video_loop'}
              loop={streamSource === 'video_loop'}
              className="w-full h-full object-contain"
            />
          ) : hasUploadedImage && streamUrl ? (
            <img
              src={streamUrl}
              alt={uploadedMedia?.name || 'Uploaded poultry preview'}
              onLoad={(e) => {
                const img = e.currentTarget;
                const naturalW = img.naturalWidth || 0;
                const naturalH = img.naturalHeight || 0;
                if (naturalW > 0 && naturalH > 0) {
                  setSnapshotSize({ width: naturalW, height: naturalH });
                }
                onMediaMetadataReady?.({
                  width: naturalW,
                  height: naturalH,
                });
              }}
              onError={() => {
                const msg =
                  'Could not display uploaded image. Please choose a valid JPG, PNG, or WebP file.';
                console.error('[AgriWatch Media] Image preview failed:', uploadedMedia?.name);
                onMediaError?.(msg);
              }}
              className="w-full h-full object-contain"
            />
          ) : latestAnalysis?.imageSrc ? (
            <img
              src={latestAnalysis.imageSrc}
              alt="Latest analyzed CAM-01 frame"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setSnapshotSize({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-center px-5 py-7 sm:px-8 sm:py-9 max-w-md text-slate-200">
              <div className="w-11 h-11 rounded-xl bg-slate-800/90 border border-slate-700 flex items-center justify-center mx-auto">
                <Camera className="w-5 h-5 text-emerald-400" />
              </div>
              <p className="text-base font-semibold text-white mt-3">No camera feed analyzed yet</p>
              <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                Upload a poultry photo/video or enable your webcam to run real AI bird detection and sensor fusion.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Photo / Video</span>
                </button>
                <button
                  type="button"
                  onClick={onStartWebcam}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Enable Camera</span>
                </button>
              </div>
            </div>
          )}

          {/* Zone Grid & Bounding Boxes Overlay (exact image bounds, never unmounts on viewMode toggle) */}
          <canvas
            ref={canvasRef}
            width={Math.max(1, Math.round(innerRect?.width || 960))}
            height={Math.max(1, Math.round(innerRect?.height || 540))}
            data-testid="cctv-overlay-canvas"
            data-overlay-visible={viewMode === 'technical' && showOverlay && Boolean(latestAnalysis) ? 'true' : 'false'}
            className={`absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-200 ${
              viewMode === 'technical' && showOverlay && Boolean(latestAnalysis) ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        {/* Subtle CCTV Watermark */}
        {(hasLiveStream || latestAnalysis?.imageSrc) && (
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
            <span className="font-mono text-[11px] font-semibold text-white bg-slate-950/75 px-2 py-0.5 rounded tabular-nums">
              {cameraId}{' '}
              {streamSource === 'webcam'
                ? '· WEBCAM'
                : streamSource === 'video_loop'
                ? '· LOOP'
                : streamSource === 'image_upload'
                ? '· IMAGE'
                : '· SNAPSHOT'}
            </span>
            <span className="font-mono text-[11px] text-white/95 bg-slate-950/75 px-2 py-0.5 rounded tabular-nums">
              {clockText}
            </span>
          </div>
        )}

        {isBusy && (
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 rounded-lg bg-slate-950/85 border border-white/15 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap tabular-nums">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            <span>
              {analysisStatus === 'extracting'
                ? hasUploadedImage
                  ? 'Preparing image'
                  : 'Extracting frame'
                : hasUploadedImage
                ? 'Analyzing image'
                : 'Analyzing'}
              {' · '}
              {elapsedSec.toFixed(1)}s
            </span>
          </div>
        )}

        {mediaLoading && !inspecting && (
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 rounded-lg bg-slate-950/85 border border-white/15 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            <span>Loading video metadata &amp; first frame…</span>
          </div>
        )}
      </div>

      {/* Stage-1 Client Image Quality Gate & Adversarial Empty-Frame Notice */}
      {imageQualityWarning?.warning && (
        <div
          role="status"
          className="px-4 py-2 bg-amber-50 border-t border-amber-200 flex items-start gap-2 text-xs text-amber-950"
        >
          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong className="font-semibold">
              {viewMode === 'simple' ? 'Photo tip:' : 'Frame quality notice:'}
            </strong>{' '}
            {viewMode === 'simple'
              ? 'This photo looks a bit dark or blurry. A brighter photo gives a clearer count.'
              : imageQualityWarning.warning}{' '}
            {viewMode === 'technical' && (
              <span className="font-mono text-[11px] text-amber-800 tabular-nums">
                (brightness {imageQualityWarning.meanBrightness.toFixed(0)}/255 · sharpness {imageQualityWarning.edgeVariance.toFixed(0)})
              </span>
            )}
          </span>
        </div>
      )}
      {latestAnalysis?.no_poultry_in_frame && (
        <div
          role="status"
          className="px-4 py-2 bg-slate-100 border-t border-slate-200 flex items-center gap-2 text-xs font-medium text-slate-700"
        >
          <Camera className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>No poultry detected in frame. Count recorded as 0.</span>
        </div>
      )}

      {/* Continuous Monitoring / Spot Check Action Bar */}
      <div className="px-4 py-3 bg-[#F8FAF9] border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {hasUploadedImage ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 pr-2">
              <FileImage className="w-3.5 h-3.5 text-[#14532D]" />
              <span>Spot Check — Image Mode</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={onToggleMonitoring}
              disabled={!isContinuousStream || (rateLimitCooldownSec > 0 && !monitoringActive)}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ${
                monitoringActive
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'bg-[#14532D] text-white hover:bg-[#0B2B18]'
              }`}
            >
              {monitoringActive ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause Monitoring</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Start Live Monitoring</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onInspectNow}
            disabled={!canInspect || rateLimitCooldownSec > 0}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ${
              hasUploadedImage
                ? 'bg-[#14532D] text-white hover:bg-[#0B2B18]'
                : 'border border-gray-200 bg-white text-[#0B2B18] hover:bg-gray-50'
            }`}
          >
            {inspecting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ScanLine className="w-3.5 h-3.5" />
            )}
            <span>
              {rateLimitCooldownSec > 0
                ? `Cooldown (${rateLimitCooldownSec}s)`
                : inspecting
                ? hasUploadedImage
                  ? 'Analyzing image...'
                  : 'Analyzing CCTV frame...'
                : hasUploadedImage
                ? 'Inspect Image Now'
                : 'Inspect Frame Now'}
            </span>
          </button>
        </div>

        {!hasUploadedImage && (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <label htmlFor={`interval-${compact ? 'home' : 'mon'}`} className="whitespace-nowrap">
              Auto-capture every
            </label>
            <select
              id={`interval-${compact ? 'home' : 'mon'}`}
              value={captureIntervalSec}
              onChange={(e) => onChangeInterval(Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono font-medium text-slate-800 tabular-nums cursor-pointer"
            >
              <option value={10}>10s</option>
              <option value={15}>15s</option>
              <option value={30}>30s</option>
            </select>
          </div>
        )}
      </div>

      {/* Real Upload / 429 Rate Limit / API Error Banner */}
      {(analysisStatus === 'rate_limited' || errorMessage) && (
        <div
          role="alert"
          className={`px-4 py-3 border-t flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs ${
            analysisStatus === 'rate_limited'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                analysisStatus === 'rate_limited' ? 'text-amber-600' : 'text-red-600'
              }`}
            />
            <div>
              {analysisStatus === 'rate_limited' ? (
                <>
                  <span>
                    Analysis unavailable — the AI service has reached its request limit (429). Previous valid results are preserved. Please wait before retrying.
                  </span>
                  {errorMessage && !errorMessage.startsWith('Analysis unavailable') && (
                    <span className="ml-1.5 text-amber-900/90">({errorMessage})</span>
                  )}
                  {rateLimitCooldownSec > 0 && (
                    <span className="ml-1.5 font-mono font-semibold tabular-nums text-amber-800">
                      (Retry available in {rateLimitCooldownSec}s)
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="font-semibold">
                    {errorMessage && errorMessage.startsWith('HTTP ') ? 'Vision API error: ' : 'Media / Camera error: '}
                  </span>
                  <span>{errorMessage}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canInspect && rateLimitCooldownSec <= 0 && (
              <button
                type="button"
                onClick={onInspectNow}
                className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-100/60 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss camera error"
              className={`${
                analysisStatus === 'rate_limited'
                  ? 'text-amber-700 hover:text-amber-950'
                  : 'text-red-500 hover:text-red-800'
              } p-1 cursor-pointer`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {!geminiConfigured && (
        <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-[11px] text-amber-900">
          GEMINI_API_KEY is not configured on the server — live frame inspection requires it in Settings &gt; Secrets.
        </div>
      )}
    </div>
  );
}

function formatWatermarkClock(d: Date): string {
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

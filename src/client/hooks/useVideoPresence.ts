import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraPresenceSummary } from '../../shared/types';

export type VideoPresenceStatus =
  | 'initializing'
  | 'in_frame'
  | 'edge_of_frame'
  | 'out_of_frame'
  | 'camera_covered'
  | 'camera_off';

interface FaceDetectorLike {
  detect: (
    image: HTMLVideoElement | HTMLCanvasElement
  ) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
}

export interface UseVideoPresenceOptions {
  videoEl: HTMLVideoElement | null;
  cameraOn: boolean;
  cameraStarting?: boolean;
  enabled: boolean;
  onSustainedAlert?: (reason: 'out_of_frame' | 'camera_covered' | 'camera_off') => void;
}

export function describeCameraStatus(
  status: VideoPresenceStatus,
  lightingLabel: 'Good Lighting' | 'Low Lighting' | 'Camera Off'
): { badge: string; guidance: string } {
  switch (status) {
    case 'in_frame':
      return {
        badge: 'Clearly Visible',
        guidance:
          lightingLabel === 'Low Lighting'
            ? 'You are centered on camera, though your room is a bit dim — turning on a front light will make you clearer.'
            : 'You are centered and clearly visible on webcam — great interview posture.',
      };
    case 'edge_of_frame':
      return {
        badge: 'Move Slightly to Center',
        guidance:
          'Your face is near the side of the camera view. Shift slightly toward the middle of your screen.',
      };
    case 'out_of_frame':
      return {
        badge: 'Out of Camera View',
        guidance:
          'We cannot see you on webcam right now. Sit back in front of your screen just like in a live video call.',
      };
    case 'camera_covered':
      return {
        badge: 'Lens Covered or Dark',
        guidance:
          'Your webcam looks completely black — check if a privacy slider is closed or turn on a room light.',
      };
    case 'camera_off':
      return {
        badge: 'Camera Turned Off',
        guidance:
          'Your webcam is off. Turn it on below to practice natural eye-level presence for real video interviews.',
      };
    default:
      return {
        badge: 'Checking Webcam...',
        guidance: 'Checking your webcam framing and room lighting privately on your device...',
      };
  }
}

export function useVideoPresence({
  videoEl,
  cameraOn,
  cameraStarting = false,
  enabled,
  onSustainedAlert,
}: UseVideoPresenceOptions) {
  const [status, setStatus] = useState<VideoPresenceStatus>('initializing');
  const [lightingLabel, setLightingLabel] = useState<'Good Lighting' | 'Low Lighting' | 'Camera Off'>(
    'Good Lighting'
  );
  const [visiblePercent, setVisiblePercent] = useState<number>(100);
  const [faceBox, setFaceBox] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );

  const onAlertRef = useRef(onSustainedAlert);
  onAlertRef.current = onSustainedAlert;

  const mountedAtRef = useRef<number>(Date.now());
  const lastAlertAtRef = useRef<number>(0);
  const outSinceRef = useRef<number | null>(null);
  const camOffAlertedRef = useRef(false);

  // Rolling session telemetry (100% numeric — zero images ever stored)
  const totalTicksRef = useRef(0);
  const visibleTicksRef = useRef(0);
  const centeredTicksRef = useRef(0);
  const lowLightTicksRef = useRef(0);
  const camOffTicksRef = useRef(0);
  const awayAlertsCountRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    if (!cameraOn) {
      if (cameraStarting) {
        setStatus('initializing');
        return;
      }
      setStatus('camera_off');
      setLightingLabel('Camera Off');
      setFaceBox(null);

      const offInterval = setInterval(() => {
        totalTicksRef.current += 1;
        camOffTicksRef.current += 1;
        const pct = Math.round(
          (visibleTicksRef.current / Math.max(1, totalTicksRef.current)) * 100
        );
        setVisiblePercent(pct);
      }, 1000);

      // Only remind about camera off if at least 9s into the session (never during opening greeting)
      const waitMs = Math.max(4000, 9500 - (Date.now() - mountedAtRef.current));
      const t = setTimeout(() => {
        const now = Date.now();
        if (!camOffAlertedRef.current && now - lastAlertAtRef.current > 40_000) {
          camOffAlertedRef.current = true;
          lastAlertAtRef.current = now;
          awayAlertsCountRef.current += 1;
          onAlertRef.current?.('camera_off');
        }
      }, waitMs);

      return () => {
        clearInterval(offInterval);
        clearTimeout(t);
      };
    }

    camOffAlertedRef.current = false;
    setStatus('initializing');

    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let nativeDetector: FaceDetectorLike | null = null;
    let nativeDetectorFailed = false;
    const win = window as unknown as Record<string, unknown>;
    if (typeof win.FaceDetector === 'function') {
      try {
        const Ctor = win.FaceDetector as new (opts?: Record<string, unknown>) => FaceDetectorLike;
        nativeDetector = new Ctor({ fastMode: true, maxDetectedFaces: 1 });
      } catch {
        nativeDetector = null;
      }
    }

    let prevLuma: Float32Array | null = null;
    let baselineCenterSkin = 0;
    let calibrationSamples = 0;
    let cancelled = false;

    const recordTickOutcome = (nextStatus: VideoPresenceStatus, meanBrightness: number) => {
      totalTicksRef.current += 1;
      if (nextStatus === 'in_frame' || nextStatus === 'edge_of_frame') {
        visibleTicksRef.current += 1;
      }
      if (nextStatus === 'in_frame') {
        centeredTicksRef.current += 1;
      }
      if (meanBrightness < 58 && nextStatus !== 'camera_covered') {
        lowLightTicksRef.current += 1;
        setLightingLabel('Low Lighting');
      } else {
        setLightingLabel('Good Lighting');
      }
      setVisiblePercent(
        Math.round((visibleTicksRef.current / Math.max(1, totalTicksRef.current)) * 100)
      );
    };

    const triggerSustainedIfDue = (reason: 'out_of_frame' | 'camera_covered') => {
      const now = Date.now();
      if (outSinceRef.current === null) {
        outSinceRef.current = now;
        return;
      }
      // Require 4.5s continuous absence so glancing down at keyboard never false-alarms
      if (now - outSinceRef.current >= 4500 && now - lastAlertAtRef.current >= 40_000) {
        lastAlertAtRef.current = now;
        awayAlertsCountRef.current += 1;
        onAlertRef.current?.(reason);
      }
    };

    const tick = async () => {
      if (cancelled || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
        return;
      }
      if (!ctx) return;

      ctx.drawImage(videoEl, 0, 0, 160, 120);
      const img = ctx.getImageData(0, 0, 160, 120).data;
      const totalPx = 160 * 120;
      const curLuma = new Float32Array(totalPx);

      let sumY = 0;
      let centerSkinCount = 0;
      let outerSkinCount = 0;
      let centerPxCount = 0;
      let outerPxCount = 0;
      let centerMotionCount = 0;
      let minSkinX = 160;
      let maxSkinX = 0;
      let minSkinY = 120;
      let maxSkinY = 0;

      for (let py = 0; py < 120; py++) {
        for (let px = 0; px < 160; px++) {
          const idx = py * 160 + px;
          const off = idx * 4;
          const r = img[off];
          const g = img[off + 1];
          const b = img[off + 2];

          const y = 0.299 * r + 0.587 * g + 0.114 * b;
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

          curLuma[idx] = y;
          sumY += y;

          const inCenter = px >= 28 && px <= 132 && py >= 12 && py <= 112;
          const isSkin =
            y > 38 &&
            y < 242 &&
            cb >= 76 &&
            cb <= 129 &&
            cr >= 132 &&
            cr <= 176 &&
            r > g &&
            r > b;

          if (inCenter) {
            centerPxCount++;
            if (isSkin) {
              centerSkinCount++;
              if (px < minSkinX) minSkinX = px;
              if (px > maxSkinX) maxSkinX = px;
              if (py < minSkinY) minSkinY = py;
              if (py > maxSkinY) maxSkinY = py;
            }
            if (prevLuma && Math.abs(y - prevLuma[idx]) > 11) {
              centerMotionCount++;
            }
          } else {
            outerPxCount++;
            if (isSkin) outerSkinCount++;
          }
        }
      }

      prevLuma = curLuma;
      const meanY = sumY / totalPx;
      let varSum = 0;
      for (let i = 0; i < totalPx; i++) {
        const d = curLuma[i] - meanY;
        varSum += d * d;
      }
      const stdY = Math.sqrt(varSum / totalPx);

      if (meanY < 16 && stdY < 9) {
        setFaceBox(null);
        setStatus('camera_covered');
        recordTickOutcome('camera_covered', meanY);
        triggerSustainedIfDue('camera_covered');
        return;
      }

      if (nativeDetector && !nativeDetectorFailed) {
        try {
          const faces = await nativeDetector.detect(canvas);
          if (faces.length > 0) {
            const b = faces[0].boundingBox;
            const normCx = (b.x + b.width / 2) / 160;
            const normCy = (b.y + b.height / 2) / 120;
            setFaceBox({
              x: Math.max(0, 1 - (b.x + b.width) / 160),
              y: Math.max(0, b.y / 120),
              w: Math.min(1, b.width / 160),
              h: Math.min(1, b.height / 120),
            });
            outSinceRef.current = null;
            const nextSt: VideoPresenceStatus =
              normCx < 0.14 || normCx > 0.86 || normCy < 0.1 || normCy > 0.88
                ? 'edge_of_frame'
                : 'in_frame';
            setStatus(nextSt);
            recordTickOutcome(nextSt, meanY);
            return;
          } else {
            setFaceBox(null);
            setStatus('out_of_frame');
            recordTickOutcome('out_of_frame', meanY);
            triggerSustainedIfDue('out_of_frame');
            return;
          }
        } catch {
          nativeDetectorFailed = true;
        }
      }

      const centerSkinRatio = centerSkinCount / Math.max(1, centerPxCount);
      const outerSkinRatio = outerSkinCount / Math.max(1, outerPxCount);
      const centerMotionRatio = centerMotionCount / Math.max(1, centerPxCount);

      if (calibrationSamples < 6 && centerSkinRatio > 0.025) {
        baselineCenterSkin =
          (baselineCenterSkin * calibrationSamples + centerSkinRatio) / (calibrationSamples + 1);
        calibrationSamples++;
      }

      const effectiveMinSkin =
        baselineCenterSkin > 0.04 ? Math.max(0.015, baselineCenterSkin * 0.28) : 0.018;

      if (centerSkinRatio >= effectiveMinSkin || centerMotionRatio > 0.035) {
        outSinceRef.current = null;
        setStatus('in_frame');
        recordTickOutcome('in_frame', meanY);
        if (maxSkinX > minSkinX && maxSkinY > minSkinY) {
          setFaceBox({
            x: Math.max(0.05, 1 - maxSkinX / 160),
            y: Math.max(0.05, minSkinY / 120),
            w: Math.min(0.8, (maxSkinX - minSkinX) / 160),
            h: Math.min(0.8, (maxSkinY - minSkinY) / 120),
          });
        }
      } else if (outerSkinRatio > 0.03) {
        outSinceRef.current = null;
        setFaceBox(null);
        setStatus('edge_of_frame');
        recordTickOutcome('edge_of_frame', meanY);
      } else {
        setFaceBox(null);
        setStatus('out_of_frame');
        recordTickOutcome('out_of_frame', meanY);
        triggerSustainedIfDue('out_of_frame');
      }
    };

    const interval = setInterval(tick, 650);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [cameraOn, cameraStarting, enabled, videoEl]);

  const buildSummary = useCallback((): CameraPresenceSummary => {
    const total = Math.max(1, totalTicksRef.current);
    const visPct =
      totalTicksRef.current === 0
        ? cameraOn
          ? 100
          : 0
        : Math.round((visibleTicksRef.current / total) * 100);
    const cenPct =
      totalTicksRef.current === 0
        ? cameraOn
          ? 100
          : 0
        : Math.round((centeredTicksRef.current / total) * 100);
    const mostlyOff = camOffTicksRef.current / total > 0.6 || (!cameraOn && totalTicksRef.current < 3);
    const overallLight: 'Good Lighting' | 'Low Lighting' | 'Camera Off' = mostlyOff
      ? 'Camera Off'
      : lowLightTicksRef.current / Math.max(1, visibleTicksRef.current) > 0.5
        ? 'Low Lighting'
        : 'Good Lighting';

    if (mostlyOff) {
      return {
        visiblePercent: visPct,
        centeredPercent: cenPct,
        lightingLabel: 'Camera Off',
        awayAlertsCount: awayAlertsCountRef.current,
        verdictLabel: 'Camera Turned Off',
        summaryNote:
          'Your webcam was turned off for most of this session. In real remote coding rounds, interviewers expect your camera to stay on at eye level so they can talk with you face-to-face.',
      };
    }

    if (visPct >= 88) {
      return {
        visiblePercent: visPct,
        centeredPercent: cenPct,
        lightingLabel: overallLight,
        awayAlertsCount: awayAlertsCountRef.current,
        verdictLabel: 'Great Camera Presence',
        summaryNote:
          overallLight === 'Low Lighting'
            ? `You stayed clearly visible on camera for ${visPct}% of the interview. Adding a brighter light in front of your desk will make your video look even sharper.`
            : `You stayed clearly visible and well-centered on camera for ${visPct}% of the interview with clear room lighting — natural, confident video call presence.`,
      };
    }

    return {
      visiblePercent: visPct,
      centeredPercent: cenPct,
      lightingLabel: overallLight,
      awayAlertsCount: awayAlertsCountRef.current,
      verdictLabel: 'Stepped Out of View Briefly',
      summaryNote: `You were visible on camera for ${visPct}% of the session and drifted off-center or out of view ${Math.max(1, awayAlertsCountRef.current)} time(s). Try keeping your laptop screen angled so your face stays centered even while typing.`,
    };
  }, [cameraOn]);

  const humanInfo = describeCameraStatus(status, lightingLabel);

  return {
    status,
    faceBox,
    lightingLabel,
    visiblePercent,
    badgeText: humanInfo.badge,
    guidanceText: humanInfo.guidance,
    buildSummary,
  };
}

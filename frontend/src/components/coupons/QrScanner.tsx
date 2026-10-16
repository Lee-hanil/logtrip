"use client";

import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";

// 브라우저 내장 BarcodeDetector (Chrome·Android 등). 없으면 jsQR로 캔버스를 읽음
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetectorLike;
  }
}

/**
 * 카메라로 QR 읽기. paused면 읽기를 멈춤(결과를 보여 주는 동안). 카메라를 못 열면 onError로 이유를 알림.
 */
export function QrScanner({ paused, onDetect, onError }: { paused: boolean; onDetect: (text: string) => void; onError: (message: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  const [ready, setReady] = useState(false);
  pausedRef.current = paused;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    const detector = typeof window !== "undefined" && window.BarcodeDetector ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onError("이 브라우저는 카메라를 열 수 없어요. 아래에 직접 입력해 주세요.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      } catch {
        onError("카메라를 열지 못했어요. 카메라 권한을 허용하거나 아래에 직접 입력해 주세요.");
        return;
      }
      if (cancelled || !videoRef.current) return;
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => undefined);
      setReady(true);

      let busy = false;
      timer = setInterval(async () => {
        const video = videoRef.current;
        if (busy || pausedRef.current || !video || !video.videoWidth) return;
        busy = true;
        try {
          let text: string | null = null;
          if (detector) {
            const codes = await detector.detect(video);
            text = codes[0]?.rawValue ?? null;
          } else {
            const canvas = (canvasRef.current ??= document.createElement("canvas"));
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0);
              const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
              text = jsQR(image.data, image.width, image.height)?.data ?? null;
            }
          }
          if (text && !pausedRef.current) onDetect(text);
        } catch {
          // 한 프레임 실패는 무시
        } finally {
          busy = false;
        }
      }, 300);
    })();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-card bg-ink">
      <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 w-full h-full object-cover" />
      {!ready && <p className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white/80">카메라를 여는 중이에요</p>}
      <span className="absolute inset-[18%] rounded-card border-4 border-white/80" aria-hidden="true" />
    </div>
  );
}

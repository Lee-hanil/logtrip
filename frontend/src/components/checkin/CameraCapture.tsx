"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, RotateCcw } from "lucide-react";

// 찍은 사진의 긴 변과 JPEG 품질 (서버가 다시 1600px JPEG로 재인코딩함)
const MAX_LONG_EDGE = 1600;
const JPEG_QUALITY = 0.85;

type CameraState = "starting" | "live" | "captured" | "error";

/**
 * 앱 카메라 즉석 촬영. getUserMedia로 카메라를 열고 캔버스로 한 장을 찍습니다.
 * 앨범·파일 선택 입력은 두지 않습니다 (인터넷 사진 재사용 방지, 설계 4장).
 */
export function CameraCapture({
  photo,
  onCapture,
  onRetake,
}: {
  photo: Blob | null;
  onCapture: (photo: Blob) => void;
  onRetake: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<CameraState>(photo ? "captured" : "starting");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const start = useCallback(async () => {
    stop();
    setError(null);
    setState("starting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("이 브라우저는 카메라를 열 수 없어요. 휴대폰 기본 브라우저로 열어 주세요.");
      setState("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setState("live");
    } catch (err) {
      const name = (err as DOMException)?.name;
      setError(
        name === "NotAllowedError"
          ? "카메라 권한이 꺼져 있어요. 브라우저 설정에서 카메라를 허용한 뒤 다시 열어 주세요."
          : name === "NotFoundError"
            ? "카메라를 찾지 못했어요. 카메라가 있는 기기에서 열어 주세요."
            : "카메라를 열지 못했어요. 다른 앱이 카메라를 쓰고 있으면 닫고 다시 열어 주세요."
      );
      setState("error");
    }
  }, [stop]);

  // 찍은 사진이 없으면 카메라를 켜고, 화면을 떠나면 끔
  useEffect(() => {
    if (!photo) void start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const scale = Math.min(1, MAX_LONG_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stop();
        setState("captured");
        onCapture(blob);
      },
      "image/jpeg",
      JPEG_QUALITY
    );
  };

  const retake = () => {
    onRetake();
    void start();
  };

  return (
    <div className="space-y-3">
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-card bg-ink">
        {/* 촬영 전: 카메라 화면 */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`absolute inset-0 w-full h-full object-cover ${state === "live" ? "" : "invisible"}`}
        />
        {state === "captured" && previewUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- 방금 찍은 사진 blob URL
          <img src={previewUrl} alt="방금 찍은 사진" className="absolute inset-0 w-full h-full object-cover" />
        )}
        {state === "starting" && (
          <p className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white/80">
            카메라를 여는 중이에요
          </p>
        )}
        {state === "error" && (
          <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white leading-relaxed">
            {error}
          </p>
        )}
      </div>

      {state === "captured" ? (
        <button
          type="button"
          onClick={retake}
          className="w-full h-12 rounded-btn border border-line text-sm font-semibold text-ink flex items-center justify-center gap-1.5"
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
          다시 찍기
        </button>
      ) : state === "error" ? (
        <button
          type="button"
          onClick={() => void start()}
          className="w-full h-12 rounded-btn border border-line text-sm font-semibold text-ink"
        >
          카메라 다시 열기
        </button>
      ) : (
        <button
          type="button"
          onClick={capture}
          disabled={state !== "live"}
          className="w-full h-14 rounded-btn bg-ink text-white text-base font-extrabold flex items-center justify-center gap-2 disabled:opacity-40"
        >
          <Camera className="w-5 h-5" aria-hidden="true" />
          찍기
        </button>
      )}
    </div>
  );
}

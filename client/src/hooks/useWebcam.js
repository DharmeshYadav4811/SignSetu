import { useEffect, useRef } from 'react';

export function useWebcam(onError, active = true) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    let stream = null;
    let cancelled = false;
    const initCam = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 480 }
        });
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (err) {
        console.error("Webcam error:", err);
        if (onError) onError(err.message || "Camera access denied or unavailable");
      }
    };
    initCam();
    return () => {
      cancelled = true;
      if (stream) stream.getTracks().forEach(t => t.stop());
    };
  }, [onError, active]);

  return videoRef;
}

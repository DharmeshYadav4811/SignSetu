import { FilesetResolver, PoseLandmarker, HandLandmarker } from '@mediapipe/tasks-vision';

let poseLandmarker = null;
let handLandmarker = null;

let initPromise = null;

export async function initLandmarkers() {
  if (poseLandmarker && handLandmarker) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.1.0/wasm"
    );

    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numPoses: 1
    });

    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numHands: 2
    });
  })();

  return initPromise;
}

const POSE_INDICES = [0, 11, 12, 13, 14, 15, 16];

export function extractLandmarks(videoElement, timestampMs) {
  if (!poseLandmarker || !handLandmarker) return null;
  
  const poseResult = poseLandmarker.detectForVideo(videoElement, timestampMs);
  const handResult = handLandmarker.detectForVideo(videoElement, timestampMs);
  
  let posePoints = new Array(7).fill(null);
  let leftHandPoints = new Array(21).fill(null);
  let rightHandPoints = new Array(21).fill(null);
  
  if (poseResult.landmarks && poseResult.landmarks[0]) {
    const lms = poseResult.landmarks[0];
    posePoints = POSE_INDICES.map(i => lms[i]);
  }
  
  if (handResult.landmarks && handResult.handedness) {
    for (let i = 0; i < handResult.handedness.length; i++) {
      const isRight = handResult.handedness[i][0].categoryName === "Right";
      if (isRight) {
        rightHandPoints = handResult.landmarks[i];
      } else {
        leftHandPoints = handResult.landmarks[i];
      }
    }
  }
  
  return { posePoints, leftHandPoints, rightHandPoints };
}

export function drawLandmarks(canvas, raw) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!raw) return;

  const drawGroup = (points, color, radius) => {
    ctx.fillStyle = color;
    for (const p of points) {
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x * canvas.width, p.y * canvas.height, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  drawGroup(raw.posePoints, '#38bdf8', 4);
  drawGroup(raw.leftHandPoints, '#4ade80', 3.5);
  drawGroup(raw.rightHandPoints, '#f472b6', 3.5);
}

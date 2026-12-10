import json
import os
import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LABELS_PATH = os.path.join(BASE_DIR, "labels.json")
ONNX_PATH = os.path.join(BASE_DIR, "sign.onnx")

with open(LABELS_PATH, "r", encoding="utf-8") as f:
    LABELS = json.load(f)

session = ort.InferenceSession(ONNX_PATH, providers=["CPUExecutionProvider"]) if os.path.exists(ONNX_PATH) else None


class PredictRequest(BaseModel):
    sessionId: str
    data: list


@app.get("/health")
async def health():
    return {"ok": True, "modelLoaded": session is not None, "classes": len(LABELS)}


@app.post("/predict")
async def predict(req: PredictRequest):
    arr = np.asarray(req.data, dtype=np.float32)
    if arr.shape != (30, 98):
        raise HTTPException(status_code=400, detail=f"Expected shape (30, 98), got {arr.shape}")

    if session is None:
        return {"gloss": None, "confidence": 0.0, "modelLoaded": False}

    logits = session.run(None, {"x": arr[None, :, :]})[0][0]
    exp = np.exp(logits - np.max(logits))
    probs = exp / np.sum(exp)
    idx = int(np.argmax(probs))
    return {"gloss": LABELS[idx], "confidence": float(probs[idx]), "modelLoaded": True}

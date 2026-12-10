# SignSetu — Indian Sign Language Communication System

**SignSetu** is a privacy-focused, edge-first web application that bridges communication between Deaf and hearing individuals using **Indian Sign Language (ISL)**. It runs locally on a standard laptop with a webcam and supports three real-time modes inside a unified interface:

- **Sign Language Mode (Deaf → Hearing):** Extracts upper-body and hand landmarks in the browser via MediaPipe, classifies isolated ISL signs with a BiLSTM + Self-Attention neural network running on ONNX Runtime, converts gloss sequences into natural English sentences via a local LLM (Ollama / LLaMA-3), and speaks the output aloud.
- **Text-to-Speech (TTS):** Converts typed messages into spoken audio using the browser's Web Speech API with voice and speed controls.
- **Speech-to-Text (STT):** Transcribes spoken English from a microphone into readable on-screen text (with typed fallback).

---

## System Architecture

```text
Browser (React + Vite)
  ├── Webcam → MediaPipe Pose + Hand Landmarkers → Shoulder-normalized 30×98 windows
  └── Web Speech API (TTS + STT)
         │
         ▼  Socket.io (window, gloss, sentence, speech, message)
Node.js + Express + Socket.io
  ├── Confidence filtering & temporal gloss debouncing
  ├── Local LLM sentence builder (Ollama / LLaMA-3 + gloss fallback)
  └── Conversation context store (MongoDB + Mongoose)
         │
         ▼  HTTP POST /predict
Python FastAPI + ONNX Runtime
  └── BiLSTM + Multi-Head Self-Attention classifier (sign.onnx)
```

---

## Technologies & Tools Used

| Layer | Technologies & Tools | Purpose |
|---|---|---|
| **Frontend** | React 19, Vite, React Router, Socket.io Client | Multi-mode translation UI and `/collect` dataset recorder |
| **Computer Vision (Edge)** | MediaPipe Tasks Vision (`@mediapipe/tasks-vision`: Pose & Hand Landmarkers) | In-browser extraction of 49 keypoints (98 normalized X/Y coordinates) without uploading video |
| **Speech / Audio** | Web Speech API (`speechSynthesis`, `SpeechRecognition`) | Spoken audio output (TTS) and voice transcription (STT) |
| **Backend Orchestration** | Node.js, Express, Socket.io, Mongoose, `dotenv`, `concurrently` | Real-time WebSocket streaming, gloss debouncing, LLM orchestration, and multi-service dev startup |
| **Deep Learning & Inference** | Python, PyTorch (`nn.LSTM` + `nn.MultiheadAttention`), ONNX, ONNXScript, ONNX Runtime, NumPy, scikit-learn | Sequence modeling (`SignNet`), signer-independent training/evaluation, and fast CPU inference via FastAPI + Uvicorn |
| **Language Model** | Ollama (`llama3` / `llama3.2:3b`) | Local conversion of ISL gloss sequences (e.g., `STORE I GO`) into grammatical English |
| **Database** | MongoDB | Stores recent conversation turns (`ConversationContext`) for context-aware translation |

---

## Project Structure

```text
SignSetu/
├── client/                  # React + Vite frontend
│   └── src/
│       ├── hooks/           # Webcam capture hook (useWebcam.js)
│       ├── lib/             # MediaPipe landmarker & normalization helpers
│       └── pages/           # Translate (Sign/TTS/STT) & Collect (/collect)
├── server/                  # Node.js + Express + Socket.io backend
│   ├── models/              # Mongoose ConversationContext schema
│   ├── index.js             # Real-time streaming, gloss filter, Ollama & DB integration
│   └── check.js             # Server & Socket.io smoke check
├── python_engine/           # FastAPI inference & PyTorch training pipeline
│   ├── app.py               # ONNX Runtime /predict and /health service
│   ├── labels.json          # Target ISL vocabulary (26 signs + IDLE)
│   ├── requirements.txt     # Python dependencies
│   └── train/               # dataset.py, model.py, train.py, export_onnx.py
└── package.json             # Concurrent dev launcher (client + server + python_engine)
```

---

## Running Locally

### Prerequisites
- Node.js (v18+)
- Python 3.10+
- *(Optional for full LLM/DB)* Local [Ollama](https://ollama.com/) (`ollama pull llama3` or `llama3.2:3b`) and MongoDB (`MONGO_URI` in `.env`)

### 1. Install Dependencies
```powershell
npm install
npm install --prefix client
npm install --prefix server

cd python_engine
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
cd ..
```

### 2. Start All Services
```powershell
npm run dev
```
- **Translate App (Sign / TTS / STT):** `http://localhost:5173/`
- **Data Collection Tool:** `http://localhost:5173/collect`

### 3. Train & Export the Sign Classifier *(after recording samples into `data/`)*
```powershell
cd python_engine
.\venv\Scripts\python.exe train\train.py
.\venv\Scripts\python.exe train\export_onnx.py
```
Restart `npm run dev` once `python_engine/sign.onnx` is generated so live sign classification activates automatically.

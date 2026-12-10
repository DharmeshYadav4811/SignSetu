import { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useWebcam } from '../hooks/useWebcam';
import { initLandmarkers, extractLandmarks, drawLandmarks } from '../lib/landmarks';
import { normalize } from '../lib/normalize';

const LABELS = [
  "HELLO", "THANK-YOU", "PLEASE", "SORRY", "YES", "NO", "HELP", "WATER", "FOOD",
  "WANT", "GO", "COME", "I", "YOU", "NAME", "WHAT", "WHERE", "HOME", "SCHOOL",
  "MARKET", "DOCTOR", "MEDICINE", "GOOD", "BAD", "TODAY", "TOMORROW", "IDLE"
];

function saveData(data, lbl, signer) {
  const json = JSON.stringify({ label: lbl, signer: signer || 'signer1', data });
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sample_${lbl}_${signer || 'signer1'}_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Collect() {
  const videoRef = useWebcam();
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [label, setLabel] = useState(LABELS[0]);
  const [signer, setSigner] = useState('signer1');
  const [recording, setRecording] = useState(false);
  const [frameCount, setFrameCount] = useState(0);
  const bufferRef = useRef([]);

  useEffect(() => {
    initLandmarkers().then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!ready) return;

    let reqId;
    const loop = () => {
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.currentTime > 0) {
        const raw = extractLandmarks(video, performance.now());
        if (raw) {
          drawLandmarks(canvasRef.current, raw);
          if (recording) {
            bufferRef.current.push(normalize(raw));
            setFrameCount(bufferRef.current.length);
            if (bufferRef.current.length >= 30) {
              saveData(bufferRef.current, label, signer);
              bufferRef.current = [];
              setFrameCount(0);
              setRecording(false);
            }
          }
        }
      }
      reqId = requestAnimationFrame(loop);
    };
    reqId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(reqId);
  }, [ready, recording, label, signer, videoRef]);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1 className="app-title">Data Collection (Phase 2)</h1>
          <p className="app-subtitle">{ready ? 'MediaPipe tracking active' : 'Loading ML models...'}</p>
        </div>
        <Link to="/" className="btn btn-secondary">Back to Translate</Link>
      </header>

      <div className="workspace-grid">
        <div className="panel">
          <div className="camera-box">
            <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
            <canvas ref={canvasRef} width={640} height={480} className="camera-canvas" />
            <div className="camera-overlay-info">
              <span>{recording ? `Recording ${frameCount}/30` : 'Preview'}</span>
              <span>{label}</span>
            </div>
          </div>
        </div>

        <div className="panel stack">
          <h2>Controls</h2>
          <label className="field-label">
            Sign Label
            <select value={label} onChange={e => setLabel(e.target.value)} className="select-input">
              {LABELS.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
          <label className="field-label">
            Signer ID (for person-independent split)
            <input
              type="text"
              className="text-input"
              value={signer}
              onChange={e => setSigner(e.target.value)}
              placeholder="signer1"
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={!ready || recording}
            onClick={() => {
              bufferRef.current = [];
              setFrameCount(0);
              setRecording(true);
            }}
          >
            {recording ? `Recording (${frameCount}/30)...` : 'Record 30 frames'}
          </button>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useWebcam } from '../hooks/useWebcam';
import { initLandmarkers, extractLandmarks, drawLandmarks } from '../lib/landmarks';
import { normalize } from '../lib/normalize';

const MODES = [
  { id: 'sign', label: 'Sign Language', sub: 'Camera → Gloss → Sentence' },
  { id: 'tts', label: 'TTS (Text → Speech)', sub: 'Type text → Spoken audio' },
  { id: 'stt', label: 'STT (Speech → Text)', sub: 'Microphone → Text caption' },
];

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
const SAMPLE_GLOSSES = ['HELLO', 'I', 'WATER', 'WANT', 'STORE', 'GO', 'HELP', 'THANK-YOU'];

function getSessionId() {
  let id = localStorage.getItem('isl_session_id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('isl_session_id', id);
  }
  return id;
}

export default function Translate() {
  const [mode, setMode] = useState('sign');
  const [connected, setConnected] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(null);
  const [camError, setCamError] = useState('');
  const [mlReady, setMlReady] = useState(false);
  const [capturing, setCapturing] = useState(true);
  const [bufferCount, setBufferCount] = useState(0);

  // Sign mode state
  const [glosses, setGlosses] = useState([]);
  const [lastGlossInfo, setLastGlossInfo] = useState(null);
  const [autoSpeakSign, setAutoSpeakSign] = useState(true);

  // TTS mode state
  const [ttsText, setTtsText] = useState('');
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState('');
  const [speechRate, setSpeechRate] = useState(1);
  const [isSpeaking, setIsSpeaking] = useState(false);

  // STT mode state
  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [sttFallbackText, setSttFallbackText] = useState('');
  const [sttError, setSttError] = useState('');

  // Shared translation output history
  const [history, setHistory] = useState([]);

  const sessionIdRef = useRef(getSessionId());
  const socketRef = useRef(null);
  const canvasRef = useRef(null);
  const bufferRef = useRef([]);
  const frameCounterRef = useRef(0);
  const silenceTimerRef = useRef(null);
  const recognitionRef = useRef(null);

  const handleCamError = useCallback((msg) => setCamError(msg), []);
  const videoRef = useWebcam(handleCamError, mode === 'sign');

  const speakText = useCallback((text) => {
    if (!text || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const chosen = voices.find((v) => v.name === selectedVoice);
    if (chosen) utter.voice = chosen;
    utter.rate = speechRate;
    utter.onstart = () => setIsSpeaking(true);
    utter.onend = () => setIsSpeaking(false);
    utter.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utter);
  }, [voices, selectedVoice, speechRate]);

  // Load TTS voices
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      if (list.length) {
        const eng = list.find((v) => v.lang.startsWith('en')) || list[0];
        setSelectedVoice((cur) => cur || eng.name);
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => { window.speechSynthesis.onvoiceschanged = null; };
  }, []);

  // Socket.io connection
  useEffect(() => {
    const socket = io(SERVER_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('predict_status', ({ modelLoaded: loaded }) => setModelLoaded(loaded));

    socket.on('gloss', ({ gloss, confidence, glosses: nextGlosses }) => {
      setLastGlossInfo({ gloss, confidence });
      setGlosses(nextGlosses || []);
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(() => {
        socket.emit('end_sentence', { sessionId: sessionIdRef.current });
      }, 2000);
    });

    socket.on('sentence', ({ text, glosses: usedGlosses, fallback, timestamp }) => {
      clearTimeout(silenceTimerRef.current);
      setGlosses([]);
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          mode: 'sign',
          label: fallback ? 'Sign → Gloss Sentence' : 'Sign → LLM Sentence',
          text,
          meta: usedGlosses?.join(' · '),
          timestamp: timestamp || new Date().toISOString(),
        },
        ...prev,
      ]);
      if (autoSpeakSign) speakText(text);
    });

    socket.on('message', ({ speaker, message, timestamp }) => {
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          mode: 'stt',
          label: `${speaker} (STT)`,
          text: message,
          timestamp: timestamp || new Date().toISOString(),
        },
        ...prev,
      ]);
    });

    return () => {
      clearTimeout(silenceTimerRef.current);
      socket.disconnect();
    };
  }, [autoSpeakSign, speakText]);

  // Init MediaPipe once
  useEffect(() => {
    initLandmarkers()
      .then(() => setMlReady(true))
      .catch((err) => setCamError(`MediaPipe init failed: ${err.message}`));
  }, []);

  // Sign mode camera + landmark loop
  useEffect(() => {
    if (mode !== 'sign' || !mlReady || !capturing) return;

    let rafId;
    const loop = () => {
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.currentTime > 0) {
        const raw = extractLandmarks(video, performance.now());
        if (raw) {
          drawLandmarks(canvasRef.current, raw);
          const norm = normalize(raw);
          bufferRef.current.push(norm);
          if (bufferRef.current.length > 30) bufferRef.current.shift();
          setBufferCount(bufferRef.current.length);

          frameCounterRef.current += 1;
          if (
            bufferRef.current.length === 30 &&
            frameCounterRef.current % 10 === 0 &&
            socketRef.current?.connected
          ) {
            socketRef.current.emit('window', {
              sessionId: sessionIdRef.current,
              data: bufferRef.current,
            });
          }
        }
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [mode, mlReady, capturing, videoRef]);

  // Stop STT if user switches away from STT mode
  useEffect(() => {
    if (mode !== 'stt' && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
    }
  }, [mode]);

  const handleEndSentence = () => {
    if (!glosses.length) return;
    if (socketRef.current?.connected) {
      socketRef.current.emit('end_sentence', { sessionId: sessionIdRef.current, glosses });
    } else {
      const text = glosses.join(' ').toLowerCase().replace(/-/g, ' ');
      const formatted = text.charAt(0).toUpperCase() + text.slice(1);
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          mode: 'sign',
          label: 'Sign → Offline Fallback',
          text: formatted,
          meta: glosses.join(' · '),
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
      setGlosses([]);
      if (autoSpeakSign) speakText(formatted);
    }
  };

  const handleTtsSubmit = (e) => {
    e.preventDefault();
    const clean = ttsText.trim();
    if (!clean) return;
    speakText(clean);
    setHistory((prev) => [
      {
        id: `${Date.now()}`,
        mode: 'tts',
        label: 'Text → Speech (TTS)',
        text: clean,
        timestamp: new Date().toISOString(),
      },
      ...prev,
    ]);
  };

  const submitSttText = (text) => {
    const clean = text.trim();
    if (!clean) return;
    if (socketRef.current?.connected) {
      socketRef.current.emit('speech', { sessionId: sessionIdRef.current, text: clean });
    } else {
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          mode: 'stt',
          label: 'Speech → Text (STT)',
          text: clean,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    }
  };

  const toggleListening = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setSttError('Web SpeechRecognition is not supported in this browser. Use Chrome/Edge or the typed fallback below.');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setSttError('');
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          submitSttText(transcript);
          setInterimText('');
        } else {
          interim += transcript;
        }
      }
      if (interim) setInterimText(interim);
    };

    rec.onerror = (event) => {
      setSttError(`Mic error: ${event.error}`);
      setListening(false);
    };
    rec.onend = () => setListening(false);

    recognitionRef.current = rec;
    rec.start();
    setListening(true);
  };

  const latestTranslation = history[0];

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1 className="app-title">ISL Communication System</h1>
          <p className="app-subtitle">Switch between Sign Language, Text-to-Speech, and Speech-to-Text</p>
        </div>
        <div className="top-actions">
          <span className={`pill ${connected ? 'pill-ok' : 'pill-warn'}`}>
            {connected ? 'Server Connected' : 'Server Offline (Local UI Mode)'}
          </span>
          <a href="/collect" className="btn btn-secondary">Data Collection</a>
        </div>
      </header>

      <nav className="mode-switcher" aria-label="Translation Mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-tab ${mode === m.id ? 'active' : ''}`}
            onClick={() => setMode(m.id)}
          >
            <strong>{m.label}</strong>
            <span>{m.sub}</span>
          </button>
        ))}
      </nav>

      <main className="workspace-grid">
        {/* LEFT PANEL: INPUT SCREEN */}
        <section className="panel">
          <div className="panel-head">
            <h2>Input Screen</h2>
            <span className="badge">{MODES.find((m) => m.id === mode)?.label}</span>
          </div>

          {mode === 'sign' && (
            <div className="stack">
              <div className="camera-box">
                <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
                <canvas ref={canvasRef} width={640} height={480} className="camera-canvas" />
                <div className="camera-overlay-info">
                  <span>{mlReady ? 'MediaPipe Ready' : 'Loading Landmarkers...'}</span>
                  <span>Window: {bufferCount}/30</span>
                </div>
              </div>

              {camError && <p className="notice notice-err">{camError}</p>}

              {modelLoaded === false && (
                <p className="notice notice-warn">
                  No trained <code>sign.onnx</code> loaded yet — live skeleton tracking is active.
                  Collect samples & train in <a href="/collect">Data Collection</a>, or tap sample glosses below to test sentence translation.
                </p>
              )}

              <div className="row-wrap">
                <button type="button" className="btn" onClick={() => setCapturing((c) => !c)}>
                  {capturing ? 'Pause Capture' : 'Resume Capture'}
                </button>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={autoSpeakSign}
                    onChange={(e) => setAutoSpeakSign(e.target.checked)}
                  />
                  Auto-speak translated sentence
                </label>
              </div>

              <div className="sub-box">
                <p className="muted">Quick gloss buffer / test input:</p>
                <div className="chip-row">
                  {SAMPLE_GLOSSES.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className="chip-btn"
                      onClick={() => setGlosses((prev) => [...prev, g])}
                    >
                      + {g}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {mode === 'tts' && (
            <form className="stack" onSubmit={handleTtsSubmit}>
              <textarea
                rows={5}
                className="text-input"
                placeholder="Type a message to speak aloud..."
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
              />

              <div className="chip-row">
                {['Hello, how can I help you?', 'I need water please.', 'Thank you very much!'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="chip-btn"
                    onClick={() => setTtsText(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="row-wrap">
                <label className="field-label">
                  Voice
                  <select
                    className="select-input"
                    value={selectedVoice}
                    onChange={(e) => setSelectedVoice(e.target.value)}
                  >
                    {voices.length === 0 && <option value="">Default Browser Voice</option>}
                    {voices.map((v) => (
                      <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  Speed: {speechRate}x
                  <input
                    type="range"
                    min="0.6"
                    max="1.5"
                    step="0.1"
                    value={speechRate}
                    onChange={(e) => setSpeechRate(Number(e.target.value))}
                  />
                </label>
              </div>

              <div className="row-wrap">
                <button type="submit" className="btn" disabled={!ttsText.trim()}>
                  {isSpeaking ? 'Speaking...' : 'Translate to Speech'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => window.speechSynthesis?.cancel()}
                >
                  Stop Audio
                </button>
              </div>
            </form>
          )}

          {mode === 'stt' && (
            <div className="stack">
              <div className="stt-box">
                <button
                  type="button"
                  className={`btn ${listening ? 'btn-danger' : ''}`}
                  onClick={toggleListening}
                >
                  {listening ? 'Stop Microphone' : 'Start Microphone'}
                </button>
                <p className="muted">
                  {listening ? 'Listening... speak clearly into your microphone.' : 'Press Start Microphone to transcribe speech to text.'}
                </p>
                {interimText && (
                  <div className="interim-box">
                    <span className="muted">Live transcript:</span>
                    <p>{interimText}</p>
                  </div>
                )}
              </div>

              {sttError && <p className="notice notice-warn">{sttError}</p>}

              <form
                className="row-wrap"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitSttText(sttFallbackText);
                  setSttFallbackText('');
                }}
              >
                <input
                  type="text"
                  className="text-input"
                  placeholder="Or type spoken message (fallback)..."
                  value={sttFallbackText}
                  onChange={(e) => setSttFallbackText(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary" disabled={!sttFallbackText.trim()}>
                  Send
                </button>
              </form>
            </div>
          )}
        </section>

        {/* RIGHT PANEL: TRANSLATION OUTPUT */}
        <section className="panel">
          <div className="panel-head">
            <h2>Translation Output</h2>
            {history.length > 0 && (
              <button type="button" className="btn btn-secondary" onClick={() => setHistory([])}>
                Clear
              </button>
            )}
          </div>

          {mode === 'sign' && (
            <div className="live-box">
              <div className="row-between">
                <span className="muted">Detected Sign Glosses</span>
                {lastGlossInfo && (
                  <span className="muted">
                    Last: {lastGlossInfo.gloss} ({Math.round(lastGlossInfo.confidence * 100)}%)
                  </span>
                )}
              </div>
              <div className="chip-row">
                {glosses.length === 0 ? (
                  <span className="muted">Waiting for signs...</span>
                ) : (
                  glosses.map((g, i) => (
                    <span key={`${g}-${i}`} className="gloss-chip">{g}</span>
                  ))
                )}
              </div>
              <div className="row-wrap">
                <button type="button" className="btn" disabled={!glosses.length} onClick={handleEndSentence}>
                  Translate Glosses to Sentence
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!glosses.length}
                  onClick={() => setGlosses([])}
                >
                  Clear Glosses
                </button>
              </div>
            </div>
          )}

          <div className="latest-box">
            <span className="muted">Latest Output</span>
            {latestTranslation ? (
              <div className="latest-content">
                <p className="latest-text">{latestTranslation.text}</p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => speakText(latestTranslation.text)}
                >
                  Speak Output
                </button>
              </div>
            ) : (
              <p className="muted">No translations yet. Use the input screen to start.</p>
            )}
          </div>

          <div className="history-list">
            {history.map((item) => (
              <article key={item.id} className="history-item">
                <div className="row-between">
                  <span className="badge">{item.label}</span>
                  <span className="muted">{new Date(item.timestamp).toLocaleTimeString()}</span>
                </div>
                <p className="history-text">{item.text}</p>
                {item.meta && <p className="muted">Glosses: {item.meta}</p>}
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

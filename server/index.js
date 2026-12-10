require('dotenv').config({ quiet: true });
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const PYTHON_URL = process.env.PYTHON_URL || 'http://127.0.0.1:8000/predict';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434/api/generate';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3';
const CONFIDENCE_THRESHOLD = 0.8;
const REPEAT_COOLDOWN_MS = 1200;

let dbReady = false;
let ConversationContext = null;
if (process.env.MONGO_URI) {
  const mongoose = require('mongoose');
  ConversationContext = require('./models/ConversationContext');
  mongoose.connect(process.env.MONGO_URI)
    .then(() => { dbReady = true; console.log('MongoDB connected'); })
    .catch((err) => console.warn('MongoDB unavailable, using in-memory history:', err.message));
}

const sessions = new Map();
function getSession(sessionId) {
  const key = sessionId || 'default';
  if (!sessions.has(key)) {
    sessions.set(key, {
      glosses: [],
      lastRawGloss: null,
      consecutiveCount: 0,
      lastEmittedGloss: null,
      lastEmittedAt: 0,
      turns: [],
    });
  }
  return sessions.get(key);
}

async function saveTurn(sessionId, speaker, message, glosses = []) {
  const turn = { speaker, message, glosses, timestamp: new Date().toISOString() };
  const session = getSession(sessionId);
  session.turns.push(turn);
  if (session.turns.length > 20) session.turns.shift();

  if (dbReady) {
    await ConversationContext.create({ sessionId, speaker, message, glosses }).catch((err) => {
      console.warn('MongoDB write failed:', err.message);
    });
  }
  return turn;
}

async function buildSentence(sessionId, glosses) {
  const session = getSession(sessionId);
  let recent = session.turns.slice(-5);
  if (dbReady) {
    try {
      const docs = await ConversationContext.find({ sessionId }).sort({ timestamp: -1 }).limit(5).lean();
      if (docs.length) recent = docs.reverse();
    } catch (_) { /* fall back to memory */ }
  }

  const history = recent.map((t) => `${t.speaker}: ${t.message}`).join('\n') || '(none)';
  const prompt = [
    'You convert Indian Sign Language (ISL) glosses into ONE natural English sentence.',
    'ISL often puts the verb last (e.g. "STORE I GO" -> "I am going to the store") and omits grammar words.',
    'Use conversation history only to resolve ambiguity. Do not add new facts. Output only the sentence.',
    '',
    `History:\n${history}`,
    `Glosses: ${glosses.join(' ')}`,
    'Sentence:',
  ].join('\n');

  try {
    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        options: { temperature: 0.2, num_predict: 60 },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const data = await res.json();
    const text = (data.response || '').trim();
    if (!text) throw new Error('Empty Ollama response');
    return { text, fallback: false };
  } catch {
    const raw = glosses.join(' ').toLowerCase().replace(/-/g, ' ');
    return { text: raw.charAt(0).toUpperCase() + raw.slice(1), fallback: true };
  }
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, dbReady });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('window', async (payload) => {
    const { sessionId = socket.id, data } = payload || {};
    if (!Array.isArray(data) || data.length !== 30) return;

    try {
      const res = await fetch(PYTHON_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, data }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return;
      const pred = await res.json();
      socket.emit('predict_status', { modelLoaded: Boolean(pred.modelLoaded) });

      if (!pred.modelLoaded || !pred.gloss || pred.gloss === 'IDLE' || pred.confidence < CONFIDENCE_THRESHOLD) {
        getSession(sessionId).consecutiveCount = 0;
        return;
      }

      const session = getSession(sessionId);
      if (session.lastRawGloss === pred.gloss) {
        session.consecutiveCount += 1;
      } else {
        session.lastRawGloss = pred.gloss;
        session.consecutiveCount = 1;
      }

      const now = Date.now();
      const isDuplicate = session.lastEmittedGloss === pred.gloss && (now - session.lastEmittedAt) < REPEAT_COOLDOWN_MS;
      if (session.consecutiveCount >= 2 && !isDuplicate) {
        session.lastEmittedGloss = pred.gloss;
        session.lastEmittedAt = now;
        session.glosses.push(pred.gloss);
        socket.emit('gloss', {
          gloss: pred.gloss,
          confidence: pred.confidence,
          glosses: [...session.glosses],
        });
      }
    } catch (err) {
      socket.emit('predict_status', { modelLoaded: false, error: err.message });
    }
  });

  socket.on('end_sentence', async (payload) => {
    const { sessionId = socket.id, glosses } = payload || {};
    const session = getSession(sessionId);
    const activeGlosses = Array.isArray(glosses) && glosses.length ? glosses : session.glosses;
    if (!activeGlosses.length) return;

    const { text, fallback } = await buildSentence(sessionId, activeGlosses);
    session.glosses = [];
    const turn = await saveTurn(sessionId, 'Deaf', text, activeGlosses);
    socket.emit('sentence', { text, glosses: activeGlosses, fallback, timestamp: turn.timestamp });
  });

  socket.on('speech', async (payload) => {
    const { sessionId = socket.id, text } = payload || {};
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) return;
    const turn = await saveTurn(sessionId, 'Hearing', clean);
    socket.emit('message', { speaker: 'Hearing', message: turn.message, timestamp: turn.timestamp });
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

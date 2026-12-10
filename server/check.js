const { spawn } = require('child_process');
const path = require('path');
const { io } = require('../client/node_modules/socket.io-client');

const PORT = '3199';
const srv = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
  env: { ...process.env, PORT },
});

let logs = '';
srv.stdout.on('data', (d) => { logs += d.toString(); });
srv.stderr.on('data', (d) => { logs += d.toString(); });

(async () => {
  for (let i = 0; i < 60; i++) {
    if (logs.includes(PORT)) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  const health = await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.json());
  if (!health.ok) throw new Error('Health check failed');

  const socket = io(`http://127.0.0.1:${PORT}`);
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket round-trip timeout')), 12000);
    let sentence = null;
    let message = null;

    socket.on('connect', () => {
      socket.emit('end_sentence', { sessionId: 'check', glosses: ['HELLO', 'WATER'] });
      socket.emit('speech', { sessionId: 'check', text: 'Hi there' });
    });
    socket.on('sentence', (data) => {
      sentence = data;
      if (message) { clearTimeout(timer); resolve({ sentence, message }); }
    });
    socket.on('message', (data) => {
      message = data;
      if (sentence) { clearTimeout(timer); resolve({ sentence, message }); }
    });
  });

  socket.disconnect();
  if (!result.sentence.text || result.message.message !== 'Hi there') {
    throw new Error(`Unexpected payload: ${JSON.stringify(result)}`);
  }
  console.log('Server smoke check passed:', result);
})()
  .catch((err) => {
    console.error('Server smoke check failed:', err, logs);
    process.exitCode = 1;
  })
  .finally(() => srv.kill());

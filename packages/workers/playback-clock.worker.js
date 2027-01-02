'use strict';

// Standalone real-time playback scheduler clock Worker.
// Keeps 25 ms tick intervals resilient against foreground/background tab timer throttling.
let id = 0;

self.onmessage = e => {
 const m = e.data;
 if (!m) return;
 if (m.cmd === 'start') {
  clearInterval(id);
  id = setInterval(() => self.postMessage('tick'), m.ms || 25);
 } else if (m.cmd === 'stop') {
  clearInterval(id);
  id = 0;
 }
};

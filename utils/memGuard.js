/**
 * Memory guard: logs RSS, and when it climbs near the container limit drops old temp media + runs GC.
 * Also exports a tiny semaphore so heavy media commands never overlap (each holds big buffers/streams).
 * env: MEM_SOFT_MB (default 280) | MEM_LOG=0 to silence
 */
const fs = require('fs');
const path = require('path');

const SOFT = parseInt(process.env.MEM_SOFT_MB || '280', 10) * 1048576;
const mb = (n) => Math.round(n / 1048576);

function sweepTemp(maxAgeMs) {
  const dir = path.join(process.cwd(), 'temp');
  let n = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      const fp = path.join(dir, f);
      try { const st = fs.statSync(fp); if (st.isFile() && Date.now() - st.mtimeMs > maxAgeMs) { fs.unlinkSync(fp); n++; } } catch {}
    }
  } catch {}
  return n;
}

let started = false;
let lastWarn = 0;
function start() {
  if (started) return;
  started = true;
  sweepTemp(60e3); // leftovers from a crashed run
  const t = setInterval(() => {
    const m = process.memoryUsage();
    if (m.rss > SOFT) {
      const swept = sweepTemp(30e3);
      if (global.gc) global.gc();
      // still sweep every tick, but log at most once per 5 min
      if (process.env.MEM_LOG === '0' || Date.now() - lastWarn < 5 * 60e3) return;
      lastWarn = Date.now();
      console.log(`[mem] rss ${mb(m.rss)}MB heap ${mb(m.heapUsed)}MB ext ${mb(m.external + m.arrayBuffers)}MB > soft ${mb(SOFT)}MB; swept ${swept} temp files${global.gc ? ', gc' : ''}`);
    }
  }, 20000);
  t.unref();
}

// semaphore: run(fn) waits while `max` jobs are active
function limiter(max) {
  let active = 0;
  const q = [];
  const next = () => { while (active < max && q.length) { active++; q.shift()(); } };
  return (fn) => new Promise((resolve, reject) => {
    q.push(() => Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); }));
    next();
  });
}

module.exports = { start, limiter, sweepTemp };

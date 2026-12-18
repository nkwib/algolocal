/**
 * Every test runs on jest's fake timers (fakeTimers.enableGlobally in jest.config.js).
 * This file decides how that fake time moves:
 *
 *   - a timer that is already due (setTimeout(fn, 0), a yield to the event loop) runs on
 *     its own, one per real macrotask, so microtasks drain between callbacks exactly as
 *     they do in a browser;
 *   - fake time never moves by itself. A test that needs time to pass says so with
 *     jest.advanceTimersByTime / advanceTimersByTimeAsync / runAllTimersAsync.
 *
 * So product code takes its browser path (the labkit kernel and the engineering clock
 * yield with setTimeout(0)), no test waits on a real timer, and a watchdog only fires
 * when a test moves time past it.
 */
const { setImmediate: realSetImmediate } = require('timers');

const clock = globalThis.setTimeout && globalThis.setTimeout.clock;
if (!clock) {
  throw new Error('tests/harness/virtualTime.js needs fakeTimers.enableGlobally in jest.config.js');
}

let scheduled = false;

function kick() {
  if (scheduled) return;
  scheduled = true;
  realSetImmediate(step);
}

function step() {
  scheduled = false;
  const next = clock.timerHeap && clock.timerHeap.peek();
  if (!next || next.callAt > clock.now) return;
  try {
    clock.next();
  } finally {
    kick();
  }
}

// 模块加载时抓 setTimeout 的代码（内核、虚拟时钟）抓到的是这里包过的版本
for (const name of ['setTimeout', 'setInterval']) {
  const fake = globalThis[name];
  const wrapped = function (...args) {
    const handle = fake.apply(this, args);
    kick();
    return handle;
  };
  Object.assign(wrapped, fake);
  globalThis[name] = wrapped;
}

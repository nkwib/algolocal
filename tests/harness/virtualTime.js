/**
 * Every test runs on jest's fake timers (fakeTimers.enableGlobally in jest.config.js).
 * This file decides how that fake time moves:
 *
 *   - a timer that is already due (setTimeout(fn, 0), a yield to the event loop) runs on
 *     its own, one per real macrotask, so microtasks drain between callbacks exactly as
 *     they do in a browser;
 *   - by default fake time never moves by itself. A test that needs time to pass says so
 *     with jest.advanceTimersByTime / advanceTimersByTimeAsync, or advanceUntilSettled
 *     from tests/harness/time.ts;
 *   - a test file that runs the opslab Go CLI calls autoAdvanceFakeTime(): the Go runtime
 *     sleeps on setTimeout, so there fake time jumps to the next timer whenever nothing is
 *     due, except while a WebAssembly compile or instantiate (real work on V8's threads)
 *     is in flight.
 *
 * So product code takes its browser path (the labkit kernel and the engineering clock
 * yield with setTimeout(0)), no test waits on a real timer, and a watchdog only fires
 * when fake time is moved past it.
 */
const { setImmediate: realSetImmediate } = require('timers');

// 测试里 jest.resetModules 之后会再加载一次本文件，状态放在全局上，只装一次
const STATE = Symbol.for('algolocal.virtualTime');

function install() {
  const clock = globalThis.setTimeout && globalThis.setTimeout.clock;
  if (!clock) {
    throw new Error('tests/harness/virtualTime.js needs fakeTimers.enableGlobally in jest.config.js');
  }
  const state = { clock, scheduled: false, autoAdvance: false, wasmInFlight: 0 };

  const kick = () => {
    if (state.scheduled) return;
    state.scheduled = true;
    realSetImmediate(step);
  };
  state.kick = kick;

  function step() {
    state.scheduled = false;
    const next = clock.timerHeap && clock.timerHeap.peek();
    if (!next) return;
    // 没到期的只在自动推进时跳过去；编译回来时会再 kick
    if (next.callAt > clock.now && !(state.autoAdvance && state.wasmInFlight === 0)) return;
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

  // 只在自动推进时有意义：编译/实例化期间时间不许跳，否则用例超时会在编译时误触发
  for (const name of ['compile', 'instantiate']) {
    const original = WebAssembly[name];
    WebAssembly[name] = function (...args) {
      state.wasmInFlight += 1;
      const settle = () => {
        state.wasmInFlight -= 1;
        kick();
      };
      const pending = original.apply(this, args);
      pending.then(settle, settle);
      return pending;
    };
  }

  return state;
}

const state = globalThis[STATE] || (globalThis[STATE] = install());

module.exports = {
  autoAdvanceFakeTime(on = true) {
    state.autoAdvance = on;
    state.kick();
  },
};

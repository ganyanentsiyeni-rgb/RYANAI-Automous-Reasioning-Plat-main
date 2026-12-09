import test from 'node:test';
import assert from 'node:assert/strict';
import { beginHttpShutdown, MCP_HTTP_SHUTDOWN_GRACE_MS } from './http-lifecycle.js';

test('shutdown stops accepting, closes idle sockets, and allows active requests a grace period', async () => {
  let closeCallback;
  let idleClosed = 0;
  let forceClosed = 0;
  let timerCallback;
  let cleared = false;
  const server = {
    close(callback) { closeCallback = callback; },
    closeIdleConnections() { idleClosed += 1; },
    closeAllConnections() { forceClosed += 1; },
  };
  const pending = beginHttpShutdown(server, {
    graceMs: 25,
    setTimer(callback, delay) {
      assert.equal(delay, 25);
      timerCallback = callback;
      return { unref() {} };
    },
    clearTimer() { cleared = true; },
  });
  assert.equal(idleClosed, 1);
  assert.equal(forceClosed, 0);
  timerCallback();
  assert.deepEqual(await pending, { forced: true, error: null });
  assert.equal(forceClosed, 1);
  closeCallback();
  assert.equal(cleared, true);
});

test('shutdown completes without force-closing when active requests drain', async () => {
  let closeCallback;
  let forceClosed = 0;
  let cleared = false;
  const pending = beginHttpShutdown({
    close(callback) { closeCallback = callback; },
    closeIdleConnections() {},
    closeAllConnections() { forceClosed += 1; },
  }, {
    setTimer() { return { unref() {} }; },
    clearTimer() { cleared = true; },
  });
  closeCallback();
  assert.deepEqual(await pending, { forced: false, error: null });
  assert.equal(forceClosed, 0);
  assert.equal(cleared, true);
});

test('shutdown grace period is bounded at 25 seconds by default', () => {
  assert.equal(MCP_HTTP_SHUTDOWN_GRACE_MS, 25_000);
});

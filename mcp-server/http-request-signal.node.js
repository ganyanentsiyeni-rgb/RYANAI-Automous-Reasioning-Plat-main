import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHttpRequestAbortSignal } from './http-request-signal.js';

function fakeRequest({ aborted = false } = {}) {
  const request = new EventEmitter();
  request.aborted = aborted;
  return request;
}

function fakeResponse({ writableEnded = false, destroyed = false } = {}) {
  const response = new EventEmitter();
  response.writableEnded = writableEnded;
  response.destroyed = destroyed;
  return response;
}

test('aborts the MCP request when the inbound HTTP request is aborted', () => {
  const request = fakeRequest();
  const response = fakeResponse();
  const lifetime = createHttpRequestAbortSignal(request, response);
  request.emit('aborted');
  assert.equal(lifetime.signal.aborted, true);
  assert.equal(lifetime.signal.reason.name, 'AbortError');
  lifetime.dispose();
  assert.equal(request.listenerCount('aborted'), 0);
  assert.equal(response.listenerCount('close'), 0);
});

test('aborts the MCP request when the response socket closes before completion', () => {
  const request = fakeRequest();
  const response = fakeResponse();
  const lifetime = createHttpRequestAbortSignal(request, response);
  response.emit('close');
  assert.equal(lifetime.signal.aborted, true);
  assert.equal(lifetime.signal.reason.name, 'AbortError');
  lifetime.dispose();
});

test('does not abort a request after a normal completed response closes', () => {
  const request = fakeRequest();
  const response = fakeResponse({ writableEnded: true });
  const lifetime = createHttpRequestAbortSignal(request, response);
  response.emit('close');
  assert.equal(lifetime.signal.aborted, false);
  lifetime.dispose();
});

test('immediately aborts when the request was already aborted before wiring', () => {
  const request = fakeRequest({ aborted: true });
  const response = fakeResponse();
  const lifetime = createHttpRequestAbortSignal(request, response);
  assert.equal(lifetime.signal.aborted, true);
  lifetime.dispose();
});

test('immediately aborts when the response was already destroyed before completion', () => {
  const request = fakeRequest();
  const response = fakeResponse({ destroyed: true });
  const lifetime = createHttpRequestAbortSignal(request, response);
  assert.equal(lifetime.signal.aborted, true);
  lifetime.dispose();
});

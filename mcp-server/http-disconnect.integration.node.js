import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { createHttpRequestAbortSignal } from './http-request-signal.js';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('real HTTP client disconnect aborts in-flight downstream work', async (t) => {
  const started = deferred();
  const downstreamAborted = deferred();
  const server = createServer(async (request, response) => {
    const lifetime = createHttpRequestAbortSignal(request, response);
    try {
      started.resolve();
      await new Promise((resolve, reject) => {
        if (lifetime.signal.aborted) return reject(lifetime.signal.reason);
        const onAbort = () => reject(lifetime.signal.reason);
        lifetime.signal.addEventListener('abort', onAbort, { once: true });
      });
      response.writeHead(200).end('unexpected completion');
    } catch (error) {
      if (error?.name === 'AbortError') downstreamAborted.resolve();
    } finally {
      lifetime.dispose();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const client = httpRequest({
    host: '127.0.0.1',
    port: server.address().port,
    method: 'POST',
    path: '/',
  });
  client.on('error', () => {});
  client.end('start');
  await started.promise;
  client.destroy();

  await Promise.race([
    downstreamAborted.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('downstream operation was not aborted')), 1500)),
  ]);
  assert.equal(server.listening, true);
});

test('a real HTTP response finishing normally does not abort its request signal', async (t) => {
  const closed = deferred();
  const server = createServer((request, response) => {
    const lifetime = createHttpRequestAbortSignal(request, response);
    response.end('ok');
    response.once('close', () => {
      closed.resolve(lifetime.signal.aborted);
      lifetime.dispose();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await new Promise((resolve, reject) => {
    const client = httpRequest({
      host: '127.0.0.1',
      port: server.address().port,
      method: 'POST',
      path: '/',
    }, (incoming) => {
      let body = '';
      incoming.setEncoding('utf8');
      incoming.on('data', (chunk) => { body += chunk; });
      incoming.on('end', () => resolve(body));
    });
    client.on('error', reject);
    client.end('complete');
  });

  assert.equal(response, 'ok');
  assert.equal(await closed.promise, false);
});

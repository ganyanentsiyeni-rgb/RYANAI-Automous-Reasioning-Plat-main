import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { createHttpRequestAbortSignal } from './http-request-signal.js';

function withTimeout(promise, message, timeoutMs = 5000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test('MCP SDK tool handler receives cancellation after its HTTP client disconnects', async (t) => {
  const handlerStarted = deferred();
  const downstreamAborted = deferred();
  const clientDisconnect = new AbortController();
  const tools = [{
    name: 'wait_for_disconnect',
    description: 'Wait until the HTTP caller disconnects.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }];

  const httpServer = createHttpServer(async (request, response) => {
    const requestAbort = createHttpRequestAbortSignal(request, response);
    const mcpServer = new Server(
      { name: 'ryanai-cancellation-integration-test', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
    mcpServer.setRequestHandler(CallToolRequestSchema, async (_message, extra) => {
      const signal = extra?.signal
        ? AbortSignal.any([extra.signal, requestAbort.signal])
        : requestAbort.signal;
      handlerStarted.resolve();
      await new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        const onAbort = () => {
          signal.removeEventListener('abort', onAbort);
          downstreamAborted.resolve();
          reject(signal.reason);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      });
      return { content: [{ type: 'text', text: 'unexpected completion' }] };
    });

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(request, response);
    } catch (error) {
      if (!requestAbort.signal.aborted) throw error;
    } finally {
      requestAbort.dispose();
      await mcpServer.close().catch(() => {});
    }
  });

  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  t.after(async () => {
    httpServer.closeAllConnections();
    await new Promise((resolve) => httpServer.close(resolve));
  });

  const endpoint = new URL(`http://127.0.0.1:${httpServer.address().port}/mcp`);
  const clientTransport = new StreamableHTTPClientTransport(endpoint, {
    fetch: (url, init = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      const signal = body?.method === 'tools/call'
        ? (init.signal ? AbortSignal.any([init.signal, clientDisconnect.signal]) : clientDisconnect.signal)
        : init.signal;
      return fetch(url, { ...init, signal });
    },
  });
  const client = new Client({ name: 'ryanai-cancellation-test-client', version: '1.0.0' });
  t.after(() => client.close().catch(() => {}));

  await client.connect(clientTransport);
  const listed = await client.listTools();
  assert.ok(listed.tools.some((tool) => tool.name === 'wait_for_disconnect'));

  // Attach a rejection handler immediately: disconnecting the HTTP transport can
  // reject the SDK call before the downstream cancellation assertion completes.
  const callOutcome = client.callTool({ name: 'wait_for_disconnect', arguments: {} })
    .then((result) => ({ result }), (error) => ({ error }));
  await withTimeout(handlerStarted.promise, 'MCP tool handler did not start.');
  clientDisconnect.abort(new Error('test client disconnected'));

  await withTimeout(downstreamAborted.promise, 'Downstream operation was not aborted.');
  const outcome = await withTimeout(callOutcome, 'MCP call did not settle after disconnect.');
  assert.ok(outcome.error, 'MCP call should reject after the client disconnects.');
});

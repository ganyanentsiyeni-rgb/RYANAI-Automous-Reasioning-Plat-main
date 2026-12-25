import assert from 'node:assert/strict';
import test from 'node:test';
import { runOpenFrogNanoEvaluation } from './openFrogNanoEvalAdapter.mjs';

const env = {
  RYANAI_OPENFROGNANO_EVAL_ENABLED: 'true',
  RYANAI_OPENFROGNANO_MODEL: 'openfrognano-4b-q4km',
  RYANAI_OPENFROGNANO_MODEL_ALLOWLIST: 'openfrognano-4b-q4km',
  RYANAI_OPENFROGNANO_ENDPOINT: 'http://127.0.0.1:11434/v1',
};

test('fails closed unless evaluation is explicitly enabled', async () => {
  await assert.rejects(
    runOpenFrogNanoEvaluation({ prompt: 'inspect a harmless fixture', env: { ...env, RYANAI_OPENFROGNANO_EVAL_ENABLED: 'false' } }),
    /disabled/,
  );
});

test('rejects remote endpoints and unallowlisted model identities', async () => {
  await assert.rejects(runOpenFrogNanoEvaluation({ prompt: 'x', env: { ...env, RYANAI_OPENFROGNANO_ENDPOINT: 'https://example.com/v1' } }), /local Ollama/);
  await assert.rejects(runOpenFrogNanoEvaluation({ prompt: 'x', env: { ...env, RYANAI_OPENFROGNANO_MODEL: 'other-model' } }), /allowlist/);
});

test('sends a bounded text-only request and returns no execution authority', async () => {
  let request;
  const result = await runOpenFrogNanoEvaluation({ prompt: 'Review this synthetic patch.', env }, {
    fetch: async (url, init) => {
      request = { url, init, body: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({
        model: 'openfrognano-4b-q4km',
        choices: [{ message: { content: 'The patch needs a null check.' } }],
        usage: { prompt_tokens: 10, completion_tokens: 8 },
      }) };
    },
  });
  assert.equal(request.url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(request.body.model, env.RYANAI_OPENFROGNANO_MODEL);
  assert.equal(request.body.stream, false);
  assert.equal(request.body.chat_template_kwargs.enable_thinking, false);
  assert.equal(request.init.headers.authorization, undefined);
  assert.equal(result.response, 'The patch needs a null check.');
  assert.equal(result.toolExecution, false);
  assert.equal(result.workspaceMutation, false);
  assert.equal(result.authorization, false);
});

test('rejects a response that identifies a different model', async () => {
  await assert.rejects(runOpenFrogNanoEvaluation({ prompt: 'x', env }, {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({
      model: 'different-model', choices: [{ message: { content: 'answer' } }],
    }) }),
  }), /different model identity/);
});

test('does not silently fall back when the local endpoint is unavailable', async () => {
  await assert.rejects(runOpenFrogNanoEvaluation({ prompt: 'x', env }, {
    fetch: async () => { throw new Error('connection refused'); },
  }), /no provider fallback/);
});

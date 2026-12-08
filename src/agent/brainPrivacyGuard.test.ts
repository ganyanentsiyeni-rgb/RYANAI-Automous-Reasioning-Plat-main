import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { guardBrainModel } from './brainPrivacyGuard.js';

describe('RyanAI direct brain privacy boundary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sanitizes SystemMessage and HumanMessage before invoke and stream', async () => {
    const model = {
      invoke: vi.fn(async (input: unknown) => input),
      stream: vi.fn(async (input: unknown) => input),
    };
    const guarded = guardBrainModel(model);
    const messages = [
      new SystemMessage('Follow policy.'),
      new HumanMessage('Contact person@example.com at +27 82 123 4567; ID 8001015009087'),
    ];

    await guarded.invoke(messages);
    await guarded.stream(messages);

    for (const call of [model.invoke, model.stream]) {
      const sent = call.mock.calls[0][0] as Array<{ content: string }>;
      expect(sent[0].content).toBe('Follow policy.');
      expect(sent[1].content).toContain('[REDACTED_EMAIL]');
      expect(sent[1].content).toContain('[REDACTED_PHONE]');
      expect(sent[1].content).toContain('[REDACTED_ID_NUMBER]');
      expect(sent[1].content).not.toContain('person@example.com');
    }
  });

  it('sanitizes each item in batch and blocks unsupported multimodal input', async () => {
    const model = {
      batch: vi.fn(async (inputs: unknown[]) => inputs),
      invoke: vi.fn(async (input: unknown) => input),
    };
    const guarded = guardBrainModel(model);
    await guarded.batch([
      [new HumanMessage('email person@example.com')],
      [new SystemMessage('api_key=sk-abcdefghijklmnopqrstuvwxyz123456')],
    ]);

    const sent = model.batch.mock.calls[0][0] as Array<Array<{ content: string }>>;
    expect(sent[0][0].content).toContain('[REDACTED_EMAIL]');
    expect(sent[1][0].content).toContain('[REDACTED_SECRET]');

    const multimodal = new HumanMessage({
      content: [{ type: 'text', text: 'email person@example.com' }],
    });
    await expect(guarded.invoke([multimodal])).rejects.toThrow(/non-text or multimodal/);
    expect(model.invoke).not.toHaveBeenCalled();
  });

  it('sanitizes tool arguments and tool-result message content before inference', async () => {
    const model = { invoke: vi.fn(async (input: unknown) => input) };
    const guarded = guardBrainModel(model);
    const messages = [
      new AIMessage({
        content: '',
        additional_kwargs: {
          tool_calls: [{
            id: 'call-123',
            function: { name: 'lookup', arguments: '{"email":"person@example.com"}' },
          }],
        },
      }),
      new ToolMessage({ content: 'Tool result included phone +27 82 123 4567', tool_call_id: 'call-123' }),
    ];

    await guarded.invoke(messages);
    const sent = model.invoke.mock.calls[0][0] as Array<{
      content: string;
      additional_kwargs?: { tool_calls?: Array<{ function: { arguments: string } }> };
    }>;
    expect(sent[0].additional_kwargs?.tool_calls?.[0].function.arguments).not.toContain('person@example.com');
    expect(sent[0].additional_kwargs?.tool_calls?.[0].function.arguments).toContain('[REDACTED_EMAIL]');
    expect(sent[1].content).toContain('[REDACTED_PHONE]');
  });

  it('keeps tool-bound Runnable models behind the same privacy boundary', async () => {
    const boundModel = { invoke: vi.fn(async (input: unknown) => input) };
    const model = { bindTools: vi.fn(() => boundModel) };
    const guarded = guardBrainModel(model);
    const withTools = guarded.bindTools([]);
    await withTools.invoke([new HumanMessage('email person@example.com')]);
    const sent = boundModel.invoke.mock.calls[0][0] as Array<{ content: string }>;
    expect(sent[0].content).toContain('[REDACTED_EMAIL]');
    expect(sent[0].content).not.toContain('person@example.com');
  });

  it('rejects unsupported message objects without invoking the model', async () => {
    const model = { invoke: vi.fn(async (input: unknown) => input) };
    const guarded = guardBrainModel(model);
    await expect(guarded.invoke([{ content: 'email person@example.com' }])).rejects.toThrow(/unsupported message/);
    expect(model.invoke).not.toHaveBeenCalled();
  });
});

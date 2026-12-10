import { sanitizeProviderPrompt } from './providerPayloadPrivacy.js';

interface MessageLike {
  content: unknown;
  getType(): string;
  toDict(): { data: Record<string, unknown> };
  constructor: new (fields: Record<string, unknown>) => unknown;
}

function isMessageLike(value: unknown): value is MessageLike {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<MessageLike>;
  return typeof candidate.getType === 'function'
    && typeof candidate.toDict === 'function'
    && 'content' in candidate;
}

function sanitizeNestedText(value: unknown, depth = 0): unknown {
  if (depth > 12) {
    throw new Error('Brain privacy boundary rejected deeply nested message metadata; dispatch was blocked.');
  }
  if (typeof value === 'string') return value.trim() ? sanitizeProviderPrompt(value) : value;
  if (Array.isArray(value)) return value.map((item) => sanitizeNestedText(item, depth + 1));
  if (value && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Brain privacy boundary rejected unsupported message metadata; dispatch was blocked.');
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeNestedText(item, depth + 1)]),
    );
  }
  return value;
}

function sanitizeMessage(value: unknown): unknown {
  if (!isMessageLike(value)) {
    throw new Error('Brain privacy boundary rejected an unsupported message; dispatch was blocked.');
  }
  const type = value.getType();
  if (!['system', 'human', 'ai', 'tool', 'function'].includes(type)) {
    throw new Error('Brain privacy boundary rejected an unsupported message type; dispatch was blocked.');
  }
  if (typeof value.content !== 'string') {
    throw new Error('Brain privacy boundary rejected non-text or multimodal content; dispatch was blocked.');
  }

  const fields = value.toDict().data;
  return new value.constructor({
    ...fields,
    content: value.content.trim() ? sanitizeProviderPrompt(value.content) : value.content,
    ...(fields.additional_kwargs === undefined ? {} : {
      additional_kwargs: sanitizeNestedText(fields.additional_kwargs),
    }),
    ...(fields.response_metadata === undefined ? {} : {
      response_metadata: sanitizeNestedText(fields.response_metadata),
    }),
    ...(fields.tool_calls === undefined ? {} : {
      tool_calls: sanitizeNestedText(fields.tool_calls),
    }),
    ...(fields.artifact === undefined ? {} : {
      artifact: sanitizeNestedText(fields.artifact),
    }),
    ...(typeof fields.name === 'string' && fields.name.trim() ? {
      name: sanitizeProviderPrompt(fields.name),
    } : {}),
  });
}

/**
 * Wraps the public LangChain model entry points used by RyanAI brains.
 * Text-only messages are cloned with sanitized content; unsupported input
 * shapes fail closed rather than reaching an external model.
 */
export function guardBrainModel<T extends object>(model: T): T {
  return new Proxy(model, {
    get(target, property) {
      const method = Reflect.get(target, property, target);
      if (typeof method !== 'function') return method;

      if (property === 'invoke' || property === 'stream' || property === 'streamEvents') {
        return (input: unknown, ...args: unknown[]) => {
          try {
            if (Array.isArray(input)) {
              if (input.length === 0) {
                throw new Error('Brain privacy boundary rejected an empty message list; dispatch was blocked.');
              }
              return Reflect.apply(method, target, [input.map(sanitizeMessage), ...args]);
            }
            if (typeof input === 'string') {
              return Reflect.apply(method, target, [sanitizeProviderPrompt(input), ...args]);
            }
            throw new Error('Brain privacy boundary rejected an unsupported model input; dispatch was blocked.');
          } catch (error) {
            // Promise-based model entry points expose privacy failures through
            // the same async rejection path as provider failures.
            return Promise.reject(error);
          }
        };
      }

      if (property === 'bindTools') {
        return (...args: unknown[]) => guardBrainModel(Reflect.apply(method, target, args) as object);
      }

      if (property === 'batch') {
        return (inputs: unknown, ...args: unknown[]) => {
          if (!Array.isArray(inputs) || inputs.length === 0) {
            throw new Error('Brain privacy boundary rejected an empty or invalid batch; dispatch was blocked.');
          }
          const safeInputs = inputs.map((input) => {
            if (Array.isArray(input)) {
              if (input.length === 0) {
                throw new Error('Brain privacy boundary rejected an empty message list; dispatch was blocked.');
              }
              return input.map(sanitizeMessage);
            }
            if (typeof input === 'string') return sanitizeProviderPrompt(input);
            throw new Error('Brain privacy boundary rejected an unsupported batch input; dispatch was blocked.');
          });
          return Reflect.apply(method, target, [safeInputs, ...args]);
        };
      }

      return method.bind(target);
    },
  });
}

import 'fastify';
import type { RuntimeStateStore } from '../server/runtimeStateStore.js';

declare module 'fastify' {
  interface FastifyInstance {
    cppEngine?: {
      evaluate: (prompt: string) => unknown;
    };
    runtimeStateStore?: RuntimeStateStore;
    transcend?: {
      evaluate: (payload: Record<string, unknown>) => { allow: boolean; requires_human_approval: boolean; violations: string[] };
    };
  }
}
import { describe, expect, it } from 'vitest';
import { resolveRyanAIRuntimeRole, shouldRunApiBackgroundWorkers } from './runtimeRole.js';

describe('RyanAI runtime role', () => {
  it('defaults to the existing API runtime', () => {
    expect(resolveRyanAIRuntimeRole(undefined)).toBe('api');
    expect(resolveRyanAIRuntimeRole('')).toBe('api');
    expect(shouldRunApiBackgroundWorkers('api')).toBe(true);
  });

  it('selects the dedicated Comms runtime without enabling API background workers', () => {
    expect(resolveRyanAIRuntimeRole('comms')).toBe('comms');
    expect(shouldRunApiBackgroundWorkers('comms')).toBe(false);
  });

  it('fails closed for unsupported service roles', () => {
    expect(() => resolveRyanAIRuntimeRole('worker')).toThrow('RYANAI_SERVICE_ROLE must be either api or comms.');
  });
});

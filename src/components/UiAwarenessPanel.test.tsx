// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import UiAwarenessPanel from './UiAwarenessPanel';
import { publishRyanAiUiContext } from '@/lib/uiAwareness';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('UiAwarenessPanel', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    publishRyanAiUiContext({ id: 'copilot', label: 'Darkside Copilot', path: '/copilot' }, 'web');
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
  it('shows the shared route, platform and live collaboration channel', async () => {
    await act(async () => root.render(<UiAwarenessPanel />));
    expect(container.textContent).toContain('Darkside Copilot');
    expect(container.textContent).toContain('Web');
    expect(container.textContent).toContain('Mapped controls');
    expect(container.textContent).toContain('Live collaboration feed');
  });
});

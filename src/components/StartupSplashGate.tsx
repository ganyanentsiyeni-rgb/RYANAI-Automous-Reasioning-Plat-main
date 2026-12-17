import { useEffect, useState, type ReactNode } from 'react';
import ryanAiLogo from '../../ryanai_logo.jpg';

export const RYANAI_STARTUP_DURATION_MS = 30_000;

export function StartupSplashGate({ children }: { children: ReactNode }) {
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setComplete(true),
      RYANAI_STARTUP_DURATION_MS,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  if (complete) return <>{children}</>;

  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="RyanAI is starting"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 28,
        background: '#0D0E15',
        color: '#F8FAFC',
        textAlign: 'center',
      }}
    >
      <img
        src={ryanAiLogo}
        alt="RyanAI Reasoning Platform"
        style={{
          width: 280,
          height: 160,
          objectFit: 'contain',
          background: '#FFFFFF',
          borderRadius: 10,
          marginBottom: 18,
        }}
      />
      <span
        aria-hidden="true"
        style={{
          width: 30,
          height: 30,
          border: '3px solid rgba(0,242,254,.22)',
          borderTopColor: '#00F2FE',
          borderRadius: '50%',
          animation: 'ryanai-startup-spin 1s linear infinite',
        }}
      />
      <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
        Restoring your secure workspace…
      </p>
      <p style={{ margin: 0, color: '#64748b', fontSize: 11 }}>
        Your workspace will open even if the API is offline.
      </p>
      <style>{`@keyframes ryanai-startup-spin { to { transform: rotate(360deg); } }`}</style>
    </main>
  );
}

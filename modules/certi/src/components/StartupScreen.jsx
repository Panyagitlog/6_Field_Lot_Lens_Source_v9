import React, { useState, useEffect, useRef, useCallback } from 'react';
import { FileSearch } from 'lucide-react';

const StartupScreen = ({ onComplete }) => {
  const [phase, setPhase] = useState('enter'); // enter -> visible -> exit -> done
  const [progress, setProgress] = useState(0);
  const completedRef = useRef(false);
  const timersRef = useRef([]);
  const rafRef = useRef(null);

  // Sync CSS Variables to ensure instant paint
  const isReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const finish = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    if (onComplete) onComplete();
  }, [onComplete]);

  useEffect(() => {
    // Reduced splash duration for immediate feedback
    const duration = isReducedMotion ? 800 : 1800;

    // Progress animation
    let start = null;
    const tick = (ts) => {
      if (!start) start = ts;
      const elapsed = ts - start;
      const pct = Math.min(100, (elapsed / duration) * 100);
      setProgress(pct);
      if (pct < 100) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    // Immediate visibility transition
    const t1 = setTimeout(() => setPhase('visible'), 10);
    
    // Begin exit before progress fully completes to minimize wait time
    const t2 = setTimeout(() => setPhase('exit'), duration - 200);
    
    // Complete and unmount
    const t3 = setTimeout(() => {
      setPhase('done');
      finish();
    }, duration + 300);

    timersRef.current = [t1, t2, t3];

    return clearTimers;
  }, [finish, isReducedMotion, clearTimers]);

  if (phase === 'done') return null;

  return (
    <div
      className={`startup-overlay phase-${phase} ${isReducedMotion ? 'reduced-motion' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="CertiScan Desktop is starting"
    >
      <style>{`
        .startup-overlay {
          position: fixed;
          inset: 0;
          z-index: 9999;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          /* Matched to main app's soft blue-gray workspace background */
          background:
            radial-gradient(1200px 800px at 50% 30%, rgba(219, 234, 254, 0.6), transparent 60%),
            radial-gradient(900px 600px at 80% 80%, rgba(191, 219, 254, 0.4), transparent 65%),
            linear-gradient(160deg, #F8FAFC 0%, #EFF6FF 45%, #F1F5F9 100%);
          color: #0F172A;
          font-family: 'Inter', 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
          pointer-events: auto;
          /* Start at 0 opacity but NO scale/transform to prevent initial flash delay */
          opacity: 0;
          transition: opacity 400ms cubic-bezier(0.22, 1, 0.36, 1), visibility 400ms;
          visibility: hidden;
          will-change: opacity;
        }
        .startup-overlay.phase-visible {
          opacity: 1;
          visibility: visible;
        }
        .startup-overlay.phase-exit {
          opacity: 0;
          visibility: hidden;
          transition: opacity 300ms cubic-bezier(0.4, 0, 0.2, 1), visibility 300ms;
        }

        /* Ambient light layer */
        .ambient {
          position: absolute;
          inset: 0;
          pointer-events: none;
          background:
            radial-gradient(600px 400px at 20% 20%, rgba(59, 130, 246, 0.08), transparent 70%),
            radial-gradient(500px 350px at 80% 25%, rgba(37, 99, 235, 0.06), transparent 70%),
            radial-gradient(700px 500px at 50% 100%, rgba(59, 130, 246, 0.05), transparent 75%);
          filter: blur(4px);
          animation: ambientPulse 6s ease-in-out infinite alternate;
        }
        @keyframes ambientPulse {
          0% { opacity: 0.7; }
          100% { opacity: 1; }
        }

        /* Center content stack */
        .stack {
          position: relative;
          z-index: 2;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 0;
          padding: 24px;
          text-align: center;
          max-width: 92vw;
        }

        /* Emblem - Matched to logo styling */
        .emblem-wrap {
          position: relative;
          width: 120px;
          height: 120px;
          display: grid;
          place-items: center;
          margin-bottom: 28px;
          opacity: 0;
          transform: scale(0.9);
          /* Shortened animation delay for immediate visual feedback */
          animation: emblemIn 400ms cubic-bezier(0.22, 1, 0.36, 1) 50ms forwards;
        }
        @keyframes emblemIn {
          to { opacity: 1; transform: scale(1); }
        }
        .emblem-glow {
          position: absolute;
          inset: -20px;
          border-radius: 50%;
          background: radial-gradient(circle, rgba(59, 130, 246, 0.25), transparent 65%);
          filter: blur(16px);
          animation: glowPulse 3.4s ease-in-out infinite alternate;
        }
        @keyframes glowPulse {
          0% { opacity: 0.5; transform: scale(0.96); }
          100% { opacity: 1; transform: scale(1.04); }
        }
        .emblem-core {
          position: relative;
          width: 96px;
          height: 96px;
          border-radius: 24px;
          background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
          box-shadow: 
            0 12px 30px -8px rgba(37, 99, 235, 0.4),
            inset 0 2px 4px rgba(255, 255, 255, 0.2);
          display: grid;
          place-items: center;
          overflow: hidden;
        }
        .emblem-core svg {
          color: #FFFFFF;
          filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.15));
        }
        .scan-line {
          position: absolute;
          left: 10%;
          right: 10%;
          height: 2px;
          top: 15%;
          border-radius: 2px;
          background: linear-gradient(90deg, transparent, #FFFFFF 20%, #EFF6FF 50%, #FFFFFF 80%, transparent);
          box-shadow: 0 0 12px 2px rgba(255, 255, 255, 0.8);
          animation: scanSweep 2s cubic-bezier(0.45, 0, 0.55, 1) infinite;
          opacity: 0.9;
        }
        @keyframes scanSweep {
          0% { top: 15%; opacity: 0; }
          15% { opacity: 1; }
          85% { opacity: 1; }
          100% { top: 85%; opacity: 0; }
        }

        /* Typography */
        .reveal {
          opacity: 0;
          transform: translateY(8px);
          animation: revealUp 400ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes revealUp {
          to { opacity: 1; transform: translateY(0); }
        }
        .company {
          font-size: clamp(16px, 1.8vw, 20px);
          font-weight: 700;
          letter-spacing: 0.2em;
          color: #64748B;
          text-transform: uppercase;
          animation-delay: 150ms;
          margin-bottom: 8px;
        }
        .product {
          font-size: clamp(28px, 4vw, 44px);
          font-weight: 800;
          letter-spacing: 0.05em;
          color: #0F172A;
          animation-delay: 250ms;
          margin-bottom: 12px;
          line-height: 1.1;
        }
        .tagline {
          font-size: clamp(12px, 1.4vw, 14px);
          font-weight: 500;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: #3B82F6;
          animation-delay: 350ms;
          margin-bottom: 40px;
          display: inline-flex;
          align-items: center;
          gap: 12px;
        }
        .tagline::before,
        .tagline::after {
          content: '';
          width: 32px;
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(59, 130, 246, 0.4), transparent);
        }

        /* Loading bar */
        .loader-wrap {
          width: min(380px, 70vw);
          animation-delay: 450ms;
        }
        .loader-meta {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 11px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          color: #94A3B8;
          margin-bottom: 8px;
          font-weight: 600;
        }
        .loader-bar {
          position: relative;
          height: 4px;
          border-radius: 999px;
          background: #E2E8F0;
          overflow: hidden;
        }
        .loader-fill {
          position: absolute;
          inset: 0 auto 0 0;
          width: 0%;
          border-radius: inherit;
          background: linear-gradient(90deg, #3B82F6 0%, #2563EB 100%);
          transition: width 100ms linear;
        }

        /* Footer */
        .footnote {
          position: absolute;
          bottom: 24px;
          left: 0;
          right: 0;
          text-align: center;
          font-size: 11px;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          color: #94A3B8;
          animation-delay: 550ms;
        }

        /* Reduced motion */
        .reduced-motion .ambient,
        .reduced-motion .emblem-glow,
        .reduced-motion .scan-line {
          animation: none !important;
        }
        .reduced-motion .reveal,
        .reduced-motion .emblem-wrap {
          animation-duration: 100ms !important;
          animation-delay: 0ms !important;
        }
      `}</style>

      <div className="ambient" aria-hidden="true" />

      <div className="stack">
        <div className="emblem-wrap" aria-hidden="true">
          <div className="emblem-glow" />
          <div className="emblem-core">
            <FileSearch size={48} strokeWidth={2} />
            <div className="scan-line" />
          </div>
        </div>

        <div className="company reveal">DMCFS PVT. LTD.</div>
        <div className="product reveal">CertiScan Desktop</div>
        <div className="tagline reveal">Smart Document Processing</div>

        <div className="loader-wrap reveal">
          <div className="loader-meta">
            <span>Initializing Workspace</span>
            <span>{Math.round(progress)}%</span>
          </div>
          <div className="loader-bar">
            <div
              className="loader-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </div>

      <div className="footnote reveal">© DMCFS PVT. LTD. · Enterprise Edition</div>
    </div>
  );
};

export default StartupScreen;
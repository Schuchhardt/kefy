'use client';

// ─── Demo animada del hero ───────────────────────────────────────────────────
//
// Una sola escena: Kefy lee la marca, arma la publicación y la programa. Antes
// eran tres pasos con pestañas (crear, responder y «detectar compradores», con
// puntaje y pipeline de leads): demasiado para el primer vistazo, y lo de los
// leads no es lo que decide a quien llega. Lo que se mantiene de la auditoría 3.3:
// - Solo anima visible y con la pestaña activa; se pausa con un botón.
// - Con movimiento reducido no anima: muestra la escena completa.
// - Nada baja de 12px; en móvil es una sola columna (el post).

import { useEffect, useRef, useState } from 'react';
import type { KefyCopy } from '@/types/locales';

/** Cuánto dura una vuelta completa antes de volver a empezar. */
const LOOP_MS = 9000;
/** Cuándo se completa cada fase (leer marca, imagen, texto, armar, programar). */
const PHASES_MS = [900, 2100, 3300, 4400, 5600];

interface HeroDemoProps {
  copy: KefyCopy['demo'];
}

function Avatar({ src, size, ring = false }: { src: string; size: number; ring?: boolean }) {
  return (
    <span className={`demo-avatar${ring ? ' demo-avatar--ring' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <span className="demo-avatar-inner">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" className="demo-avatar-img" />
      </span>
    </span>
  );
}

export default function HeroDemo({ copy }: HeroDemoProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  // 0 esqueleto · 1 marca · 2 imagen · 3 texto · 4 post armado · 5 programado
  const [phase, setPhase] = useState(0);
  const [loop, setLoop] = useState(0);

  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [paused, setPaused] = useState(false);
  const playing = inView && pageVisible && !paused && !reducedMotion;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState === 'visible');
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof window.matchMedia !== 'function') return () => document.removeEventListener('visibilitychange', onVisibility);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => setReducedMotion(mq.matches);
    onMotion();
    mq.addEventListener?.('change', onMotion);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      mq.removeEventListener?.('change', onMotion);
    };
  }, []);

  // Sin reproducción la escena se muestra completa y quieta; al reanudar
  // vuelve a empezar.
  useEffect(() => {
    if (!playing) {
      setPhase(5);
      return;
    }
    setPhase(0);
    const timers = PHASES_MS.map((ms, i) => window.setTimeout(() => setPhase(i + 1), ms));
    timers.push(window.setTimeout(() => setLoop((n) => n + 1), LOOP_MS));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [playing, loop]);

  const postReady = phase >= 4;

  return (
    <div ref={rootRef} className="demo demo--simple reveal is-in" role="region" aria-label={copy.ariaLabel}>
      <div className="demo-bar">
        <div className="demo-dots" aria-hidden="true"><span /><span /><span /></div>
        <div className="demo-url" aria-hidden="true">kefy.app / <span>dashboard</span></div>
        {!reducedMotion && (
          <button
            type="button"
            className="demo-pause"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
            aria-label={paused ? copy.play : copy.pause}
          >
            {paused ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8V4z" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
            )}
          </button>
        )}
      </div>

      <div className="demo-grid">
        {/* ── Progreso ── */}
        <div className="demo-col1">
          <div className="demo-progress">
            <div className="demo-kicker">{copy.progressLabel}</div>
            {copy.creationStepsLong.map((label, i) => {
              const done = phase >= i + 1;
              const active = phase === i;
              return (
                <div key={label} className={`demo-progress-row${done ? ' is-done' : active ? ' is-active' : ''}`}>
                  <span className="demo-progress-num" aria-hidden="true">{done ? '✓' : i + 1}</span>
                  <span>{label}</span>
                </div>
              );
            })}
          </div>
          <div className="demo-brand-foot">
            <Avatar src={copy.brandLogoSrc} size={26} />
            <div style={{ minWidth: 0 }}>
              <div className="demo-brand-foot-name">{copy.contextProduct}</div>
              <div className="demo-brand-foot-handle">{copy.brandHandle}</div>
            </div>
          </div>
        </div>

        {/* ── La publicación ── */}
        <div className="demo-col2">
          <div className="demo-ig">
            <div className="demo-ig-head">
              {postReady ? <Avatar src={copy.brandLogoSrc} size={30} ring /> : <span className="demo-skel" style={{ width: 30, height: 30, borderRadius: '50%' }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                {postReady ? (
                  <>
                    <div className="demo-ig-handle">{copy.brandHandle}</div>
                    <div className="demo-ig-meta">{copy.instagramNow}</div>
                  </>
                ) : (
                  <>
                    <span className="demo-skel" style={{ width: '65%', height: 9 }} />
                    <span className="demo-skel" style={{ width: '45%', height: 8, marginTop: 5 }} />
                  </>
                )}
              </div>
            </div>

            <div className="demo-ig-media">
              {postReady ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={copy.brandProductSrc} alt={copy.productAlt} />
              ) : (
                <div className="demo-ig-media-loading">
                  <span className="demo-ig-media-text">
                    {phase <= 1 ? copy.imageGenerating : copy.imageReady}
                  </span>
                </div>
              )}
            </div>

            {!postReady && phase >= 2 && (
              <div className="demo-ig-caption-skel" aria-hidden="true">
                <span className="demo-skel" style={{ width: '92%', height: 8 }} />
                <span className="demo-skel" style={{ width: '75%', height: 8 }} />
                <span className="demo-skel" style={{ width: '52%', height: 8 }} />
              </div>
            )}

            {postReady && (
              <>
                <div className="demo-ig-likes">{copy.likesLabel}</div>
                <p className="demo-ig-caption"><strong>{copy.brandHandle}</strong> {copy.commentPostCaption}</p>
              </>
            )}
          </div>

          <div className={`demo-status${phase >= 5 ? ' is-done' : ''}`}>
            {phase < 4 ? copy.statusGenerating
              : phase === 4 ? copy.statusAssembling
              : `${copy.postPublished} · ${copy.postScheduledFor}`}
          </div>
        </div>
      </div>
    </div>
  );
}

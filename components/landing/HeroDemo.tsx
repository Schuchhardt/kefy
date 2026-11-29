'use client';

// ─── Demo animada del hero ───────────────────────────────────────────────────
//
// Los tres pasos reales de empezar con Kefy, con una marca de ejemplo:
// 1. Conecta tus redes: Instagram, TikTok y Facebook se conectan una a una.
// 2. Crea contenido: aparecen dos posts y un reel, y se aprueban.
// 3. Activa el piloto automático: la semana se llena sola (el autopilot genera
//    y publica según su frecuencia: diaria, semanal, quincenal o mensual).
// Las automatizaciones de respuesta van en su propia sección, más abajo.
//
// Lo que se mantiene de la auditoría 3.3:
// - Solo anima visible y con la pestaña activa; se pausa con un botón.
// - Con movimiento reducido no anima: muestra cada paso completo (los pasos se
//   pueden elegir igual).
// - Nada baja de 12px; en móvil todo cabe en una columna.

import { useEffect, useRef, useState } from 'react';
import ChannelIcon from '@/components/ui/ChannelIcon';
import Icon from '@/components/ui/icons';
import type { KefyCopy } from '@/types/locales';

/** Cada cuánto avanza la animación dentro de un paso. */
const TICK_MS = 600;
/** Cuántos ticks dura cada paso antes de pasar al siguiente. */
const STEP_TICKS = [9, 10, 11] as const;

const NETWORKS = ['instagram', 'tiktok', 'facebook'] as const;

const MEDIA = {
  post1: '/landing/demo/post-1.webp',
  post2: '/landing/demo/post-2.webp',
  reel: '/landing/demo/reel.mp4',
  reelPoster: '/landing/demo/reel-poster.webp',
};

/** La semana del piloto automático: qué sale cada día (null = nada). */
const WEEK: ({ src: string; format: 'post' | 'reel' | 'story' } | null)[] = [
  { src: MEDIA.post1, format: 'post' },
  null,
  { src: MEDIA.reelPoster, format: 'reel' },
  null,
  { src: MEDIA.post2, format: 'post' },
  { src: MEDIA.reelPoster, format: 'story' },
  null,
];

interface HeroDemoProps {
  copy: KefyCopy['demo'];
}

export default function HeroDemo({ copy }: HeroDemoProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Paso y avance dentro del paso, juntos: así un tick nunca adelanta dos pasos.
  const [{ step, tick }, setPos] = useState({ step: 0, tick: 0 });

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

  // Avanza tick a tick; al final de un paso pasa al siguiente (y vuelve al
  // primero). Sin reproducción el paso se muestra completo.
  useEffect(() => {
    if (!playing) {
      setPos((p) => ({ ...p, tick: STEP_TICKS[p.step] }));
      return;
    }
    setPos((p) => (p.tick >= STEP_TICKS[p.step] ? { ...p, tick: 0 } : p));
    const id = window.setInterval(() => {
      setPos((p) => (p.tick + 1 < STEP_TICKS[p.step]
        ? { ...p, tick: p.tick + 1 }
        : { step: (p.step + 1) % STEP_TICKS.length, tick: 0 }));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  // El reel solo corre mientras la demo está en marcha.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing, step, tick]);

  function goTo(i: number) {
    setPos({ step: i, tick: playing ? 0 : STEP_TICKS[i] });
  }

  return (
    <div ref={rootRef} className="demo demo--steps reveal is-in" role="region" aria-label={copy.ariaLabel}>
      <div className="demo-bar">
        <div className="demo-dots" aria-hidden="true"><span /><span /><span /></div>
        <div className="demo-url" aria-hidden="true">kefy.app / <span>{copy.brandName.toLowerCase()}</span></div>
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

      {/* ── Los tres pasos ── */}
      <ol className="demo-stepper">
        {copy.steps.map((label, i) => {
          const state = i < step ? ' is-done' : i === step ? ' is-active' : '';
          const progress = i === step ? Math.min(1, tick / (STEP_TICKS[i] - 1)) : i < step ? 1 : 0;
          return (
            <li key={label} className={`demo-stepper-item${state}`}>
              <button type="button" className="demo-stepper-btn" onClick={() => goTo(i)} aria-current={i === step ? 'step' : undefined}>
                <span className="demo-stepper-num" aria-hidden="true">{i < step ? <Icon name="check" size={12} strokeWidth={3} /> : i + 1}</span>
                <span className="demo-stepper-label">{label}</span>
              </button>
              <span className="demo-stepper-bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${progress})` }} />
              </span>
            </li>
          );
        })}
      </ol>

      <div className="demo-stage" key={step}>
        <p className="demo-stage-hint">{copy.stepHints[step]}</p>

        {step === 0 && (
          <ul className="demo-nets">
            {NETWORKS.map((net, i) => {
              const connecting = tick >= 1 + 2 * i;
              const connected = tick >= 2 + 2 * i;
              return (
                <li key={net} className={`demo-net${connected ? ' is-connected' : ''}`}>
                  <span className={`demo-net-ic demo-net-ic--${net}`} aria-hidden="true"><ChannelIcon name={net} size={20} /></span>
                  <span className="demo-net-text">
                    <span className="demo-net-name">{copy.networks[i]}</span>
                    <span className="demo-net-handle">{copy.brandHandle}</span>
                  </span>
                  <span className="demo-net-state">
                    {connected ? (
                      <><Icon name="check" size={14} strokeWidth={2.6} /> {copy.connected}</>
                    ) : connecting ? (
                      <><span className="demo-spinner" aria-hidden="true" /> {copy.connecting}</>
                    ) : (
                      copy.connect
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {step === 1 && (
          <div className="demo-pieces">
            {([
              { key: 'reel', format: copy.formatReel, icon: 'video' as const },
              { key: 'post1', format: copy.formatPost, icon: 'post' as const },
              { key: 'post2', format: copy.formatPost, icon: 'post' as const },
            ]).map((p, i) => {
              const ready = tick >= 1 + i;
              const approved = tick >= 4 + i;
              return (
                <figure key={p.key} className={`demo-piece demo-piece--${p.key}`}>
                  {ready ? (
                    p.key === 'reel' ? (
                      reducedMotion ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={MEDIA.reelPoster} alt={copy.reelAlt} />
                      ) : (
                        <video
                          ref={videoRef}
                          src={MEDIA.reel}
                          poster={MEDIA.reelPoster}
                          muted
                          loop
                          playsInline
                          preload="metadata"
                          aria-label={copy.reelAlt}
                        />
                      )
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.key === 'post1' ? MEDIA.post1 : MEDIA.post2} alt={copy.postAlts[p.key === 'post1' ? 0 : 1]} />
                    )
                  ) : (
                    <span className="demo-piece-loading"><span>{copy.creating}</span></span>
                  )}
                  <figcaption className="demo-piece-tag">
                    <Icon name={p.icon} size={12} /> {p.format}
                  </figcaption>
                  {approved && (
                    <span className="demo-piece-ok">
                      <Icon name="check" size={12} strokeWidth={3} /> {copy.approved}
                    </span>
                  )}
                </figure>
              );
            })}
          </div>
        )}

        {step === 2 && (
          <div className="demo-auto">
            <div className="demo-auto-head">
              <span className={`demo-auto-toggle${tick >= 1 ? ' is-on' : ''}`}>
                <span className="demo-switch" aria-hidden="true"><span /></span>
                {copy.autopilot}
              </span>
              <span className="demo-seg" aria-hidden="true">
                <span className={tick >= 2 ? 'is-active' : ''}>{copy.weekly}</span>
                <span>{copy.monthly}</span>
              </span>
            </div>
            <ul className="demo-week">
              {WEEK.map((slot, i) => {
                const filledIndex = WEEK.slice(0, i + 1).filter(Boolean).length - 1;
                const shown = slot && tick >= 3 + filledIndex;
                return (
                  <li key={i} className="demo-day">
                    <span className="demo-day-name">{copy.days[i]}</span>
                    <span className={`demo-day-slot${shown ? ' is-filled' : ''}`}>
                      {shown && slot && (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={slot.src} alt="" />
                          <span className="demo-day-format">
                            {slot.format === 'post' ? copy.formatPost : slot.format === 'reel' ? copy.formatReel : copy.formatStory}
                          </span>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className={`demo-status${tick >= 7 ? ' is-done' : ''}`}>
              {tick >= 7 ? copy.autopilotOn : copy.autopilotFilling}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import Image from 'next/image';
import Icon, { type IconName } from '@/components/ui/icons';
import type { KefyCopy } from '@/types/locales';

interface Props {
  copy: KefyCopy['how'];
  lang: string;
}

const ICONS = new Set<string>(['brand', 'content', 'inbox', 'sparkles', 'calendar', 'bolt']);

/** Captura de cada paso, en el idioma de la página (public/landing/product). */
const SHOTS = ['brand', 'content', 'inbox'] as const;

// Tres pasos, cada uno con una captura del producto (una marca de ejemplo:
// «Café Brote»). Las capturas salen del dashboard real con datos de ejemplo y
// se guardan a 1600×1000 en webp; si cambia la interfaz, hay que rehacerlas.
export default function HowSection({ copy, lang }: Props) {
  const l = lang === 'en' ? 'en' : 'es';
  return (
    <section className="section" id="how" aria-labelledby="how-title">
      <div className="container">
        <div className="section-head reveal">
          <span className="label">{copy.tag}</span>
          <h2 id="how-title" className="h2">{copy.h2}</h2>
        </div>

        <ol className="how-rows">
          {copy.steps.map((step, i) => (
            <li key={step.n} className="how-row reveal">
              <div className="how-row-text">
                <div className="how-row-top">
                  <span className="step-ic" aria-hidden="true">
                    {ICONS.has(step.ic) ? <Icon name={step.ic as IconName} size={20} /> : step.ic}
                  </span>
                  <span className="how-row-n" aria-hidden="true">{step.n}</span>
                </div>
                <h3>{step.t}</h3>
                <p>{step.d}</p>
              </div>
              {SHOTS[i] && (
                <figure className="how-shot">
                  <div className="how-shot-bar" aria-hidden="true"><span /><span /><span /></div>
                  <div className="how-shot-img">
                    <Image
                      src={`/landing/product/${SHOTS[i]}-${l}.webp`}
                      alt={copy.shotAlts[i] ?? ''}
                      fill
                      sizes="(max-width: 900px) 100vw, 680px"
                    />
                  </div>
                </figure>
              )}
            </li>
          ))}
        </ol>
        <p className="how-shot-note">{copy.shotNote}</p>

        <p className="how-closer reveal">
          {copy.closer[0]}{' '}
          <span className="how-closer-pill">{copy.closer[1]}</span>{' '}
          {copy.closer[2]}
        </p>
      </div>
    </section>
  );
}

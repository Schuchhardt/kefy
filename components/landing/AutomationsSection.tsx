import Icon, { type IconName } from '@/components/ui/icons';
import type { KefyCopy } from '@/types/locales';

interface Props {
  copy: KefyCopy['automations'];
}

const ICONS: IconName[] = ['calendar', 'carousel', 'comment', 'send'];

// Las automatizaciones, aparte de la demo del hero (que solo cuenta los tres
// pasos para empezar). Solo lo que existe hoy: reglas del piloto automático
// (lib/services/autopilot.ts: diaria, semanal, quincenal o mensual; formato fijo
// o mezcla por día; story derivada) y respuestas automáticas a comentarios y
// DMs (lib/engagement-rules.ts: WORKING_TRIGGERS, con texto fijo o IA).
export default function AutomationsSection({ copy }: Props) {
  return (
    <section className="section" id="automations" aria-labelledby="automations-title">
      <div className="container">
        <div className="section-head reveal">
          <span className="label">{copy.tag}</span>
          <h2 id="automations-title" className="h2">{copy.h2}</h2>
          <p className="intro">{copy.sub}</p>
        </div>

        <ul className="automations-grid">
          {copy.items.map((item, i) => (
            <li key={item.t} className="automations-item reveal">
              <span className="step-ic" aria-hidden="true"><Icon name={ICONS[i] ?? 'bolt'} size={20} /></span>
              <h3>{item.t}</h3>
              <p>{item.d}</p>
            </li>
          ))}
        </ul>
        <p className="automations-note">{copy.note}</p>
      </div>
    </section>
  );
}

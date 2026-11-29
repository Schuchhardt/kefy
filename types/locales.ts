// Landing-page copy, blog, dashboard navigation and common app strings
// — types only; data lives in `locales/es/**` and `locales/en/**`.

export interface NavLink {
  id:    string;
  label: string;
  path?: string;
}

export interface FooterItem {
  label: string;
  href:  string;
}


export interface HeroStat   { big: string; lbl: string; }
export interface DemoOutput { channel: string; meta: string; body: string; }
export interface DemoMessage { platform: string; from: string; text: string; type: string; pts: number; }
export interface DemoDMMessage { sender: 'user' | 'brand'; text: string; }
export interface StatCard { v: number; pre?: string; suf?: string; d: string; warm?: boolean; }
export interface Step { n: string; ic: string; t: string; d: string; }
export interface MultOutput { k: string; sub: string; }
export interface KillerPoint { k: string; d: string; }
export interface DashStat { lbl: string; v: string; d: string; }
export interface DashPost { ic: string; text: string; eng: string; winner: boolean; boost: string; }
export interface FeatureItem { ic: string; t: string; d: string; }
export interface FeatureLayer { name: string; badge: string; badgeColor?: string; items: string[]; }
export interface WhoSegment { ic: string; t: string; d: string; }
export interface PlanFeature { dim?: boolean; t: string; }
/**
 * Un plan tal como lo anuncia la landing. Solo hay precio mensual: Stripe no
 * tiene precios anuales (la landing anunciaba «Anual — 20% OFF»).
 * `contact`: el botón lleva a hablar con ventas en vez de al registro.
 */
export interface Plan {
  name:          string;
  price:         string;
  per:           string;
  tagline:       string;
  features:      (string | PlanFeature)[];
  cta:           string;
  featured?:     boolean;
  badge?:        string;
  contact?:      boolean;
}
export interface CreditItem { ic: string; label: string; }
export interface CmpRow { feature: string; values: string[]; }
export interface FaqItem { q: string; a: string; }
/**
 * Dato verificable sobre el producto. Sustituye a los testimonios: mientras no
 * haya clientes reales con permiso para citarlos, la sección muestra hechos
 * comprobables en el propio producto en vez de opiniones atribuidas a personas.
 */
export interface ProofPoint { k: string; lbl: string; d: string; }
export interface EngageScoreItem { type: string; pts: string; }
export interface EngageStagePill { key: string; label: string; emoji: string; }

/** Llamada a la acción única de la landing: el mismo texto y la misma nota en
 *  nav, hero, precios y final (antes había cinco verbos para la misma acción). */
export interface LandingCta { label: string; note: string; }

/** Lo que incluyen todos los planes (no cambia entre ellos). */
export interface PlanIncluded { title: string; items: string[]; }

export interface KefyCopy {
  nav: {
    ariaLabel: string;
    links: NavLink[];
    menuOpen: string; menuClose: string;
    languageLabel: string;
    languages: { es: string; en: string };
    /** Botón del nav que lleva a la pantalla de acceso (login o registro). */
    signIn: string;
  };
  cta: LandingCta;
  hero: {
    tag: string; h1: string[]; h1em: string; sub: string;
    /**
     * Descripción completa, en el HTML pero no a la vista (`sr-only`): la leen
     * los lectores de pantalla, Google y los motores de respuesta. Tiene que
     * decir lo mismo que la página, sin palabras clave sueltas (docs/seo-aeo.md).
     */
    seo: string;
    emailPlaceholder: string; emailLabel: string;
  };
  demo: {
    ariaLabel: string;
    pause: string; play: string;
    /** Los tres pasos: conectar redes, crear contenido, piloto automático. */
    steps: [string, string, string];
    stepHints: [string, string, string];
    brandName: string;
    brandHandle: string;
    /** Instagram, TikTok y Facebook, en ese orden. */
    networks: [string, string, string];
    connect: string; connecting: string; connected: string;
    formatPost: string; formatReel: string; formatStory: string;
    creating: string; approved: string;
    postAlts: [string, string];
    reelAlt: string;
    autopilot: string; weekly: string; monthly: string;
    /** Lunes a domingo. */
    days: [string, string, string, string, string, string, string];
    autopilotFilling: string; autopilotOn: string;
  };
  how: {
    tag: string; h2: string; steps: Step[]; closer: string[];
    /** Texto alternativo de la captura de cada paso (public/landing/product). */
    shotAlts: string[];
    /** Aviso bajo las capturas: la marca es de ejemplo. */
    shotNote: string;
  };
  /** Sección de automatizaciones de la home: solo lo que existe hoy. */
  automations: { tag: string; h2: string; sub: string; items: { t: string; d: string }[]; note: string };
  channels: { h3: string[]; sub: string; items: string[]; };
  testi: { tag: string; h2: string; sub: string; proof: ProofPoint[]; };
  pricing: {
    tag: string; h2: string; sub: string;
    trialBadge: string; trialSub: string;
    plans: Plan[];
    included: PlanIncluded;
    closer: string;
    creditTitle: string; creditItems: CreditItem[]; creditNote: string;
    cmpFeature: string; cmpRows: CmpRow[]; cmpScrollHint: string;
    faqTitle: string; faq: FaqItem[];
    enterpriseTitle: string; enterpriseSub: string; enterpriseCta: string;
    compareAll: string;
  };
  final: { tag: string; h2: string; sub: string; };
  footer: { tagline: string; cols: { h: string; items: FooterItem[] }[]; origin: string; copy: string; socialLabel: string; };

  // ── Secciones que ya no se montan en la página ────────────────────────────
  // Sus componentes (Mult, Strategy, Features, AutoEngage, Killer, Who,
  // Comparison, BilingualBand) siguen en el repo hasta que se borren; la copy
  // se conserva solo para que compilen. No se renderiza en ninguna ruta.
  // Ver docs/auditoria-ux.md, «Pendiente».
  mult: { tag: string; h2: string[]; sub: string; bullets: { ic: string; t: string }[]; inLbl: string; inV: string; outLbl: string; outputs: MultOutput[]; };
  killer: { tag: string; h2: string[]; sub: string; points: KillerPoint[]; dash: { title: string; range: string; stats: DashStat[]; posts: DashPost[] }; };
  engage: {
    tag: string; h2: string; sub: string;
    bullets: { ic: string; t: string }[];
    scoringTitle: string; scoringItems: EngageScoreItem[];
    pipelineTitle: string; stages: EngageStagePill[];
  };
  strategy: {
    tag: string; h2: string; sub: string;
    objectives: { slug: string; ic: string; t: string; d: string }[];
    industriesTitle: string;
    industries: { ic: string; t: string }[];
    layersTitle: string;
    layers: { num: string; t: string; items: string[] }[];
    cta: string;
  };
  features: { tag: string; h2: string; items: FeatureItem[]; layers?: FeatureLayer[]; };
  who: { tag: string; h2: string[]; segments: WhoSegment[]; };
  cmp: { tag: string; h2: string; cols: string[]; rows: (string | string[])[]; partial: string; simpleMode?: boolean; withoutTitle?: string; withoutItems?: string[]; withTitle?: string; withItems?: string[]; };
  lang: { h2: string[]; em: string; sub: string; more: string; };
}

// ─── Landings por rubro (locales/*/niches.ts, lib/niches.ts) ──────────────────

/** Un punto con título y una línea de detalle. */
export interface NicheItem { t: string; d: string; }

/** Copy de la página de un rubro. Ver docs/landings-por-rubro.md. */
/** Una cifra con su etiqueta y su explicación (sección de ahorro de un rubro). */
export interface NicheStat { k: string; lbl: string; d: string }

export interface NicheCopy {
  /** Nombre del rubro: tarjeta de la home, migas y pie. */
  name: string;
  /** Una línea para la tarjeta del rubro en la home. */
  card: string;
  meta: { title: string; description: string };
  hero: { tag: string; h1: string; em: string; sub: string };
  /** Textos alternativos de las imágenes del rubro (lib/niches.ts, `nicheImage`). */
  image: { alt: string; ideasAlt: string };
  /**
   * Preguntas como las haría alguien a un buscador o a un asistente de IA. Se
   * muestran primero en la FAQ y sus respuestas se arman con `does` e `ideas`
   * (sin promesas nuevas). Ver docs/seo-aeo.md.
   */
  aeo: { what: string; post: string };
  /** Lo que pasa hoy en negocios del rubro (sale de los correos SDR). */
  pains: { h2: string; items: NicheItem[] };
  /** Qué hace Kefy por ellos. */
  does: { h2: string; items: NicheItem[] };
  /**
   * Cuánto se ahorran en tiempo y dinero: tres cifras con su explicación. Solo
   * números que salen de supuestos dichos en la página (`labels.savingsNote`)
   * o del producto (precios de lib/plans.ts); nada de «ahorra un 70 %».
   */
  savings: { h2: string; items: NicheStat[] };
  /**
   * Un ejemplo de post, reel y story del rubro para la sección de piloto
   * automático: lo que sale solo cada semana una vez configurado.
   */
  auto: { post: string; reel: string; story: string };
  /** Ejemplos concretos de publicaciones para el rubro. */
  ideas: { h2: string; sub: string; items: string[] };
  /** Preguntas propias del rubro; las comunes de la oferta se añaden después. */
  faq: FaqItem[];
  final: { h2: string; sub: string };
  /** Primer mensaje de WhatsApp: dice de qué rubro viene la persona. */
  whatsapp: string;
}

/** Tarjeta de una de las dos formas de trabajar con Kefy. */
export interface OfferCopy {
  label: string;
  title: string;
  /** «Desde», en pequeño antes del precio, si el precio es el del plan más barato. */
  from?: string;
  /** Precio con el número que da lib/plans.ts (`USD 200 / mes`). */
  price: (usd: string) => string;
  features: string[];
  cta: string;
  note: string;
  /** Texto alternativo de la imagen de la tarjeta. */
  imageAlt: string;
}

export interface CommonCopy {
  notFound: { msg: string; cta: string };
  metadata: {
    title:       string;
    description: string;
    keywords:    string[];
    ogLocale:    string;
  };
}

export interface BlogCopy {
  title:      string;
  sub:        string;
  readMore:   string;
  empty:      string;
  back:       string;
  backToList: string;
  by:         string;
}

export type DashboardPage =
  | 'home'
  | 'brand'
  | 'analytics'
  | 'strategy'
  | 'calendar'
  | 'settings'
  | 'autopilot'
  | 'ads'
  | 'content'
  | 'engage'
  | 'inbox';

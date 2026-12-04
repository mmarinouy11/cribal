// All landing copy, typed and in one place (Spanish, Uruguayan voseo). No copy is
// inlined in JSX. Data-source wording depends on LANDING_OCDS_LIVE (default false):
// until the OCDS feed is live we never say "tiempo real" nor "histórico desde 2002".

export const CONSENT_TEXT =
  'Acepto que Cribal me contacte por email. Podés darte de baja cuando quieras.'

export function ocdsLive(): boolean {
  return process.env.LANDING_OCDS_LIVE === 'true'
}

export interface NavItem {
  label: string
  href: string
}

export const NAV: NavItem[] = [
  { label: 'Para estudios y consultores', href: '/socios' },
  { label: 'Para empresas', href: '/empresas' },
  { label: 'Precios', href: '/precios' },
  { label: 'Nichos', href: '/boletin-de-nichos' },
]

/** Header CTA (short). */
export const CTA_PRIMARY = { label: 'Probá gratis', href: '/register?plan=socio' }
export const CTA_LOGIN = { label: 'Iniciar sesión', href: '/login' }

export const HERO = {
  title: 'Las licitaciones de todos tus clientes, en un solo tablero.',
  // Kept for reference / A-B, intentionally not rendered:
  altTitles: [
    'Vendé más al Estado por tus clientes, sin revisar ARCE a mano.',
    'Si gestionás licitaciones para otros, Cribal trabaja para vos.',
  ],
  subtitle:
    'Cribal lee cada publicación de ARCE, la cruza con el perfil de cada cliente y te avisa qué conviene, qué vence y dónde hay demanda que nadie cubrió. Probá 30 días gratis con hasta 5 clientes, sin tarjeta.',
  primary: { label: 'Probá 30 días gratis con hasta 5 clientes', href: '/register?plan=socio' },
  secondary: { label: 'Soy empresa: probá 14 días', href: '/register?plan=empresa' },
} as const

export interface Fact {
  value: string
  label: string
  sourceName: string
  sourceUrl: string
  asOf: string
}

export const PROBLEM = {
  intro: 'Revisar ARCE a mano para cada cliente no escala.',
  facts: [
    {
      value: '584.970',
      label: 'llamados publicados en ARCE',
      sourceName:
        'Open Contracting Data Registry — Uruguay: Agencia Reguladora de Compras Estatales (ARCE) (Historical)',
      sourceUrl: 'https://data.open-contracting.org/en/publication/42',
      asOf: 'datos hasta diciembre de 2024',
    },
    {
      value: '1.652.763',
      label: 'adjudicaciones registradas: precios de referencia que casi nadie mira',
      sourceName:
        'Open Contracting Data Registry — Uruguay: Agencia Reguladora de Compras Estatales (ARCE) (Historical)',
      sourceUrl: 'https://data.open-contracting.org/en/publication/42',
      asOf: 'datos hasta diciembre de 2024',
    },
    {
      value: '42.366',
      label: 'proveedores activos en RUPE compitiendo por esos llamados',
      sourceName: 'ARCE, Memoria anual 2021',
      sourceUrl:
        'https://www.gub.uy/agencia-reguladora-compras-estatales/sites/agencia-reguladora-compras-estatales/files/2022-03/Memoria%20anual%202021.pdf',
      asOf: '2021',
    },
  ] satisfies Fact[],
} as const

export const SOCIO_STEPS: { title: string }[] = [
  { title: 'Cargás a tus clientes: la IA arma cada perfil.' },
  { title: 'Cribal revisa ARCE y clasifica cada llamado para cada cliente.' },
  { title: 'Recibís alertas y un informe mensual con tu marca.' },
]

export interface Differentiator {
  title: string
  body: string
}

export const DIFFERENTIATORS: Differentiator[] = [
  {
    title: 'Nichos',
    body: 'Licitaciones desiertas y ofertas rechazadas: demanda que nadie cubrió.',
  },
  { title: 'Tablero de varias empresas', body: 'Todos tus clientes en una sola pantalla.' },
  {
    title: 'Precios de referencia',
    body: 'A cuánto se adjudicó antes, por artículo y unidad.',
  },
  { title: 'Chat con el pliego', body: 'Preguntale al pliego en vez de leerlo entero.' },
  { title: 'Propuestas exportables', body: 'Generás la propuesta y la bajás en Word.' },
]

export const EMPRESA_BLOCK = {
  pain: 'Te perdés llamados, leés pliegos largos y cotizás sin saber a cuánto se adjudicó antes.',
  promise: 'Solo lo relevante, nichos que otros no ven y precios de referencia.',
  cta: { label: 'Probá 14 días gratis, sin tarjeta', href: '/register?plan=empresa' },
  priceLine: 'Plan Empresa: USD 29 + IVA/mes.',
} as const

export const NEWSLETTER = {
  heading: 'Boletín de Nichos',
  subheading:
    'Licitaciones de tu rubro que quedaron desiertas o con ofertas rechazadas. Demanda del Estado que nadie cubrió, en tu correo.',
  emailLabel: 'Tu email',
  emailPlaceholder: 'vos@tuempresa.com',
  rubroLabel: 'Tu rubro',
  rubroPlaceholder: 'Elegí tu rubro',
  submit: 'Quiero el boletín',
  success: 'Listo, te suscribiste. Revisá tu correo.',
  sampleLabel: 'Ejemplo de boletín',
  sampleItems: [
    'Servicio de limpieza en Salto: quedó desierto dos veces este año.',
    'Equipos de refrigeración para un hospital: todas las ofertas fueron rechazadas.',
    'Mantenimiento de vehículos en Canelones: un solo oferente, sin adjudicar.',
  ],
} as const

export function trustLines(): { source: string; privacy: string } {
  const privacy = 'Tus datos se usan solo para tu cuenta.'
  if (ocdsLive()) {
    return {
      source: 'Datos abiertos oficiales de ARCE (formato OCDS), con histórico desde 2002.',
      privacy,
    }
  }
  return {
    source:
      'Fuente oficial: ARCE (comprasestatales.gub.uy), revisada todos los días hábiles.',
    privacy,
  }
}

export interface FaqItem {
  q: string
  a: string
}

function dataSourceAnswer(): string {
  return ocdsLive()
    ? 'De los datos abiertos de ARCE en formato OCDS.'
    : 'De las publicaciones oficiales de ARCE (comprasestatales.gub.uy).'
}

export function homeFaq(): FaqItem[] {
  return [
    {
      q: '¿Puedo gestionar las empresas de mis clientes?',
      a: 'Sí: el plan Socio incluye 5 clientes y cada uno extra cuesta USD 15/mes. Probalo 30 días gratis.',
    },
    {
      q: '¿Mi cliente ve lo que hago?',
      a: 'Solo si lo invitás, como lector, y ve únicamente su empresa.',
    },
    { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
    {
      q: '¿Qué pasa cuando ARCE cambie de sistema?',
      a: 'Cribal se adapta y vos seguís usando el mismo tablero.',
    },
    { q: '¿Los precios incluyen IVA?', a: 'No, se suma el 22%.' },
    { q: '¿Necesito tarjeta para probar?', a: 'No.' },
  ]
}

export function ivaFaq(): FaqItem[] {
  return [
    { q: '¿Los precios incluyen IVA?', a: 'No, se suma el 22%.' },
    { q: '¿Necesito tarjeta para probar?', a: 'No.' },
    { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
  ]
}

export const FINAL_CTA = {
  heading: 'Probá Cribal 30 días con tus clientes.',
  primary: HERO.primary,
  secondary: HERO.secondary,
} as const

export const CAMARA = {
  heading: '¿Sos una cámara o gremial?',
  body: 'Ofrecé Cribal a tus socios, con informe sectorial. Hablemos.',
  interestPlan: 'camara',
} as const

export const CONTACT_FORM = {
  nameLabel: 'Nombre',
  organizationLabel: 'Organización',
  emailLabel: 'Email',
  messageLabel: 'Mensaje',
  submit: 'Enviar',
  success: 'Recibimos tu mensaje. Te respondemos a la brevedad.',
} as const

// ---------------------------------------------------------------------------
// Page-specific hero copy (reuse the same section components).
// ---------------------------------------------------------------------------

export const SOCIOS_PAGE = {
  title: 'Todas las licitaciones de todos tus clientes, en un tablero.',
  pain: 'Revisás ARCE a mano para cada cliente, se te pasan llamados y no tenés cómo mostrar tu trabajo.',
  promise:
    'Todas las licitaciones de todos tus clientes en un tablero, con informe mensual con tu marca.',
} as const

export const EMPRESAS_PAGE = {
  title: 'Vendé más al Estado sin revisar ARCE a mano.',
  pain: EMPRESA_BLOCK.pain,
  promise: EMPRESA_BLOCK.promise,
} as const

export function socioFaq(): FaqItem[] {
  return [
    {
      q: '¿Puedo gestionar las empresas de mis clientes?',
      a: 'Sí: el plan Socio incluye 5 clientes y cada uno extra cuesta USD 15/mes. Probalo 30 días gratis.',
    },
    {
      q: '¿Mi cliente ve lo que hago?',
      a: 'Solo si lo invitás, como lector, y ve únicamente su empresa.',
    },
    {
      q: '¿El informe lleva mi marca?',
      a: 'Sí: el informe mensual sale con tu logo y tus colores.',
    },
    { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
    { q: '¿Los precios incluyen IVA?', a: 'No, se suma el 22%.' },
  ]
}

// ---------------------------------------------------------------------------
// Page metadata (title / description / Open Graph / Twitter).
// ---------------------------------------------------------------------------

const TRIAL_LINE = 'Probá 30 días gratis con hasta 5 clientes.'

export const SEO = {
  home: {
    title: 'Cribal — Licitaciones del Estado para estudios, consultores y empresas',
    description: `Gestioná las licitaciones de ARCE de todos tus clientes en un tablero. Alertas, nichos y precios de referencia. ${TRIAL_LINE}`,
    twitterDescription: `Gestioná las licitaciones de ARCE de todos tus clientes en un tablero. ${TRIAL_LINE}`,
  },
  socios: {
    title: 'Cribal para estudios y consultores — licitaciones de todos tus clientes',
    description: `Gestioná las licitaciones de ARCE de todos tus clientes en un tablero, con alertas y un informe mensual con tu marca. ${TRIAL_LINE}`,
    ogTitle: 'Cribal para estudios y consultores',
    ogDescription: `Todas las licitaciones de todos tus clientes en un tablero, con informe mensual con tu marca. ${TRIAL_LINE}`,
  },
  precios: {
    title: 'Precios de Cribal — planes para socios y empresas',
    description:
      'Socio USD 99/mes con 30 días de prueba, Socio Red desde USD 349/mes y Empresa USD 29/mes con 14 días de prueba. Anual con 2 meses gratis. Precios sin IVA.',
    ogTitle: 'Precios de Cribal',
    ogDescription: 'Planes para estudios, consultores y empresas. Anual con 2 meses gratis.',
  },
} as const

// ---------------------------------------------------------------------------
// Registration (/register?plan=…).
// ---------------------------------------------------------------------------

export const REGISTER_COPY = {
  socioPlanLine: 'Plan elegido: Socio · 30 días gratis, hasta 5 clientes',
  studioNameLabel: 'Nombre de tu estudio o consultora',
  studioNameRequired: 'El nombre de tu estudio o consultora es obligatorio',
  firstClientHint: 'La empresa que cargás a continuación es tu primer cliente.',
} as const

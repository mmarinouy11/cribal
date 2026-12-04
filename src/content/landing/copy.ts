// All landing copy, typed and in one place (Spanish, Uruguayan voseo). No copy is
// inlined in JSX. Data-source wording depends on LANDING_OCDS_LIVE (default false):
// until the OCDS feed is live we never say "tiempo real" nor "histórico desde 2002".

/** Consent checkbox label for lead forms, with links to the legal pages. */
export const CONSENT_TEXT = {
  lead: 'Acepto que Cribal me contacte por email, según la',
  privacy: { label: 'Política de privacidad', href: '/privacidad' },
  and: 'y los',
  terms: { label: 'Términos y condiciones', href: '/terminos' },
  tail: '. Podés darte de baja cuando quieras.',
} as const

/** The consent label as plain text (e.g. for tests and logs). */
export function consentPlainText(): string {
  const c = CONSENT_TEXT
  return `${c.lead} ${c.privacy.label} ${c.and} ${c.terms.label}${c.tail}`
}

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

/** The two audience CTAs, used with the same visual weight (hero, final CTA). */
export const AUDIENCE_CTAS = {
  empresa: { label: 'Para mi empresa: probá 14 días', href: '/register?plan=empresa' },
  socio: { label: 'Para mis clientes: probá 30 días', href: '/register?plan=socio' },
} as const

/** The socio trial CTA used on /socios. */
export const SOCIO_TRIAL_CTA = {
  label: 'Probá 30 días gratis con hasta 5 clientes',
  href: '/register?plan=socio',
} as const

export const HERO = {
  title: 'Ganá más licitaciones del Estado. Para tu empresa o para todos tus clientes.',
  // Kept for reference / A-B, intentionally not rendered:
  altTitles: [
    'Las licitaciones del Estado que te convienen, sin revisar ARCE a mano.',
    'Las licitaciones de todos tus clientes, en un solo tablero.',
  ],
  subtitle:
    'Cribal lee cada publicación de ARCE, la cruza con tu perfil y te avisa qué conviene, qué vence y dónde hay demanda que nadie cubrió.',
  /** Variant for studios / consultants (?para=estudios). */
  socio: {
    title: 'Las licitaciones de todos tus clientes, en un solo tablero.',
    subtitle:
      'Cribal lee cada publicación de ARCE, la cruza con el perfil de cada cliente y te avisa qué conviene, qué vence y dónde hay demanda que nadie cubrió. Probá 30 días gratis con hasta 5 clientes, sin tarjeta.',
  },
} as const

/** Fictional dashboard of the hero illustration (no real organisms). */
export const HERO_ILLUSTRATION = {
  selector: 'Todas mis empresas',
  clientsChip: '3 clientes',
  clients: ['Cliente A', 'Cliente B', 'Cliente C'],
  rows: [
    { item: 'Equipos informáticos', tag: 'Cierra en 2 días', tone: 'urgent' },
    { item: 'Servicio de limpieza', tag: 'Nicho desierto', tone: 'niche' },
    { item: 'Mobiliario de oficina', tag: 'Relevante', tone: 'relevant' },
    { item: 'Mantenimiento edilicio', tag: 'Cierra en 6 días', tone: 'later' },
  ],
} as const

export interface Fact {
  value: string
  label: string
  sourceName: string
  /** Public source. A fact without one is never shown (see visibleFacts). */
  sourceUrl: string | null
  asOf: string
}

export const PROBLEM = {
  intro: 'Revisar ARCE a mano para cada cliente no escala.',
  facts: [
    {
      value: '≈1.500',
      label: 'compras publicadas por semana en ARCE',
      sourceName: 'Cálculo de Cribal sobre datos OCDS de ARCE',
      // TODO: publish the calculation and set its exact URL here; until then
      // this fact stays hidden (visibleFacts drops facts without a URL).
      sourceUrl: null,
      asOf: 'enero de 2025 a noviembre de 2026',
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
      value: '46.452',
      label: 'proveedores activos en RUPE',
      sourceName: 'ARCE',
      sourceUrl:
        'https://www.gub.uy/agencia-reguladora-compras-estatales/sites/agencia-reguladora-compras-estatales/files/documentos/publicaciones/Curso%20Validadores_2023.pdf',
      asOf: '2023',
    },
  ] satisfies Fact[] as Fact[],
} as const

/** Facts that can be shown: only those with a public source URL. */
export function visibleFacts(facts: readonly Fact[] = PROBLEM.facts): (Fact & { sourceUrl: string })[] {
  return facts.filter((f): f is Fact & { sourceUrl: string } => typeof f.sourceUrl === 'string' && f.sourceUrl.length > 0)
}

/** Socio steps, used on /socios (the home page uses HOW_IT_WORKS). */
export const SOCIO_STEPS_PAGE: { title: string }[] = [
  { title: 'Cargás a tus clientes: la IA arma cada perfil.' },
  { title: 'Cribal revisa ARCE y clasifica cada llamado para cada cliente.' },
  { title: 'Recibís alertas y un informe mensual con tu marca.' },
]

export interface Differentiator {
  title: string
  body: string
  /** 'shared': every customer; 'socio': studios/consultants only. */
  audience: 'shared' | 'socio'
}

export const DIFFERENTIATORS: Differentiator[] = [
  {
    title: 'Nichos',
    body: 'Licitaciones desiertas y ofertas rechazadas: demanda que nadie cubrió.',
    audience: 'shared',
  },
  {
    title: 'Tablero de varias empresas',
    body: 'Todos tus clientes en una sola pantalla.',
    audience: 'socio',
  },
  {
    title: 'Precios de referencia',
    body: 'A cuánto se adjudicó antes, por artículo y unidad.',
    audience: 'shared',
  },
  {
    title: 'Chat con el pliego',
    body: 'Preguntale al pliego en vez de leerlo entero.',
    audience: 'shared',
  },
  {
    title: 'Propuestas exportables',
    body: 'Generás la propuesta y la bajás en Word.',
    audience: 'shared',
  },
  {
    title: 'Informe con tu marca',
    body: 'Cada mes, un informe por cliente con tu logo: oportunidades, ofertas y nichos.',
    audience: 'socio',
  },
]

/** The functions every customer gets (home "Lo que te da Cribal", 2x2). */
export function sharedDifferentiators(): Differentiator[] {
  return DIFFERENTIATORS.filter((d) => d.audience === 'shared')
}

function differentiator(title: string): Differentiator {
  const found = DIFFERENTIATORS.find((d) => d.title === title)
  if (!found) throw new Error(`Unknown differentiator: ${title}`)
  return found
}

/** Home band for studios and consultants, after "Lo que te da Cribal". */
export const SOCIO_BAND = {
  title: 'Para estudios y consultores: lo que nadie más tiene',
  items: [
    differentiator('Tablero de varias empresas'),
    differentiator('Informe con tu marca'),
    {
      title: 'Clientes como lectores',
      body: 'Tu cliente ve solo su empresa, si lo invitás.',
      audience: 'socio',
    },
  ] satisfies Differentiator[],
  cta: { label: 'Probá 30 días gratis', href: '/register?plan=socio' },
  more: { label: 'Ver más para estudios', href: '/socios' },
} as const

/** Generic "Cómo funciona" of the home page (any customer). */
export function howItWorks(): { title: string; steps: string[]; note: string } {
  return {
    title: 'Cómo funciona',
    steps: [
      'Contanos a qué se dedica tu empresa: la IA arma tu perfil.',
      ocdsLive()
        ? 'Cribal revisa ARCE en tiempo real y clasifica cada llamado.'
        : 'Cribal revisa ARCE todos los días hábiles y clasifica cada llamado.',
      'Recibís alertas de lo que conviene y de lo que vence.',
    ],
    note: '¿Gestionás clientes? Se repite por cada uno, en el mismo tablero, con informe mensual con tu marca.',
  }
}


/** /empresas hero copy (the home page uses PERSONA_CARDS instead). */
export const EMPRESA_BLOCK = {
  pain: 'Te perdés llamados, leés pliegos largos y cotizás sin saber a cuánto se adjudicó antes.',
  promise: 'Solo lo relevante, nichos que otros no ven y precios de referencia.',
} as const

export interface PersonaCardCopy {
  title: string
  /** Small highlighted label (socio card only). */
  badge?: string
  pain: string
  promise: string
  cta: { label: string; href: string }
}

/** Home audience cards, right after the hero. Prices come from pricing.ts. */
export const PERSONA_CARDS: { empresa: PersonaCardCopy; socio: PersonaCardCopy } = {
  empresa: {
    title: 'Para tu empresa',
    pain: 'Te perdés llamados y cotizás sin saber a cuánto se adjudicó antes.',
    promise: 'Solo lo relevante, nichos que otros no ven y precios de referencia.',
    cta: { label: 'Probá 14 días gratis', href: '/register?plan=empresa' },
  },
  socio: {
    title: 'Para estudios y consultores',
    badge: 'Solo en Cribal',
    pain: 'Revisás ARCE a mano para cada cliente y no tenés cómo mostrar tu trabajo.',
    promise: 'Todos tus clientes en un tablero, con informe mensual con tu marca.',
    cta: { label: 'Probá 30 días gratis', href: '/register?plan=socio' },
  },
}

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
  sampleLabel: 'Ejemplo ilustrativo',
  sampleItems: [
    'Servicio de limpieza en Salto: quedó desierto dos veces este año.',
    'Equipos de refrigeración para un hospital: todas las ofertas fueron rechazadas.',
    'Mantenimiento de vehículos en Canelones: un solo oferente, sin adjudicar.',
  ],
} as const

export interface TrustLines {
  source: string
  privacy: string
  independence: string
  /** Public contact email (LANDING_CONTACT_EMAIL), or null when unset. */
  contactEmail: string | null
}

export function trustLines(): TrustLines {
  const common = {
    privacy: 'Tus datos se usan solo para tu cuenta.',
    independence: 'Cribal es un servicio independiente, sin vínculo con ARCE.',
    contactEmail: contactEmail(),
  }
  if (ocdsLive()) {
    return {
      source: 'Datos abiertos oficiales de ARCE (formato OCDS), con histórico desde 2002.',
      ...common,
    }
  }
  return {
    source:
      'Fuente oficial: ARCE (comprasestatales.gub.uy), revisada todos los días hábiles.',
    ...common,
  }
}

export const CONTACT_LABEL = 'Contacto'

export interface FaqItem {
  q: string
  a: string
}

function dataSourceAnswer(): string {
  return ocdsLive()
    ? 'De los datos abiertos de ARCE en formato OCDS.'
    : 'De las publicaciones oficiales de ARCE (comprasestatales.gub.uy).'
}

export interface FaqGroup {
  heading: string
  items: FaqItem[]
}

const MANAGE_CLIENTS_FAQ: FaqItem = {
  q: '¿Puedo gestionar las empresas de mis clientes?',
  a: 'Sí: el plan Socio incluye 5 clientes y cada uno extra cuesta USD 15/mes. Probalo 30 días gratis.',
}
const CLIENT_SEES_FAQ: FaqItem = {
  q: '¿Mi cliente ve lo que hago?',
  a: 'Solo si lo invitás, como lector, y ve únicamente su empresa.',
}
const BRANDED_REPORT_FAQ: FaqItem = {
  q: '¿El informe lleva mi marca?',
  a: 'Sí: el informe mensual sale con tu logo y tus colores.',
}
const ARCE_CHANGE_FAQ: FaqItem = {
  q: '¿Qué pasa cuando ARCE cambie de sistema?',
  a: 'Cribal se adapta y vos seguís usando el mismo tablero.',
}
const IVA_FAQ: FaqItem = { q: '¿Los precios incluyen IVA?', a: 'No, se suma el 22%.' }
const CARD_FAQ: FaqItem = { q: '¿Necesito tarjeta para probar?', a: 'No.' }

/** Home FAQ, grouped by audience. */
export function homeFaqGroups(): FaqGroup[] {
  return [
    {
      heading: 'Si sos empresa',
      items: [
        CARD_FAQ,
        ...billingFaq(),
        { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
        IVA_FAQ,
      ],
    },
    {
      heading: 'Si gestionás clientes',
      items: [MANAGE_CLIENTS_FAQ, CLIENT_SEES_FAQ, BRANDED_REPORT_FAQ, ARCE_CHANGE_FAQ],
    },
  ]
}

/** Trial, cancellation and payment answers (home and /precios). */
export function billingFaq(): FaqItem[] {
  return [
    {
      q: '¿Qué pasa al terminar la prueba?',
      a: 'Activás tu suscripción y seguís como estabas: no perdés tu configuración ni tus oportunidades.',
    },
    {
      q: '¿Puedo cancelar cuando quiera?',
      a: 'Sí. En el mensual cancelás cuando quieras y no se renueva. En el anual, usás el año ya pago y no se renueva.',
    },
    { q: '¿Cómo se paga?', a: 'Con tarjeta de crédito. Emitimos e-factura.' },
  ]
}

export function ivaFaq(): FaqItem[] {
  return [
    IVA_FAQ,
    CARD_FAQ,
    ...billingFaq(),
    { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
  ]
}

export const FINAL_CTA = {
  heading: 'Probá Cribal gratis: 14 días para tu empresa, 30 días con tus clientes.',
} as const

export const CAMARA = {
  heading: '¿Sos una cámara o gremial?',
  body: 'Ofrecé Cribal a tus empresas asociadas, con informe sectorial. Hablemos.',
  interestPlan: 'camara',
} as const

export const FOOTER_LINKS: NavItem[] = [
  { label: 'Para estudios', href: '/socios' },
  { label: 'Para empresas', href: '/empresas' },
  { label: 'Precios', href: '/precios' },
  { label: 'Boletín', href: '/boletin-de-nichos' },
  { label: 'Privacidad', href: '/privacidad' },
  { label: 'Términos', href: '/terminos' },
]

/** Footer contact: the public email when set, else the contact form. */
export function footerContact(): NavItem {
  const email = contactEmail()
  return email
    ? { label: email, href: `mailto:${email}` }
    : { label: CONTACT_LABEL, href: '/precios#contacto' }
}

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
    MANAGE_CLIENTS_FAQ,
    CLIENT_SEES_FAQ,
    BRANDED_REPORT_FAQ,
    { q: '¿De dónde salen los datos?', a: dataSourceAnswer() },
    IVA_FAQ,
  ]
}

// ---------------------------------------------------------------------------
// Page metadata (title / description / Open Graph / Twitter).
// ---------------------------------------------------------------------------

const TRIAL_LINE = 'Probá 30 días gratis con hasta 5 clientes.'

export const SEO = {
  home: {
    title: 'Cribal — Licitaciones del Estado para empresas, estudios y consultores',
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

// ---------------------------------------------------------------------------
// Legal pages (/privacidad, /terminos). Company data comes from environment
// variables; when one is missing a neutral phrase is used, never a placeholder.
// TODO: revisión legal (have a lawyer review both texts before relying on them).
// ---------------------------------------------------------------------------

export const LEGAL_UPDATED_ON = '4 de diciembre de 2026'

export interface LegalEntity {
  /** "Nombre (RUT …), con domicilio en …" or a neutral phrase. */
  description: string
  /** Short name to refer to the controller in the text. */
  shortName: string
  contactEmail: string | null
}

function envValue(name: string): string | null {
  const value = process.env[name]?.trim()
  return value ? value : null
}

export function legalEntity(): LegalEntity {
  const name = envValue('LEGAL_ENTITY_NAME')
  const rut = envValue('LEGAL_ENTITY_RUT')
  const address = envValue('LEGAL_ENTITY_ADDRESS')
  const base = name ?? 'el titular del servicio Cribal'
  const details = [rut ? `RUT ${rut}` : null, address ? `con domicilio en ${address}` : null].filter(
    (d): d is string => d !== null
  )
  return {
    description: details.length > 0 ? `${base} (${details.join(', ')})` : base,
    shortName: name ?? 'el titular del servicio',
    contactEmail: contactEmail(),
  }
}

/** Public contact address (LANDING_CONTACT_EMAIL), or null when unset. */
export function contactEmail(): string | null {
  return envValue('LANDING_CONTACT_EMAIL')
}

/** "escribiendo a x@y" or the contact form, for "how to contact us" sentences. */
export function contactChannel(): string {
  const email = contactEmail()
  return email ? `escribiendo a ${email}` : 'a través del formulario de contacto de la página de Precios'
}

export interface LegalSection {
  heading: string
  paragraphs?: string[]
  items?: string[]
}

export interface LegalDocument {
  title: string
  intro: string
  sections: LegalSection[]
}

export function privacyPolicy(): LegalDocument {
  const entity = legalEntity()
  return {
    title: 'Política de privacidad',
    intro: `Esta política explica qué datos personales trata Cribal, para qué y cuáles son tus derechos, de acuerdo con la Ley N.º 18.331 de Protección de Datos Personales y su reglamentación.`,
    sections: [
      {
        heading: 'Responsable',
        paragraphs: [
          `El responsable de la base de datos es ${entity.description}. Podés contactarnos ${contactChannel()}.`,
        ],
      },
      {
        heading: 'Para qué usamos tus datos',
        items: [
          'Crear y administrar tu cuenta y la de tu empresa o estudio.',
          'Prestar el servicio: revisar las publicaciones de ARCE, clasificarlas según el perfil de cada empresa, enviarte alertas e informes y generar análisis y propuestas.',
          'Responder tus consultas y, si lo aceptaste, enviarte el boletín y comunicaciones sobre Cribal.',
          'Facturar el servicio y cumplir obligaciones legales.',
          'Mejorar el servicio con estadísticas de uso agregadas.',
        ],
      },
      {
        heading: 'Qué datos recolectamos',
        items: [
          'Datos de cuenta: nombre, email y contraseña (guardada cifrada, nunca en texto plano).',
          'Datos de la empresa o de tus clientes: nombre, descripción, rubro, capacidades, palabras clave, datos de contacto y, si los cargás, razón social, RUT, logo y textos para propuestas.',
          'Lo que generás en Cribal: estados de las oportunidades, notas, consultas al pliego, propuestas y su historial.',
          'Datos de formularios públicos: email, rubro, nombre, organización y mensaje.',
          'Datos técnicos mínimos para operar y proteger el servicio (por ejemplo, registros de acceso).',
        ],
        paragraphs: [
          'Las licitaciones, pliegos y adjudicaciones que mostramos son información pública publicada por ARCE.',
        ],
      },
      {
        heading: 'Tus derechos',
        paragraphs: [
          'Según la Ley N.º 18.331 tenés derecho de acceso, rectificación, actualización, inclusión y supresión de tus datos personales. También podés retirar en cualquier momento tu consentimiento para recibir comunicaciones (cada email incluye un enlace para darte de baja).',
          `Para ejercerlos, escribinos ${contactChannel()} indicando tu nombre, el derecho que querés ejercer y un medio para responderte; podemos pedirte que acredites tu identidad. Respondemos en los plazos que establece la ley. Si no quedás conforme, podés recurrir a la Unidad Reguladora y de Control de Datos Personales (URCDP).`,
        ],
      },
      {
        heading: 'Cuánto tiempo los conservamos',
        paragraphs: [
          'Conservamos los datos de tu cuenta mientras esté activa. Si la cerrás, los eliminamos o anonimizamos en un plazo razonable, salvo los que debamos conservar por obligaciones legales (por ejemplo, la documentación de facturación). Los datos de formularios públicos se conservan hasta que pidas la baja.',
        ],
      },
      {
        heading: 'Proveedores y transferencias',
        paragraphs: [
          'Para prestar el servicio usamos proveedores que tratan datos por cuenta nuestra (encargados), con acceso limitado a lo necesario:',
        ],
        items: [
          'Alojamiento de la aplicación y de la base de datos: Railway.',
          'Envío de emails: Resend.',
          'Procesamiento con inteligencia artificial (clasificación, análisis, chat con el pliego y propuestas): Anthropic. Le enviamos el texto necesario para cada tarea, no tus credenciales.',
        ],
      },
      {
        heading: 'Transferencias internacionales',
        paragraphs: [
          'Algunos de estos proveedores operan fuera de Uruguay, por lo que tus datos pueden transferirse a otros países. Lo hacemos con las garantías previstas en la normativa uruguaya. No vendemos tus datos ni los cedemos a terceros para su propia publicidad.',
        ],
      },
      {
        heading: 'Seguridad',
        paragraphs: [
          'Usamos conexiones cifradas (HTTPS), contraseñas cifradas, control de acceso por empresa y acceso restringido a los datos dentro de nuestro equipo. Ningún sistema es infalible: si detectamos un incidente que afecte tus datos, te lo vamos a comunicar.',
        ],
      },
      {
        heading: 'Cambios y contacto',
        paragraphs: [
          'Si cambiamos esta política, publicamos la nueva versión en esta página con su fecha de actualización y, si el cambio es relevante, te avisamos por email.',
          `Por cualquier consulta sobre privacidad, contactanos ${contactChannel()}.`,
        ],
      },
    ],
  }
}

export function termsOfService(): LegalDocument {
  const entity = legalEntity()
  return {
    title: 'Términos y condiciones',
    intro: `Estos términos regulan el uso de Cribal, el servicio de seguimiento de compras estatales prestado por ${entity.description}. Al crear una cuenta o usar el servicio los aceptás.`,
    sections: [
      {
        heading: 'El servicio',
        paragraphs: [
          'Cribal revisa las publicaciones de compras estatales de Uruguay, las clasifica según el perfil de cada empresa y ofrece alertas, nichos, precios de referencia, análisis del pliego y generación de propuestas.',
        ],
      },
      {
        heading: 'Prueba gratis',
        items: [
          'Plan Socio: 30 días de prueba, con hasta 5 clientes.',
          'Plan Empresa: 14 días de prueba.',
          'La prueba no requiere tarjeta. Al terminar, si querés seguir, activás tu suscripción; si no, la cuenta deja de procesar llamados.',
        ],
      },
      {
        heading: 'Precios, pago y facturación',
        items: [
          'Los precios están expresados en dólares estadounidenses (USD) y no incluyen IVA, que se suma según la normativa vigente.',
          'El pago se realiza con tarjeta de crédito.',
          'Emitimos factura electrónica (e-factura) por cada cobro.',
          'Podemos cambiar los precios avisándote con anticipación; el cambio se aplica desde la siguiente renovación.',
        ],
      },
      {
        heading: 'Renovación y cancelación',
        items: [
          'Plan mensual: se renueva cada mes y podés cancelarlo cuando quieras; al cancelar no se renueva.',
          'Plan anual: se paga por adelantado; si cancelás, seguís usando el año ya pago y no se renueva.',
          'No hacemos reembolsos proporcionales por períodos ya pagos, salvo que la ley lo exija.',
        ],
      },
      {
        heading: 'Tu cuenta y uso aceptable',
        items: [
          'Sos responsable de la veracidad de los datos que cargás y de mantener la confidencialidad de tu contraseña.',
          'Si gestionás empresas de terceros, declarás contar con su autorización para cargar sus datos.',
          'No podés usar Cribal para fines ilícitos, intentar acceder a datos de otras cuentas, sobrecargar o vulnerar el sistema, ni revender el acceso sin un acuerdo con nosotros.',
          'Podemos suspender una cuenta que incumpla estos términos.',
        ],
      },
      {
        heading: 'Independencia de ARCE',
        paragraphs: [
          'Cribal es un servicio independiente, sin vínculo con la Agencia Reguladora de Compras Estatales (ARCE) ni con ningún organismo del Estado. La información de las compras proviene de publicaciones oficiales; la fuente válida siempre es la publicación original.',
        ],
      },
      {
        heading: 'Limitación de responsabilidad',
        paragraphs: [
          'Hacemos lo posible para que el servicio funcione de forma continua y la información sea correcta, pero no garantizamos que esté libre de errores, demoras u omisiones, ni que detecte todas las oportunidades. Las clasificaciones, análisis y propuestas generados con inteligencia artificial son una ayuda y pueden contener errores.',
          'Antes de presentar una oferta, verificá siempre el pliego y las condiciones en la publicación oficial. Las decisiones comerciales y las ofertas son tu responsabilidad. En la medida permitida por la ley, nuestra responsabilidad total se limita al monto que pagaste por el servicio en los últimos 12 meses.',
        ],
      },
      {
        heading: 'Datos personales',
        paragraphs: [
          'Tratamos los datos personales según nuestra Política de privacidad.',
        ],
      },
      {
        heading: 'Cambios, ley aplicable y contacto',
        paragraphs: [
          'Podemos actualizar estos términos; publicamos la nueva versión en esta página y, si el cambio es relevante, te avisamos por email.',
          'Estos términos se rigen por las leyes de la República Oriental del Uruguay.',
          `Por cualquier consulta, contactanos ${contactChannel()}.`,
        ],
      },
    ],
  }
}

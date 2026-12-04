import fs from 'node:fs'
import path from 'node:path'
import type { ReactNode } from 'react'
import Image from 'next/image'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { TrackedLink } from '@/components/landing/analytics'
import { orderByPersona, type Persona } from '@/content/landing/persona'
import { getPlan, trialPriceLine } from '@/content/landing/pricing'
import {
  AUDIENCE_CTAS,
  HERO,
  HERO_ILLUSTRATION,
  PROBLEM,
  SOCIO_STEPS_PAGE,
  SOCIO_BAND,
  DIFFERENTIATORS,
  howItWorks,
  type Differentiator,
  PERSONA_CARDS,
  type PersonaCardCopy,
  FINAL_CTA,
  CAMARA,
  CONTACT_LABEL,
  FOOTER_LINKS,
  footerContact,
  trustLines,
  visibleFacts,
  type FaqGroup,
  type FaqItem,
} from '@/content/landing/copy'
import { ContactForm } from '@/components/landing/contact-form'

const HERO_IMAGE = '/landing/hero-tablero.png'

function heroImageExists(): boolean {
  try {
    return fs.existsSync(path.join(process.cwd(), 'public', HERO_IMAGE))
  } catch {
    return false
  }
}

/** Standard section wrapper with the shared max width + horizontal gutter. */
export function Section({
  children,
  className,
  labelledBy,
}: {
  children: ReactNode
  className?: string
  labelledBy?: string
}) {
  return (
    <section className={cn('px-4 py-14 sm:py-20', className)} aria-labelledby={labelledBy}>
      <div className="mx-auto max-w-6xl">{children}</div>
    </section>
  )
}

export function SectionHeading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-balance text-2xl font-semibold tracking-[-0.3px] text-[#0c1e3c] sm:text-3xl">
      {children}
    </h2>
  )
}

const ROW_TONE: Record<(typeof HERO_ILLUSTRATION.rows)[number]['tone'], string> = {
  urgent: '#f59e0b',
  niche: '#06b6d4',
  relevant: '#0c1e3c',
  later: '#94a3b8',
}

/**
 * A fictional company tablero (no real organisms or logos) with a visual — not
 * functional — company selector. `selectorOpen` shows its client list (SocioBand).
 */
export function HeroIllustration({ selectorOpen = false }: { selectorOpen?: boolean }) {
  const ill = HERO_ILLUSTRATION
  return (
    <div className="relative rounded-2xl border border-[#1e3a5f] bg-white/95 p-4 shadow-xl" aria-hidden>
      <div className="mb-3 flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-md border border-[#e0f2fe] bg-[#f8fafc] px-2.5 py-1 text-xs font-medium text-[#0c1e3c]">
          {ill.selector}
          <span className="text-[#94a3b8]">▾</span>
        </span>
        <span className="rounded-full bg-[#e0f2fe] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]">
          {ill.clientsChip}
        </span>
      </div>
      {selectorOpen && (
        <div className="absolute left-4 top-12 z-10 w-44 rounded-lg border border-[#e0f2fe] bg-white py-1 shadow-lg">
          {ill.clients.map((c) => (
            <div key={c} className="px-3 py-1.5 text-xs text-[#0c1e3c]">
              {c}
            </div>
          ))}
        </div>
      )}
      <div className="space-y-2">
        {ill.rows.map((r) => (
          <div key={r.item} className="flex items-center justify-between gap-3 rounded-lg border border-[#e0f2fe] px-3 py-2">
            <div className="min-w-0 truncate text-sm font-medium text-[#0c1e3c]">{r.item}</div>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-white"
              style={{ backgroundColor: ROW_TONE[r.tone] }}
            >
              {r.tag}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

const CTA_SIZE = 'w-full justify-center px-5 py-2.5 text-sm sm:w-auto'
/** Solid cyan and solid white (with border): same size, same weight. */
const CTA_SOLID_CYAN = cn(buttonClass('primary', 'md'), 'border border-[#06b6d4]', CTA_SIZE)
const CTA_SOLID_WHITE = cn(
  'inline-flex items-center gap-2 rounded-lg border border-[#e0f2fe] bg-white font-medium text-[#0c1e3c] transition-colors hover:bg-[#f0f9ff]',
  CTA_SIZE
)

/** The two audience CTAs (empresa / socio), ordered by persona, equal weight. */
export function AudienceCtas({
  persona,
  location,
  className,
}: {
  persona: Persona
  location: string
  className?: string
}) {
  const ctas = orderByPersona(persona, {
    empresa: { ...AUDIENCE_CTAS.empresa, event: 'cta_company_click' },
    socio: { ...AUDIENCE_CTAS.socio, event: 'cta_partner_click' },
  })
  return (
    <div className={cn('flex flex-col gap-3 sm:flex-row', className)}>
      {ctas.map((cta, i) => (
        <TrackedLink
          key={cta.href}
          href={cta.href}
          event={cta.event}
          eventProps={{ location, persona }}
          className={i === 0 ? CTA_SOLID_CYAN : CTA_SOLID_WHITE}
        >
          {cta.label}
        </TrackedLink>
      ))}
    </div>
  )
}

export function Hero({ persona = 'neutral' }: { persona?: Persona }) {
  const hasImage = heroImageExists()
  const copy = persona === 'socio' ? HERO.socio : HERO
  return (
    <section className="bg-[#0c1e3c] px-4 py-16 text-white sm:py-24" aria-labelledby="hero-title">
      <div className="mx-auto grid max-w-6xl items-center gap-10 md:grid-cols-2">
        <div>
          <h1 id="hero-title" className="text-balance text-3xl font-semibold tracking-[-0.5px] sm:text-5xl">
            {copy.title}
          </h1>
          <p className="mt-4 text-pretty text-base text-[#cbd5e1] sm:text-lg">{copy.subtitle}</p>
          <AudienceCtas persona={persona} location="hero" className="mt-7" />
        </div>
        <div>
          {hasImage ? (
            <Image
              src={HERO_IMAGE}
              alt="Tablero de Cribal con las licitaciones de varios clientes"
              width={720}
              height={520}
              className="rounded-2xl border border-[#1e3a5f] shadow-xl"
              priority
            />
          ) : (
            <HeroIllustration />
          )}
        </div>
      </div>
    </section>
  )
}

/** Simple page hero for /socios and /empresas: title + pain + promise + CTAs. */
export function PageHero({
  title,
  pain,
  promise,
  primary,
  secondary,
  primaryEvent,
}: {
  title: string
  pain: string
  promise: string
  primary: { label: string; href: string }
  secondary?: { label: string; href: string }
  primaryEvent: 'cta_partner_click' | 'cta_company_click'
}) {
  return (
    <section className="bg-[#0c1e3c] px-4 py-16 text-white sm:py-20" aria-labelledby="page-hero-title">
      <div className="mx-auto max-w-3xl">
        <h1 id="page-hero-title" className="text-balance text-3xl font-semibold tracking-[-0.5px] sm:text-4xl">
          {title}
        </h1>
        <p className="mt-4 text-pretty text-[#cbd5e1]">{pain}</p>
        <p className="mt-2 text-pretty font-medium text-white">{promise}</p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <TrackedLink
            href={primary.href}
            event={primaryEvent}
            eventProps={{ location: 'page_hero' }}
            className={buttonClass('primary', 'md')}
          >
            {primary.label}
          </TrackedLink>
          {secondary && (
            <TrackedLink
              href={secondary.href}
              className="inline-flex items-center justify-center rounded-lg border border-[#334e68] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              {secondary.label}
            </TrackedLink>
          )}
        </div>
      </div>
    </section>
  )
}

export function ProblemFacts() {
  // A fact without a public source URL is never shown.
  const facts = visibleFacts(PROBLEM.facts)
  return (
    <Section labelledBy="problema" className="bg-white">
      <SectionHeading id="problema">{PROBLEM.intro}</SectionHeading>
      <div className={cn('mt-8 grid gap-4', facts.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        {facts.map((fact) => (
          <div key={fact.value + fact.label} className="rounded-2xl border border-[#e0f2fe] bg-[#f8fafc] p-5">
            <div className="text-3xl font-bold text-[#0c1e3c]">{fact.value}</div>
            <p className="mt-1 text-sm text-[#475569]">{fact.label}</p>
            <a
              href={fact.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-block text-xs text-[#0e7490] hover:underline"
            >
              Fuente: {fact.sourceName} · {fact.asOf}
            </a>
          </div>
        ))}
      </div>
    </Section>
  )
}

function StepList({ steps }: { steps: readonly string[] }) {
  return (
    <ol className="mt-8 grid gap-4 sm:grid-cols-3">
      {steps.map((step, i) => (
        <li key={step} className="rounded-2xl border border-[#e0f2fe] bg-white p-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0c1e3c] text-sm font-bold text-white">
            {i + 1}
          </div>
          <p className="mt-3 text-[#0c1e3c]">{step}</p>
        </li>
      ))}
    </ol>
  )
}

/** Socio steps (/socios). */
export function SocioSteps() {
  return (
    <Section labelledBy="como-funciona">
      <SectionHeading id="como-funciona">Cómo funciona para socios</SectionHeading>
      <StepList steps={SOCIO_STEPS_PAGE.map((s) => s.title)} />
    </Section>
  )
}

/** Generic "Cómo funciona" (home), with a note for those who manage clients. */
export function HowItWorks() {
  const copy = howItWorks()
  return (
    <Section labelledBy="como-funciona">
      <SectionHeading id="como-funciona">{copy.title}</SectionHeading>
      <StepList steps={copy.steps} />
      <p className="mt-5 text-sm text-[#475569]">{copy.note}</p>
    </Section>
  )
}

/** "Lo que te da Cribal". The home page passes only the shared functions (2x2). */
export function Differentiators({
  items = DIFFERENTIATORS,
}: {
  items?: readonly Differentiator[]
}) {
  return (
    <Section labelledBy="diferenciales" className="bg-white">
      <SectionHeading id="diferenciales">Lo que te da Cribal</SectionHeading>
      <div
        className={cn(
          'mt-8 grid gap-4 sm:grid-cols-2',
          items.length === 4 ? 'lg:max-w-4xl' : 'lg:grid-cols-3'
        )}
      >
        {items.map((d) => (
          <div key={d.title} className="rounded-2xl border border-[#e0f2fe] bg-[#f8fafc] p-5">
            <h3 className="font-semibold text-[#0c1e3c]">{d.title}</h3>
            <p className="mt-1 text-sm text-[#475569]">{d.body}</p>
          </div>
        ))}
      </div>
    </Section>
  )
}

/** Dark band: what only studios and consultants get. */
export function SocioBand({ persona = 'neutral' }: { persona?: Persona }) {
  return (
    <section className="bg-[#0c1e3c] px-4 py-14 text-white sm:py-20" aria-labelledby="socio-band">
      <div className="mx-auto grid max-w-6xl items-center gap-10 md:grid-cols-2">
        <div>
          <h2 id="socio-band" className="text-balance text-2xl font-semibold tracking-[-0.3px] sm:text-3xl">
            {SOCIO_BAND.title}
          </h2>
          <ul className="mt-6 space-y-4">
            {SOCIO_BAND.items.map((item) => (
              <li key={item.title} className="flex items-start gap-3">
                <i className="ti ti-circle-check mt-0.5 text-lg text-[#06b6d4]" aria-hidden />
                <div>
                  <div className="font-semibold text-white">{item.title}</div>
                  <p className="text-sm text-[#cbd5e1]">{item.body}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-7 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <TrackedLink
              href={SOCIO_BAND.cta.href}
              event="cta_partner_click"
              eventProps={{ location: 'socio_band', persona }}
              className={cn(buttonClass('primary', 'md'), 'w-full sm:w-auto')}
            >
              {SOCIO_BAND.cta.label}
            </TrackedLink>
            <TrackedLink
              href={SOCIO_BAND.more.href}
              className="text-sm font-medium text-[#67e8f9] hover:underline"
            >
              {SOCIO_BAND.more.label} →
            </TrackedLink>
          </div>
        </div>
        <div className="pb-24 md:pb-0">
          <HeroIllustration selectorOpen />
        </div>
      </div>
    </section>
  )
}

function PersonaCard({
  copy,
  priceLine,
  dark,
  event,
  persona,
}: {
  copy: PersonaCardCopy
  priceLine: string
  dark: boolean
  event: 'cta_company_click' | 'cta_partner_click'
  persona: Persona
}) {
  return (
    <div
      className={cn(
        'flex h-full flex-col rounded-2xl border p-6 sm:p-8',
        dark ? 'border-[#0c1e3c] bg-[#0c1e3c] text-white' : 'border-[#e0f2fe] bg-white'
      )}
    >
      {copy.badge && (
        <span className="mb-3 self-start rounded-full bg-[#06b6d4] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.4px] text-[#0c1e3c]">
          {copy.badge}
        </span>
      )}
      <h2 className={cn('text-2xl font-semibold tracking-[-0.3px]', dark ? 'text-white' : 'text-[#0c1e3c]')}>
        {copy.title}
      </h2>
      <p className={cn('mt-3', dark ? 'text-[#cbd5e1]' : 'text-[#475569]')}>{copy.pain}</p>
      <p className={cn('mt-2 font-medium', dark ? 'text-white' : 'text-[#0c1e3c]')}>{copy.promise}</p>
      <p className={cn('mt-4 text-sm', dark ? 'text-[#94a3b8]' : 'text-[#64748b]')}>{priceLine}</p>
      <div className="mt-auto pt-6">
        <TrackedLink
          href={copy.cta.href}
          event={event}
          eventProps={{ location: 'persona_cards', persona }}
          className={cn(buttonClass('primary', 'md'), 'w-full sm:w-auto')}
        >
          {copy.cta.label}
        </TrackedLink>
      </div>
    </div>
  )
}

/** Two audience cards (empresa / estudios), equal height, ordered by persona. */
export function PersonaCards({ persona = 'neutral' }: { persona?: Persona }) {
  const cards = orderByPersona(persona, {
    empresa: (
      <PersonaCard
        key="empresa"
        copy={PERSONA_CARDS.empresa}
        priceLine={trialPriceLine(getPlan('empresa'))}
        dark={false}
        event="cta_company_click"
        persona={persona}
      />
    ),
    socio: (
      <PersonaCard
        key="socio"
        copy={PERSONA_CARDS.socio}
        priceLine={trialPriceLine(getPlan('socio'))}
        dark
        event="cta_partner_click"
        persona={persona}
      />
    ),
  })
  return (
    <Section labelledBy="para-quien" className="bg-white">
      <h2 id="para-quien" className="sr-only">
        Para quién es Cribal
      </h2>
      <div className="grid items-stretch gap-4 md:grid-cols-2">{cards}</div>
    </Section>
  )
}

export function TrustSection() {
  const lines = trustLines()
  return (
    <Section labelledBy="confianza" className="bg-white">
      <SectionHeading id="confianza">Datos y confianza</SectionHeading>
      <ul className="mt-6 space-y-2 text-[#475569]">
        <li className="flex items-start gap-2">
          <i className="ti ti-shield-check mt-0.5 text-[#06b6d4]" aria-hidden />
          <span>{lines.source}</span>
        </li>
        <li className="flex items-start gap-2">
          <i className="ti ti-lock mt-0.5 text-[#06b6d4]" aria-hidden />
          <span>{lines.privacy}</span>
        </li>
        <li className="flex items-start gap-2">
          <i className="ti ti-building-community mt-0.5 text-[#06b6d4]" aria-hidden />
          <span>{lines.independence}</span>
        </li>
        {lines.contactEmail && (
          <li className="flex items-start gap-2">
            <i className="ti ti-mail mt-0.5 text-[#06b6d4]" aria-hidden />
            <span>
              {CONTACT_LABEL}:{' '}
              <a href={`mailto:${lines.contactEmail}`} className="text-[#0e7490] hover:underline">
                {lines.contactEmail}
              </a>
            </span>
          </li>
        )}
      </ul>
    </Section>
  )
}

function FaqList({ items }: { items: readonly FaqItem[] }) {
  return (
    <div className="divide-y divide-[#e0f2fe] rounded-2xl border border-[#e0f2fe] bg-white">
      {items.map((item) => (
        <details key={item.q} className="group px-5 py-4">
          <summary className="cursor-pointer list-none font-medium text-[#0c1e3c]">{item.q}</summary>
          <p className="mt-2 text-sm text-[#475569]">{item.a}</p>
        </details>
      ))}
    </div>
  )
}

/** FAQ: a flat list (`items`) or audience groups (`groups`), same <details>. */
export function Faq({
  items,
  groups,
  id = 'faq',
}: {
  items?: readonly FaqItem[]
  groups?: readonly FaqGroup[]
  id?: string
}) {
  return (
    <Section labelledBy={id}>
      <SectionHeading id={id}>Preguntas frecuentes</SectionHeading>
      {groups ? (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          {groups.map((group) => (
            <div key={group.heading}>
              <h3 className="mb-3 text-lg font-semibold text-[#0c1e3c]">{group.heading}</h3>
              <FaqList items={group.items} />
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6">
          <FaqList items={items ?? []} />
        </div>
      )}
    </Section>
  )
}

export function FinalCta({ persona = 'neutral' }: { persona?: Persona }) {
  return (
    <section className="bg-[#0c1e3c] px-4 py-16 text-center text-white sm:py-20">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-balance text-2xl font-semibold tracking-[-0.3px] sm:text-3xl">
          {FINAL_CTA.heading}
        </h2>
        <AudienceCtas persona={persona} location="final" className="mt-7 justify-center" />
      </div>
    </section>
  )
}

export function CamaraSection() {
  return (
    <Section labelledBy="camara" className="bg-white">
      <div className="grid gap-6 md:grid-cols-2 md:items-start">
        <div>
          <SectionHeading id="camara">{CAMARA.heading}</SectionHeading>
          <p className="mt-3 text-[#475569]">{CAMARA.body}</p>
        </div>
        <div className="rounded-2xl border border-[#e0f2fe] bg-[#f8fafc] p-5">
          <ContactForm interestPlan={CAMARA.interestPlan} />
        </div>
      </div>
    </Section>
  )
}

export function LandingFooter() {
  const contact = footerContact()
  return (
    <footer className="border-t border-[#e0f2fe] bg-[#f0f9ff] px-4 py-10 text-sm text-[#64748b]">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 md:flex-row">
        <span>© {new Date().getUTCFullYear()} Cribal</span>
        <nav aria-label="Pie de página" className="flex flex-wrap justify-center gap-x-4 gap-y-2">
          {FOOTER_LINKS.map((link) => (
            <TrackedLink key={link.href} href={link.href} className="hover:text-[#0c1e3c]">
              {link.label}
            </TrackedLink>
          ))}
          <a href={contact.href} className="hover:text-[#0c1e3c]">
            {contact.label}
          </a>
        </nav>
      </div>
    </footer>
  )
}

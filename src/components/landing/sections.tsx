import fs from 'node:fs'
import path from 'node:path'
import type { ReactNode } from 'react'
import Image from 'next/image'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { TrackedLink } from '@/components/landing/analytics'
import {
  HERO,
  PROBLEM,
  SOCIO_STEPS,
  DIFFERENTIATORS,
  EMPRESA_BLOCK,
  FINAL_CTA,
  CAMARA,
  CONTACT_LABEL,
  FOOTER_LINKS,
  footerContact,
  trustLines,
  visibleFacts,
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

/** A fictional consolidated multi-client tablero (no real organisms or logos). */
function HeroIllustration() {
  const rows = [
    { client: 'Cliente A', item: 'Equipos informáticos', tag: 'Cierra en 2 días', tone: '#f59e0b' },
    { client: 'Cliente B', item: 'Servicio de limpieza', tag: 'Nicho desierto', tone: '#06b6d4' },
    { client: 'Cliente C', item: 'Mobiliario de oficina', tag: 'Relevante', tone: '#0c1e3c' },
    { client: 'Cliente A', item: 'Mantenimiento edilicio', tag: 'Cierra en 6 días', tone: '#94a3b8' },
  ]
  return (
    <div className="rounded-2xl border border-[#1e3a5f] bg-white/95 p-4 shadow-xl" aria-hidden>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.4px] text-[#94a3b8]">
          Tablero · 3 clientes
        </span>
        <span className="text-xs text-[#94a3b8]">Hoy</span>
      </div>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between gap-3 rounded-lg border border-[#e0f2fe] px-3 py-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-[#0c1e3c]">{r.item}</div>
              <div className="text-xs text-[#94a3b8]">{r.client}</div>
            </div>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-white"
              style={{ backgroundColor: r.tone }}
            >
              {r.tag}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Hero() {
  const hasImage = heroImageExists()
  return (
    <section className="bg-[#0c1e3c] px-4 py-16 text-white sm:py-24" aria-labelledby="hero-title">
      <div className="mx-auto grid max-w-6xl items-center gap-10 md:grid-cols-2">
        <div>
          <h1 id="hero-title" className="text-balance text-3xl font-semibold tracking-[-0.5px] sm:text-5xl">
            {HERO.title}
          </h1>
          <p className="mt-4 text-pretty text-base text-[#cbd5e1] sm:text-lg">{HERO.subtitle}</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <TrackedLink
              href={HERO.primary.href}
              event="cta_partner_click"
              eventProps={{ location: 'hero' }}
              className={buttonClass('primary', 'md')}
            >
              {HERO.primary.label}
            </TrackedLink>
            <TrackedLink
              href={HERO.secondary.href}
              event="cta_company_click"
              eventProps={{ location: 'hero' }}
              className="inline-flex items-center justify-center rounded-lg border border-[#334e68] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              {HERO.secondary.label}
            </TrackedLink>
          </div>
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

export function SocioSteps() {
  return (
    <Section labelledBy="como-funciona">
      <SectionHeading id="como-funciona">Cómo funciona para socios</SectionHeading>
      <ol className="mt-8 grid gap-4 sm:grid-cols-3">
        {SOCIO_STEPS.map((step, i) => (
          <li key={i} className="rounded-2xl border border-[#e0f2fe] bg-white p-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0c1e3c] text-sm font-bold text-white">
              {i + 1}
            </div>
            <p className="mt-3 text-[#0c1e3c]">{step.title}</p>
          </li>
        ))}
      </ol>
    </Section>
  )
}

export function Differentiators() {
  return (
    <Section labelledBy="diferenciales" className="bg-white">
      <SectionHeading id="diferenciales">Lo que te da Cribal</SectionHeading>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DIFFERENTIATORS.map((d) => (
          <div key={d.title} className="rounded-2xl border border-[#e0f2fe] bg-[#f8fafc] p-5">
            <h3 className="font-semibold text-[#0c1e3c]">{d.title}</h3>
            <p className="mt-1 text-sm text-[#475569]">{d.body}</p>
          </div>
        ))}
      </div>
    </Section>
  )
}

export function EmpresaBlock() {
  return (
    <Section labelledBy="para-empresas">
      <div className="rounded-2xl border border-[#e0f2fe] bg-white p-6 sm:p-8">
        <SectionHeading id="para-empresas">Para empresas</SectionHeading>
        <p className="mt-3 text-[#475569]">{EMPRESA_BLOCK.pain}</p>
        <p className="mt-2 font-medium text-[#0c1e3c]">{EMPRESA_BLOCK.promise}</p>
        <div className="mt-5 flex flex-col items-start gap-2 sm:flex-row sm:items-center">
          <TrackedLink
            href={EMPRESA_BLOCK.cta.href}
            event="cta_company_click"
            eventProps={{ location: 'empresa_block' }}
            className={buttonClass('primary', 'md')}
          >
            {EMPRESA_BLOCK.cta.label}
          </TrackedLink>
          <span className="text-sm text-[#64748b]">{EMPRESA_BLOCK.priceLine}</span>
        </div>
      </div>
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

export function Faq({ items, id = 'faq' }: { items: FaqItem[]; id?: string }) {
  return (
    <Section labelledBy={id}>
      <SectionHeading id={id}>Preguntas frecuentes</SectionHeading>
      <div className="mt-6 divide-y divide-[#e0f2fe] rounded-2xl border border-[#e0f2fe] bg-white">
        {items.map((item) => (
          <details key={item.q} className="group px-5 py-4">
            <summary className="cursor-pointer list-none font-medium text-[#0c1e3c]">
              {item.q}
            </summary>
            <p className="mt-2 text-sm text-[#475569]">{item.a}</p>
          </details>
        ))}
      </div>
    </Section>
  )
}

export function FinalCta() {
  return (
    <section className="bg-[#0c1e3c] px-4 py-16 text-center text-white sm:py-20">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-balance text-2xl font-semibold tracking-[-0.3px] sm:text-3xl">
          {FINAL_CTA.heading}
        </h2>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <TrackedLink
            href={FINAL_CTA.primary.href}
            event="cta_partner_click"
            eventProps={{ location: 'final' }}
            className={buttonClass('primary', 'md')}
          >
            {FINAL_CTA.primary.label}
          </TrackedLink>
          <TrackedLink
            href={FINAL_CTA.secondary.href}
            event="cta_company_click"
            eventProps={{ location: 'final' }}
            className="inline-flex items-center justify-center rounded-lg border border-[#334e68] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
          >
            {FINAL_CTA.secondary.label}
          </TrackedLink>
        </div>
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

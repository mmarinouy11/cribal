import { LandingHeader } from '@/components/landing/landing-header'
import { LandingFooter } from '@/components/landing/sections'
import { LEGAL_UPDATED_ON, type LegalDocument } from '@/content/landing/copy'

/** Shared layout of /privacidad and /terminos. */
export function LegalPage({ doc }: { doc: LegalDocument }) {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingHeader />
      <main className="px-4 py-12 sm:py-16">
        <article className="mx-auto max-w-3xl rounded-2xl border border-[#e0f2fe] bg-white p-6 sm:p-10">
          <h1 className="text-balance text-3xl font-semibold tracking-[-0.5px] text-[#0c1e3c]">
            {doc.title}
          </h1>
          <p className="mt-2 text-sm text-[#94a3b8]">Última actualización: {LEGAL_UPDATED_ON}</p>
          <p className="mt-6 text-pretty leading-relaxed">{doc.intro}</p>
          {doc.sections.map((section) => (
            <section key={section.heading} className="mt-8">
              <h2 className="text-lg font-semibold text-[#0c1e3c]">{section.heading}</h2>
              {section.paragraphs?.map((p) => (
                <p key={p} className="mt-3 text-pretty leading-relaxed">
                  {p}
                </p>
              ))}
              {section.items && (
                <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-relaxed">
                  {section.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </article>
      </main>
      <LandingFooter />
    </div>
  )
}

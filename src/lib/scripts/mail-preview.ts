import 'dotenv/config'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { prisma } from '../db/prisma'
import { prepareDigest } from '../email/digest'
import { decisionLabelFor, digestSkipLogLine } from '../email/digest-rules'
import { buildMorningBatches, buildMorningHtml, buildMorningSubject, buildMorningText, morningCompanies, morningUnsubscribeTarget } from '../email/morning'
import { unsubscribeUrl } from '../email/unsubscribe'

/**
 * Build a company's e-mails with real data WITHOUT sending them, and save them
 * as .html and .txt in /tmp/mail-preview (OUT=<dir> to change it); lists the
 * recipients and subjects. Nothing is written to the database (the
 * once-a-day guard is not touched).
 *
 *  - digest: the daily digest as it would go out now. Its "new opportunities"
 *    are those saved by the company's LAST criba run (the other new tenders of
 *    a run are not stored, so that list is empty here); "Próximos cierres" and
 *    "Gestiones que vencen" are computed live.
 *  - morning: the 09:00 "Cierran hoy" e-mail, for this company's recipients
 *    (a recipient of several companies receives them grouped in production).
 *
 * NOW=2026-12-10T09:00:00-03:00 previews another moment (e.g. a morning).
 *
 * The digest's first line says whether it would be sent today and why
 * (rule B, email/digest-rules.ts); --force renders it even when it would not.
 *
 * Usage: npm run mail:preview -- <companyId> [digest|morning] [--force]   (default: both)
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--force')
  const force = process.argv.includes('--force')
  const companyId = args[0]?.trim()
  const which = args[1]?.trim()
  if (!companyId || (which && which !== 'digest' && which !== 'morning')) {
    throw new Error('Uso: npm run mail:preview -- <companyId> [digest|morning] [--force]')
  }
  const now = process.env.NOW ? new Date(process.env.NOW) : new Date()
  if (Number.isNaN(now.getTime())) throw new Error(`NOW inválido: ${process.env.NOW}`)
  const out = process.env.OUT?.trim() || '/tmp/mail-preview'
  mkdirSync(out, { recursive: true })
  const company = await prisma.companyConfig.findUnique({ where: { id: companyId } })
  if (!company) throw new Error(`Empresa ${companyId} no encontrada`)
  const safe = (s: string) => s.replace(/[^a-z0-9@._-]+/gi, '_')
  const save = (name: string, html: string, text: string) => {
    writeFileSync(join(out, `${name}.html`), html)
    writeFileSync(join(out, `${name}.txt`), text)
    return join(out, `${name}.html`)
  }
  console.log(`[MAIL-PREVIEW] ${company.companyName} (${company.id}) — ${now.toISOString()} — destinatarios: ${company.notificationEmails.join(', ') || '(ninguno)'}`)

  if (!which || which === 'digest') {
    const lastRun = await prisma.run.findFirst({
      where: { companyId, kind: 'pipeline' },
      orderBy: { startedAt: 'desc' },
      select: { id: true, startedAt: true },
    })
    const saved = lastRun ? await prisma.opportunity.findMany({ where: { companyId, runId: lastRun.id } }) : []
    const digest = await prepareDigest(saved, [], company, lastRun?.id ?? 'preview', [], now, { force })
    console.log(`\n[MAIL-PREVIEW] Resumen diario (última corrida: ${lastRun ? lastRun.startedAt.toISOString() : '—'}, ${saved.length} oportunidad(es) guardada(s))`)
    console.log(`  Se enviaría: ${decisionLabelFor(digest.decision, digest.ruleInput)}`)
    if (!digest.decision.send) {
      console.log(`  ${digestSkipLogLine(company.id, digest.ruleInput)}`)
      if (force) console.log('  --force: se renderiza igual')
    }
    for (const m of digest.messages) {
      const file = save(`${safe(companyId)}-digest-${safe(m.recipient)}`, m.html, m.text)
      console.log(`  → ${m.recipient}\n    Asunto: ${m.subject}\n    ${file} (+ .txt)`)
    }
    if (digest.messages.length > 0) console.log(`  Contenido: ${digest.summary}`)
  }

  if (!which || which === 'morning') {
    const companies = await morningCompanies(now, companyId)
    const batches = buildMorningBatches(companies, now)
    console.log(`\n[MAIL-PREVIEW] Mail de la mañana ("Cierran hoy")`)
    if (companies.length === 0) console.log('  No se enviaría: la empresa no recibe mails (inactiva, sin destinatarios, sin usuarios o plan en solo lectura)')
    else if (batches.length === 0) console.log('  No se enviaría: nada cierra hoy ni vence hoy (o es fin de semana sin cierres)')
    for (const b of batches) {
      const url = unsubscribeUrl(morningUnsubscribeTarget(b))
      const file = save(`${safe(companyId)}-morning-${safe(b.recipient)}`, buildMorningHtml(b, now, url), buildMorningText(b, now, url))
      console.log(`  → ${b.recipient}\n    Asunto: ${buildMorningSubject(b)}\n    ${file} (+ .txt)`)
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

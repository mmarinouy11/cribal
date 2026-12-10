import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
  Table,
  TableRow,
  TableCell,
  WidthType,
} from 'docx'
import { formatSpanishDate } from '@/lib/format'
import { formatPrice } from '@/lib/market/format'
import type { QuoteDocument } from '@/lib/quote/export'
import { IVA_LABEL, isIvaRate } from '@/lib/quote/quote'
import { splitMarkers } from '@/lib/proposal/markers'

const FONT = 'Calibri'
const DEFAULT_PRIMARY = '0c1e3c'
const DEFAULT_SECONDARY = '06b6d4'
const GRAY_COLOR = '6b7280'
const BODY_COLOR = '111827'
const BODY_SIZE = 22 // half-points → 11pt
const BODY_LINE_SPACING = 276 // 240 = single, 276 ≈ 1.15

interface OpportunityDocxData {
  title: string
  organismo: string
}

export interface ProposalBranding {
  legalName: string | null
  logoUrl: string | null
  brandColorPrimary: string | null
  brandColorSecondary: string | null
}

// docx expects 6-digit hex without the leading '#'. Fall back to a default.
function normalizeHex(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  const hex = value.replace('#', '').trim()
  return /^[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : fallback
}

// Remove any residual Markdown so it never renders as literal characters in Word.
function stripMarkdown(text: string): string {
  return text
    .replace(/#{1,6}\s+/g, '') // ## headers
    .replace(/\*\*([^*]+)\*\*/g, '$1') // **bold**
    .replace(/\*([^*]+)\*/g, '$1') // *italic*
    .replace(/^[-*+]\s+/gm, '• ') // bullet points → •
    .replace(/^\d+\.\s+/gm, '') // numbered lists
    .trim()
}

// A section title is a short line in ALL CAPS or one ending in a colon.
function isSectionTitle(line: string): boolean {
  if (line.length > 80) return false
  if (line.endsWith(':')) return true
  const hasLetters = /[a-záéíóúñ]/i.test(line)
  return hasLetters && line === line.toLocaleUpperCase('es') && line.length <= 60
}

function sectionHeading(text: string, primary: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 200, after: 100 },
    children: [new TextRun({ text, font: FONT, color: primary, bold: true })],
  })
}

/** A body line; "[COMPLETAR: …]" markers highlighted in yellow so nobody sends them. */
function bodyParagraph(line: string): Paragraph {
  return new Paragraph({
    spacing: { after: 100, line: BODY_LINE_SPACING },
    children: splitMarkers(line).map(
      (part) =>
        new TextRun({
          text: part.text,
          font: FONT,
          color: BODY_COLOR,
          size: BODY_SIZE,
          ...(part.marker ? { highlight: 'yellow', bold: true } : {}),
        })
    ),
  })
}

const ECONOMIC_TITLE = /^PROPUESTA ECON[OÓ]MICA\b/i
// Sections that close the proposal: a quote without an economic section goes before them.
const CLOSING_TITLE = /^(CONCLUSI[OÓ]N|CIERRE|DATOS DE CONTACTO|CONTACTO|FECHA DE PRESENTACI[OÓ]N)/i

/**
 * Turn the (markdown-stripped) proposal text into styled paragraphs: section
 * titles as HEADING_2 in the brand primary color, body lines as normal text.
 * With a quote, its table and totals go INSIDE the economic section ("PROPUESTA
 * ECONÓMICA", renamed from "… REFERENCIAL"), right after its first paragraph;
 * without an economic section in the text, one is added before the closing
 * sections (or at the end).
 */
export function contentBlocks(text: string, primary: string, quote: QuoteDocument | null): (Paragraph | Table)[] {
  const lines = stripMarkdown(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const out: (Paragraph | Table)[] = []
  const table = quote ? quoteSection(quote, primary) : []
  let placed = quote === null
  // Inside the economic section, waiting for its introductory paragraph.
  let awaitingIntro = false

  for (const line of lines) {
    if (isSectionTitle(line)) {
      const heading = line.replace(/:\s*$/, '')
      if (awaitingIntro) {
        out.push(...table) // economic section without a paragraph: table right under its title
        awaitingIntro = false
        placed = true
      }
      if (!placed && ECONOMIC_TITLE.test(heading)) {
        out.push(sectionHeading('PROPUESTA ECONÓMICA', primary))
        awaitingIntro = true
        continue
      }
      if (!placed && CLOSING_TITLE.test(heading)) {
        out.push(sectionHeading('PROPUESTA ECONÓMICA', primary), ...table)
        placed = true
      }
      out.push(sectionHeading(heading, primary))
      continue
    }
    out.push(bodyParagraph(line))
    if (awaitingIntro) {
      out.push(...table)
      awaitingIntro = false
      placed = true
    }
  }
  if (!placed) {
    if (!awaitingIntro) out.push(sectionHeading('PROPUESTA ECONÓMICA', primary))
    out.push(...table)
  }
  if (out.length === 0) {
    return [new Paragraph({ children: [new TextRun({ text: '—', font: FONT })] })]
  }
  return out
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

type RasterType = 'png' | 'jpg' | 'gif' | 'bmp'

function rasterTypeFromContentType(contentType: string | null): RasterType | null {
  if (!contentType) return null
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg'
  if (contentType.includes('gif')) return 'gif'
  if (contentType.includes('bmp')) return 'bmp'
  return null
}

/**
 * Fetch the company logo and build a centered ImageRun paragraph. Returns null
 * on any failure (missing/unreachable/unsupported image) so export still works.
 */
async function buildLogoParagraph(logoUrl: string | null): Promise<Paragraph | null> {
  if (!logoUrl) return null
  try {
    const response = await fetch(logoUrl)
    if (!response.ok) return null
    const type = rasterTypeFromContentType(response.headers.get('content-type'))
    if (!type) return null
    const data = await response.arrayBuffer()
    if (data.byteLength === 0) return null

    return new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new ImageRun({
          type,
          data,
          transformation: { width: 140, height: 140 },
        }),
      ],
    })
  } catch {
    return null
  }
}

const CELL_MARGINS = { top: 60, bottom: 60, left: 100, right: 100 }

function cell(text: string, opts: { bold?: boolean; right?: boolean; color?: string; fill?: string } = {}): TableCell {
  return new TableCell({
    margins: CELL_MARGINS,
    shading: opts.fill ? { fill: opts.fill } : undefined,
    children: [
      new Paragraph({
        alignment: opts.right ? AlignmentType.RIGHT : AlignmentType.LEFT,
        children: [
          new TextRun({ text, font: FONT, size: 20, bold: opts.bold, color: opts.color ?? BODY_COLOR }),
        ],
      }),
    ],
  })
}

/**
 * The quote table: one row per priced item and, below, per currency the subtotal
 * without IVA, IVA and total with IVA. Built only from QuoteDocument (no market
 * data, no internal note: see lib/quote/export.ts).
 */
function quoteSection(quote: QuoteDocument, primary: string): (Paragraph | Table)[] {
  // Convenio marco (no quantities): unit prices only, with each item's IVA rate
  // and no totals. Otherwise quantity, subtotal and totals per currency.
  // When the pliego asks for prices WITH VAT (CD 126/2026: "PRECIO UNITARIO … con
  // IMPUESTOS INCLUIDOS, y precio TOTAL CON IMPUESTOS") the table shows them so.
  const q = quote.hasQuantities
  const vat = quote.vatIncluded
  const unitHeader = vat ? 'Precio unitario con IVA' : 'Precio unitario sin IVA'
  const lineHeader = vat ? 'Total con IVA' : 'Subtotal'
  const headers = [
    'Ítem',
    'Descripción',
    ...(quote.showBrandModel ? ['Marca / Modelo'] : []),
    ...(q ? ['Cantidad'] : []),
    unitHeader,
    'Moneda',
    ...(q ? [lineHeader] : ['IVA']),
  ]
  const numeric = new Set(['Cantidad', unitHeader, lineHeader])
  const amount = (n: number) => n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h) => cell(h, { bold: true, color: 'ffffff', fill: primary, right: numeric.has(h) })),
      }),
      ...quote.rows.map(
        (r) =>
          new TableRow({
            children: [
              cell(String(r.itemNumber)),
              cell(r.description),
              ...(quote.showBrandModel ? [cell(r.brandModel ?? '—')] : []),
              ...(q ? [cell(r.quantity ?? '—', { right: true })] : []),
              cell(amount(vat ? r.unitPriceWithVat : r.unitPrice), { right: true }),
              cell(r.currency),
              q
                ? cell(
                    (vat ? r.totalWithVat : r.subtotal) === null ? '—' : amount((vat ? r.totalWithVat : r.subtotal) ?? 0),
                    { right: true }
                  )
                : cell(isIvaRate(r.ivaRate) ? IVA_LABEL[r.ivaRate] : `${r.ivaRate} %`),
            ],
          })
      ),
    ],
  })
  const note =
    q && quote.rowsWithoutQuantity > 0
      ? [
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 120 },
            children: [
              new TextRun({
                text: `Los totales incluyen solo los ítems con cantidad; ${quote.rowsWithoutQuantity} ${
                  quote.rowsWithoutQuantity === 1 ? 'ítem se cotiza' : 'ítems se cotizan'
                } por precio unitario.`,
                font: FONT,
                color: GRAY_COLOR,
                size: 18,
              }),
            ],
          }),
        ]
      : []
  const totals = (q ? quote.totals : []).flatMap((t) => [
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 120 },
      children: [
        new TextRun({
          text: vat
            ? `IVA incluido: ${formatPrice(t.iva, t.currency)}`
            : `Subtotal sin IVA: ${formatPrice(t.subtotal, t.currency)}  ·  IVA: ${formatPrice(t.iva, t.currency)}`,
          font: FONT,
          color: BODY_COLOR,
          size: BODY_SIZE,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      children: [
        new TextRun({
          text: `Total con IVA (${t.currency}): ${formatPrice(t.total, t.currency)}`,
          font: FONT,
          color: primary,
          bold: true,
          size: BODY_SIZE,
        }),
      ],
    }),
  ])
  return [table, ...note, ...totals]
}

export interface ProposalDocInput {
  fullText: string
  opportunity: OpportunityDocxData
  branding: ProposalBranding
  /** "Mi cotización" as it may be shown to the organism (null = no priced item). */
  quote: QuoteDocument | null
  logoParagraph?: Paragraph | null
  now?: Date
}

/** The proposal document (pure: no network, no download). */
export function buildProposalDocument(input: ProposalDocInput): Document {
  const { fullText, opportunity, branding, quote } = input
  const now = input.now ?? new Date()
  const dateStr = formatSpanishDate(now)

  const primary = normalizeHex(branding.brandColorPrimary, DEFAULT_PRIMARY)
  const secondary = normalizeHex(branding.brandColorSecondary, DEFAULT_SECONDARY)

  const header: Paragraph[] = []
  if (input.logoParagraph) header.push(input.logoParagraph)

  if (branding.legalName) {
    header.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 60 },
        children: [
          new TextRun({ text: branding.legalName, font: FONT, color: primary, bold: true, size: 28 }),
        ],
      })
    )
  }

  header.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [new TextRun({ text: 'Propuesta Comercial', font: FONT, color: primary, bold: true })],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
      children: [new TextRun({ text: opportunity.title, font: FONT, color: primary })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: opportunity.organismo || '—', font: FONT, color: GRAY_COLOR })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [new TextRun({ text: dateStr, font: FONT, color: GRAY_COLOR })],
    }),
    // Brand-colored horizontal rule.
    new Paragraph({
      spacing: { after: 160 },
      border: {
        bottom: { color: secondary, space: 1, style: BorderStyle.SINGLE, size: 12 },
      },
      children: [],
    })
  )

  return new Document({
    styles: { default: { document: { run: { font: FONT } } } },
    sections: [
      {
        children: [
          ...header,
          // No footer: the document goes to the buying organism, without any
          // Cribal mark; the company and the date are already in the header.
          ...contentBlocks(fullText, primary, quote),
        ],
      },
    ],
  })
}

export async function exportProposalToDocx(
  fullText: string,
  opportunity: OpportunityDocxData,
  branding: ProposalBranding,
  quote: QuoteDocument | null = null
): Promise<void> {
  const now = new Date()
  const logoParagraph = await buildLogoParagraph(branding.logoUrl)
  const doc = buildProposalDocument({ fullText, opportunity, branding, quote, logoParagraph, now })
  const blob = await Packer.toBlob(doc)
  const { saveFile } = await import('./save-file')
  const filename = `propuesta-${slugify(opportunity.organismo || 'licitacion')}-${now
    .toISOString()
    .slice(0, 10)}.docx`
  saveFile(blob, filename)
}

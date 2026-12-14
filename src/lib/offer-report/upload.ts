import type { OwnSupplierMatch } from './own'

// MKT3b: what the upload accepts. Pure and free of the parser (the upload
// button imports it on the client).

export const MAX_REPORT_BYTES = 5 * 1024 * 1024

export const NOT_SICE_REPORT_MESSAGE = 'Este archivo no parece el reporte de comparación de ofertas de ARCE.'

/** What the upload route answers on success. */
export interface OfferReportUpload {
  itemsCount: number
  offersCount: number
  own: OwnSupplierMatch
  suppliers: string[]
  warnings: string[]
}

/**
 * Why a file cannot be the report, or null: not .xlsx, empty, over 5 MB, or
 * (when its first bytes are given) not a zip like every .xlsx.
 */
export function uploadProblem(fileName: string, size: number, head?: Uint8Array): string | null {
  if (!/\.xlsx$/i.test(fileName.trim())) return 'Subí el archivo .xlsx que exporta SICE (otros formatos no se aceptan).'
  if (size === 0) return 'El archivo está vacío.'
  if (size > MAX_REPORT_BYTES) return 'El archivo supera los 5 MB.'
  if (head && !(head[0] === 0x50 && head[1] === 0x4b)) return NOT_SICE_REPORT_MESSAGE
  return null
}

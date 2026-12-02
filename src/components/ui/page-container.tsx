import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * The single wrapper every app screen uses, so each page shares the same
 * max-width, left edge and vertical rhythm. Horizontal padding lives on the
 * dashboard <main>; this adds a consistent max-width (left-aligned at common
 * widths, centered only on very wide viewports) and the standard `space-y-6`
 * vertical gap. Before this, some screens (Mi empresa, Configuración) used
 * `mx-auto max-w-4xl`, so they started further right than Tablero/Oportunidades.
 */
export function PageContainer({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return <div className={cn('mx-auto w-full max-w-6xl space-y-6', className)}>{children}</div>
}

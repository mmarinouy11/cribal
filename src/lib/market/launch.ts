// Who can launch the market analysis (award scraping + statistics), in which
// state, and how the Mercado tab presents it. Pure: the server action enforces
// the same rule through the M2 guards (MANAGE_COMPANY, plan read-only, admin
// "ver como").

export type ReadOnlyReason = 'admin_view' | 'plan' | 'role'

export interface LaunchContext {
  /** MANAGE_COMPANY on the opportunity's company. */
  canManage: boolean
  /** Platform admin "ver como" (always read-only). */
  adminView: boolean
  /** The organization's plan is read-only (trial over / not activated). */
  planReadOnly: boolean
}

/**
 * The market analysis can be launched in ANY opportunity state (NUEVA,
 * PROCESANDO, PENDIENTE_RESPUESTA, OFERTADA, CERRADA, DESESTIMADA…): it is
 * public award data, not the AI pliego processing. Only access matters.
 */
export function marketLaunchBlock(ctx: LaunchContext): ReadOnlyReason | null {
  if (ctx.adminView) return 'admin_view'
  if (ctx.planReadOnly) return 'plan'
  if (!ctx.canManage) return 'role'
  return null
}

export const READ_ONLY_TOOLTIP: Record<ReadOnlyReason, string> = {
  admin_view: 'Estás en modo «ver como»: solo lectura.',
  plan: 'Tu plan está en solo lectura. Activalo para analizar el mercado.',
  role: 'Tu rol en esta empresa es de solo lectura.',
}

/** "Analizar mercado", or "Volver a analizar" once there is an analysis. */
export function marketLaunchLabel(hasAnalysis: boolean): string {
  return hasAnalysis ? 'Volver a analizar' : 'Analizar mercado'
}

/** Tooltip of the disabled "Mi cotización" inputs (MKT2), per read-only reason. */
export const QUOTE_READ_ONLY_TOOLTIP: Record<ReadOnlyReason, string> = {
  admin_view: READ_ONLY_TOOLTIP.admin_view,
  plan: 'Tu plan está en solo lectura. Activalo para editar la cotización.',
  role: READ_ONLY_TOOLTIP.role,
}

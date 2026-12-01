# Estados de una oportunidad

Modelo de estados de `Opportunity` (enum `OpportunityStatus`) y el resultado
(`OpportunityOutcome`). La fuente de verdad del código es
`src/lib/opportunities/opportunity-status.ts` (labels, colores, orden del stepper y
tabla de transiciones) y `src/lib/opportunities/active.ts` (estado efectivo y
where-builders).

## Estados

| Estado | Label | Significado |
| --- | --- | --- |
| `NUEVA` | Nueva | Detectada por la criba, todavía sin revisar. |
| `PROCESANDO` | Procesando | La estás trabajando. |
| `PENDIENTE_RESPUESTA` | Pendiente respuesta | Esperás una respuesta/aclaración del organismo **antes** de ofertar. |
| `OFERTADA` | Ofertada | Presentaste oferta; esperás el resultado. |
| `DESESTIMADA` | Desestimada | Decisión del usuario: no avanzar (guarda motivo + comentario). |
| `CERRADA` | Cerrada | El llamado cerró. |

## Resultado (`OpportunityOutcome`)

Solo es relevante cuando el estado es `CERRADA`. Nullable: `CERRADA` sin resultado
= "cerró sin oferta / sin resultado registrado".

| Resultado | Label |
| --- | --- |
| `GANADA` | Ganada |
| `PERDIDA` | Perdida |
| `DESIERTA` | Desierta |

En la UI, una oportunidad cerrada con resultado se muestra como "Cerrada · Ganada".

## Estado efectivo (computado en lectura)

`effectiveStatus(opp, now)` se calcula al leer, sin cron y sin escribir nada:

- Si el estado guardado es `NUEVA`, `PROCESANDO` o `PENDIENTE_RESPUESTA` **y** el
  instante de cierre ya pasó (convención Montevideo, cierre real = guardado + 3 h),
  el estado efectivo es `CERRADA` (resultado `null`).
- `OFERTADA` **nunca** se cierra automáticamente (espera el resultado).
- El resto devuelve el estado guardado.

Como es computado, extender la fecha de cierre (prórroga) **reabre** la oportunidad
automáticamente.

**Activa** = estado efectivo ∈ {`NUEVA`, `PROCESANDO`, `PENDIENTE_RESPUESTA`,
`OFERTADA`}. **Inactiva** = `DESESTIMADA` o `CERRADA` (guardada o computada).

Las listas y contadores usan where-builders que reflejan esto:
`activeOpportunityWhere`, `closedOpportunityWhere`, `dismissedOpportunityWhere`
(particionan "todas"), y `closingThisWeekWhere`.

## Transiciones permitidas

Validadas en el servidor con `canTransition` (sobre el estado **guardado**):

- `NUEVA` → `PROCESANDO`, `OFERTADA`, `DESESTIMADA`
- `PROCESANDO` → `PENDIENTE_RESPUESTA`, `OFERTADA`, `DESESTIMADA`
- `PENDIENTE_RESPUESTA` → `PROCESANDO`, `OFERTADA`, `DESESTIMADA`
- `OFERTADA` → `CERRADA` (registrar resultado), `PROCESANDO`
- `CERRADA` → `OFERTADA` (reabrir; limpia el resultado)
- `DESESTIMADA` → `NUEVA` (reabrir; limpia los campos de desestimación)

Acciones de servidor: `advanceOpportunity`, `registerOutcome`, `dismissOpportunity`
(`src/lib/actions/opportunities.ts`).

## Qué dispara cada señal

- **Recordatorios de cierre** (digest diario): `PROCESANDO` + `PENDIENTE_RESPUESTA`
  con cierre futuro. `OFERTADA` ya no recibe recordatorios (ya ofertaste); `NUEVA`
  tampoco (no la estás trabajando).
- **Alerta de urgencia** (mail inmediato): `PROCESANDO` + `PENDIENTE_RESPUESTA` que
  cierran dentro de 3 días hábiles, **una sola vez** por oportunidad
  (`urgencyAlertSentAt`), así el re-enriquecimiento diario no la reenvía.
- **Re-enriquecimiento diario** (pipeline): `PROCESANDO` + `PENDIENTE_RESPUESTA`.
- **Análisis de mercado**: habilitado para `PROCESANDO` + `PENDIENTE_RESPUESTA`.
- **Compra Directa adjudicada** detectada en el enriquecimiento: se marca `CERRADA`
  (información de mercado, no decisión del usuario), solo cuando el estado guardado
  era `NUEVA`.

## Onboarding (calibración)

Las filas con `source = 'onboarding'` son calibración, nunca oportunidades reales
(excluidas de listas y contadores). Relevante se guarda `NUEVA`; no-relevante,
`DESESTIMADA`. `getOnboardingExamples` lee el estado **guardado** (nunca el
efectivo): `NUEVA` = relevante.

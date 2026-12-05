# "Todas mis empresas" — consolidated view (M6)

Users who can read 2+ companies get a first option in the company selector,
**Todas mis empresas**. It is stored in the same verified cookie as any company
(`cribal_company = "__all__"`) and is the default when that cookie is missing
or invalid. Single-company users never see it and their pages are unchanged.

## Scope

`resolveDashboardScope(ctx, accessible, adminViewCompany)` (pure,
`lib/authz/context-core.ts`) returns

- `{ kind: 'single', companyId }` — the admin "ver como" view (always single),
  a user with one readable company, or a picked company;
- `{ kind: 'all', companyIds }` — the readable companies (a MEMBER with
  `scope = ASSIGNED` gets only the assigned ones).

The scope is computed on the server from memberships; the cookie only selects
inside it. Pages read it through `getDashboardScope(ctx)`. Configuración and
Mi empresa are per company: under Todas they show the "Elegí una empresa"
picker.

## Grouping and distinct counts

The same ARCE tender is one `Opportunity` per company (`opportunityId` = ARCE
id). Consolidated views group rows by `opportunityId`: one row per tender with
a badge and a status chip per company. All rules live in
`lib/opportunities/consolidated.ts` and are shared by the cards and the lists.

- Each company row has the tab of its effective status (activas / cerradas /
  desestimadas).
- Sub-filters (Empresa, estado, nuevas, puntaje, categoría, cierre, búsqueda)
  apply to rows first; a tender keeps its matching rows.
- A tender's tab is the most "alive" tab among its (matching) rows:
  activas > cerradas > desestimadas. So the tabs partition the tenders:
  **activas + cerradas + desestimadas = todas**, with or without filters.

| Card / tab | Counts |
| --- | --- |
| Licitaciones activas | distinct tenders with at least one active row (= Activas tab) |
| Nuevas esta semana | distinct active tenders with a NUEVA row created in the last 7 days |
| Muy relevantes | distinct active tenders with a row scoring ≥ 8 |
| Cierran esta semana | distinct tenders with an open row closing within 7 days (not past) |
| Nichos detectados | niches (one company each; nothing to group) |
| Tab badges | distinct tenders per tab, narrowed only by the Empresa filter |

Each card equals the number of rows in the list it links to (tested in
`lib/opportunities/__tests__/consolidated.test.ts`).

Difference from the single-company tablero: under Todas, "Nuevas esta semana"
counts only tenders that are still active, because the card links to the
Activas tab.

## Actions and fichas

- Status is per company. In a grouped row, quick actions act directly when the
  tender belongs to one company, and open a chooser ("Elegí la empresa") with
  2+ companies. Whether a company's row may be acted on is computed per company
  (`manageableCompanyIds`: MANAGE_COMPANY + a plan that is not read-only); the
  server actions still authorize every record against its owner.
- Clicking a grouped row opens the first company's ficha, which links the same
  tender in the user's other companies ("También en").
- A ficha of another accessible company opens directly. In single-company mode
  the owner becomes the active company silently (`SyncActiveCompany`); under
  Todas the selection stays. Admin "ver como" keeps its redirect. A company the
  user cannot access shows "No tenés acceso".

## Performance

Every block is one query with `companyId IN (…)` over the companies in scope.
Nothing loops per company. Measured locally with the Postgres statement log:
`/tablero` under Todas runs **16 queries per render with 2 companies and with
6 companies** (auth/layout included). The tablero itself runs 4 opportunity
queries (light rows, recent, timeline, urgent), 1 niche query, 1 company
query with its subscription, and 1 query for the pedido names.

`/oportunidades` under Todas loads light rows of the scope (one query), groups
and paginates the tenders in memory, then loads the full rows of the page (one
query). Pagination is 20 tenders per page, as before.

Indexes: `opportunities (companyId, opportunityId)` unique, `niches (companyId,
organismo, articleCode)` unique and `failed_tenders (companyId, failureId)`
unique all start with companyId, so they serve `companyId IN (…)`.
`company_configs` is read by primary key. `runs` has **no companyId index**
(the same as for the single-company list); /ejecuciones under Todas filters
`companyId IN` and orders by `startedAt`. Runs are about one per company per
day, so this is fine today. Follow-up (needs a migration, out of M6's
no-schema scope): `@@index([companyId, startedAt])` on Run.

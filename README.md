# Cribal

Plataforma multi-tenant que monitorea las publicaciones de compras estatales de
Uruguay (ARCE — comprasestatales.gub.uy), clasifica oportunidades de negocio con
IA y envía un resumen diario por email a cada empresa configurada.

Este repositorio contiene:

- **Fase 1**: setup del proyecto, esquema de base de datos, pipeline de
  procesamiento y digest por email.
- **Fase 2**: autenticación (NextAuth v5), dashboard, listado y detalle de
  oportunidades, e historial de ejecuciones. Multi-tenant: cada usuario solo ve
  los datos de su empresa.
- **Fase 3**: configuración self-service del pipeline, perfil de empresa, y
  generador de propuestas comerciales con IA (edición inline y exportación a Word).
- **Fase 4**: cron de Railway (endpoint protegido por token), registro público
  de empresas, panel de administración y aislamiento multi-tenant reforzado.
- **Fase 5**: enriquecimiento automático desde ARCE (fechas de cierre, ítems,
  contacto, pliego), timeline de vencimientos y alertas de urgencia, e
  inteligencia de mercado on-demand (adjudicaciones históricas, competidores y
  rangos de precio) con resumen de IA.

> Convención de idioma: todo el código, comentarios y nombres de variables en
> inglés. Todo el texto de cara al usuario (logs, contenido de emails, valores de
> strings en la base de datos) en español.

## Stack

- Next.js 14 (App Router) + TypeScript strict
- PostgreSQL + Prisma
- NextAuth v5 (autenticación por credenciales) + bcryptjs
- Anthropic SDK (`claude-sonnet-4-6`) — clasificación y generación de propuestas
- Resend (email)
- rss-parser (feeds RSS)
- docx + file-saver (exportación de propuestas a Word)
- node-cron (scheduling local para desarrollo)
- Tailwind CSS (UI)

## Setup local

1. Instalar dependencias:

   ```bash
   npm install
   ```

2. Crear el archivo `.env` (basado en `.env.example`):

   ```env
   DATABASE_URL=postgresql://...
   ANTHROPIC_API_KEY=sk-ant-...
   RESEND_API_KEY=re_...
   EMAIL_FROM=onboarding@resend.dev
   NEXTAUTH_SECRET=generate-with-openssl-rand-base64-32
   NEXTAUTH_URL=http://localhost:3000
   SEED_USER_PASSWORD=cribal2024
   ```

3. Aplicar el esquema a la base de datos y generar el cliente Prisma:

   ```bash
   npx prisma migrate dev --name init
   npx prisma generate
   ```

4. Cargar la empresa inicial (Tenarai LATAM), el usuario inicial y correr el
   pipeline:

   ```bash
   npm run seed        # empresa Tenarai LATAM
   npm run seed:user   # usuario marcelo.marino@infogain.com
   npm run pipeline    # ejecuta el pipeline
   ```

5. Levantar el dashboard e iniciar sesión en `/login`:

   ```bash
   npm run dev
   ```

## Scripts

| Script              | Descripción                                                   |
| ------------------- | ------------------------------------------------------------- |
| `npm run dev`       | Servidor de desarrollo Next.js                                |
| `npm run build`     | Build de producción                                           |
| `npm run start`     | Servidor de producción                                        |
| `npm run lint`      | ESLint                                                        |
| `npm run seed`      | Carga la configuración inicial de la empresa (Tenarai LATAM)  |
| `npm run seed:user` | Crea el usuario inicial (requiere `npm run seed` antes)       |
| `npm run pipeline`  | Ejecuta el pipeline para todas las empresas activas           |
| `npm run scheduler` | Scheduler local (L-V 20:00 Montevideo) para desarrollo        |
| `npm run billing:mp-check` | Prueba la cuenta de Mercado Pago (preapproval sin plan, sandbox); no escribe en la base |

## Pipeline

El pipeline (`src/lib/pipeline.ts`) ejecuta, por empresa:

1. Carga la configuración de la empresa.
2. Crea un registro `Run` con estado `RUNNING`.
3. Descarga los feeds RSS en paralelo.
4. Normaliza cada item a `NormalizedTender`.
5. Filtra por ventana de fechas (`lookbackDays`).
6. Deduplica dentro del run por `tenderId`.
7. Aplica filtros en secuencia (keywords → exclusiones → stage gate → duplicados
   en DB). Cada item se guarda como `RawPublication` con su resultado y razón.
8. Actualiza los contadores del run.
9. Clasifica los llamados que pasaron todos los filtros con Claude (en lotes de 20).
10. Guarda las oportunidades relevantes (`isRelevant && score >= minimumScore`).
11. Actualiza el contador de oportunidades guardadas.
12. Envía el digest por email.
13. Marca el run como `COMPLETED`.

## Dashboard (Fase 2)

Rutas protegidas por sesión (redirigen a `/login` si no hay sesión). Cada
consulta filtra por `companyId` — un usuario nunca ve datos de otra empresa.

| Ruta                    | Descripción                                              |
| ----------------------- | -------------------------------------------------------- |
| `/login`                | Login por credenciales                                   |
| `/register`             | Registro público de empresa (3 pasos)                    |
| `/`                     | Dashboard con métricas y oportunidades recientes         |
| `/oportunidades`        | Listado con filtros (estado, score, categoría, búsqueda) |
| `/oportunidades/[id]`   | Detalle de la oportunidad + panel de revisión            |
| `/ejecuciones`          | Historial de ejecuciones con todos los contadores        |
| `/ejecuciones/[id]`     | Embudo del pipeline + publicaciones crudas               |
| `/perfil`               | Perfil de empresa (usado para generar propuestas)        |
| `/configuracion`        | Edición self-service de todos los parámetros del pipeline |
| `/admin`                | Panel de administración (solo rol `ADMIN`)               |

La autenticación usa NextAuth v5 con estrategia JWT. El middleware usa una
configuración *edge-safe* (`src/lib/auth.config.ts`) que no importa Prisma ni
bcrypt; el proveedor de credenciales completo vive en `src/lib/auth.ts`.

## API

- `POST /api/runs` — dispara un run. Dos llamadores válidos:
  - **Cron de Railway**: header `Authorization: Bearer $CRON_SECRET` → corre
    todas las empresas activas.
  - **Usuario autenticado**: corre su propia empresa (los admins, cualquiera).

  Responde inmediatamente y ejecuta el pipeline en segundo plano.
- `GET /api/runs?companyId=xxx&limit=10` — historial de runs. Los usuarios
  regulares solo ven su empresa; los admins pueden filtrar por cualquiera.

## Enriquecimiento e inteligencia de mercado (Fase 5)

- **Enriquecimiento** (`src/lib/scraper/`): al guardarse una oportunidad, se
  descarga su página de detalle en ARCE (con `User-Agent: Mozilla/5.0
  (compatible; Cribal/1.0)`) y se extraen fechas de cierre/apertura, ítems con
  código de artículo, contacto y pliego. Es *fire-and-forget* — nunca bloquea el
  pipeline. También hay un botón "Actualizar datos ARCE" para re-enriquecer.
- **Urgencia** (`src/lib/pipeline/urgency.ts`, `src/lib/urgency-utils.ts`): días
  hábiles hasta el cierre, timeline de 14 días en el dashboard, sección
  "Atención requerida" y email de alerta cuando una oportunidad RELEVANTE cierra
  en ≤ 3 días hábiles.
- **Mercado** (`src/lib/scraper/market-intelligence.ts`): análisis on-demand
  (solo estados Relevante/Revisando). Busca adjudicaciones históricas por código
  de artículo o keyword, arma el mapa de competidores, estima rangos de precio
  (percentiles 25–75) y genera un resumen con Claude. Se ejecuta solo por acción
  explícita del usuario (tiene costo de API).

## Multi-tenant

Cada consulta a `Opportunity`, `Run`, `RawPublication` y `Proposal` se filtra por
`companyId`. `opportunityId` es único **por empresa** (`@@unique([companyId,
opportunityId])`), así que dos empresas pueden seguir el mismo llamado sin
colisionar. Los admins pueden ver datos de cualquier empresa vía el parámetro
`?companyId=` (`getEffectiveCompanyId` en `src/lib/tenant.ts`); los usuarios
regulares quedan siempre acotados a su empresa.

## Despliegue en Railway

1. **Servicio Next.js** — conectado al repo de GitHub, auto-deploy en cada push.
2. **PostgreSQL** — `DATABASE_URL` se inyecta automáticamente por Railway.
3. **Cron del pipeline** — corre **dentro del proceso Next.js** vía
   `instrumentation.ts` → `src/lib/pipeline-cron.ts` (node-cron), con schedule
   `0 12 * * 1-5` en `America/Montevideo` (12:00 Montevideo = 15:00 UTC). La hora
   se define en un solo lugar (`src/lib/schedule.ts`, por defecto 12:00) y se
   puede sobreescribir con la variable de entorno `PIPELINE_CRON_HOUR`. No requiere ningún servicio de cron
   externo ni `$CRON_SECRET` (que no expande en el start command de la imagen
   Docker). El endpoint `POST /api/runs` con `Authorization: Bearer $CRON_SECRET`
   sigue disponible para disparos manuales.

   > Cribal corre en una sola réplica de Railway, así que no hay riesgo de doble
   > ejecución. Si se escala a varias réplicas, agregar un lock en DB o un chequeo
   > de `lastSuccessfulRunAt` para evitar corridas duplicadas.

Variables de entorno a configurar en el dashboard de Railway:

```
ANTHROPIC_API_KEY=...
RESEND_API_KEY=...
EMAIL_FROM=Cribal <notificaciones@cribal.uy>   # remitente de todos los emails (dominio verificado en Resend)
EMAIL_REPLY_TO=                      # opcional: Reply-To (ej. soporte@cribal.uy); vacío = ninguno
NEXTAUTH_SECRET=...   # generar con `openssl rand -base64 32`
NEXTAUTH_URL=https://cribal.uy       # DEBE ser igual a NEXT_PUBLIC_SITE_URL (mismo origen)
CRON_SECRET=...       # generar con `openssl rand -base64 32`

# Landing (marketing) — opcionales
LEADS_NOTIFY_EMAIL=...               # recibe un aviso por cada lead del landing
LANDING_OCDS_LIVE=false              # true = copy OCDS/tiempo real; default: "días hábiles"
NEXT_PUBLIC_PLAUSIBLE_DOMAIN=...     # dominio para analítica Plausible (sin cookies); vacío = desactivado
NEXT_PUBLIC_SITE_URL=https://cribal.uy  # origen público (canonical, sitemap, robots, JSON-LD, links de emails)
```

> **Host canónico.** `NEXT_PUBLIC_SITE_URL` es el único origen público: todos los
> links absolutos (emails, sitemap, robots, JSON-LD) se arman con `getSiteUrl()`.
> `NEXTAUTH_URL` debe ser idéntico (mismo esquema + host). El middleware
> redirige con 301 cualquier request que llegue al host viejo de Railway
> (`*.up.railway.app`) al mismo path en el host canónico.

> El cliente de Prisma se genera automáticamente en `postinstall`. Recordá correr
> `npx prisma migrate deploy` contra la base de producción para aplicar las
> migraciones.

## Cobro con Mercado Pago (PAG1)

Suscripciones con tarjeta vía Mercado Pago (preapproval **sin plan**: Cribal
nunca ve datos de tarjeta). Todo lo nuevo está detrás de `BILLING_ENABLED`
(default `false`): sin la variable no aparece la página **Plan y facturación**
(`/plan`) ni se puede crear una suscripción; el webhook igual responde 200.
La activación manual desde `/admin` sigue funcionando igual (queda marcada
`activationSource = MANUAL` y el job de cobros nunca la toca).

- **Webhook** (configurarlo en la aplicación de Mercado Pago, eventos
  *Suscripciones* — `subscription_preapproval` y
  `subscription_authorized_payment`): `https://cribal.uy/api/billing/mp/webhook`.
  Firma HMAC-SHA256 con `MP_WEBHOOK_SECRET` (inválida → 401). Cada recurso se
  vuelve a leer de la API de Mercado Pago; el cuerpo nunca se usa como fuente.
- **Job diario** (09:00 Montevideo, antes del de pruebas): reintenta
  notificaciones sin procesar, activa las pruebas/cortesías cuya suscripción
  arrancó, vence (`EXPIRED`) lo impago pasado `BILLING_GRACE_DAYS` y cancela
  (`CANCELED`) lo cancelado al terminar el período pagado.
- **Respaldo del webhook** (PAG1.5): no dependemos solo de la notificación.
  Una suscripción pendiente creada hace más de un minuto se vuelve a leer de la
  API de Mercado Pago al cargar `/plan` y mientras el pagador vuelve del checkout
  (como máximo cada 30 s por suscripción); el job de las 09:00 relee todas las
  pendientes y activas. Mismo código que el webhook, idempotente. A mano:
  `npm run billing:sync` (dry-run), `npm run billing:sync -- --apply`,
  `npm run billing:sync -- --sub <id> [--apply]`.
- **Chequeo de la cuenta**: `MP_ACCESS_TOKEN=TEST-… MP_TEST_PAYER_EMAIL=… npm run billing:mp-check`
  crea dos preapprovals de prueba (mensual y anual, USD 35,38) e imprime id,
  estado e `init_point`, o el error completo (`BILLING_CHECK_CURRENCY=UYU` para
  probar en pesos). No escribe en la base.

### Precios en USD, cobro en pesos (PAG1.2)

Mercado Pago Uruguay **rechaza preapprovals en USD** (`Invalid field ->
auto_recurring.currency_id`) y acepta UYU. Los precios se definen y se muestran
en dólares (catálogo de PAG1, + IVA 22%) y se cobran en pesos:
`montoUYU = round2(montoUSD_con_IVA × cotización BCU)`.

- **Cotizaciones BCU** (`fx_rates`): job diario 09:30 Montevideo trae el último
  día hábil publicado (3 intentos) y lo guarda de forma idempotente. Serie por
  `BILLING_FX_SERIES` (default `USD_INTERBANK_BUY`: dólar interbancario, compra —
  moneda BCU 2225, campo TCC). Si la última cotización guardada tiene más de
  `BILLING_FX_MAX_AGE_DAYS` días no se usa: alerta a `ADMIN_ALERT_EMAIL` y no se
  dan altas ni se tocan montos.
- **Antes de cada cobro** (job 06:00): para cada suscripción autorizada cuyo
  `next_payment_date` (leído en Mercado Pago) cae dentro de
  `BILLING_FX_UPDATE_WINDOW_HOURS`, recalcula el monto en pesos (con los
  clientes extra de Socio) y, si cambió, hace `PUT
  auto_recurring.transaction_amount`. Si Mercado Pago lo rechaza: log completo,
  alerta y reintento en la corrida siguiente.
- Scripts: `npm run fx:backfill -- --days 30` (carga histórica) y
  `npm run fx:check` (consulta el BCU y muestra la cotización vigente).
- **Tope de variación** (PAG1.3): Mercado Pago acepta cualquier cambio de monto
  (verificado en sandbox: +2%, +30% y ×3 sobre un preapproval), así que el
  control es nuestro. `BILLING_FX_MAX_CHANGE_PCT` (default 10): una cotización
  nueva que se aleja más que eso de la anterior guardada no se guarda ni se usa
  (alerta con ambos valores); y el job de las 06:00 no hace el PUT si el monto
  nuevo se aleja más que eso del actual en Mercado Pago (alerta y queda el
  actual). En Socio solo cuenta la parte de la cotización: sumar o sacar
  clientes nunca dispara el tope.
- Restricciones de Mercado Pago al cambiar el monto: `MP_ACCESS_TOKEN=TEST-… MP_TEST_PAYER_EMAIL=… npm run billing:mp-amount-check`
  prueba +2%, +30% y ×3 sobre un preapproval de prueba (o uno existente con
  `-- --pre <id>` / `MP_CHECK_PREAPPROVAL_ID`), imprime cada respuesta y al
  final SIEMPRE restaura el monto original. Para fijar un monto a mano:
  `npm run billing:mp-amount-check -- --pre <id> --restore 1470.82`.
- Las variables `BILLING_UYU_*` de PAG1 **ya no se usan** (se ignoran si
  quedaron definidas).

```
BILLING_ENABLED=false            # true = página /plan, alta de suscripciones y job de cobros
BILLING_CURRENCY=UYU             # moneda de COBRO (UYU; USD solo si MP lo aceptara, sin conversión)
BILLING_PRICE_CURRENCY=USD       # moneda de los precios (catálogo); siempre USD
BILLING_VAT_RATE=0.22            # IVA (0.22 = 22%)
BILLING_LAUNCH_PRICE=false       # true = Empresa anual a precio de lanzamiento (USD 249 en vez de 290)
BILLING_GRACE_DAYS=5             # días de acceso después de un cobro rechazado
BILLING_FX_SERIES=USD_INTERBANK_BUY   # USD_INTERBANK_BUY | USD_INTERBANK_SELL | BCU:<código>:<TCC|TCV>
BILLING_FX_MAX_AGE_DAYS=5        # días corridos: más vieja que esto, la cotización no se usa
BILLING_FX_UPDATE_WINDOW_HOURS=48     # ventana antes del próximo cobro para actualizar el monto
BILLING_FX_MAX_CHANGE_PCT=10     # % máximo de variación de cotización / monto; más que eso no se aplica y se alerta
MP_ACCESS_TOKEN=APP_USR-...      # access token de Mercado Pago (TEST-... en sandbox)
MP_WEBHOOK_SECRET=...            # clave secreta de las notificaciones (panel de Mercado Pago)
MP_ENV=sandbox                   # sandbox | production
MP_TEST_PAYER_EMAIL=...          # sandbox: comprador de prueba; con MP_ENV=sandbox el alta lo usa como payer_email (obligatorio)
```

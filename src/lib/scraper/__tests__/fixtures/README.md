# ARCE fixtures (trimmed)

`tender-1389707-llamado.html` follows the REAL /mostrar-llamado/1 HTML of
1389707 (7044/2026) pasted from production (tags, classes, order and the
`&nbsp;` in "Ítem Nº&nbsp;N"; item 3's quantity is not in the paste and is
illustrative). Every other fixture uses that same item pattern:

    div.row.item.paginator-items
      div.row > div.col-md-12
        div.desc-item  (h3 heading, supplier, "Variación" / price lists)
        table.features-table  (caption "Características del Ítem Nº X",
                               rows td.col-md-3 | td.col-md-9)

On award pages the caption number does not follow the item number, so it is
never used. Prices/suppliers of 1393634 items 1/3, and the LA 9/2026, Fiscalía
and MTOP pages, are modelled from market:sample outputs, not raw captures.
Replace them with real pages saved by

    npm run market:sample -- <opportunity id> --save-html <dir>

- `tender-cm-7-2026-items.html`: items 1, 4 and 23 of Convenio Marco 7/2026 UACM - ARCE
  ("Adquisición de Electrodomésticos"), rebuilt from the page text in the markup of
  `tender-1389707-llamado.html` ("Moneda:" instead of "Cantidad:", labels with " (*)",
  "Características obligatorias"). Empty values are an empty `<strong> </strong>`, as in the
  real page (confirmed: no icon) — an EMPTY condition, i.e. no restriction.

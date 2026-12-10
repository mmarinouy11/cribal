# ARCE fixtures (trimmed)

Modelled on the `npm run market:sample` outputs of 7044/2026 (1389707),
90044/2026 (1389472), awards 1383180 (BICLIMA), 1393634 and 1385411, and on
LA 9/2026 / Fiscalía / MTOP 37/2026. The structure follows what those outputs
show — each item's characteristics are in a modal titled "Características del
Ítem Nº X" that sits OUTSIDE the item block, opened from the block
(data-target / data-bs-target / href); on award pages the modal number does not
follow the item number (block "Ítem Nº 5" → "Características del Ítem Nº 2").

These are NOT raw captures: the raw outputs were not available to the
developer. Replace them with real pages saved by

    npm run market:sample -- <opportunity id> --save-html <dir>

(keep only the item blocks, the characteristics modals and the summary list).

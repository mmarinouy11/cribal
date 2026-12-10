# Tender conditions fixtures

- `pliego-muestra.txt` is a SAMPLE, not a real pliego: no real pliego text was reachable from the
  development sandbox (ARCE is blocked there and no extracted text exists in the local databases).
  It follows the usual structure of an ARCE "Pliego de Condiciones Particulares" (objeto, cotización,
  garantías, plazos, apertura, evaluación) with the typical Uruguayan wording, accents and line breaks
  that the verification has to cope with. Replace it with a real one saved by
  `SAVE_TEXT=<dir> IDS=<id> npm run conditions:backfill`.
- `respuesta-modelo.json` simulates the model's tool input for that text: every quote is copied
  from it (with different case / accents / spacing) except the one of "certificado-iso-9001",
  which is invented on purpose and must end up verified=false.

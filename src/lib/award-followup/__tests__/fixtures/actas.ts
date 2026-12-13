// Real SICE opening records (actas de apertura), as their PDF text reads.

/** Compra Directa 7044/2026 (1389707), Corte Electoral: 4 offerers. */
export const ACTA_7044 = `Corte Electoral - Corte Electoral
09/12/26 12:00 PM
En el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa
número 7044 de 2026, Adquisición e instalación de equipos de aire acondicionado para
Montevideo e interior del país según detalle adjunto..
Presentaron ofertas:
ACTA DE APERTURA
Tipo Nro. Documento Nombre Proveedor
RUT 216526000014 BICLIMA SRL
RUT 130188730018 ELDUAYEN VALLEJO PABLO FEDERICO
RUT 215506910017 ELECTROAIRE SRL
RUT 215943360014 GASTELUMENDI MARQUEZ ALEJANDRO JOSE
Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace
http://www.comprasestatales.gub.uy/sice/login/1389707`

/** Compra Directa 128/2026 (1391105), Policía Caminera: 12 offerers. */
export const ACTA_128 = `Ministerio del Interior - Dirección Nacional de Policía Caminera
08/12/26 10:00 AM
En el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa
número 128 de 2026, Adquisición de electrodomésticos varios - FAVOR COTIZAR SEGÚN
PLIEGO Y AJUSTARSE A EL -.
Presentaron ofertas:
ACTA DE APERTURA
Tipo Nro. Documento Nombre Proveedor
RUT 040099750014 BARBADOS S A
RUT 212901670010 BIDALCOR SOCIEDAD ANONIMA
RUT 212040370018 CERAMICAS CASTRO S A
RUT 211223070015 CONAGRO LIMITADA
RUT 080062780016 J S LTDA
RUT 216577410015 MENASOL SOCIEDAD ANONIMA
RUT 211454500015 MERCOLUZ S A
RUT 216549380018 NALFER S.A.
RUT 190248260016 PEDRAGOSA FERNANDEZ ALFONSO JAVIER
RUT 213435620015 PREGHENELLA CURBELO GERARDO ALEJANDRO
RUT 212319150018 SCALABRINI DE MAINE JORGE DANIEL
RUT 210908930011 TERCIR S R L
Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace
http://www.comprasestatales.gub.uy/sice/login/1391105`

/** Compra Directa 69/2026 (1389491), INISA: 19 offerers. */
export const ACTA_69 = `Instituto Nacional de Inclusion Social Adolescente - Instituto Nacional
de Inclusion Social Adolescente
04/12/26 10:00 AM
En el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa
número 69 de 2026, ADQUISICION DE ELECTRODOMESTICOS .
Presentaron ofertas:
ACTA DE APERTURA
Tipo Nro. Documento Nombre Proveedor
RUT 213808530016 ACLAN S.A.
RUT 216293620015 BALANIR SOCIEDAD ANONIMA
RUT 040099750014 BARBADOS S A
RUT 212901670010 BIDALCOR SOCIEDAD ANONIMA
RUT 218162530019 CABRERA CERRATO ANDRES
RUT 220672660013 CANGURORP SAS
RUT 212040370018 CERAMICAS CASTRO S A
RUT 211599370015 CERNY S A
RUT 212209280014 D Y D S A
RUT 080062780016 J S LTDA
RUT 219079460015 MAAMATZ SAS
RUT 216577410015 MENASOL SOCIEDAD ANONIMA
RUT 211454500015 MERCOLUZ S A
RUT 216549380018 NALFER S.A.
RUT 211746860011 PUNKTAL S A
RUT 215070200018 SONIBEL SOCIEDAD ANONIMA
RUT 210908930011 TERCIR S R L
RUT 212509200016 VANTEC LTDA
RUT 210849440017 WALAN LTDA
Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace
http://www.comprasestatales.gub.uy/sice/login/1389491`

/**
 * What pdf-parse really returns for the CD 7044/2026 record laid out as SICE's
 * report PDF (fixtures/table-pdf.ts): the cells of a row are joined WITHOUT a
 * space. The text the follow-up's parser actually sees.
 */
export const ACTA_7044_PDF_TEXT =
  'Corte Electoral - Corte Electoral\n09/12/2612:00 PM\nEn el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa\n' +
  'número 7044 de 2026, Adquisición e instalación de equipos de aire acondicionado para\nMontevideo e interior del país según detalle adjunto..\n' +
  'Presentaron ofertas:ACTA DE APERTURA\nTipoNro. DocumentoNombre Proveedor\nRUT216526000014BICLIMA SRL\nRUT130188730018ELDUAYEN VALLEJO PABLO FEDERICO\n' +
  'RUT215506910017ELECTROAIRE SRL\nRUT215943360014GASTELUMENDI MARQUEZ ALEJANDRO JOSE\n' +
  'Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace\nhttp://www.comprasestatales.gub.uy/sice/login/1389707'

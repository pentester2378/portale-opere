'use strict';
// Validazione dei dati in ingresso delle API (CP1-CRUD). Le regole ricalcano i vincoli del
// database (migration 001): un dato rifiutato qui sarebbe rifiutato anche da PostgreSQL,
// ma il client riceve un 400 con il campo sbagliato invece di un errore generico.

class ErroreValidazione extends Error {
  constructor(campi) {
    super('dati non validi');
    this.campi = campi;
  }
}

const testo = (min, max) => (v) => {
  if (typeof v !== 'string') return [undefined, 'deve essere un testo'];
  const t = v.trim();
  if (t.length < min || t.length > max) return [undefined, `da ${min} a ${max} caratteri`];
  return [t];
};
const formato = (re, descrizione) => (v) => (typeof v === 'string' && re.test(v) ? [v] : [undefined, descrizione]);
const intero = (min, max) => (v) => (Number.isInteger(v) && v >= min && v <= max ? [v] : [undefined, `intero da ${min} a ${max}`]);
const booleano = (v) => (typeof v === 'boolean' ? [v] : [undefined, 'deve essere true o false']);
const data = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return [undefined, 'data nel formato AAAA-MM-GG'];
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? [v] : [undefined, 'data inesistente'];
};
// Importi come testo decimale ("1250.40") o numero: NUMERIC(12,2), mai negativi, mai in virgola mobile nel database.
const importo = (v) => {
  const s = typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : v;
  return typeof s === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(s) ? [s] : [undefined, 'importo da 0 a 9999999999.99, al massimo 2 decimali'];
};
const idRiferimento = intero(1, 2147483647);

// schema: { campo: [regola, obbligatorio, valorePredefinito] }
function valida(schema, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ErroreValidazione({ corpo: 'atteso un oggetto JSON' });
  const campi = {};
  const valori = {};
  // Campi non previsti: i nomi inviati dal client finiscono in un elenco, mai come chiavi di un
  // oggetto (evita la remote property injection, CodeQL js/remote-property-injection, e chiavi
  // come __proto__ o constructor). Object.hasOwn ignora le proprieta' ereditate dal prototipo.
  const estranei = Object.keys(body).filter((k) => !Object.hasOwn(schema, k));
  if (estranei.length > 0) campi.campi_non_ammessi = estranei.slice(0, 20).map((k) => k.slice(0, 64)).join(', ');
  for (const [k, [regola, obbligatorio, predefinito]] of Object.entries(schema)) {
    if (body[k] === undefined) {
      if (obbligatorio) campi[k] = 'obbligatorio';
      else if (predefinito !== undefined) valori[k] = typeof predefinito === 'function' ? predefinito() : predefinito;
      continue;
    }
    const [valore, errore] = regola(body[k]);
    if (errore) campi[k] = errore;
    else valori[k] = valore;
  }
  if (Object.keys(campi).length > 0) throw new ErroreValidazione(campi);
  return valori;
}

// Validazione parziale per PATCH: solo i campi inviati, con le stesse regole di valida().
// Corpo vuoto, campi sconosciuti o valori non validi: 400. Nessun valore predefinito, nessun
// campo obbligatorio; null non e' ammesso (per svuotare la descrizione si invia "").
function validaParziale(schema, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ErroreValidazione({ corpo: 'atteso un oggetto JSON' });
  const campi = {};
  const valori = {};
  const estranei = Object.keys(body).filter((k) => !Object.hasOwn(schema, k));
  if (estranei.length > 0) campi.campi_non_ammessi = estranei.slice(0, 20).map((k) => k.slice(0, 64)).join(', ');
  for (const [k, [regola]] of Object.entries(schema)) {
    if (body[k] === undefined) continue;
    const [valore, errore] = regola(body[k]);
    if (errore) campi[k] = errore;
    else valori[k] = valore;
  }
  if (Object.keys(campi).length === 0 && Object.keys(valori).length === 0) campi.corpo = 'nessun campo da modificare';
  if (Object.keys(campi).length > 0) throw new ErroreValidazione(campi);
  return valori;
}

const oggi = () => new Date().toISOString().slice(0, 10);

const schemi = {
  tipologia: { nome: [testo(2, 60), true] },
  associato: {
    codice_associato: [formato(/^ASS-[0-9]{6}$/, 'formato ASS-NNNNNN'), true],
    nome: [testo(2, 120), true],
    email: [formato(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/, 'indirizzo email non valido'), true],
    data_iscrizione: [data, false, oggi],
    attivo: [booleano, false, true],
  },
  opera: {
    codice_opera: [formato(/^OPR-[0-9]{6}$/, 'formato OPR-NNNNNN'), true],
    titolo: [testo(1, 200), true],
    descrizione: [(v) => (typeof v === 'string' && v.length <= 2000 ? [v] : [undefined, 'testo fino a 2000 caratteri']), false, ''],
    tipologia_id: [idRiferimento, true],
    associato_id: [idRiferimento, true],
    anno: [intero(1800, 2100), true],
    diritti_maturati: [importo, false, '0.00'],
  },
};

// Identificativo nel percorso (/api/opere/:id): solo cifre, altrimenti la risorsa non esiste.
const idPercorso = (v) => (/^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= 2147483647 ? Number(v) : null);

module.exports = { valida, validaParziale, schemi, idPercorso, ErroreValidazione };

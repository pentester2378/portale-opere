'use strict';
// Accesso ai dati di tipologie, associati e opere (CP1-CRUD).
// Tutte le query sono parametrizzate ($1, $2, ...): nessun valore dell'utente entra nel testo SQL.
// Ogni scrittura e la sua riga di audit stanno nella stessa transazione (capitolo 15.1).

// Esegue fn(client) in una transazione e scrive l'audit prima del COMMIT.
async function inTransazione(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const risultato = await fn(client);
    await client.query('COMMIT');
    return risultato;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// L'audit registra chi, cosa e su quale riga; i dettagli contengono solo i nomi dei campi, mai i valori.
function audit(client, actorId, action, entityType, entityId, details) {
  return client.query(
    'INSERT INTO audit_log (actor_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)',
    [actorId, action, entityType, entityId, JSON.stringify(details)]);
}

// Descrizione di ogni risorsa: tabella, colonne scrivibili, colonne lette, ordinamento.
const RISORSE = {
  tipologia: {
    tabella: 'tipologie',
    colonne: ['nome'],
    select: 'SELECT id::int AS id, nome FROM tipologie',
    ordine: 'nome',
  },
  associato: {
    tabella: 'associati',
    colonne: ['codice_associato', 'nome', 'email', 'data_iscrizione', 'attivo'],
    select: `SELECT id::int AS id, codice_associato, nome, email, to_char(data_iscrizione, 'YYYY-MM-DD') AS data_iscrizione, attivo
             FROM associati`,
    ordine: 'codice_associato',
  },
  opera: {
    tabella: 'opere',
    colonne: ['codice_opera', 'titolo', 'descrizione', 'tipologia_id', 'associato_id', 'anno', 'diritti_maturati'],
    select: `SELECT o.id::int AS id, o.codice_opera, o.titolo, o.descrizione, o.tipologia_id::int AS tipologia_id,
               t.nome AS tipologia, o.associato_id::int AS associato_id, a.codice_associato, a.nome AS associato,
               o.anno, o.diritti_maturati::text AS diritti_maturati
             FROM opere o JOIN tipologie t ON t.id = o.tipologia_id JOIN associati a ON a.id = o.associato_id`,
    ordine: 'o.codice_opera',
  },
};

const aliasId = (tipo) => (tipo === 'opera' ? 'o.id' : 'id');

async function elenca(pool, tipo) {
  const r = RISORSE[tipo];
  return (await pool.query(`${r.select} ORDER BY ${r.ordine}`)).rows;
}

async function leggi(pool, tipo, id) {
  const r = RISORSE[tipo];
  return (await pool.query(`${r.select} WHERE ${aliasId(tipo)} = $1`, [id])).rows[0] || null;
}

// Ricerca delle opere: testo nel titolo (LIKE con i caratteri jolly dell'utente neutralizzati),
// filtri per tipologia e associato, paginazione limitata.
const ORDINAMENTI_OPERE = Object.freeze({
  __proto__: null,
  codice: 'o.codice_opera',
  titolo: 'o.titolo, o.codice_opera',
  anno: 'o.anno, o.codice_opera',
});

// Verso scelto dall'utente: solo questi due testi entrano nella query.
const VERSI = Object.freeze({ __proto__: null, asc: 'ASC', desc: 'DESC' });

async function cercaOpere(pool, { q, tipologiaId, associatoId, limite, scarto, ordina, verso }) {
  const r = RISORSE.opera;
  const condizioni = [];
  const parametri = [];
  if (q) {
    parametri.push(`%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`);
    condizioni.push(`lower(o.titolo) LIKE $${parametri.length} ESCAPE '\\'`);
  }
  if (tipologiaId) { parametri.push(tipologiaId); condizioni.push(`o.tipologia_id = $${parametri.length}`); }
  if (associatoId) { parametri.push(associatoId); condizioni.push(`o.associato_id = $${parametri.length}`); }
  const where = condizioni.length ? `WHERE ${condizioni.join(' AND ')}` : '';
  parametri.push(limite, scarto);
  // Ordinamento scelto dall'utente: solo colonne di un elenco fisso, mai il testo ricevuto.
  // Valore sconosciuto: ordinamento predefinito (codice dell'opera).
  const ordine = (ORDINAMENTI_OPERE[ordina] ?? r.ordine).split(', ').map((c) => `${c} ${VERSI[verso] ?? 'ASC'}`).join(', ');
  const sql = `${r.select} ${where} ORDER BY ${ordine} LIMIT $${parametri.length - 1} OFFSET $${parametri.length}`;
  return (await pool.query(sql, parametri)).rows;
}

async function crea(pool, tipo, valori, actorId) {
  const r = RISORSE[tipo];
  const cols = r.colonne;
  return inTransazione(pool, async (client) => {
    const segnaposto = cols.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await client.query(
      `INSERT INTO ${r.tabella} (${cols.join(', ')}) VALUES (${segnaposto}) RETURNING id::int AS id`,
      cols.map((c) => valori[c]));
    await audit(client, actorId, 'create', tipo, rows[0].id, { campi: cols });
    return rows[0].id;
  });
}

async function aggiorna(pool, tipo, id, valori, actorId) {
  const r = RISORSE[tipo];
  const cols = r.colonne;
  return inTransazione(pool, async (client) => {
    const set = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
    const extra = tipo === 'opera' ? ', updated_at = now()' : '';
    const { rowCount } = await client.query(
      `UPDATE ${r.tabella} SET ${set}${extra} WHERE id = $${cols.length + 1}`,
      [...cols.map((c) => valori[c]), id]);
    if (rowCount === 0) return false;
    await audit(client, actorId, 'update', tipo, id, { campi: cols });
    return true;
  });
}

// PATCH: aggiorna solo le colonne presenti in valori (gia' validati). I nomi delle colonne
// vengono dalla lista fissa della risorsa, mai dal client.
async function aggiornaParziale(pool, tipo, id, valori, actorId) {
  const r = RISORSE[tipo];
  const cols = r.colonne.filter((c) => Object.hasOwn(valori, c));
  if (cols.length === 0) throw new Error('nessuna colonna da aggiornare');
  return inTransazione(pool, async (client) => {
    const set = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
    const extra = tipo === 'opera' ? ', updated_at = now()' : '';
    const { rowCount } = await client.query(
      `UPDATE ${r.tabella} SET ${set}${extra} WHERE id = $${cols.length + 1}`,
      [...cols.map((c) => valori[c]), id]);
    if (rowCount === 0) return false;
    await audit(client, actorId, 'update', tipo, id, { campi: cols, parziale: true });
    return true;
  });
}

async function elimina(pool, tipo, id, actorId) {
  const r = RISORSE[tipo];
  return inTransazione(pool, async (client) => {
    const { rowCount } = await client.query(`DELETE FROM ${r.tabella} WHERE id = $1`, [id]);
    if (rowCount === 0) return false;
    await audit(client, actorId, 'delete', tipo, id, {});
    return true;
  });
}

module.exports = { elenca, leggi, cercaOpere, crea, aggiorna, aggiornaParziale, elimina, RISORSE };

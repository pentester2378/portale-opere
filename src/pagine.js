'use strict';
// Pagine EJS del Portale (CP1-UI): opere (elenco, ricerca, dettaglio, form admin) e audit.
// Stesse query e stessa validazione delle API (src/archivio.js, src/validazione.js); form HTML
// senza JavaScript, schema Post/Redirect/Get, token CSRF in ogni form (controllato in src/app.js).
const express = require('express');
const archivio = require('./archivio');
const { valida, schemi, idPercorso, ErroreValidazione } = require('./validazione');

const PER_PAGINA = 20;
const CAMPI_OPERA = Object.keys(schemi.opera);

// Dal form arrivano solo testi: gli identificativi e l'anno diventano numeri se sono cifre,
// altrimenti restano testo e la validazione li rifiuta. Si prendono solo i campi dell'opera
// (il campo _csrf e qualsiasi altro campo inviato restano fuori).
function operaDalForm(body) {
  const dati = {};
  for (const campo of CAMPI_OPERA) {
    if (!Object.hasOwn(body, campo)) continue;
    const v = body[campo];
    if (['tipologia_id', 'associato_id', 'anno'].includes(campo) && typeof v === 'string' && /^[0-9]{1,10}$/.test(v)) {
      dati[campo] = Number(v);
    } else if (campo === 'descrizione' && v === '') {
      continue;
    } else {
      dati[campo] = v;
    }
  }
  return dati;
}

function createPagine(pool, requireRole) {
  const r = express.Router();
  const lettura = requireRole('admin', 'user');
  const admin = requireRole('admin');

  const scelte = async () => ({
    tipologie: await archivio.elenca(pool, 'tipologia'),
    associati: await archivio.elenca(pool, 'associato'),
  });
  const nonTrovata = (res) => res.status(404).render('errore', { titolo: 'Non trovata', messaggio: "L'opera richiesta non esiste." });

  // Elenco con ricerca nel titolo, filtri e paginazione. Parametri non validi: si ignorano.
  r.get('/opere', lettura, async (req, res) => {
    const testo = (v) => (typeof v === 'string' ? v.trim().slice(0, 60) : '');
    const q = testo(req.query.q);
    const tipologiaId = typeof req.query.tipologia_id === 'string' ? idPercorso(req.query.tipologia_id) : null;
    const associatoId = typeof req.query.associato_id === 'string' ? idPercorso(req.query.associato_id) : null;
    const pagina = typeof req.query.pagina === 'string' && /^[1-9][0-9]{0,3}$/.test(req.query.pagina) ? Number(req.query.pagina) : 1;
    const ordina = testo(req.query.ordina);
    const codice = testo(req.query.codice);
    const righe = await archivio.cercaOpere(pool, { q, codice, tipologiaId, associatoId, ordina, limite: PER_PAGINA + 1, scarto: (pagina - 1) * PER_PAGINA });
    res.render('opere-elenco', {
      opere: righe.slice(0, PER_PAGINA),
      altre: righe.length > PER_PAGINA,
      filtri: { q, tipologiaId, associatoId },
      pagina,
      ...(await scelte()),
    });
  });

  r.get('/opere/nuova', admin, async (req, res) => {
    res.render('opera-form', { opera: { descrizione: '', diritti_maturati: '0.00' }, errori: {}, azione: '/opere', ...(await scelte()) });
  });

  r.post('/opere', admin, async (req, res) => {
    const dati = operaDalForm(req.body);
    try {
      const id = await archivio.crea(pool, 'opera', valida(schemi.opera, dati), req.user.id);
      res.redirect(303, `/opere/${id}`);
    } catch (e) {
      const errori = erroriPerForm(e);
      if (!errori) throw e;
      res.status(400).render('opera-form', { opera: dati, errori, azione: '/opere', ...(await scelte()) });
    }
  });

  r.get('/opere/:id', lettura, async (req, res) => {
    const id = idPercorso(req.params.id);
    const opera = id && await archivio.leggi(pool, 'opera', id);
    if (!opera) return nonTrovata(res);
    res.render('opera-dettaglio', { opera });
  });

  r.get('/opere/:id/modifica', admin, async (req, res) => {
    const id = idPercorso(req.params.id);
    const opera = id && await archivio.leggi(pool, 'opera', id);
    if (!opera) return nonTrovata(res);
    res.render('opera-form', { opera, errori: {}, azione: `/opere/${id}`, ...(await scelte()) });
  });

  r.post('/opere/:id', admin, async (req, res) => {
    const id = idPercorso(req.params.id);
    if (!id) return nonTrovata(res);
    const dati = operaDalForm(req.body);
    try {
      if (!await archivio.aggiorna(pool, 'opera', id, valida(schemi.opera, dati), req.user.id)) return nonTrovata(res);
      res.redirect(303, `/opere/${id}`);
    } catch (e) {
      const errori = erroriPerForm(e);
      if (!errori) throw e;
      res.status(400).render('opera-form', { opera: { ...dati, id }, errori, azione: `/opere/${id}`, ...(await scelte()) });
    }
  });

  // Eliminazione in due tempi: pagina di conferma (GET) e form con token CSRF (POST).
  r.get('/opere/:id/elimina', admin, async (req, res) => {
    const id = idPercorso(req.params.id);
    const opera = id && await archivio.leggi(pool, 'opera', id);
    if (!opera) return nonTrovata(res);
    res.render('opera-elimina', { opera });
  });

  r.post('/opere/:id/elimina', admin, async (req, res) => {
    const id = idPercorso(req.params.id);
    if (!id || !await archivio.elimina(pool, 'opera', id, req.user.id)) return nonTrovata(res);
    res.redirect(303, '/opere');
  });

  // Ultimi 200 eventi di audit, ora in UTC. I dettagli contengono solo nomi di campi o l'utente tentato.
  r.get('/admin/audit', admin, async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.id::int AS id, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS quando,
              u.username, a.action, a.entity_type, a.entity_id::int AS entity_id, a.details
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.id DESC LIMIT 200`);
    res.render('admin-audit', { eventi: rows });
  });

  return r;
}

// Errori da mostrare nel form: validazione (per campo) e vincoli del database (codice duplicato,
// riferimento inesistente). Qualsiasi altro errore prosegue verso il gestore generale (500).
function erroriPerForm(e) {
  if (e instanceof ErroreValidazione) return e.campi;
  if (e.code === '23505') return { codice_opera: 'esiste gia\' un\'opera con questo codice' };
  if (e.code === '23503') return { tipologia_id: 'tipologia o associato inesistente' };
  return null;
}

module.exports = { createPagine };

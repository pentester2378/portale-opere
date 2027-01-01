'use strict';
// API JSON del Portale (CP1-CRUD): tipologie, associati, opere.
// Lettura: ruoli admin e user. Scrittura: solo admin, con token CSRF nell'header X-CSRF-Token.
// Contratto: openapi.json nella radice del repository, servito agli utenti autenticati.
const path = require('node:path');
const express = require('express');
const archivio = require('./archivio');
const { valida, validaParziale, schemi, idPercorso, ErroreValidazione } = require('./validazione');

const OPENAPI = path.join(__dirname, '..', 'openapi.json');

// Codici di PostgreSQL tradotti in risposte HTTP comprensibili.
function erroreDatabase(e) {
  if (e.code === '23505') return [409, 'esiste gia\' una risorsa con lo stesso codice o nome'];
  if (e.code === '23503') return [409, 'riferimento non valido o risorsa ancora in uso'];
  if (e.code === '23514' || e.code === '22P02' || e.code === '22003') return [400, 'dati non validi'];
  return null;
}

function createApi(pool) {
  const api = express.Router();
  // JSON solo per le API, al massimo 10 kB; gli errori di parsing arrivano al gestore qui sotto.
  api.use(express.json({ limit: '10kb' }));

  const richiedi = (...ruoli) => (req, res, next) => {
    if (!req.user) return res.status(401).json({ errore: 'autenticazione richiesta' });
    if (!ruoli.includes(req.user.role)) return res.status(403).json({ errore: 'ruolo non autorizzato' });
    next();
  };
  const lettura = richiedi('admin', 'user');
  const scrittura = richiedi('admin');

  // Sessione corrente e token CSRF per i client delle API (anche lo scanner DAST autenticato).
  api.get('/sessione', lettura, (req, res) => {
    res.json({ username: req.user.username, ruolo: req.user.role, csrf: req.session.csrf });
  });

  api.get('/openapi.json', lettura, (req, res) => res.type('application/json').sendFile(OPENAPI));

  // Ricerca e filtri delle opere.
  api.get('/opere', lettura, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    const filtro = (nome) => {
      const v = req.query[nome];
      if (v === undefined) return null;
      const id = typeof v === 'string' ? idPercorso(v) : null;
      if (id === null) throw new ErroreValidazione({ [nome]: 'identificativo non valido' });
      return id;
    };
    const numero = (nome, predefinito, max) => {
      const v = req.query[nome];
      if (v === undefined) return predefinito;
      const n = typeof v === 'string' && /^[0-9]{1,6}$/.test(v) ? Number(v) : NaN;
      if (!(n >= 0 && n <= max)) throw new ErroreValidazione({ [nome]: `intero da 0 a ${max}` });
      return n;
    };
    const codice = typeof req.query.codice === 'string' ? req.query.codice.trim().slice(0, 40) : '';
    const righe = await archivio.cercaOpere(pool, {
      q,
      codice,
      tipologiaId: filtro('tipologia_id'),
      associatoId: filtro('associato_id'),
      limite: Math.max(1, numero('limit', 50, 200)),
      scarto: numero('offset', 0, 100000),
    });
    res.json(righe);
  });

  // Rotte uguali per le tre risorse: elenco, dettaglio, creazione, modifica (sostituzione completa), eliminazione.
  for (const [percorso, tipo] of [['tipologie', 'tipologia'], ['associati', 'associato'], ['opere', 'opera']]) {
    if (tipo !== 'opera') {
      api.get(`/${percorso}`, lettura, async (req, res) => res.json(await archivio.elenca(pool, tipo)));
    }
    api.get(`/${percorso}/:id`, lettura, async (req, res) => {
      const id = idPercorso(req.params.id);
      const riga = id && await archivio.leggi(pool, tipo, id);
      if (!riga) return res.status(404).json({ errore: 'risorsa non trovata' });
      res.json(riga);
    });
    api.post(`/${percorso}`, scrittura, async (req, res) => {
      const valori = valida(schemi[tipo], req.body);
      const id = await archivio.crea(pool, tipo, valori, req.user.id);
      res.status(201).location(`/api/${percorso}/${id}`).json(await archivio.leggi(pool, tipo, id));
    });
    api.put(`/${percorso}/:id`, scrittura, async (req, res) => {
      const id = idPercorso(req.params.id);
      if (!id) return res.status(404).json({ errore: 'risorsa non trovata' });
      const valori = valida(schemi[tipo], req.body);
      if (!await archivio.aggiorna(pool, tipo, id, valori, req.user.id)) {
        return res.status(404).json({ errore: 'risorsa non trovata' });
      }
      res.json(await archivio.leggi(pool, tipo, id));
    });
    // PATCH: oggetto JSON con i soli campi da cambiare (application/json), stesse regole del PUT.
    api.patch(`/${percorso}/:id`, scrittura, async (req, res) => {
      const id = idPercorso(req.params.id);
      if (!id) return res.status(404).json({ errore: 'risorsa non trovata' });
      const valori = validaParziale(schemi[tipo], req.body);
      if (!await archivio.aggiornaParziale(pool, tipo, id, valori, req.user.id)) {
        return res.status(404).json({ errore: 'risorsa non trovata' });
      }
      res.json(await archivio.leggi(pool, tipo, id));
    });
    api.delete(`/${percorso}/:id`, scrittura, async (req, res) => {
      const id = idPercorso(req.params.id);
      if (!id || !await archivio.elimina(pool, tipo, id, req.user.id)) {
        return res.status(404).json({ errore: 'risorsa non trovata' });
      }
      res.status(204).end();
    });
  }

  api.use((req, res) => res.status(404).json({ errore: 'risorsa non trovata' }));

  // Errori delle API: validazione, vincoli del database, JSON malformato; il resto e' un 500 senza dettagli.
  api.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ErroreValidazione) return res.status(400).json({ errore: 'dati non validi', campi: err.campi });
    const db = erroreDatabase(err);
    if (db) return res.status(db[0]).json({ errore: db[1] });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ errore: 'JSON non valido' });
    if (err.type === 'entity.too.large') return res.status(413).json({ errore: 'richiesta troppo grande' });
    console.error(err);
    res.status(500).json({ errore: 'errore interno' });
  });
  return api;
}

module.exports = { createApi };

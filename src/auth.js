'use strict';
// Autenticazione sulla tabella users e registrazione degli eventi in audit_log (CP1-AUTH).
const crypto = require('node:crypto');
const { hashPassword, verifyPassword, MAX_LENGTH } = require('./password');

const USERNAME = /^[a-z0-9._-]{3,32}$/;

// Hash di riserva: con un utente inesistente si calcola comunque scrypt,
// cosi' il tempo di risposta non rivela quali utenti esistono.
const fallbackHash = hashPassword(crypto.randomBytes(24).toString('hex'));

async function audit(pool, actorId, action, entityId, details = {}) {
  await pool.query(
    'INSERT INTO audit_log (actor_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)',
    [actorId, action, 'user', entityId, JSON.stringify(details)]);
}

// Restituisce { id, username, role } se le credenziali sono valide e l'utente e' attivo, altrimenti null.
async function authenticate(pool, username, password) {
  const name = typeof username === 'string' ? username.trim().toLowerCase() : '';
  const pwd = typeof password === 'string' ? password : '';
  const wellFormed = USERNAME.test(name) && pwd.length > 0 && pwd.length <= MAX_LENGTH;
  const user = wellFormed
    ? (await pool.query('SELECT id, username, role, password_hash FROM users WHERE username = $1 AND active', [name])).rows[0]
    : undefined;
  const ok = await verifyPassword(wellFormed ? pwd : 'x', user ? user.password_hash : await fallbackHash);
  if (!user || !ok) {
    await audit(pool, null, 'login_failed', null, wellFormed ? { username: name } : {});
    return null;
  }
  await audit(pool, user.id, 'login', user.id);
  return { id: user.id, username: user.username, role: user.role };
}

// Utente della sessione, riletto dal database a ogni richiesta: disattivazione e cambio di ruolo valgono subito.
async function findActiveUser(pool, id) {
  const { rows } = await pool.query('SELECT id, username, role FROM users WHERE id = $1 AND active', [id]);
  return rows[0] || null;
}

module.exports = { authenticate, findActiveUser, audit, USERNAME };

'use strict';
// Store di express-session su PostgreSQL (tabella sessioni, migration 002).
// Una sessione scaduta non viene restituita; le righe scadute si cancellano a intervalli.
const session = require('express-session');

class PgSessionStore extends session.Store {
  constructor(pool, { ttlMs = 30 * 60 * 1000, pruneIntervalMs = 15 * 60 * 1000 } = {}) {
    super();
    this.pool = pool;
    this.ttlMs = ttlMs;
    this.timer = setInterval(() => {
      this.prune().catch((e) => console.error(`pulizia delle sessioni non riuscita: ${e.message}`));
    }, pruneIntervalMs);
    this.timer.unref();
  }

  // Scadenza della riga: quella del cookie se presente, altrimenti adesso + ttl.
  expiry(sess) {
    const t = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return new Date(Number.isFinite(t) ? t : Date.now() + this.ttlMs);
  }

  // Le callback si chiamano fuori dalla catena della promise: un errore in una callback non la riattiva.
  run(promise, cb, map) {
    promise.then(
      (r) => { if (cb) process.nextTick(cb, null, map ? map(r) : undefined); },
      (e) => { if (cb) process.nextTick(cb, e); },
    );
  }

  get(sid, cb) {
    this.run(this.pool.query('SELECT sess FROM sessioni WHERE sid = $1 AND scade > now()', [sid]), cb,
      (r) => (r.rows[0] ? r.rows[0].sess : null));
  }

  set(sid, sess, cb) {
    this.run(this.pool.query(
      `INSERT INTO sessioni (sid, sess, scade) VALUES ($1, $2, $3)
       ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, scade = EXCLUDED.scade`,
      [sid, JSON.stringify(sess), this.expiry(sess)]), cb);
  }

  touch(sid, sess, cb) {
    this.run(this.pool.query('UPDATE sessioni SET scade = $2 WHERE sid = $1', [sid, this.expiry(sess)]), cb);
  }

  destroy(sid, cb) {
    this.run(this.pool.query('DELETE FROM sessioni WHERE sid = $1', [sid]), cb);
  }

  prune() {
    return this.pool.query('DELETE FROM sessioni WHERE scade <= now()');
  }

  close() {
    clearInterval(this.timer);
  }
}

module.exports = { PgSessionStore };

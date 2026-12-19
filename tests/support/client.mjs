// Client HTTP per i test (CP1-TEST): cookie di sessione, token CSRF, form e JSON.
// Si presenta come un proxy HTTPS (x-forwarded-proto), quindi l'app va creata con trustProxy 1.
import assert from 'node:assert/strict';

export const COOKIE = 'portale.sid';

export function nuovoClient(url) {
  let cookie = '';
  let csrf = '';
  const c = {
    get csrf() { return csrf; },
    get cookie() { return cookie; },
    // opzioni: form (oggetto per un form HTML), json (corpo JSON), conCsrf (default true).
    async req(path, { method = 'GET', form, json, conCsrf = true } = {}) {
      const headers = { 'x-forwarded-proto': 'https' };
      if (cookie) headers.cookie = `${COOKIE}=${cookie}`;
      let body;
      if (form !== undefined) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams({ ...(conCsrf && csrf ? { _csrf: csrf } : {}), ...form }).toString();
      } else {
        if (conCsrf && csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
        if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
      }
      const res = await fetch(url + path, { method, headers, body, redirect: 'manual' });
      const set = res.headers.get('set-cookie');
      if (set && set.startsWith(`${COOKIE}=`)) cookie = set.slice(COOKIE.length + 1).split(';')[0];
      const text = await res.text();
      let data = text;
      if ((res.headers.get('content-type') || '').includes('application/json')) data = JSON.parse(text);
      return { status: res.status, headers: res.headers, data, setCookie: set };
    },
    // Sessione anonima con token CSRF (pagina di login).
    async anonimo() {
      const pagina = await c.req('/login');
      csrf = String(pagina.data).match(/name="_csrf" value="([0-9a-f]{48})"/)[1];
      return c;
    },
    async login(username, password) {
      await c.anonimo();
      const r = await c.req('/login', { method: 'POST', form: { username, password } });
      assert.equal(r.status, 303, `login di ${username}`);
      csrf = (await c.req('/api/sessione')).data.csrf;
      return c;
    },
  };
  return c;
}

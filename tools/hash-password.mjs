// Genera l'hash di una password nel formato usato dall'app: scrypt$<sale hex>$<hash hex>.
// La password si legge da standard input, non dalla riga di comando (resterebbe nella cronologia).
// Uso: printf '%s' "$PASSWORD" | node tools/hash-password.mjs
import crypto from 'node:crypto';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const password = input.replace(/\r?\n$/, '');
if (password.length < 12) {
  console.error('password troppo corta (minimo 12 caratteri)');
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 32);
console.log(`scrypt$${salt.toString('hex')}$${hash.toString('hex')}`);

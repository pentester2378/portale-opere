// Genera l'hash di una password nel formato dell'app: scrypt$<sale hex>$<hash hex> (src/password.js).
// La password si legge da standard input, non dalla riga di comando (resterebbe nella cronologia).
// Uso: printf '%s' "$PASSWORD" | node tools/hash-password.mjs
import { hashPassword } from '../src/password.js';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
try {
  console.log(await hashPassword(input.replace(/\r?\n$/, '')));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

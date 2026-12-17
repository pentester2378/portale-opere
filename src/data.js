'use strict';
// Dati sintetici della demo: nessuna persona, opera o importo reale.
// Nella versione completa (capitolo 15) questi dati arrivano da PostgreSQL.

const associati = [
  { codice: 'ASS-000101', nome: 'Associato Uno', email: 'associato.uno@example.org' },
  { codice: 'ASS-000102', nome: 'Associato Due', email: 'associato.due@example.org' },
  { codice: 'ASS-000103', nome: 'Associato Tre', email: 'associato.tre@example.org' },
];

const opere = [
  { codice: 'OPR-000201', titolo: 'Notturno per archi', tipologia: 'Musica', associato: 'ASS-000101', anno: 2019, diritti: '1250.40' },
  { codice: 'OPR-000202', titolo: 'Il ponte di vetro', tipologia: 'Letteratura', associato: 'ASS-000102', anno: 2021, diritti: '830.00' },
  { codice: 'OPR-000203', titolo: 'Ritorno a sud', tipologia: 'Audiovisivo', associato: 'ASS-000103', anno: 2023, diritti: '2410.75' },
  { codice: 'OPR-000204', titolo: 'Variazioni in re', tipologia: 'Musica', associato: 'ASS-000101', anno: 2024, diritti: '415.20' },
];

module.exports = { associati, opere };

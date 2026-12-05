require('dotenv').config({ path: '../.env' });
const mysql = require('mysql2/promise');
const dbHost = process.env.DB_HOST;
const isLoopbackHost = new Set(['localhost', '127.0.0.1', '::1'])
  .has((dbHost || '').toLowerCase());
const allowPublicKeyRetrieval = process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true';

if (allowPublicKeyRetrieval && !isLoopbackHost) {
  throw new Error('DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true est autorisé uniquement avec un hôte MySQL local.');
}

module.exports = mysql.createPool({
  host: dbHost, port: process.env.DB_PORT,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME, waitForConnections: true, connectionLimit: 10,
  ...(allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
});

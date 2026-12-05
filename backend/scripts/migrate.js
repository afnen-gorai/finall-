const fs = require('fs/promises');
const path = require('path');
const db = require('../src/db');

async function applyMigration() {
  const [requestedNumber, ...extraArguments] = process.argv.slice(2);
  if (!requestedNumber || !/^\d{1,3}$/.test(requestedNumber) || extraArguments.length > 0) {
    throw new Error('Utilisation : npm run migrate -- <numéro>, par exemple npm run migrate -- 006.');
  }

  const prefix = requestedNumber.padStart(3, '0');
  const migrationsDirectory = path.join(__dirname, '..', 'migrations');
  const matchingFiles = (await fs.readdir(migrationsDirectory))
    .filter((filename) => filename.startsWith(prefix) && filename.endsWith('.sql'))
    .sort();

  if (matchingFiles.length === 0) {
    throw new Error(`Aucune migration SQL ne commence par ${prefix}.`);
  }
  if (matchingFiles.length > 1) {
    throw new Error(`Plusieurs migrations SQL commencent par ${prefix} : ${matchingFiles.join(', ')}.`);
  }

  const filename = matchingFiles[0];
  const sql = await fs.readFile(path.join(migrationsDirectory, filename), 'utf8');
  const statements = sql.split(';').map((statement) => statement.trim()).filter(Boolean);
  if (statements.length === 0) {
    throw new Error(`La migration ${filename} ne contient aucune instruction SQL.`);
  }

  let connection;
  try {
    connection = await db.getConnection();
    for (const statement of statements) {
      await connection.query(statement);
    }
    console.log(`Migration appliquée : ${filename}`);
  } catch (error) {
    console.error(`Échec de la migration ${filename} :`);
    console.error(error.stack || error.message);
    for (const key of ['code', 'errno', 'sqlState', 'sqlMessage', 'sql']) {
      if (error[key] !== undefined) console.error(`${key}: ${error[key]}`);
    }
    process.exitCode = 1;
  } finally {
    if (connection) connection.release();
    await db.end();
  }
}

applyMigration().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

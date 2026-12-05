const { spawnSync } = require('child_process');
require('dotenv').config({ path: '../.env' });

if (process.env.NODE_ENV === 'production') {
  console.error('Les tests d’intégration sont interdits lorsque NODE_ENV=production.');
  process.exit(1);
}

if (!process.env.DB_HOST || !process.env.DB_NAME) {
  console.error('Configurez DB_HOST et DB_NAME dans .env avant les tests MySQL.');
  process.exit(1);
}

const isLoopback = new Set(['localhost', '127.0.0.1', '::1'])
  .has(process.env.DB_HOST.toLowerCase());
if (!isLoopback) {
  console.error('Par sécurité, les tests MySQL exigent un serveur local (localhost, 127.0.0.1 ou ::1).');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', 'test/api.integration.test.js'], {
  stdio: 'inherit',
  env: { ...process.env, RUN_MYSQL_INTEGRATION: 'true' },
});

if (result.error) {
  console.error('Impossible de démarrer les tests MySQL:', result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);

// Donne le rôle administrateur à un compte existant : npm run admin:grant -- adresse@exemple.com
// C'est la seule façon de créer un administrateur (jamais depuis l'interface ni l'inscription).
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const db = require('../src/db');

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || process.argv.length > 3) {
    throw new Error('Utilisation : npm run admin:grant -- adresse@exemple.com');
  }
  const [rows] = await db.query('SELECT id, role FROM users WHERE email = ?', [email]);
  if (!rows[0]) throw new Error(`Aucun compte pour ${email}. Créez-le d’abord depuis la page d’inscription.`);
  if (rows[0].role === 'admin') {
    console.log(`${email} est déjà administrateur.`);
    return;
  }
  await db.query("UPDATE users SET role = 'admin' WHERE id = ?", [rows[0].id]);
  await db.query(
    `INSERT INTO audit_logs (actor_user_id, actor_role, action, target, details)
     VALUES (NULL, 'console', 'admin.role_change', ?, ?)`,
    [email, JSON.stringify({ userId: rows[0].id, from: rows[0].role, to: 'admin' })],
  );
  console.log(`${email} est maintenant administrateur (ancien rôle : ${rows[0].role}).`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());

// Espace administrateur : attribuer ou retirer le rôle financeur sans passer par SQL.
// Le rôle admin lui-même ne se donne jamais depuis l'interface (voir README).

const ASSIGNABLE_ROLES = ['entrepreneur', 'finance'];

const isoDate = (value) => (value instanceof Date ? value.toISOString() : value);

function validateRoleChange({ actorId, target, role }) {
  if (!ASSIGNABLE_ROLES.includes(role)) return { status: 400, error: 'Rôle invalide : choisissez entrepreneur ou financeur.' };
  if (!target) return { status: 404, error: 'Compte introuvable.' };
  if (target.id === actorId) return { status: 400, error: 'Vous ne pouvez pas modifier votre propre rôle.' };
  if (target.role === 'admin') return { status: 403, error: 'Le rôle d’un administrateur ne se modifie pas depuis l’interface.' };
  if (target.role === role) return { status: 409, error: 'Ce compte a déjà ce rôle.' };
  return null;
}

function createAdminHandlers({ db, audit }) {
  async function listUsers(_req, res) {
    const [rows] = await db.query(
      `SELECT u.id, u.email, u.role, u.created_at,
         (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count
       FROM users u ORDER BY u.created_at DESC, u.id DESC LIMIT 500`,
    );
    return res.json({
      users: rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        orderCount: Number(row.order_count),
        createdAt: isoDate(row.created_at),
      })),
    });
  }

  async function setRole(req, res) {
    const targetId = Number.parseInt(req.params.userId, 10);
    const role = typeof req.body?.role === 'string' ? req.body.role : '';
    const [rows] = Number.isInteger(targetId)
      ? await db.query('SELECT id, email, role FROM users WHERE id = ?', [targetId])
      : [[]];
    const target = rows[0];
    const problem = validateRoleChange({ actorId: req.userId, target, role });
    if (problem) return res.status(problem.status).json({ error: problem.error });

    await db.query('UPDATE users SET role = ? WHERE id = ? AND role <> ?', [role, target.id, 'admin']);
    await audit(req, 'admin.role_change', { target: target.email, details: { userId: target.id, from: target.role, to: role } });
    return res.json({ user: { id: target.id, email: target.email, role } });
  }

  return { listUsers, setRole };
}

module.exports = { createAdminHandlers, validateRoleChange, ASSIGNABLE_ROLES };

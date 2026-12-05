// Journal d'audit : trace qui a fait quelle action sensible, quand et sur quelle commande.
// L'écriture ne bloque jamais l'action métier : une panne du journal est signalée dans les logs.

const AUDIT_ACTIONS = {
  'auth.register': 'Création de compte',
  'auth.login': 'Connexion',
  'auth.login_failed': 'Échec de connexion',
  'order.create': 'Nouvelle commande',
  'offer.accept': 'Offre acceptée',
  'shop_link.create': 'Lien boutique créé',
  'shop_link.revoke': 'Liens boutique révoqués',
  'shop.arboun_confirm': 'Arboun bloqué par la boutique',
  'shop.receipt_confirm': 'Réception confirmée par la boutique',
  'delivery_qr.create': 'QR fournisseur créé',
  'delivery_qr.revoke': 'QR fournisseur révoqué',
  'supplier.delivery_confirm': 'Livraison confirmée par le fournisseur',
  'proof.upload': 'Preuve photo déposée',
  'review.dossier_approve': 'Dossier approuvé',
  'review.proof_decision': 'Décision sur une preuve',
  'review.proof_reanalyze': 'Nouvelle analyse d’image',
  'admin.role_change': 'Changement de rôle',
  'dispute.open': 'Litige ouvert',
  'dispute.resolve': 'Litige clôturé',
  'agri.simulate': 'Simulation agricole',
};

// Ne jamais journaliser de secret : ces clés sont retirées des détails.
const SECRET_KEYS = /pass(word)?|token|secret|hash|authorization|cookie/i;

function sanitizeDetails(details) {
  if (!details || typeof details !== 'object') return null;
  const clean = {};
  for (const [key, value] of Object.entries(details)) {
    if (SECRET_KEYS.test(key) || value === undefined) continue;
    clean[key] = typeof value === 'string' ? value.slice(0, 300) : value;
  }
  return Object.keys(clean).length ? clean : null;
}

function createAuditLogger({ db, logger = console }) {
  return async function audit(req, action, { orderReference = null, target = null, details = null, actorRole = null, actorUserId } = {}) {
    if (!AUDIT_ACTIONS[action]) logger.warn?.(`[audit] action inconnue : ${action}`);
    const clean = sanitizeDetails(details);
    try {
      await db.query(
        `INSERT INTO audit_logs (actor_user_id, actor_role, action, order_reference, target, details, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          actorUserId !== undefined ? actorUserId : (req?.userId ?? null),
          actorRole || req?.userRole || 'public',
          action,
          orderReference ? String(orderReference).slice(0, 32) : null,
          target ? String(target).slice(0, 160) : null,
          clean ? JSON.stringify(clean) : null,
          req?.ip ? String(req.ip).slice(0, 64) : null,
        ],
      );
    } catch (error) {
      logger.warn?.(`[audit] écriture impossible (${action}) : ${error.code || error.message}`);
    }
  };
}

const parseDetails = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch (_error) { return null; }
};

function createAuditListHandler({ db }) {
  return async function listAudit(req, res) {
    const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 200));
    const conditions = [];
    const params = [];
    if (typeof req.query.action === 'string' && /^[a-z_.]{1,64}$/.test(req.query.action)) {
      conditions.push('a.action LIKE ?');
      params.push(`${req.query.action}%`);
    }
    if (typeof req.query.reference === 'string' && /^[A-Za-z0-9-]{1,32}$/.test(req.query.reference)) {
      conditions.push('a.order_reference = ?');
      params.push(req.query.reference);
    }
    const [rows] = await db.query(
      `SELECT a.id, a.actor_role, a.action, a.order_reference, a.target, a.details, a.ip_address, a.created_at,
         u.email AS actor_email
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`,
      params,
    );
    return res.json({
      entries: rows.map((row) => ({
        id: row.id,
        action: row.action,
        label: AUDIT_ACTIONS[row.action] || row.action,
        actorRole: row.actor_role,
        actorEmail: row.actor_email || null,
        orderReference: row.order_reference,
        target: row.target,
        details: parseDetails(row.details),
        ipAddress: row.ip_address,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
      })),
    });
  };
}

module.exports = { AUDIT_ACTIONS, createAuditLogger, createAuditListHandler, sanitizeDetails };

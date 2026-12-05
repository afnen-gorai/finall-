// Litiges : l'artisane (sur ses commandes) ou le financeur signalent un problème ;
// seul le financeur le clôture. Les litiges alimentent le passeport de fiabilité.

const DISPUTE_REASONS = {
  qualite: 'Qualité',
  quantite: 'Quantité',
  retard: 'Retard',
  paiement: 'Paiement',
  autre: 'Autre',
};
const CLOSED_STATUSES = ['resolu', 'rejete'];

const isoDate = (value) => (value instanceof Date ? value.toISOString() : value);
const text = (value) => (typeof value === 'string' ? value.trim() : '');

function validateDisputeOpening({ reason, description }) {
  if (!DISPUTE_REASONS[reason]) return 'Choisissez un motif : qualité, quantité, retard, paiement ou autre.';
  if (description.length < 10) return 'Décrivez le problème en au moins 10 caractères.';
  if (description.length > 1000) return 'La description fait 1 000 caractères maximum.';
  return null;
}

function validateDisputeClosing({ status, resolution }) {
  if (!CLOSED_STATUSES.includes(status)) return 'Statut invalide : résolu ou rejeté.';
  if (resolution.length < 5) return 'Expliquez la décision en au moins 5 caractères.';
  if (resolution.length > 1000) return 'L’explication fait 1 000 caractères maximum.';
  return null;
}

const serializeDispute = (row) => ({
  id: row.id,
  orderReference: row.reference,
  orderTitle: row.title,
  reason: row.reason,
  reasonLabel: DISPUTE_REASONS[row.reason] || row.reason,
  description: row.description,
  status: row.status,
  resolution: row.resolution,
  openedByRole: row.opened_by_role,
  createdAt: isoDate(row.created_at),
  resolvedAt: isoDate(row.resolved_at),
});

// Compte des litiges par commande. null = suivi indisponible (migration 015 absente) :
// le passeport affiche alors « Non suivis » au lieu d'un zéro trompeur.
async function disputeCountsByOrder(db, orderIds) {
  if (!orderIds.length) return new Map();
  try {
    const [rows] = await db.query(
      `SELECT order_id, COUNT(*) AS total, SUM(status = 'ouvert') AS open_count
       FROM order_disputes WHERE order_id IN (?) GROUP BY order_id`,
      [orderIds],
    );
    const counts = new Map(orderIds.map((id) => [id, { total: 0, open: 0 }]));
    for (const row of rows) counts.set(row.order_id, { total: Number(row.total), open: Number(row.open_count) });
    return counts;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return null;
    throw error;
  }
}

function createDisputeHandlers({
  db,
  audit,
  notify = async () => {},
  onClose = async () => {},
}) {
  async function list(req, res) {
    const ownOnly = req.userRole === 'entrepreneur';
    const [rows] = await db.query(
      `SELECT d.*, o.reference, o.title FROM order_disputes d JOIN orders o ON o.id = d.order_id
       ${ownOnly ? 'WHERE o.user_id = ?' : ''}
       ORDER BY d.status = 'ouvert' DESC, d.created_at DESC LIMIT 300`,
      ownOnly ? [req.userId] : [],
    );
    return res.json({ disputes: rows.map(serializeDispute) });
  }

  async function open(req, res) {
    const reason = text(req.body?.reason);
    const description = text(req.body?.description);
    const problem = validateDisputeOpening({ reason, description });
    if (problem) return res.status(400).json({ error: problem });

    const ownOnly = req.userRole === 'entrepreneur';
    const [orders] = await db.query(
      `SELECT id, reference, title, user_id FROM orders WHERE reference = ? ${ownOnly ? 'AND user_id = ?' : ''}`,
      ownOnly ? [req.params.reference, req.userId] : [req.params.reference],
    );
    const order = orders[0];
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

    const [result] = await db.query(
      `INSERT INTO order_disputes (order_id, opened_by_user_id, opened_by_role, reason, description)
       VALUES (?, ?, ?, ?, ?)`,
      [order.id, req.userId, req.userRole, reason, description],
    );
    await audit(req, 'dispute.open', { orderReference: order.reference, target: `litige #${result.insertId}`, details: { reason } });
    await notify({ dispute: { id: result.insertId, reason }, order, openedByRole: req.userRole });
    const [rows] = await db.query(
      'SELECT d.*, o.reference, o.title FROM order_disputes d JOIN orders o ON o.id = d.order_id WHERE d.id = ?',
      [result.insertId],
    );
    return res.status(201).json({ dispute: serializeDispute(rows[0]) });
  }

  async function close(req, res) {
    const disputeId = Number.parseInt(req.params.disputeId, 10);
    const status = text(req.body?.status);
    const resolution = text(req.body?.resolution);
    const problem = validateDisputeClosing({ status, resolution });
    if (problem) return res.status(400).json({ error: problem });
    if (!Number.isInteger(disputeId)) return res.status(404).json({ error: 'Litige introuvable.' });

    const [result] = await db.query(
      `UPDATE order_disputes SET status = ?, resolution = ?, resolved_by_user_id = ?, resolved_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND status = 'ouvert'`,
      [status, resolution, req.userId, disputeId],
    );
    const [rows] = await db.query(
      'SELECT d.*, o.reference, o.title, o.user_id FROM order_disputes d JOIN orders o ON o.id = d.order_id WHERE d.id = ?',
      [disputeId],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Litige introuvable.' });
    if (!result.affectedRows) return res.status(409).json({ error: 'Ce litige est déjà clôturé.' });

    await audit(req, 'dispute.resolve', { orderReference: rows[0].reference, target: `litige #${disputeId}`, details: { status } });
    await notify({ dispute: { id: disputeId, status }, order: { reference: rows[0].reference, title: rows[0].title, user_id: rows[0].user_id }, closed: true });
    await onClose({ dispute: serializeDispute(rows[0]), order: rows[0] });
    return res.json({ dispute: serializeDispute(rows[0]) });
  }

  return { list, open, close };
}

module.exports = {
  DISPUTE_REASONS, createDisputeHandlers, disputeCountsByOrder, validateDisputeOpening, validateDisputeClosing,
};

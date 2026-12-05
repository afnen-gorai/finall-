import { useEffect, useState } from 'react';

const REASONS = [
  ['qualite', 'Qualité'],
  ['quantite', 'Quantité'],
  ['retard', 'Retard'],
  ['paiement', 'Paiement'],
  ['autre', 'Autre'],
];
const STATUS_LABELS = { ouvert: 'Ouvert', resolu: 'Résolu', rejete: 'Rejeté' };

async function request(path, token, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Une erreur est survenue. Réessayez.');
  return data;
}

const formatDate = (value) => (value ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '');

// Litiges : l'artisane signale un problème sur ses commandes ; le financeur les traite.
// L'administrateur consulte en lecture seule.
export default function DisputesPage({ token, role, orders = [], onChanged }) {
  const [disputes, setDisputes] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState({ reference: orders[0]?.id || '', reason: 'qualite', description: '' });
  const [closing, setClosing] = useState({});
  const [busy, setBusy] = useState(false);
  const canOpen = role === 'entrepreneur' || role === 'finance';
  const canClose = role === 'finance';

  const load = () => {
    setLoading(true);
    request('/api/disputes', token)
      .then((data) => { setDisputes(data.disputes); setError(''); })
      .catch((loadError) => setError(loadError.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDispute = async (event) => {
    event.preventDefault();
    if (!draft.reference) return;
    setBusy(true);
    setError('');
    try {
      await request(`/api/orders/${encodeURIComponent(draft.reference)}/disputes`, token, { reason: draft.reason, description: draft.description });
      setDraft((current) => ({ ...current, description: '' }));
      load();
      onChanged?.();
    } catch (openError) {
      setError(openError.message);
    } finally {
      setBusy(false);
    }
  };

  const closeDispute = async (id, status) => {
    setBusy(true);
    setError('');
    try {
      await request(`/api/disputes/${id}/resolve`, token, { status, resolution: closing[id] || '' });
      setClosing((current) => ({ ...current, [id]: '' }));
      load();
      onChanged?.();
    } catch (closeError) {
      setError(closeError.message);
    } finally {
      setBusy(false);
    }
  };

  const openCount = disputes.filter((dispute) => dispute.status === 'ouvert').length;

  return (
    <div className="disputes-page">
      <section className="welcome-row inner-welcome">
        <div>
          <div className="eyebrow">{role === 'entrepreneur' ? 'SUIVI DE VOS COMMANDES' : 'TRAITEMENT DES RÉCLAMATIONS'}</div>
          <h1>Litiges</h1>
          <p className="page-subtitle">
            {role === 'entrepreneur'
              ? 'Signalez un problème sur une commande (qualité, quantité, retard, paiement). Le financeur l’examine et vous répond.'
              : role === 'finance'
                ? 'Examinez les litiges signalés, puis clôturez-les avec une explication. Ils apparaissent dans le passeport de fiabilité.'
                : 'Consultation des litiges en lecture seule.'}
          </p>
        </div>
        <span className="pill"><i /> {openCount} ouvert{openCount > 1 ? 's' : ''}</span>
      </section>

      {error && <p className="dispute-error" role="alert">{error}</p>}

      {canOpen && (
        <form className="panel dispute-form" onSubmit={openDispute}>
          <div className="panel-header"><div><div className="eyebrow">NOUVEAU LITIGE</div><h2>Signaler un problème</h2></div></div>
          <div className="dispute-form-grid">
            <label>
              Commande
              {role === 'entrepreneur' ? (
                <select value={draft.reference} onChange={(event) => setDraft({ ...draft, reference: event.target.value })} required>
                  {orders.length === 0 && <option value="">Aucune commande</option>}
                  {orders.map((order) => <option key={order.id} value={order.id}>{order.id} · {order.title}</option>)}
                </select>
              ) : (
                <input value={draft.reference} onChange={(event) => setDraft({ ...draft, reference: event.target.value.trim() })} placeholder="ARB-BAYA-001" required />
              )}
            </label>
            <label>
              Motif
              <select value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })}>
                {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <label className="dispute-description">
            Description (10 caractères minimum)
            <textarea
              rows={3}
              maxLength={1000}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              placeholder="Exemple : deux sacs du lot 3 sont arrivés abîmés chez la boutique."
              required
            />
          </label>
          <button className="button button-primary" type="submit" disabled={busy || !draft.reference || draft.description.trim().length < 10}>
            Signaler le litige
          </button>
        </form>
      )}

      <section className="panel dispute-list">
        <div className="panel-header"><div><div className="eyebrow">HISTORIQUE</div><h2>{disputes.length} litige{disputes.length > 1 ? 's' : ''}</h2></div></div>
        {loading && <p className="passport-empty">Chargement…</p>}
        {!loading && disputes.length === 0 && <p className="passport-empty">Aucun litige enregistré.</p>}
        {disputes.map((dispute) => (
          <article key={dispute.id} className={`dispute-item status-${dispute.status}`}>
            <div className="dispute-item-head">
              <div>
                <strong>{dispute.reasonLabel} · {dispute.orderReference}</strong>
                <small>{dispute.orderTitle} · signalé le {formatDate(dispute.createdAt)} par {dispute.openedByRole === 'finance' ? 'le financeur' : 'l’artisane'}</small>
              </div>
              <span className={`dispute-status ${dispute.status}`}>{STATUS_LABELS[dispute.status]}</span>
            </div>
            <p>{dispute.description}</p>
            {dispute.resolution && <p className="dispute-resolution"><strong>Réponse du financeur :</strong> {dispute.resolution}</p>}
            {canClose && dispute.status === 'ouvert' && (
              <div className="dispute-close">
                <textarea
                  rows={2}
                  maxLength={1000}
                  placeholder="Explication de la décision (obligatoire)"
                  value={closing[dispute.id] || ''}
                  onChange={(event) => setClosing({ ...closing, [dispute.id]: event.target.value })}
                />
                <div>
                  <button className="button button-primary" type="button" disabled={busy || (closing[dispute.id] || '').trim().length < 5} onClick={() => closeDispute(dispute.id, 'resolu')}>Marquer résolu</button>
                  <button className="button button-outline" type="button" disabled={busy || (closing[dispute.id] || '').trim().length < 5} onClick={() => closeDispute(dispute.id, 'rejete')}>Rejeter</button>
                </div>
              </div>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}

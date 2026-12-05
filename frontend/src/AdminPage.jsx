import { useEffect, useState } from 'react';

const ROLE_LABELS = { entrepreneur: 'Entrepreneur', finance: 'Financeur', admin: 'Administrateur' };
const ACTION_FILTERS = [
  ['', 'Toutes les actions'],
  ['auth', 'Connexions et comptes'],
  ['order', 'Commandes'],
  ['offer', 'Offres'],
  ['shop', 'Boutique'],
  ['delivery_qr', 'QR fournisseur'],
  ['supplier', 'Fournisseur'],
  ['proof', 'Preuves déposées'],
  ['review', 'Décisions du financeur'],
  ['dispute', 'Litiges'],
  ['admin', 'Administration'],
];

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

const formatDate = (value) => (value ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' }) : '');

const detailsText = (details) => (details
  ? Object.entries(details).map(([key, value]) => `${key} : ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(' · ')
  : '');

export function AdminUsersPage({ token, currentUserId }) {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = () => request('/api/admin/users', token).then((data) => { setUsers(data.users); setError(''); }).catch((loadError) => setError(loadError.message));
  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeRole = async (user, role) => {
    if (!window.confirm(`Donner le rôle « ${ROLE_LABELS[role]} » à ${user.email} ?`)) return;
    setBusyId(user.id);
    try {
      await request(`/api/admin/users/${user.id}/role`, token, { role });
      await load();
    } catch (changeError) {
      setError(changeError.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="admin-page">
      <section className="welcome-row inner-welcome">
        <div>
          <div className="eyebrow">ADMINISTRATION</div>
          <h1>Utilisateurs et rôles</h1>
          <p className="page-subtitle">Attribuez ou retirez le rôle financeur. Le rôle administrateur ne se donne qu’en console (npm run admin:grant).</p>
        </div>
      </section>
      {error && <p className="dispute-error" role="alert">{error}</p>}
      <section className="panel admin-table-panel">
        <table className="admin-table">
          <thead><tr><th>E-mail</th><th>Rôle</th><th>Commandes</th><th>Créé le</th><th>Action</th></tr></thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>{user.email}{user.id === currentUserId && <small> (vous)</small>}</td>
                <td><span className={`role-badge role-${user.role}`}>{ROLE_LABELS[user.role] || user.role}</span></td>
                <td>{user.orderCount}</td>
                <td>{formatDate(user.createdAt)}</td>
                <td>
                  {user.role === 'entrepreneur' && <button className="button button-outline" disabled={busyId === user.id} onClick={() => changeRole(user, 'finance')}>Rendre financeur</button>}
                  {user.role === 'finance' && <button className="button button-outline" disabled={busyId === user.id} onClick={() => changeRole(user, 'entrepreneur')}>Retirer le rôle financeur</button>}
                  {user.role === 'admin' && <small>—</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function AdminAuditPage({ token }) {
  const [entries, setEntries] = useState([]);
  const [action, setAction] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = () => {
    const params = new URLSearchParams({ limit: '300' });
    if (action) params.set('action', action);
    if (reference.trim()) params.set('reference', reference.trim());
    setLoading(true);
    request(`/api/admin/audit?${params}`, token)
      .then((data) => { setEntries(data.entries); setError(''); })
      .catch((loadError) => setError(loadError.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [token, action]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="admin-page">
      <section className="welcome-row inner-welcome">
        <div>
          <div className="eyebrow">TRAÇABILITÉ</div>
          <h1>Journal d’audit</h1>
          <p className="page-subtitle">Qui a fait quelle action sensible, quand et sur quelle commande. Les secrets (mots de passe, jetons) ne sont jamais enregistrés.</p>
        </div>
      </section>
      <section className="panel admin-filters">
        <select value={action} onChange={(event) => setAction(event.target.value)} aria-label="Type d’action">
          {ACTION_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Référence (ex. ARB-BAYA-001)" aria-label="Référence de commande" />
        <button className="button button-outline" onClick={load} disabled={loading}>{loading ? 'Chargement…' : 'Filtrer'}</button>
      </section>
      {error && <p className="dispute-error" role="alert">{error}</p>}
      <section className="panel admin-table-panel">
        <table className="admin-table">
          <thead><tr><th>Date</th><th>Action</th><th>Auteur</th><th>Commande</th><th>Détails</th></tr></thead>
          <tbody>
            {entries.length === 0 && !loading && <tr><td colSpan={5}>Aucune entrée.</td></tr>}
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{formatDate(entry.createdAt)}</td>
                <td><strong>{entry.label}</strong><small>{entry.action}</small></td>
                <td>{entry.actorEmail || (entry.actorRole === 'boutique' ? 'Boutique (lien)' : entry.actorRole === 'fournisseur' ? 'Fournisseur (QR)' : entry.actorRole)}<small>{ROLE_LABELS[entry.actorRole] || ''}</small></td>
                <td>{entry.orderReference || '—'}</td>
                <td>{[entry.target, detailsText(entry.details)].filter(Boolean).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

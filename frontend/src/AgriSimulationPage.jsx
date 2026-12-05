import { useEffect, useState } from 'react';

const GOUVERNORATS = ['Nabeul', 'Kairouan', 'Sidi Bouzid', 'Béja', 'Jendouba'];

// Exemple prérempli : la conserverie est fictive (démonstration).
const EXAMPLE = {
  gouvernorat: 'Kairouan',
  culture: 'Tomate de saison',
  acheteur: 'Conserverie de démonstration (fictive)',
  montant_contrat: '8000',
  montant_intrants: '3000',
  irrigation: false,
};

const RISK_LABELS = { normal: 'Normal', 'modéré': 'Modéré', 'élevé': 'Élevé' };
const money = (value) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(Number(value))} DT`;
const mm = (value) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Number(value))} mm`;
const day = (iso) => (iso ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(iso).slice(0, 10)}T00:00:00Z`)) : '');

async function request(path, token, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'La simulation n’a pas abouti. Réessayez.');
  return data;
}

// Simulation séparée : aucune commande créée, aucun financement accordé. Tous les chiffres viennent du serveur.
export default function AgriSimulationPage({ token }) {
  const [form, setForm] = useState(EXAMPLE);
  const [simulation, setSimulation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(true);

  useEffect(() => {
    request('/api/simulations/agri/latest', token)
      .then((data) => { if (data.simulation) setSimulation(data.simulation); })
      .catch(() => {});
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await request('/api/simulations/agri', token, {
        gouvernorat: form.gouvernorat,
        culture: form.culture,
        montant_contrat: Number(form.montant_contrat),
        montant_intrants: Number(form.montant_intrants),
        irrigation: form.irrigation,
      });
      setSimulation(data.simulation);
      setSaved(data.saved);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  };

  const weather = simulation?.weather;
  const field = (name) => ({ value: form[name], onChange: (event) => setForm({ ...form, [name]: event.target.value }) });

  return (
    <div className="agri-page">
      <div className="agri-banner" role="note">Simulation : aucun financement n’est accordé. Paiements et propositions simulés.</div>
      <section className="welcome-row inner-welcome">
        <div>
          <div className="eyebrow">CULTURE SOUS CONTRAT</div>
          <h1>Simulation agricole</h1>
          <p className="page-subtitle">La pluie des 90 derniers jours connus est comparée à la moyenne des 10 années précédentes. Le niveau de risque et les coûts sont calculés par Arboun ; c’est l’agriculteur qui choisit l’option.</p>
        </div>
      </section>

      <form className="panel agri-form" onSubmit={submit}>
        <label>Gouvernorat
          <select {...field('gouvernorat')}>{GOUVERNORATS.map((name) => <option key={name}>{name}</option>)}</select>
        </label>
        <label>Culture<input {...field('culture')} maxLength={60} required /></label>
        <label>Acheteur (contrat)<input {...field('acheteur')} maxLength={80} /></label>
        <label>Montant du contrat (DT)<input {...field('montant_contrat')} type="number" min="1" step="0.001" required /></label>
        <label>Intrants à financer (DT)<input {...field('montant_intrants')} type="number" min="1" step="0.001" required /></label>
        <label className="agri-check">
          <input type="checkbox" checked={form.irrigation} onChange={(event) => setForm({ ...form, irrigation: event.target.checked })} />
          Parcelle irriguée
        </label>
        <div className="agri-form-actions">
          <button className="button button-outline" type="button" onClick={() => setForm(EXAMPLE)}>Exemple</button>
          <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Analyse de la pluie…' : 'Lancer la simulation'}</button>
        </div>
      </form>

      {error && <p className="dispute-error" role="alert">{error}</p>}

      {simulation && (
        <section className="panel agri-result">
          <div className="panel-header">
            <div><div className="eyebrow">RÉSULTAT · {simulation.input.culture} · {simulation.input.gouvernorat}</div>
              <h2>{simulation.risk ? `Risque ${RISK_LABELS[simulation.risk.level].toLowerCase()}` : 'Analyse météo indisponible'}</h2></div>
            {simulation.risk && <span className={`agri-risk risk-${simulation.risk.level}`}>{RISK_LABELS[simulation.risk.level]}</span>}
          </div>
          {weather?.message && <p className="agri-weather-note">{weather.message}</p>}
          {simulation.risk && (
            <div className="agri-weather">
              <div><span>Pluie mesurée</span><strong>{mm(weather.rainMm)}</strong></div>
              <div><span>Moyenne ({weather.yearsCompared} ans)</span><strong>{mm(weather.normalMm)}</strong></div>
              <div><span>Ratio</span><strong>{Math.round(weather.ratio * 100)} %</strong></div>
              <div><span>Période</span><strong>{day(weather.periodStart)} → {day(weather.periodEnd)}</strong></div>
            </div>
          )}
          <p className="agri-cause"><strong>Cause :</strong> {simulation.cause}</p>
          <div className={`agri-options count-${simulation.options.length}`}>
            {simulation.options.map((option) => (
              <article key={option.id} className="agri-option">
                <div className="eyebrow">OPTION {option.id}</div>
                <h3>{option.title}</h3>
                <p>{option.description}</p>
                <dl>
                  <div><dt>Frais (3 %)</dt><dd>{money(option.cost.fees)}</dd></div>
                  <div><dt>Prime ({String(option.cost.premiumRatePercent).replace('.', ',')} %)</dt><dd>{money(option.cost.premium)}</dd></div>
                  <div><dt>Coût total</dt><dd>{money(option.cost.total)}</dd></div>
                  <div><dt>Premier versement des intrants</dt><dd>{money(option.firstPayment)}</dd></div>
                  {option.remainder > 0 && <div><dt>Après la photo de plantation</dt><dd>{money(option.remainder)}</dd></div>}
                </dl>
              </article>
            ))}
          </div>
          <p className="agri-source">
            {weather?.source} — <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo.com</a> (CC BY 4.0).
            Seuils de pluie fixés à la main, non validés par un agronome.
            {!saved && ' Simulation non enregistrée (migration 016 non appliquée).'}
          </p>
        </section>
      )}
    </div>
  );
}

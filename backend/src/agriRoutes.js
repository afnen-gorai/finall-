// Routes de la simulation agricole. Aucune commande créée, aucune table existante touchée.
// Sauvegarde dans agri_simulations (migration 016) si la table existe ; sinon la simulation est quand même renvoyée.

const { validateInput, weatherAnalysis, buildSimulation } = require('./agriSimulation');

function createAgriHandlers({ db, audit = async () => {}, fetchImpl, cacheFile, now = () => new Date(), logger = console }) {
  async function simulate(req, res) {
    const { error, value: input } = validateInput(req.body);
    if (error) return res.status(400).json({ error });

    const weather = await weatherAnalysis({ gouvernorat: input.gouvernorat, today: now(), fetchImpl, cacheFile, logger });
    const simulation = buildSimulation(input, weather);

    let saved = false;
    try {
      const [result] = await db.query(
        `INSERT INTO agri_simulations (user_id, gouvernorat, culture, montant_contrat, montant_intrants, irrigation,
           weather_status, risk_level, cause, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.userId, input.gouvernorat, input.culture, input.montantContrat, input.montantIntrants, input.irrigation,
          simulation.weather.status, simulation.risk?.level ?? null, simulation.cause.slice(0, 400), JSON.stringify(simulation)],
      );
      simulation.id = result.insertId;
      saved = true;
    } catch (saveError) {
      if (saveError.code !== 'ER_NO_SUCH_TABLE') throw saveError;
      logger.warn?.('[agri] table agri_simulations absente (migration 016) : simulation non enregistrée');
    }
    await audit(req, 'agri.simulate', { details: { gouvernorat: input.gouvernorat, risk: simulation.risk?.level ?? 'indisponible', weather: simulation.weather.status } });
    return res.json({ simulation, saved });
  }

  async function latest(req, res) {
    try {
      const [rows] = await db.query(
        'SELECT id, result, created_at FROM agri_simulations WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
        [req.userId],
      );
      if (!rows[0]) return res.json({ simulation: null });
      const simulation = typeof rows[0].result === 'string' ? JSON.parse(rows[0].result) : rows[0].result;
      return res.json({ simulation: { ...simulation, id: rows[0].id, createdAt: rows[0].created_at } });
    } catch (error) {
      if (error.code === 'ER_NO_SUCH_TABLE') return res.json({ simulation: null });
      throw error;
    }
  }

  return { simulate, latest };
}

module.exports = { createAgriHandlers };

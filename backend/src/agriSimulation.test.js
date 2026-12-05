const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  rainWindow, riskLevel, weatherAnalysis, buildSimulation, validateInput, GOUVERNORATS,
} = require('./agriSimulation');
const { createAgriHandlers } = require('./agriRoutes');

const silent = { warn() {}, info() {} };
const TODAY = new Date('2026-12-05T10:00:00Z');
const tempCache = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arboun-agri-')), 'cache.json');

// Faux Open-Meteo : pluie quotidienne constante dans la fenêtre actuelle, et autre valeur les années passées.
function fakeOpenMeteo({ currentDaily, pastDaily, calls = [] }) {
  return async (url) => {
    calls.push(url);
    const params = new URL(url).searchParams;
    const window = rainWindow(TODAY);
    const time = [];
    const precipitation = [];
    for (let day = new Date(`${params.get('start_date')}T00:00:00Z`); day.toISOString().slice(0, 10) <= params.get('end_date'); day = new Date(day.getTime() + 86400000)) {
      const iso = day.toISOString().slice(0, 10);
      time.push(iso);
      precipitation.push(iso >= window.start ? currentDaily : pastDaily);
    }
    return { ok: true, status: 200, json: async () => ({ daily: { time, precipitation_sum: precipitation } }) };
  };
}
const input = (overrides = {}) => validateInput({
  gouvernorat: 'Kairouan', culture: 'Tomate de saison', montant_contrat: 8000, montant_intrants: 3000, irrigation: false, ...overrides,
}).value;

test('fenêtre de 90 jours se terminant 7 jours avant aujourd’hui', () => {
  assert.deepEqual(rainWindow(TODAY), { start: '2026-08-31', end: '2026-11-28' });
});

test('les trois niveaux de risque et l’effet de l’irrigation', () => {
  assert.equal(riskLevel(0.8, false).level, 'normal');
  assert.equal(riskLevel(0.79, false).level, 'modéré');
  assert.equal(riskLevel(0.5, false).level, 'modéré');
  assert.equal(riskLevel(0.49, false).level, 'élevé');
  assert.equal(riskLevel(0.49, true).level, 'modéré', 'irrigation : élevé → modéré');
  assert.equal(riskLevel(0.6, true).level, 'normal', 'irrigation : modéré → normal');
  assert.equal(riskLevel(1.2, true).level, 'normal', 'normal reste normal');
});

test('appel Open-Meteo : paramètres officiels, une seule requête, cumul comparé à la moyenne des 10 ans', async () => {
  const calls = [];
  const weather = await weatherAnalysis({
    gouvernorat: 'Kairouan', today: TODAY, cacheFile: tempCache(), logger: silent,
    fetchImpl: fakeOpenMeteo({ currentDaily: 0.3, pastDaily: 1, calls }),
  });
  assert.equal(calls.length, 1);
  const params = new URL(calls[0]).searchParams;
  assert.equal(new URL(calls[0]).origin + new URL(calls[0]).pathname, 'https://archive-api.open-meteo.com/v1/archive');
  assert.equal(params.get('latitude'), String(GOUVERNORATS.Kairouan.latitude));
  assert.equal(params.get('daily'), 'precipitation_sum');
  assert.equal(params.get('timezone'), 'Africa/Tunis');
  assert.equal(params.get('end_date'), '2026-11-28');
  assert.equal(params.get('start_date'), '2016-08-31');
  assert.equal(weather.status, 'live');
  assert.equal(weather.rainMm, 27);
  assert.equal(weather.normalMm, 90);
  assert.equal(weather.ratio, 0.3);
  assert.equal(weather.yearsCompared, 10);
});

test('risque élevé : deux options, prime 3 % (option A) et 2 % avec 50 % des intrants (option B)', async () => {
  const weather = await weatherAnalysis({ gouvernorat: 'Kairouan', today: TODAY, cacheFile: tempCache(), logger: silent, fetchImpl: fakeOpenMeteo({ currentDaily: 0.3, pastDaily: 1 }) });
  const simulation = buildSimulation(input(), weather);
  assert.equal(simulation.risk.level, 'élevé');
  assert.equal(simulation.options.length, 2);
  const [a, b] = simulation.options;
  assert.deepEqual([a.cost.premiumRatePercent, a.cost.fees, a.cost.premium, a.cost.total, a.firstPayment], [3, 240, 240, 480, 3000]);
  assert.deepEqual([b.cost.premiumRatePercent, b.cost.total, b.firstPayment, b.remainder], [2, 400, 1500, 1500]);
  assert.match(simulation.cause, /27 mm de pluie .* 30 % de la moyenne de 90 mm sur les 10 années précédentes : risque élevé\./);
  assert.equal(simulation.weather.source, 'Données météo : Open-Meteo');
  assert.equal(simulation.disclaimer, 'Simulation : aucun financement n’est accordé.');
});

test('risque modéré : prime 2,5 % ; avec irrigation il devient normal et une seule option à 2 %', async () => {
  const fetchImpl = fakeOpenMeteo({ currentDaily: 0.6, pastDaily: 1 });
  const weather = await weatherAnalysis({ gouvernorat: 'Béja', today: TODAY, cacheFile: tempCache(), logger: silent, fetchImpl });
  const moderate = buildSimulation(input({ gouvernorat: 'Béja' }), weather);
  assert.equal(moderate.risk.level, 'modéré');
  assert.equal(moderate.options[0].cost.premiumRatePercent, 2.5);
  assert.equal(moderate.options.length, 2);
  const irrigated = buildSimulation(input({ gouvernorat: 'Béja', irrigation: true }), weather);
  assert.equal(irrigated.risk.level, 'normal');
  assert.equal(irrigated.options.length, 1);
  assert.equal(irrigated.options[0].cost.premiumRatePercent, 2);
  assert.match(irrigated.cause, /abaissé à normal grâce à l’irrigation/);
});

test('la prime ne dépasse jamais 3 %, même pour un risque élevé', async () => {
  const weather = await weatherAnalysis({ gouvernorat: 'Nabeul', today: TODAY, cacheFile: tempCache(), logger: silent, fetchImpl: fakeOpenMeteo({ currentDaily: 0, pastDaily: 2 }) });
  const simulation = buildSimulation(input({ gouvernorat: 'Nabeul' }), weather);
  assert.ok(simulation.options.every((option) => option.cost.premiumRatePercent <= 3));
});

test('Open-Meteo en panne : dernier résultat en cache, avec sa date', async () => {
  const cacheFile = tempCache();
  await weatherAnalysis({ gouvernorat: 'Kairouan', today: TODAY, cacheFile, logger: silent, fetchImpl: fakeOpenMeteo({ currentDaily: 1, pastDaily: 1 }) });
  const down = async () => { throw new TypeError('fetch failed'); };
  const weather = await weatherAnalysis({ gouvernorat: 'Kairouan', today: new Date('2026-12-09T10:00:00Z'), cacheFile, logger: silent, fetchImpl: down });
  assert.equal(weather.status, 'cache');
  const simulation = buildSimulation(input(), weather);
  assert.equal(simulation.weather.message, 'Données météo du 5 décembre 2026');
  assert.equal(simulation.risk.level, 'normal');
});

test('Open-Meteo trop lent (> 8 s) sans cache : « Analyse météo indisponible », option B seule, aucun chiffre inventé', async () => {
  const slow = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const weather = await weatherAnalysis({ gouvernorat: 'Jendouba', today: TODAY, cacheFile: tempCache(), logger: silent, fetchImpl: slow, timeoutMs: 20 });
  const simulation = buildSimulation(input({ gouvernorat: 'Jendouba' }), weather);
  assert.equal(simulation.weather.message, 'Analyse météo indisponible');
  assert.equal(simulation.risk, null);
  assert.deepEqual(simulation.options.map((option) => option.id), ['B']);
  assert.equal(simulation.weather.rainMm, undefined);
});

test('validation : gouvernorat proposé, montants positifs', () => {
  assert.match(validateInput({ gouvernorat: 'Tunis', culture: 'Blé', montant_contrat: 1, montant_intrants: 1 }).error, /Gouvernorat/);
  assert.match(validateInput({ gouvernorat: 'Kairouan', culture: 'Blé', montant_contrat: -5, montant_intrants: 1 }).error, /contrat/);
  assert.equal(validateInput({ gouvernorat: 'Kairouan', culture: 'Blé', montant_contrat: 10, montant_intrants: 5, irrigation: 'oui' }).value.irrigation, true);
});

test('POST /api/simulations/agri : simulation enregistrée, ou renvoyée sans table (migration 016 absente)', async () => {
  const fetchImpl = fakeOpenMeteo({ currentDaily: 0.3, pastDaily: 1 });
  const res = () => { const r = { statusCode: 200 }; r.status = (c) => { r.statusCode = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
  const inserts = [];
  const db = { query: async (sql, params) => { inserts.push({ sql, params }); return [{ insertId: 42 }]; } };
  const handlers = createAgriHandlers({ db, fetchImpl, cacheFile: tempCache(), now: () => TODAY, logger: silent });
  const ok = res();
  await handlers.simulate({ userId: 7, body: { gouvernorat: 'Kairouan', culture: 'Tomate', montant_contrat: 8000, montant_intrants: 3000, irrigation: false } }, ok);
  assert.equal(ok.body.saved, true);
  assert.equal(ok.body.simulation.id, 42);
  assert.equal(inserts[0].params[0], 7);

  const noTable = { query: async () => { const error = new Error('absente'); error.code = 'ER_NO_SUCH_TABLE'; throw error; } };
  const missing = res();
  await createAgriHandlers({ db: noTable, fetchImpl, cacheFile: tempCache(), now: () => TODAY, logger: silent })
    .simulate({ userId: 7, body: { gouvernorat: 'Kairouan', culture: 'Tomate', montant_contrat: 8000, montant_intrants: 3000 } }, missing);
  assert.equal(missing.body.saved, false);
  assert.equal(missing.body.simulation.risk.level, 'élevé');
});

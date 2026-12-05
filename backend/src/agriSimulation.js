// Simulation agricole avec analyse de la pluie (Open-Meteo, archives ERA5).
// Simulation séparée : aucune commande créée, aucune table existante modifiée. Aucun financement n'est accordé.
// Tous les chiffres (pluie, moyenne, ratio, niveau de risque, coûts) sont calculés ici, jamais par un modèle de langage.
// Seuils de pluie fixés à la main, non validés par un agronome (voir README).

const fs = require('fs');
const path = require('path');
const { financingCost } = require('./financing');

const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
const WEATHER_TIMEOUT_MS = 8000;
const WINDOW_DAYS = 90;
const DELAY_DAYS = 7; // les archives ERA5 ont environ 5 jours de retard
const HISTORY_YEARS = 10;
const DEFAULT_CACHE_FILE = path.join(__dirname, '..', 'data', 'weather-cache.json');
const SOURCE_LABEL = 'Données météo : Open-Meteo';

const GOUVERNORATS = {
  Nabeul: { latitude: 36.456, longitude: 10.737 },
  Kairouan: { latitude: 35.678, longitude: 10.096 },
  'Sidi Bouzid': { latitude: 35.038, longitude: 9.485 },
  'Béja': { latitude: 36.726, longitude: 9.182 },
  Jendouba: { latitude: 36.501, longitude: 8.780 },
};

const RISK_LEVELS = ['normal', 'modéré', 'élevé'];
const PREMIUM_BY_RISK = { normal: 2, 'modéré': 2.5, 'élevé': 3 }; // 3 % est le maximum (financing.js)
const BASE_PREMIUM = 2;

const isoDate = (date) => date.toISOString().slice(0, 10);
const addDays = (date, days) => new Date(date.getTime() + days * 86400000);
const shiftYears = (date, years) => { const copy = new Date(date.getTime()); copy.setUTCFullYear(copy.getUTCFullYear() - years); return copy; };
const frenchDate = (iso) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const round1 = (value) => Math.round(value * 10) / 10;
const formatMm = (value) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value)} mm`;

// Fenêtre de 90 jours qui se termine 7 jours avant aujourd'hui.
function rainWindow(today = new Date()) {
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const end = addDays(todayUtc, -DELAY_DAYS);
  const start = addDays(end, -(WINDOW_DAYS - 1));
  return { start: isoDate(start), end: isoDate(end) };
}

// ratio ≥ 0,8 : normal ; 0,5 ≤ ratio < 0,8 : modéré ; < 0,5 : élevé. L'irrigation baisse le niveau d'un cran.
function riskLevel(ratio, irrigation) {
  const base = ratio >= 0.8 ? 'normal' : ratio >= 0.5 ? 'modéré' : 'élevé';
  const level = irrigation ? RISK_LEVELS[Math.max(0, RISK_LEVELS.indexOf(base) - 1)] : base;
  return { base, level };
}

// Cumul de la fenêtre courante et moyenne de la même fenêtre sur les 10 années précédentes.
function analyseRainfall(daily, window) {
  const byDate = new Map((daily?.time || []).map((date, index) => [date, daily.precipitation_sum?.[index]]));
  const sumWindow = (startIso, endIso) => {
    let total = 0;
    let days = 0;
    for (let day = new Date(`${startIso}T00:00:00Z`); isoDate(day) <= endIso; day = addDays(day, 1)) {
      const value = byDate.get(isoDate(day));
      if (typeof value === 'number') { total += value; days += 1; }
    }
    return { total, days };
  };
  const current = sumWindow(window.start, window.end);
  if (current.days < WINDOW_DAYS * 0.9) throw new Error('Données de pluie incomplètes pour la période.');
  const previous = [];
  for (let years = 1; years <= HISTORY_YEARS; years += 1) {
    const past = sumWindow(isoDate(shiftYears(new Date(`${window.start}T00:00:00Z`), years)), isoDate(shiftYears(new Date(`${window.end}T00:00:00Z`), years)));
    if (past.days >= WINDOW_DAYS * 0.9) previous.push(past.total);
  }
  if (previous.length < HISTORY_YEARS * 0.8) throw new Error('Historique de pluie incomplet.');
  const normal = previous.reduce((sum, value) => sum + value, 0) / previous.length;
  const ratio = normal > 0 ? current.total / normal : 1;
  return { rainMm: round1(current.total), normalMm: round1(normal), ratio: Math.round(ratio * 100) / 100, yearsCompared: previous.length };
}

async function fetchRainfall({ gouvernorat, window, fetchImpl = globalThis.fetch, timeoutMs = WEATHER_TIMEOUT_MS }) {
  const { latitude, longitude } = GOUVERNORATS[gouvernorat];
  const historyStart = isoDate(shiftYears(new Date(`${window.start}T00:00:00Z`), HISTORY_YEARS));
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    start_date: historyStart,
    end_date: window.end,
    daily: 'precipitation_sum',
    timezone: 'Africa/Tunis',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${ARCHIVE_URL}?${params}`, { signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) throw new Error(data.reason || `Open-Meteo a répondu ${response.status}.`);
    return analyseRainfall(data.daily, window);
  } finally {
    clearTimeout(timer);
  }
}

function readCache(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_error) { return {}; }
}
function writeCache(file, gouvernorat, entry) {
  try {
    const cache = readCache(file);
    cache[gouvernorat] = entry;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache, null, 2));
  } catch (_error) { /* cache facultatif */ }
}

// Analyse météo : direct, sinon dernier résultat en cache, sinon indisponible (aucun chiffre inventé).
async function weatherAnalysis({ gouvernorat, today = new Date(), fetchImpl, cacheFile = DEFAULT_CACHE_FILE, timeoutMs, logger = console }) {
  const window = rainWindow(today);
  try {
    const rain = await fetchRainfall({ gouvernorat, window, fetchImpl, timeoutMs });
    const entry = { ...rain, periodStart: window.start, periodEnd: window.end, fetchedAt: today.toISOString() };
    writeCache(cacheFile, gouvernorat, entry);
    return { status: 'live', ...entry };
  } catch (error) {
    logger.warn?.(`[agri] Open-Meteo indisponible (${gouvernorat}) : ${error.name === 'AbortError' ? 'délai dépassé' : error.message}`);
    const cached = readCache(cacheFile)[gouvernorat];
    if (cached) return { status: 'cache', ...cached };
    return { status: 'indisponible' };
  }
}

function validateInput(body = {}) {
  const gouvernorat = typeof body.gouvernorat === 'string' ? body.gouvernorat.trim() : '';
  const culture = typeof body.culture === 'string' ? body.culture.trim() : '';
  const contrat = Number(body.montant_contrat);
  const intrants = Number(body.montant_intrants);
  const irrigation = body.irrigation === true || body.irrigation === 'oui';
  if (!GOUVERNORATS[gouvernorat]) return { error: `Gouvernorat non proposé : choisissez ${Object.keys(GOUVERNORATS).join(', ')}.` };
  if (!culture || culture.length > 60) return { error: 'Indiquez la culture (60 caractères maximum).' };
  if (!Number.isFinite(contrat) || contrat <= 0 || contrat > 10000000) return { error: 'Montant du contrat invalide.' };
  if (!Number.isFinite(intrants) || intrants <= 0 || intrants > 10000000) return { error: 'Montant des intrants invalide.' };
  return { value: { gouvernorat, culture, montantContrat: contrat, montantIntrants: intrants, irrigation } };
}

const formatDt = (value) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(value).replace(/ | /g, ' ')} DT`;

function buildOptions({ input, level }) {
  const usual = (premiumRate) => {
    const cost = financingCost({ amount: input.montantContrat, premiumRatePercent: premiumRate });
    return { cost, firstPayment: input.montantIntrants, remainder: 0 };
  };
  if (level === 'normal') {
    return [{ id: 'A', title: 'Versement habituel des intrants', ...usual(PREMIUM_BY_RISK.normal),
      description: `Les ${formatDt(input.montantIntrants)} d’intrants sont versés en une fois, prime de ${PREMIUM_BY_RISK.normal} %.` }];
  }
  const firstPayment = Math.round(input.montantIntrants * 0.5 * 1000) / 1000;
  return [
    { id: 'A', title: 'Versement habituel, prime ajustée', ...usual(PREMIUM_BY_RISK[level]),
      description: `Les ${formatDt(input.montantIntrants)} d’intrants sont versés en une fois ; la prime passe à ${PREMIUM_BY_RISK[level]} % à cause du risque ${level}.` },
    { id: 'B', title: 'Prime inchangée, versement en deux temps',
      cost: financingCost({ amount: input.montantContrat, premiumRatePercent: BASE_PREMIUM }),
      firstPayment, remainder: Math.round((input.montantIntrants - firstPayment) * 1000) / 1000,
      description: `Prime maintenue à ${BASE_PREMIUM} % ; premier versement limité à 50 % des intrants (${formatDt(firstPayment)}), le reste après une photo de plantation.` },
  ];
}

// Résultat complet, calculé par le code. C'est l'agriculteur qui choisit l'option.
function buildSimulation(input, weather) {
  if (weather.status === 'indisponible') {
    return {
      input,
      weather: { status: 'indisponible', message: 'Analyse météo indisponible', source: SOURCE_LABEL },
      risk: null,
      cause: 'Analyse météo indisponible : sans données de pluie, seule l’option à versement progressif est proposée.',
      options: buildOptions({ input, level: 'élevé' }).filter((option) => option.id === 'B'),
      disclaimer: 'Simulation : aucun financement n’est accordé.',
    };
  }
  const { base, level } = riskLevel(weather.ratio, input.irrigation);
  const percent = Math.round(weather.ratio * 100);
  const period = `du ${frenchDate(weather.periodStart)} au ${frenchDate(weather.periodEnd)}`;
  const cause = `${input.gouvernorat} a reçu ${formatMm(weather.rainMm)} de pluie ${period}, soit ${percent} % de la moyenne de ${formatMm(weather.normalMm)} sur les ${weather.yearsCompared} années précédentes : risque ${base}`
    + (input.irrigation && level !== base ? `, abaissé à ${level} grâce à l’irrigation.` : '.');
  return {
    input,
    weather: {
      status: weather.status,
      rainMm: weather.rainMm,
      normalMm: weather.normalMm,
      ratio: weather.ratio,
      yearsCompared: weather.yearsCompared,
      periodStart: weather.periodStart,
      periodEnd: weather.periodEnd,
      fetchedAt: weather.fetchedAt,
      message: weather.status === 'cache' ? `Données météo du ${frenchDate(String(weather.fetchedAt).slice(0, 10))}` : null,
      source: SOURCE_LABEL,
    },
    risk: { base, level, premiumRatePercent: PREMIUM_BY_RISK[level] },
    cause,
    options: buildOptions({ input, level }),
    disclaimer: 'Simulation : aucun financement n’est accordé.',
  };
}

module.exports = {
  GOUVERNORATS, PREMIUM_BY_RISK, SOURCE_LABEL, WEATHER_TIMEOUT_MS,
  rainWindow, riskLevel, analyseRainfall, fetchRainfall, weatherAnalysis, validateInput, buildOptions, buildSimulation,
};

// Agent Arboun : étapes FIXES, écrites dans le code (le modèle ne décide pas de l'enchaînement) :
//   1. lire les données de la commande, ou de la dernière simulation agricole ;
//   2. chercher les 3 passages de la base de connaissances (knowledge.js) ;
//   3. si la question concerne la pluie ou la simulation agricole, joindre l'analyse météo déjà calculée ;
//   4. un seul appel à Qwen via Ollama pour rédiger la réponse, à partir de ces éléments seulement.
// Le modèle ne calcule rien : tous les montants, taux et niveaux de risque lui sont fournis.
// Le modèle ne reçoit ni e-mail, ni mot de passe, ni identifiant technique. Si Ollama échoue : réponse préécrite.

const { detectLanguage, numbersIn } = require('./assistant');
const { stripIdentifiers } = require('./knowledge');

const SYSTEM_INSTRUCTION = 'Tu réponds uniquement à partir des données, des passages et de l\'analyse fournis. Tu ne calcules rien et tu n\'inventes rien. Si l\'information manque, dis-le. Explique toujours la cause d\'une proposition. Tu ne promets aucune décision : le financeur décide.';
const DISCLAIMER = 'Réponse générée par IA, à titre d’information.';
const MAX_QUESTION_CHARS = 1000;

// Question sur la pluie ou la simulation agricole (français, arabe, derja).
const AGRI_WORDS = /pluie|pluvio|m[ée]t[ée]o|s[ée]cheresse|irrig|simulation|agricol|agricult|r[ée]colte|culture|intrant|semis|plantation|gouvernorat|tomate|bl[ée]|olive|مطر|امطار|أمطار|شتا|الشتاء|طقس|جفاف|فلاح|زراع|سقي|صابة|محصول|ma6ar|mtar|chta|fle7a|fla7a|sa9i|sabba/i;
const isAgriQuestion = (question) => AGRI_WORDS.test(String(question));

const money = (value) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(Number(value)).replace(/ | /g, ' ')} DT`;

// Résumé des commandes de l'utilisatrice, sans référence technique (titre seulement), montants déjà calculés.
async function loadOrderFacts(db, userId) {
  const [rows] = await db.query(
    `SELECT o.title, o.amount, o.deposit, o.status, o.financing_cost, o.seller_net_amount,
       o.offer_accepted_at, o.buyer_arboun_confirmed_at, o.finance_approved_at, o.receipt_confirmed_at,
       (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id AND l.status = 'approved') AS approved_lots,
       (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id) AS total_lots
     FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 3`,
    [userId],
  );
  const statusLabel = { review: 'en étude', in_progress: 'en cours', completed: 'terminée' };
  return rows.map((order) => [
    `Commande « ${order.title} » : ${money(order.amount)}, ${statusLabel[order.status] || order.status}`,
    `arboun prévu ${money(order.deposit)}`,
    Number(order.financing_cost) ? `coût du financement ${money(order.financing_cost)}` : null,
    Number(order.seller_net_amount) ? `net prévu pour l’artisane ${money(order.seller_net_amount)}` : null,
    `offre acceptée : ${order.offer_accepted_at ? 'oui' : 'non'}`,
    `arboun bloqué par la boutique : ${order.buyer_arboun_confirmed_at ? 'oui' : 'non'}`,
    `dossier approuvé par le financeur : ${order.finance_approved_at ? 'oui' : 'non'}`,
    Number(order.total_lots) ? `lots validés : ${order.approved_lots} sur ${order.total_lots}` : null,
    `réception confirmée : ${order.receipt_confirmed_at ? 'oui' : 'non'}`,
  ].filter(Boolean).join(' ; ')).join('\n');
}

async function loadLatestSimulation(db, userId) {
  try {
    const [rows] = await db.query('SELECT result FROM agri_simulations WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [userId]);
    if (!rows[0]) return null;
    return typeof rows[0].result === 'string' ? JSON.parse(rows[0].result) : rows[0].result;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return null;
    throw error;
  }
}

function simulationFacts(simulation) {
  const { input } = simulation;
  return `Dernière simulation agricole : ${input.culture} à ${input.gouvernorat}, contrat de ${money(input.montantContrat)}, intrants de ${money(input.montantIntrants)}, ${input.irrigation ? 'parcelle irriguée' : 'sans irrigation'}.\n`
    + simulation.options.map((option) => `Option ${option.id} (${option.title}) : prime ${String(option.cost.premiumRatePercent).replace('.', ',')} %, coût total ${money(option.cost.total)}, premier versement ${money(option.firstPayment)}${option.remainder ? `, puis ${money(option.remainder)} après une photo de plantation` : ''}.`).join('\n')
    + '\nC’est l’agriculteur qui choisit l’option ; aucun financement n’est accordé par une simulation.';
}

function weatherFacts(simulation) {
  const { weather } = simulation;
  if (weather.status === 'indisponible') return 'Analyse météo : indisponible (aucune donnée de pluie).';
  return [
    `Analyse météo (${weather.source}${weather.message ? `, ${weather.message}` : ''}) :`,
    `pluie mesurée ${weather.rainMm} mm du ${weather.periodStart} au ${weather.periodEnd},`,
    `moyenne ${weather.normalMm} mm sur ${weather.yearsCompared} ans, soit ${Math.round(weather.ratio * 100)} %.`,
    `Niveau de risque : ${simulation.risk.level}. Cause : ${simulation.cause}`,
  ].join(' ');
}

function buildAgentPrompt({ question, language, data, passages, weather }) {
  const languageRule = {
    fr: 'Réponds en français simple.',
    ar: 'Réponds en arabe standard simple, en gardant les montants en chiffres et en DT.',
    derja: 'Réponds en derja tunisienne simple, écrite en lettres latines (3 = ع, 7 = ح, 9 = ق), en gardant les montants en chiffres et en DT.',
    derja_ar: 'Réponds en derja tunisienne simple, écrite en lettres arabes, en gardant les montants en chiffres et en DT.',
  }[language] || 'Réponds en français simple.';
  return `INSTRUCTION SYSTÈME
${SYSTEM_INSTRUCTION}
${languageRule} Trois à cinq phrases au plus.

DONNÉES
${data || 'Aucune donnée de commande ni de simulation.'}

PASSAGES DE LA BASE DE CONNAISSANCES
${passages.map((passage, index) => `[${index + 1}] ${passage.titre} : ${passage.texte}`).join('\n') || 'Aucun passage.'}

ANALYSE MÉTÉO
${weather || 'Non demandée pour cette question.'}

QUESTION
${question}

Réponds uniquement en JSON : {"reponse": "texte de la réponse"}`;
}

function parseModelAnswer(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  const result = JSON.parse(text);
  if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.reponse !== 'string') {
    throw new Error('Le modèle n’a pas renvoyé le JSON de réponse attendu.');
  }
  return result.reponse.trim();
}

// Réponse préécrite (Ollama indisponible ou réponse refusée) : aucune information inventée.
function prewrittenAnswer({ language, passages, simulation, agri }) {
  const titles = passages.map((passage) => `« ${passage.titre} »`).join(', ');
  if (language === 'fr') {
    return `L’assistant IA ne peut pas rédiger de réponse pour le moment. ${agri && simulation ? `Votre dernière simulation : ${simulation.cause} ` : ''}Consultez les règles ${titles} ci-dessous, ou un conseiller.`;
  }
  return `المساعد ما ينجّمش يكتب جواب توا. ${agri && simulation ? `آخر محاكاة متاعك : ${simulation.cause} ` : ''}شوف القواعد اللي تحت (${titles})، ولا اتّصل بمستشار.`;
}

function createAgentHandler({ db, getKnowledge, getLlm, logger = console }) {
  const recentCalls = new Map();
  const PER_MINUTE = 12;

  return async function agent(req, res) {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) return res.status(400).json({ error: 'Écrivez une question.' });
    if (question.length > MAX_QUESTION_CHARS) return res.status(400).json({ error: `La question doit faire ${MAX_QUESTION_CHARS} caractères maximum.` });
    const now = Date.now();
    const calls = (recentCalls.get(req.userId) || []).filter((time) => now - time < 60000);
    if (calls.length >= PER_MINUTE) return res.status(429).json({ error: 'Trop de questions en peu de temps. Patientez une minute.' });
    calls.push(now);
    recentCalls.set(req.userId, calls);

    const language = detectLanguage(question);
    const agri = isAgriQuestion(question);
    const steps = [];

    // Étape 1 : données de la commande, ou de la dernière simulation agricole.
    const simulation = await loadLatestSimulation(db, req.userId);
    let data = '';
    if (agri && simulation) {
      data = simulationFacts(simulation);
      steps.push('Simulation agricole lue');
    } else if (req.userRole === 'entrepreneur') {
      data = await loadOrderFacts(db, req.userId);
      steps.push(data ? 'Commande lue' : 'Aucune commande');
    }

    // Étape 2 : 3 passages de la base de connaissances.
    const found = await getKnowledge().find(question);
    const passages = found.passages.slice(0, 3);
    steps.push(`${passages.length} règle${passages.length > 1 ? 's' : ''} consultée${passages.length > 1 ? 's' : ''}`);
    if (found.mode === 'traduit') steps.push('Question arabe traduite avant la recherche');
    if (found.mode === 'défaut' && language !== 'fr') steps.push('Traduction indisponible ; règles principales utilisées');

    // Étape 3 : analyse météo déjà calculée, seulement si la question la concerne.
    let weather = '';
    if (agri && simulation) {
      weather = weatherFacts(simulation);
      steps.push('Météo consultée');
    } else if (agri) {
      steps.push('Aucune simulation agricole à consulter');
    }

    // Étape 4 : un seul appel au modèle local.
    const context = [data, weather, ...passages.map((passage) => passage.texte)].join('\n');
    const prompt = buildAgentPrompt({ question: stripIdentifiers(question), language, data, passages, weather });
    let answer = '';
    let generator = 'qwen';
    const llm = getLlm();
    try {
      const completion = await llm.chat([
        { role: 'system', content: `${SYSTEM_INSTRUCTION} Réponds uniquement en JSON valide de la forme {"reponse":"..."}.` },
        { role: 'user', content: prompt },
      ], { temperature: 0.1, maxTokens: 400 });
      answer = parseModelAnswer(completion);
      if (!answer) throw new Error('Réponse vide.');
      // « Tu ne calcules rien » : tout nombre absent des données et sources est rejeté.
      const allowed = numbersIn(context);
      const invented = [...numbersIn(answer)].filter((value) => !allowed.has(value) && !/^[0-5]$/.test(value));
      if (invented.length) throw new Error(`nombres absents des données : ${invented.join(', ')}`);
    } catch (error) {
      logger.warn?.(`[agent] réponse préécrite : ${error.errorType || error.message}`);
      answer = prewrittenAnswer({ language, passages, simulation, agri });
      generator = 'préécrite';
    }

    return res.json({
      answer,
      language,
      generator,
      model: generator === 'qwen' ? llm.model : null,
      steps,
      passages: passages.map(({ id, titre, source }) => ({ id, titre, source })),
      searchMode: found.mode,
      disclaimer: generator === 'qwen' ? DISCLAIMER : 'Réponse préécrite : le modèle IA n’a pas pu rédiger de réponse.',
    });
  };
}

module.exports = { createAgentHandler, buildAgentPrompt, isAgriQuestion, parseModelAnswer, SYSTEM_INSTRUCTION, DISCLAIMER };

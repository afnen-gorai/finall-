const crypto = require('crypto');

const SYSTEM_INSTRUCTION = "Tu expliques le niveau fourni, tu ne le modifies pas. Tu t'appuies uniquement sur les contrôles fournis. Tu n'inventes aucun fait sur l'acheteur et tu ne fais aucun calcul.";
const TAX_ID_PATTERN = /^\d{7}\s*\/?\s*[A-Z]\s*\/\s*[A-Z]\s*\/\s*[A-Z]\s*\/\s*\d{3}$/;

function parseJsonColumn(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function formatAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Montant indisponible';
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(amount)} DT`;
}

function formatDate(value) {
  return value ? new Date(value).toISOString() : null;
}

function parseMilliunits(value) {
  const match = String(value).trim().match(/^(\d+)(?:\.(\d{1,3}))?$/);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] || '').padEnd(3, '0'));
  const result = whole * 1000 + fraction;
  return Number.isSafeInteger(result) ? result : null;
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeDocument(value) {
  return value === null || value === undefined ? null : parseJsonColumn(value);
}

function buildBuyerControls({ order, buyerAnalysis, duplicateDocument }) {
  const document = normalizeDocument(order.order_document_extracted);
  const confirmedAt = formatDate(order.buyer_arboun_confirmed_at);
  const confirmation = {
    id: 'confirmation',
    label: 'Commande confirmée par l’acheteur',
    status: confirmedAt ? 'green' : 'orange',
    value: confirmedAt ? `Confirmée le ${confirmedAt}` : 'Aucune confirmation enregistrée via le lien boutique.',
  };

  const amount = Number(order.amount);
  const deposit = Number(order.arboun_received_amount ?? 0);
  const depositIsValid = Number.isFinite(amount) && amount > 0
    && Number.isFinite(deposit) && deposit >= 0 && deposit < amount;
  const arbounPercent = depositIsValid ? Math.round((deposit / amount) * 10000) / 100 : null;
  const arboun = {
    id: 'arboun',
    label: 'Arboun bloqué',
    status: !depositIsValid ? 'red' : deposit > 0 && confirmedAt ? 'green' : 'orange',
    value: depositIsValid
      ? `${formatAmount(deposit)} (${arbounPercent} %) · ${deposit > 0 && confirmedAt ? 'confirmé' : 'non confirmé'}`
      : 'Montant ou pourcentage d’arboun invalide.',
  };

  const taxId = typeof document?.matricule_fiscal === 'string'
    ? document.matricule_fiscal.trim().toUpperCase()
    : '';
  const taxIdIsValid = Boolean(taxId && TAX_ID_PATTERN.test(taxId));
  const taxControl = {
    id: 'matricule_fiscal',
    label: 'Matricule fiscal lu sur le bon',
    status: !document ? 'orange' : taxIdIsValid ? 'green' : 'red',
    value: !document
      ? 'Aucune lecture OCR conservée.'
      : taxIdIsValid ? 'Présent · format valide.' : taxId ? 'Présent · format invalide.' : 'Absent du bon.',
  };

  let coherenceStatus = 'orange';
  let coherenceValue = 'Données OCR insuffisantes pour contrôler le bon.';
  if (document) {
    const quantity = Number.isSafeInteger(document.quantite) ? document.quantite : null;
    const unitPrice = parseMilliunits(document.prix_unitaire);
    const documentAmount = parseMilliunits(document.montant);
    const orderDateValid = isValidIsoDate(document.date_commande);
    const deliveryDateValid = isValidIsoDate(document.date_livraison);
    if (quantity !== null && unitPrice !== null && documentAmount !== null
      && orderDateValid && deliveryDateValid) {
      const amountMatches = quantity * unitPrice === documentAmount;
      const datesMatch = document.date_livraison > document.date_commande;
      coherenceStatus = amountMatches && datesMatch ? 'green' : 'red';
      coherenceValue = `${amountMatches ? 'Quantité × prix unitaire = montant' : 'Quantité × prix unitaire différent du montant'} · ${datesMatch ? 'livraison après commande' : 'date de livraison non postérieure à la commande'}.`;
    }
  }
  const coherence = {
    id: 'coherence_bon',
    label: 'Cohérence du bon',
    status: coherenceStatus,
    value: coherenceValue,
  };

  let matchStatus = 'orange';
  let matchValue = 'Données OCR insuffisantes pour comparer acheteur, quantité et montant.';
  if (document) {
    const fieldsAvailable = typeof document.acheteur === 'string'
      && document.acheteur.trim()
      && Number.isSafeInteger(document.quantite)
      && parseMilliunits(document.montant) !== null
      && typeof order.buyer_name === 'string'
      && order.buyer_name.trim()
      && Number.isSafeInteger(Number(order.expected_quantity))
      && parseMilliunits(order.amount) !== null;
    if (fieldsAvailable) {
      const buyerMatches = normalizeText(document.acheteur) === normalizeText(order.buyer_name);
      const quantityMatches = document.quantite === Number(order.expected_quantity);
      const amountMatches = parseMilliunits(document.montant) === parseMilliunits(order.amount);
      const matches = buyerMatches && quantityMatches && amountMatches;
      matchStatus = matches ? 'green' : 'red';
      matchValue = matches
        ? 'Acheteur, quantité et montant concordent avec la commande saisie.'
        : `Écarts détectés · acheteur ${buyerMatches ? 'concordant' : 'différent'}, quantité ${quantityMatches ? 'concordante' : 'différente'}, montant ${amountMatches ? 'concordant' : 'différent'}.`;
    }
  }
  const orderMatch = {
    id: 'concordance_commande',
    label: 'Concordance du bon et de la commande',
    status: matchStatus,
    value: matchValue,
  };

  const hasDocumentHash = typeof order.order_document_sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(order.order_document_sha256);
  const photo = {
    id: 'photo_unique',
    label: 'Photo du bon utilisée pour une seule commande',
    status: !hasDocumentHash ? 'orange' : duplicateDocument ? 'red' : 'green',
    value: !hasDocumentHash
      ? 'Empreinte SHA-256 indisponible.'
      : duplicateDocument ? 'Cette photo est associée à une autre commande.' : 'Aucune autre commande ne présente cette empreinte SHA-256.',
  };

  const buyerScore = buyerAnalysis?.score;
  const features = buyerAnalysis?.features;
  let historyStatus = 'orange';
  let historyValue = 'Aucun historique de l’acheteur disponible.';
  if (buyerScore !== null && buyerScore !== undefined && Number.isFinite(Number(buyerScore)) && features) {
    historyStatus = Number(buyerScore) >= 80 ? 'green' : Number(buyerScore) >= 50 ? 'orange' : 'red';
    historyValue = `Score acheteur ${Number(buyerScore)}/100 · ${features.anciennete_boutique} ans d’ancienneté · ${features.nb_commandes_honorees} commandes honorées · retard moyen ${features.retard_moyen_jours} jours · ${features.nb_retards} retard(s).`;
  }
  const history = {
    id: 'historique_acheteur',
    label: 'Historique de l’acheteur',
    status: historyStatus,
    value: historyValue,
  };

  return [confirmation, arboun, taxControl, coherence, orderMatch, photo, history];
}

function getLevel(controls) {
  if (controls.some((control) => control.status === 'red')) return 'Défavorable';
  if (controls.some((control) => control.status === 'orange')) return 'À vérifier';
  return 'Favorable';
}

function buildFallback(level) {
  if (level === 'Favorable') {
    return 'Les contrôles disponibles sont favorables. Ils ne remplacent pas la décision du financeur.';
  }
  if (level === 'Défavorable') {
    return 'Au moins un contrôle a révélé une anomalie. Vérifiez les éléments signalés avant de décider.';
  }
  return 'Certains contrôles nécessitent une vérification complémentaire. Examinez les éléments signalés avant de décider.';
}

function sentenceCount(text) {
  return text.split(/[.!?]+/).filter((part) => part.trim()).length;
}

function buildPrompt(level, controls) {
  return `${SYSTEM_INSTRUCTION}
Niveau calculé : ${level}
Contrôles :
${JSON.stringify(controls)}
Rédige en français une explication de trois phrases au plus. Renvoie uniquement ce JSON :
{"avis":"explication","points_a_verifier":["identifiant de contrôle"]}
Dans points_a_verifier, renvoie tous et seulement les identifiants dont l’état est orange ou rouge. N’ajoute aucun fait ni identifiant absent des contrôles.`;
}

function normalizeCacheRow(row) {
  return {
    level: row.level,
    advice: row.advice,
    pointsToVerify: parseJsonColumn(row.points_to_verify),
    controls: parseJsonColumn(row.controls),
    source: row.advice_source,
  };
}

function createBuyerOpinionService({ db, askGemini, logger = console }) {
  const inFlight = new Map();

  async function getOpinion({ order, analysis, duplicateDocument, cachedOpinion }) {
    const controls = buildBuyerControls({
      order,
      buyerAnalysis: analysis?.buyer,
      duplicateDocument,
    });
    const level = getLevel(controls);
    const inputHash = crypto.createHash('sha256')
      .update(JSON.stringify({ level, controls }))
      .digest('hex');
    const orderId = Number(order.id);

    if (cachedOpinion && cachedOpinion.input_sha256 === inputHash) {
      return normalizeCacheRow(cachedOpinion);
    }

    const cacheKey = `${orderId}:${inputHash}`;
    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

    const work = (async () => {
      const expectedPoints = controls.filter((control) => control.status !== 'green');
      let advice = buildFallback(level);
      let source = 'fallback';

      try {
        if (typeof askGemini !== 'function') throw new Error('Client Gemini indisponible.');
        const response = await askGemini(buildPrompt(level, controls));
        const answer = typeof response?.avis === 'string' ? response.avis.trim() : '';
        const pointIds = response?.points_a_verifier;
        const expectedIds = expectedPoints.map((control) => control.id);
        const validPointIds = Array.isArray(pointIds)
          && pointIds.length === expectedIds.length
          && new Set(pointIds).size === pointIds.length
          && expectedIds.every((id) => pointIds.includes(id));
        if (!answer || answer.length > 700 || sentenceCount(answer) > 3 || !validPointIds) {
          throw new Error('La réponse Gemini ne respecte pas le format attendu.');
        }
        advice = answer;
        source = 'gemini';
      } catch (error) {
        logger.warn('[Avis IA acheteur] Gemini indisponible, avis déterministe utilisé:', error.message);
      }

      const result = {
        level,
        advice,
        pointsToVerify: expectedPoints,
        controls,
        source,
      };
      await db.query(
        `INSERT INTO buyer_ai_reviews
          (order_id, input_sha256, level, advice, points_to_verify, controls, advice_source)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE input_sha256 = VALUES(input_sha256), level = VALUES(level),
           advice = VALUES(advice), points_to_verify = VALUES(points_to_verify),
           controls = VALUES(controls), advice_source = VALUES(advice_source)`,
        [
          orderId,
          inputHash,
          result.level,
          result.advice,
          JSON.stringify(result.pointsToVerify),
          JSON.stringify(result.controls),
          result.source,
        ],
      );
      return result;
    })();

    inFlight.set(cacheKey, work);
    try {
      return await work;
    } finally {
      inFlight.delete(cacheKey);
    }
  }

  return { getOpinion };
}

module.exports = {
  SYSTEM_INSTRUCTION,
  buildBuyerControls,
  createBuyerOpinionService,
  getLevel,
};

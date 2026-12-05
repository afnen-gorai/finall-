const DEFAULT_MODEL = 'gemini-3.6-flash';
const ANALYSIS_TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 3000;
const ORDER_DOCUMENT_PROMPT = `Tu lis la photo d'un bon de commande.
Extrais les champs et réponds uniquement en JSON, sans texte autour :
{"acheteur": "texte", "matricule_fiscal": "texte", "article": "texte",
 "quantite": entier, "prix_unitaire": nombre, "montant": nombre,
 "date_commande": "AAAA-MM-JJ", "date_livraison": "AAAA-MM-JJ",
 "delai_paiement_jours": entier}
Mets null pour tout champ illisible ou absent.
Les montants sont en dinars tunisiens, sans symbole ni séparateur de milliers.
N'invente rien et ne calcule pas une valeur qui n'est pas écrite sur le document.`;

const validateVisionResult = (result) => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('La réponse Gemini doit être un objet JSON.');
  }
  if (!Number.isSafeInteger(result.nb_articles) || result.nb_articles < 0 || result.nb_articles > 1000000) {
    throw new Error('Le nombre d’articles renvoyé par Gemini est invalide.');
  }
  if (typeof result.type_article !== 'string' || !result.type_article.trim() || result.type_article.length > 160) {
    throw new Error('Le type d’article renvoyé par Gemini est invalide.');
  }
  if (typeof result.correspond_a_la_commande !== 'boolean') {
    throw new Error('La correspondance renvoyée par Gemini est invalide.');
  }
  if (typeof result.confiance !== 'number' || !Number.isFinite(result.confiance) || result.confiance < 0 || result.confiance > 1) {
    throw new Error('La confiance renvoyée par Gemini est invalide.');
  }
  if (typeof result.remarques !== 'string' || !result.remarques.trim() || result.remarques.length > 500) {
    throw new Error('Les remarques renvoyées par Gemini sont invalides.');
  }

  return {
    articleCount: result.nb_articles,
    articleType: result.type_article.trim(),
    matchesOrder: result.correspond_a_la_commande,
    confidence: result.confiance,
    notes: result.remarques.trim(),
  };
};

const isValidDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const validateOrderDocumentResult = (result) => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('La réponse Gemini doit être un objet JSON.');
  }
  const fields = [
    'acheteur', 'matricule_fiscal', 'article', 'quantite', 'prix_unitaire',
    'montant', 'date_commande', 'date_livraison', 'delai_paiement_jours',
  ];
  if (fields.some((field) => !Object.prototype.hasOwnProperty.call(result, field))) {
    throw new Error('La réponse Gemini ne contient pas tous les champs du bon de commande.');
  }
  if (result.acheteur !== null && (typeof result.acheteur !== 'string' || result.acheteur.length > 160)) {
    throw new Error('Le nom de l’acheteur est invalide.');
  }
  if (result.matricule_fiscal !== null && (typeof result.matricule_fiscal !== 'string' || result.matricule_fiscal.length > 64)) {
    throw new Error('Le matricule fiscal est invalide.');
  }
  if (result.article !== null && (typeof result.article !== 'string' || result.article.length > 160)) {
    throw new Error('L’article est invalide.');
  }
  if (result.quantite !== null && (!Number.isSafeInteger(result.quantite) || result.quantite < 1 || result.quantite > 1000000)) {
    throw new Error('La quantité du bon de commande est invalide.');
  }
  for (const field of ['prix_unitaire', 'montant']) {
    if (result[field] !== null && (typeof result[field] !== 'number' || !Number.isFinite(result[field]) || result[field] < 0)) {
      throw new Error(`Le champ ${field} du bon de commande est invalide.`);
    }
  }
  for (const field of ['date_commande', 'date_livraison']) {
    if (result[field] !== null && !isValidDate(result[field])) {
      throw new Error(`Le champ ${field} du bon de commande est invalide.`);
    }
  }
  if (
    result.delai_paiement_jours !== null
    && (!Number.isSafeInteger(result.delai_paiement_jours) || result.delai_paiement_jours < 0 || result.delai_paiement_jours > 36500)
  ) {
    throw new Error('Le délai de paiement du bon de commande est invalide.');
  }
  return {
    acheteur: result.acheteur?.trim() || null,
    matricule_fiscal: result.matricule_fiscal?.trim() || null,
    article: result.article?.trim() || null,
    quantite: result.quantite,
    prix_unitaire: result.prix_unitaire,
    montant: result.montant,
    date_commande: result.date_commande,
    date_livraison: result.date_livraison,
    delai_paiement_jours: result.delai_paiement_jours,
  };
};

const buildVisionSuggestion = (analysis, expectedQuantity) => {
  const allowedDifference = expectedQuantity < 10 ? 0 : Math.floor(expectedQuantity * 0.1);
  return analysis.matchesOrder
    && Math.abs(analysis.articleCount - expectedQuantity) <= allowedDifference
    && analysis.confidence >= 0.7
    ? 'likely_consistent'
    : 'manual_review';
};

class VisionAnalysisError extends Error {
  constructor({ errorType, providerMessage, httpStatus = null, retryable = false, cause }) {
    super(providerMessage, cause ? { cause } : undefined);
    this.name = 'VisionAnalysisError';
    this.errorType = errorType;
    this.providerMessage = providerMessage;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

function classifyGeminiError(httpStatus, providerStatus, providerMessage) {
  const detail = `${providerStatus || ''} ${providerMessage || ''}`.toLowerCase();
  if (httpStatus === 429 || /quota|resource_exhausted|rate.?limit/.test(detail)) return 'quota';
  if ([401, 403].includes(httpStatus) || /api[_ -]?key|invalid[_ -]?key|unauthenticated|permission_denied/.test(detail)) {
    return 'key';
  }
  if (httpStatus === 404 || /model.{0,30}(not found|does not exist)|not_found/.test(detail)) return 'model_not_found';
  if (httpStatus === 503 || httpStatus >= 500) return 'service_unavailable';
  return 'provider_error';
}

function visionUnavailableReason(errorType) {
  if (errorType === 'quota') return 'quota atteint';
  if (errorType === 'timeout') return 'délai dépassé';
  if (errorType === 'key') return 'clé non configurée';
  return 'service indisponible';
}

function redactVisionDiagnostic(value) {
  return String(value)
    .replace(/https?:\/\/[^\s"'<>]*key=[^\s"'<>]*/gi, '[URL masquée]')
    .replace(/(["']?(?:x-goog-api-key|api[_-]?key|key)["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, '$1[CLÉ MASQUÉE]')
    .replace(/[\r\n\t]+/g, ' ');
}

function createGeminiJsonAnalyzer({
  apiKey = process.env.VISION_API_KEY,
  model = process.env.VISION_MODEL || DEFAULT_MODEL,
  fetchImpl = globalThis.fetch,
  timeoutMs = ANALYSIS_TIMEOUT_MS,
  retryDelayMs = RETRY_DELAY_MS,
  sleepImpl = (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
  retries = 0,
} = {}) {
  return async function analyzeImage({ imageBuffer, mimeType, prompt, onRetry }) {
    if (!apiKey) {
      throw new VisionAnalysisError({
        errorType: 'key',
        providerMessage: 'VISION_API_KEY n’est pas configurée.',
      });
    }
    if (typeof fetchImpl !== 'function') {
      throw new VisionAnalysisError({
        errorType: 'service_unavailable',
        providerMessage: 'Fetch API indisponible pour l’analyse Gemini.',
      });
    }

    let retryCount = 0;
    while (true) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [{
                // L'image est facultative : le même client sert aux demandes texte (createGeminiTextJson).
                parts: [
                  { text: prompt },
                  ...(imageBuffer ? [{
                    inlineData: {
                      mimeType,
                      data: imageBuffer.toString('base64'),
                    },
                  }] : []),
                ],
              }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.1,
              },
            }),
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          const responseText = await response.text();
          let errorPayload;
          try {
            errorPayload = JSON.parse(responseText);
          } catch (_error) {
            errorPayload = null;
          }
          const providerMessage = errorPayload?.error?.message || responseText.trim()
            || `Gemini a répondu avec le statut HTTP ${response.status}.`;
          const errorType = classifyGeminiError(
            response.status,
            errorPayload?.error?.status,
            providerMessage,
          );
          throw new VisionAnalysisError({
            errorType,
            providerMessage,
            httpStatus: response.status,
            retryable: response.status === 429 || response.status === 503,
          });
        }

        const payload = await response.json();
        const text = payload.candidates?.[0]?.content?.parts?.find((part) => typeof part.text === 'string')?.text;
        if (!text) throw new Error('Gemini n’a pas renvoyé de résultat exploitable.');

        try {
          return JSON.parse(text);
        } catch (_error) {
          throw new Error('Gemini a renvoyé un JSON invalide.');
        }
      } catch (error) {
        let analysisError = error;
        if (!(error instanceof VisionAnalysisError)) {
          const timedOut = error.name === 'AbortError';
          analysisError = new VisionAnalysisError({
            errorType: timedOut ? 'timeout' : 'service_unavailable',
            providerMessage: timedOut
              ? `L’analyse Gemini a dépassé le délai de ${timeoutMs} ms.`
              : error.message,
            retryable: timedOut,
            cause: error,
          });
        }
        if (analysisError.retryable && retryCount < retries) {
          if (typeof onRetry === 'function') onRetry(analysisError);
          retryCount += 1;
          await sleepImpl(retryDelayMs);
          continue;
        }
        throw analysisError;
      } finally {
        clearTimeout(timeout);
      }
    }
  };
}

function createVisionAnalyzer(options = {}) {
  const analyzeImage = createGeminiJsonAnalyzer({ retries: 1, ...options });
  return async function analyzeProductionPhoto({ imageBuffer, mimeType, expectedQuantity, itemType, onRetry }) {
    const prompt = `Tu vérifies une photo de preuve de production pour une commande artisanale.
Commande attendue : ${expectedQuantity} × ${JSON.stringify(itemType)}.
Compte les articles finis visibles sur la photo.
Réponds uniquement en JSON, sans texte autour :
{"nb_articles": entier, "type_article": "texte", "correspond_a_la_commande": true ou false,
 "confiance": nombre entre 0 et 1, "remarques": "une phrase"}
Si la photo est floue, vide ou sans rapport, mets nb_articles à 0 et explique-le dans remarques.
Ne devine pas ce que tu ne vois pas.`;
    return validateVisionResult(await analyzeImage({ imageBuffer, mimeType, prompt, onRetry }));
  };
}

// Demande texte → JSON avec le même client Gemini que la vision (même clé, même délai, même relance unique).
// Ne jamais y mettre d'e-mail, de mot de passe ni d'identifiant technique.
function createGeminiTextJson(options = {}) {
  const ask = createGeminiJsonAnalyzer({ retries: 1, ...options });
  return async function askGeminiJson(prompt, { onRetry } = {}) {
    return ask({ prompt, onRetry });
  };
}

function createOrderDocumentAnalyzer(options = {}) {
  const analyzeImage = createGeminiJsonAnalyzer(options);
  return async function analyzeOrderDocument({ imageBuffer, mimeType }) {
    return validateOrderDocumentResult(await analyzeImage({
      imageBuffer,
      mimeType,
      prompt: ORDER_DOCUMENT_PROMPT,
    }));
  };
}

module.exports = {
  ANALYSIS_TIMEOUT_MS,
  DEFAULT_MODEL,
  ORDER_DOCUMENT_PROMPT,
  RETRY_DELAY_MS,
  VisionAnalysisError,
  buildVisionSuggestion,
  classifyGeminiError,
  createGeminiTextJson,
  createOrderDocumentAnalyzer,
  createVisionAnalyzer,
  redactVisionDiagnostic,
  validateOrderDocumentResult,
  validateVisionResult,
  visionUnavailableReason,
};

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildVisionSuggestion,
  classifyGeminiError,
  createOrderDocumentAnalyzer,
  createVisionAnalyzer,
  ORDER_DOCUMENT_PROMPT,
  redactVisionDiagnostic,
  RETRY_DELAY_MS,
  validateOrderDocumentResult,
  validateVisionResult,
} = require('./vision');

const validResult = {
  nb_articles: 12,
  type_article: 'Sacs tissés',
  correspond_a_la_commande: true,
  confiance: 0.8,
  remarques: 'Les articles sont visibles.',
};
const validOrderDocument = {
  acheteur: 'Boutique Dar El Medina',
  matricule_fiscal: '1234567A',
  article: 'Sacs brodés',
  quantite: 100,
  prix_unitaire: 45,
  montant: 4500,
  date_commande: '2026-12-01',
  date_livraison: '2027-01-20',
  delai_paiement_jours: 45,
};

test('valide et transforme le JSON de vision attendu', () => {
  assert.deepEqual(validateVisionResult(validResult), {
    articleCount: 12,
    articleType: 'Sacs tissés',
    matchesOrder: true,
    confidence: 0.8,
    notes: 'Les articles sont visibles.',
  });
});

test('rejette une réponse hors schéma ou une confiance hors limites', () => {
  assert.throws(() => validateVisionResult({ ...validResult, confiance: 1.1 }), /confiance/);
  assert.throws(() => validateVisionResult({ ...validResult, nb_articles: 1.5 }), /nombre d’articles/);
  assert.throws(() => validateVisionResult(null), /objet JSON/);
});

test('valide les champs OCR du bon et accepte les valeurs illisibles comme null', () => {
  assert.deepEqual(validateOrderDocumentResult(validOrderDocument), validOrderDocument);
  assert.equal(validateOrderDocumentResult({
    ...validOrderDocument,
    acheteur: null,
    date_commande: null,
  }).acheteur, null);
  assert.throws(
    () => validateOrderDocumentResult({ ...validOrderDocument, date_livraison: '2027-02-30' }),
    /date_livraison/,
  );
  assert.throws(
    () => validateOrderDocumentResult({ ...validOrderDocument, quantite: '100' }),
    /quantité/,
  );
});

test('ne propose une cohérence que si les trois seuils sont respectés', () => {
  assert.equal(buildVisionSuggestion({
    articleCount: 13,
    matchesOrder: true,
    confidence: 0.7,
  }, 12), 'likely_consistent');
  assert.equal(buildVisionSuggestion({
    articleCount: 15,
    matchesOrder: true,
    confidence: 0.9,
  }, 12), 'manual_review');
  assert.equal(buildVisionSuggestion({
    articleCount: 12,
    matchesOrder: false,
    confidence: 0.9,
  }, 12), 'manual_review');
  assert.equal(buildVisionSuggestion({
    articleCount: 12,
    matchesOrder: true,
    confidence: 0.69,
  }, 12), 'manual_review');
});

test('tolère au plus deux articles d’écart, quelle que soit la taille du lot', () => {
  const analysis = { matchesOrder: true, confidence: 0.9 };
  assert.equal(buildVisionSuggestion({ ...analysis, articleCount: 27 }, 25), 'likely_consistent');
  assert.equal(buildVisionSuggestion({ ...analysis, articleCount: 28 }, 25), 'manual_review');
  assert.equal(buildVisionSuggestion({ ...analysis, articleCount: 11 }, 9), 'likely_consistent');
  assert.equal(buildVisionSuggestion({ ...analysis, articleCount: 12 }, 9), 'manual_review');
});

test('envoie une photo une fois au modèle configuré avec clé côté serveur', async () => {
  let request;
  const analyze = createVisionAnalyzer({
    apiKey: 'server-only-key',
    model: 'gemini-test',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify(validResult) }] } }],
        }),
      };
    },
  });

  const result = await analyze({
    imageBuffer: Buffer.from('fake image'),
    mimeType: 'image/png',
    expectedQuantity: 12,
    itemType: 'Sacs tissés',
  });

  assert.equal(result.articleCount, 12);
  assert.match(request.url, /models\/gemini-test:generateContent/);
  assert.equal(request.options.headers['x-goog-api-key'], 'server-only-key');
  assert.equal(JSON.parse(request.options.body).contents[0].parts[1].inlineData.data, Buffer.from('fake image').toString('base64'));
});

test('réutilise le transport Gemini pour extraire le bon en JSON', async () => {
  let request;
  const analyze = createOrderDocumentAnalyzer({
    apiKey: 'server-only-key',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify(validOrderDocument) }] } }],
        }),
      };
    },
  });
  const result = await analyze({ imageBuffer: Buffer.from('order image'), mimeType: 'image/jpeg' });
  const sentPrompt = JSON.parse(request.options.body).contents[0].parts[0].text;
  assert.deepEqual(result, validOrderDocument);
  assert.equal(sentPrompt, ORDER_DOCUMENT_PROMPT);
  assert.match(request.url, /generateContent/);
});

test('convertit un timeout en erreur explicite et bornée', async () => {
  const analyze = createVisionAnalyzer({
    apiKey: 'server-only-key',
    timeoutMs: 10,
    sleepImpl: async () => {},
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    }),
  });

  await assert.rejects(
    analyze({
      imageBuffer: Buffer.from('fake image'),
      mimeType: 'image/png',
      expectedQuantity: 12,
      itemType: 'Sacs tissés',
    }),
    /dépassé le délai de 10 ms/,
  );
});

test('réessaie une seule fois après quota, service indisponible ou délai dépassé', async (t) => {
  const scenarios = [
    { name: '429', status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota reached' } } },
    { name: '503', status: 503, body: { error: { status: 'UNAVAILABLE', message: 'Try again later' } } },
    { name: 'timeout', timeout: true },
  ];

  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      let calls = 0;
      const delays = [];
      const retryErrors = [];
      const analyze = createVisionAnalyzer({
        apiKey: 'server-only-key',
        timeoutMs: 5,
        sleepImpl: async (delay) => delays.push(delay),
        fetchImpl: async (_url, options) => {
          calls += 1;
          if (calls > 1) {
            return {
              ok: true,
              json: async () => ({
                candidates: [{ content: { parts: [{ text: JSON.stringify(validResult) }] } }],
              }),
            };
          }
          if (scenario.timeout) {
            return new Promise((_resolve, reject) => {
              options.signal.addEventListener('abort', () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                reject(error);
              });
            });
          }
          return {
            ok: false,
            status: scenario.status,
            text: async () => JSON.stringify(scenario.body),
          };
        },
      });

      const result = await analyze({
        imageBuffer: Buffer.from('fake image'),
        mimeType: 'image/png',
        expectedQuantity: 12,
        itemType: 'Sacs tissés',
        onRetry: (error) => retryErrors.push(error),
      });
      assert.equal(result.articleCount, 12);
      assert.equal(calls, 2);
      assert.deepEqual(delays, [RETRY_DELAY_MS]);
      assert.equal(retryErrors.length, 1);
      assert.equal(
        retryErrors[0].errorType,
        scenario.timeout ? 'timeout' : scenario.status === 429 ? 'quota' : 'service_unavailable',
      );
    });
  }
});

test('classe les erreurs du fournisseur et masque les clés des diagnostics', () => {
  assert.equal(classifyGeminiError(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded'), 'quota');
  assert.equal(classifyGeminiError(401, 'UNAUTHENTICATED', 'API key invalid'), 'key');
  assert.equal(classifyGeminiError(404, 'NOT_FOUND', 'Model not found'), 'model_not_found');
  assert.equal(classifyGeminiError(503, 'UNAVAILABLE', 'Unavailable'), 'service_unavailable');
  assert.equal(
    redactVisionDiagnostic('https://example.test/generate?key=secret x-goog-api-key: private'),
    '[URL masquée] x-goog-api-key: [CLÉ MASQUÉE]',
  );
});

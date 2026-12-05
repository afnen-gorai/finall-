const test = require('node:test');
const assert = require('node:assert/strict');
const { createBuyerOpinionService } = require('./buyerOpinion');

const document = {
  acheteur: 'Boutique Baya',
  matricule_fiscal: '1234567/A/B/C/123',
  article: 'Sacs',
  quantite: 10,
  prix_unitaire: 450,
  montant: 4500,
  date_commande: '2025-01-01',
  date_livraison: '2025-02-01',
  delai_paiement_jours: 45,
};

function makeOrder(overrides = {}) {
  return {
    id: 12,
    buyer_arboun_confirmed_at: '2025-01-02T10:00:00.000Z',
    amount: 4500,
    deposit: 450,
    arboun_received_amount: 450,
    buyer_name: 'Boutique Baya',
    expected_quantity: 10,
    order_document_sha256: 'a'.repeat(64),
    order_document_extracted: document,
    ...overrides,
  };
}

function makeAnalysis(overrides = {}) {
  return {
    buyer: {
      score: 86,
      features: {
        anciennete_boutique: 6,
        nb_commandes_honorees: 14,
        retard_moyen_jours: 0,
        nb_retards: 0,
      },
      ...overrides,
    },
  };
}

function createMemoryDb() {
  const cached = new Map();
  return {
    cached,
    async query(sql, params) {
      const orderId = Number(params[0]);
      cached.set(orderId, {
        order_id: orderId,
        input_sha256: params[1],
        level: params[2],
        advice: params[3],
        points_to_verify: JSON.parse(params[4]),
        controls: JSON.parse(params[5]),
        advice_source: params[6],
      });
      return [{ affectedRows: 1 }];
    },
  };
}

test('un dossier tout vert reçoit un avis Gemini et le cache évite un second appel', async () => {
  const db = createMemoryDb();
  let calls = 0;
  const service = createBuyerOpinionService({
    db,
    askGemini: async (prompt) => {
      calls += 1;
      assert.match(prompt, /Niveau calculé : Favorable/);
      assert.doesNotMatch(prompt, /@|mot de passe|1234567\/A\/B\/C\/123/);
      return { avis: 'Les contrôles sont favorables.', points_a_verifier: [] };
    },
    logger: { warn() {} },
  });
  const input = {
    order: makeOrder(),
    analysis: makeAnalysis(),
    duplicateDocument: false,
  };
  const first = await service.getOpinion(input);
  const second = await service.getOpinion({
    ...input,
    cachedOpinion: db.cached.get(input.order.id),
  });

  assert.equal(first.level, 'Favorable');
  assert.equal(first.source, 'gemini');
  assert.equal(first.controls.every((control) => control.status === 'green'), true);
  assert.equal(calls, 1);
  assert.equal(second.advice, first.advice);
});

test('un montant OCR incohérent rend le dossier défavorable', async () => {
  const service = createBuyerOpinionService({
    db: createMemoryDb(),
    askGemini: async () => ({
      avis: 'Le bon présente une incohérence de montant.',
      points_a_verifier: ['coherence_bon'],
    }),
    logger: { warn() {} },
  });
  const result = await service.getOpinion({
    order: makeOrder({
      order_document_extracted: { ...document, prix_unitaire: 440 },
    }),
    analysis: makeAnalysis(),
    duplicateDocument: false,
  });

  assert.equal(result.level, 'Défavorable');
  assert.equal(result.controls.find((control) => control.id === 'coherence_bon').status, 'red');
  assert.deepEqual(result.pointsToVerify.map((control) => control.id), ['coherence_bon']);
});

test('un dossier sans arboun confirmé reste à vérifier', async () => {
  const service = createBuyerOpinionService({
    db: createMemoryDb(),
    askGemini: async () => ({
      avis: 'La confirmation de l’arboun reste à vérifier.',
      points_a_verifier: ['confirmation', 'arboun'],
    }),
    logger: { warn() {} },
  });
  const result = await service.getOpinion({
    order: makeOrder({
      buyer_arboun_confirmed_at: null,
      arboun_received_amount: 0,
    }),
    analysis: makeAnalysis(),
    duplicateDocument: false,
  });

  assert.equal(result.level, 'À vérifier');
  assert.equal(result.controls.find((control) => control.id === 'confirmation').status, 'orange');
  assert.equal(result.controls.find((control) => control.id === 'arboun').status, 'orange');
});

test('un échec Gemini produit un avis déterministe à partir du niveau', async () => {
  const service = createBuyerOpinionService({
    db: createMemoryDb(),
    askGemini: async () => {
      throw new Error('simulated outage');
    },
    logger: { warn() {} },
  });
  const result = await service.getOpinion({
    order: makeOrder({
      order_document_extracted: { ...document, matricule_fiscal: 'incorrect' },
    }),
    analysis: makeAnalysis(),
    duplicateDocument: false,
  });

  assert.equal(result.level, 'Défavorable');
  assert.equal(result.source, 'fallback');
  assert.match(result.advice, /anomalie/);
});

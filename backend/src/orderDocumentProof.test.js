const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  ORDER_DOCUMENT_PROOF_TTL_MS,
  createOrderDocumentProof,
  verifyOrderDocumentProof,
} = require('./orderDocumentProof');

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
const fileSha256 = crypto.createHash('sha256').update('bon').digest('hex');
const secret = 'test-secret';

test('la preuve OCR signée est liée à son utilisateur et à son délai', () => {
  const now = 1000;
  const token = createOrderDocumentProof({
    userId: 7,
    fileSha256,
    document,
    secret,
    now,
  });

  assert.deepEqual(verifyOrderDocumentProof({ token, userId: 7, secret, now }), {
    fileSha256,
    document,
  });
  assert.equal(verifyOrderDocumentProof({ token, userId: 8, secret, now }), null);
  assert.equal(verifyOrderDocumentProof({
    token,
    userId: 7,
    secret,
    now: now + ORDER_DOCUMENT_PROOF_TTL_MS,
  }), null);
  assert.equal(verifyOrderDocumentProof({ token, userId: 7, secret: 'wrong-secret', now }), null);
});

test('une extraction OCR invalide ne peut pas être signée', () => {
  assert.throws(() => createOrderDocumentProof({
    userId: 7,
    fileSha256,
    document: { ...document, quantite: 0 },
    secret,
  }), /quantité du bon de commande est invalide/);
});

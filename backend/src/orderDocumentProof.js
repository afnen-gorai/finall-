const crypto = require('crypto');
const { validateOrderDocumentResult } = require('./vision');

const ORDER_DOCUMENT_PROOF_TTL_MS = 2 * 60 * 60 * 1000;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

function signPayload(encodedPayload, secret) {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest();
}

function createOrderDocumentProof({
  userId,
  fileSha256,
  document,
  secret = process.env.JWT_SECRET,
  now = Date.now(),
}) {
  if (!secret) throw new Error('JWT_SECRET doit être défini pour signer la preuve OCR.');
  if (!Number.isSafeInteger(Number(userId)) || Number(userId) < 1) {
    throw new Error('Utilisateur invalide pour la preuve OCR.');
  }
  if (typeof fileSha256 !== 'string' || !SHA256_PATTERN.test(fileSha256)) {
    throw new Error('Empreinte SHA-256 invalide pour la preuve OCR.');
  }

  const payload = {
    userId: Number(userId),
    fileSha256,
    document: validateOrderDocumentResult(document),
    expiresAt: now + ORDER_DOCUMENT_PROOF_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = signPayload(encodedPayload, secret).toString('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifyOrderDocumentProof({
  token,
  userId,
  secret = process.env.JWT_SECRET,
  now = Date.now(),
}) {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, encodedSignature] = parts;
  const expectedSignature = signPayload(encodedPayload, secret);
  const actualSignature = Buffer.from(encodedSignature, 'base64url');
  if (actualSignature.length !== expectedSignature.length
    || !crypto.timingSafeEqual(actualSignature, expectedSignature)) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || payload.userId !== Number(userId)
    || !Number.isSafeInteger(payload.expiresAt)
    || payload.expiresAt <= now
    || typeof payload.fileSha256 !== 'string'
    || !SHA256_PATTERN.test(payload.fileSha256)
    || !payload.document
    || typeof payload.document !== 'object'
    || Array.isArray(payload.document)) {
    return null;
  }

  return { fileSha256: payload.fileSha256, document: payload.document };
}

module.exports = {
  ORDER_DOCUMENT_PROOF_TTL_MS,
  createOrderDocumentProof,
  verifyOrderDocumentProof,
};

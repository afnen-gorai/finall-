// Base de connaissances Arboun (backend/knowledge/arboun.json) et recherche lexicale BM25, sans dépendance.
// Les passages sont en français et ne contiennent que des règles présentes dans le code et le README.
// Une question en arabe est d'abord traduite en français par Gemini (client de vision.js) ;
// si la traduction échoue, on renvoie les passages des règles principales.

const fs = require('fs');
const path = require('path');
const { tokenize, buildIndex, bm25 } = require('./rag');
const { createGeminiTextJson } = require('./vision');

const KNOWLEDGE_FILE = path.join(__dirname, '..', 'knowledge', 'arboun.json');
const DEFAULT_PASSAGE_IDS = ['trois-conditions', 'arboun-definition', 'lots-versements'];

function loadPassages(file = KNOWLEDGE_FILE) {
  const passages = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const passage of passages) {
    if (!passage.id || !passage.titre || !passage.texte || !passage.source) {
      throw new Error(`Passage incomplet dans ${path.basename(file)} : ${passage.id || '(sans id)'}`);
    }
  }
  return passages;
}

const isArabic = (text) => {
  const letters = (String(text).match(/[A-Za-zÀ-ɏ؀-ۿ]/g) || []).length;
  const arabic = (String(text).match(/[؀-ۿ]/g) || []).length;
  return letters > 0 && arabic / letters > 0.3;
};

// Rien d'identifiant n'est envoyé à Gemini : e-mails, références techniques, longues suites de chiffres.
const stripIdentifiers = (text) => String(text)
  .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' ')
  .replace(/\bARB-[A-Za-z0-9-]+/gi, ' ')
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{14,}\b/gi, ' ')
  .replace(/\d{6,}/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 500);

function createKnowledgeBase({ passages = loadPassages(), translate = null, logger = console } = {}) {
  const chunks = passages.map((passage) => ({ ...passage, tokens: tokenize(`${passage.titre} ${passage.titre} ${passage.texte}`) }));
  const index = buildIndex(chunks);
  const byId = new Map(passages.map((passage) => [passage.id, passage]));
  const askGemini = translate || createGeminiTextJson();

  // Les 3 passages les plus proches (BM25 sur texte normalisé : minuscules, accents retirés).
  function search(question, { limit = 3 } = {}) {
    const scores = bm25(index, tokenize(question));
    return chunks
      .map((chunk, position) => ({ chunk, score: scores[position] }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ chunk, score }) => ({ id: chunk.id, titre: chunk.titre, texte: chunk.texte, source: chunk.source, score: Math.round(score * 100) / 100 }));
  }

  const defaults = () => DEFAULT_PASSAGE_IDS.map((id) => byId.get(id)).filter(Boolean).map((passage) => ({ ...passage, score: null }));

  async function translateToFrench(question) {
    const prompt = `Traduis cette question d'une artisane tunisienne (arabe ou derja) en français, en une seule ligne.
Ne réponds pas à la question. Réponds uniquement en JSON : {"francais": "la question traduite"}
Question : ${JSON.stringify(stripIdentifiers(question))}`;
    const result = await askGemini(prompt);
    const french = typeof result?.francais === 'string' ? result.francais.split('\n')[0].trim() : '';
    if (!french) throw new Error('Traduction vide.');
    return french.slice(0, 300);
  }

  // Question → passages. mode : « direct » (français), « traduit » (arabe traduit) ou « défaut » (traduction en échec).
  async function find(question) {
    const text = String(question || '').trim();
    if (!text) return { mode: 'défaut', question: text, passages: defaults() };
    if (!isArabic(text)) return { mode: 'direct', question: text, passages: search(text) };
    try {
      const french = await translateToFrench(text);
      const passages = search(french);
      return { mode: 'traduit', question: french, passages: passages.length ? passages : defaults() };
    } catch (error) {
      logger.warn?.(`[knowledge] traduction Gemini indisponible : ${error.errorType || error.message}`);
      return { mode: 'défaut', question: text, passages: defaults() };
    }
  }

  return { search, find, passages, size: passages.length };
}

module.exports = { createKnowledgeBase, loadPassages, stripIdentifiers, isArabic, DEFAULT_PASSAGE_IDS };

// RAG léger : découpe la base de connaissances (backend/knowledge/*.md) en passages,
// puis retrouve les plus pertinents par mots-clés (BM25), avec un complément
// optionnel par embeddings Ollama (nomic-embed-text) si le modèle est disponible.

const fs = require('fs');
const path = require('path');

const KNOWLEDGE_DIR = path.join(__dirname, '..', 'knowledge');

const STOPWORDS = new Set(`
le la les un une des de du d l au aux et ou en a à est sont sur pour par avec dans que qui quoi ce cet cette ces
se sa son ses mon ma mes ton ta tes notre nos votre vos leur leurs il elle ils elles on je tu nous vous y ne pas plus
moins tout tous toute toutes comme mais si donc car quel quelle quels quelles est-ce c qu s n m t j me te lui
fait faites faire font dt
the a an of to is are what how why when
w fi ili illi el l3 ena enti howa hiya ya chbih bech b
في من على الى إلى عن ما هو هي و ان أن هذا هذه شنو باش في
ماذا اذا لم لا يحدث صار يصير شنوة
`.split(/\s+/).filter(Boolean));

// Derja (latin/arabe) et arabe vers les mots-clés français de la base.
const SYNONYMS = {
  coute: ['cout'],
  '3arboun': ['arboun', 'sequestre', 'bloque'], arbouna: ['arboun'], 'عربون': ['arboun', 'sequestre', 'bloque'],
  'العربون': ['arboun', 'sequestre', 'bloque'], acompte: ['arboun'],
  'بوتيك': ['boutique'], 'البوتيك': ['boutique'], boutik: ['boutique'], butik: ['boutique'],
  'تدفع': ['paie', 'paiement', 'impaye'], 'يدفع': ['paie', 'paiement', 'impaye'], 'دفع': ['paie', 'paiement'],
  'تخلص': ['paie', 'paiement', 'impaye'], tkhalles: ['paie', 'paiement', 'impaye'],
  flous: ['argent', 'versement'], 'فلوس': ['argent', 'versement'], 'الفلوس': ['argent', 'versement'], fles: ['argent'],
  kredi: ['credit', 'financement'], credi: ['credit', 'financement'], 'كريدي': ['credit', 'financement'],
  'قرض': ['credit', 'financement'], 'تمويل': ['financement'], tamwil: ['financement'],
  sel3a: ['matiere', 'fournisseur'], 'سلعة': ['matiere'], 'ماتيريال': ['matiere'], 'خامة': ['matiere'],
  'فورنيسور': ['fournisseur'], 'المزود': ['fournisseur'], 'مزود': ['fournisseur'],
  '7anout': ['boutique'], hanout: ['boutique'], 'حانوت': ['boutique'], 'الحانوت': ['boutique'], 'محل': ['boutique'],
  taswira: ['photo', 'preuve'], tsawer: ['photo', 'preuve'], 'صورة': ['photo', 'preuve'], 'تصويرة': ['photo', 'preuve'],
  'دفعة': ['lot'], 'الدفعة': ['lot'], lotat: ['lot'],
  'تسليم': ['livraison'], 'التسليم': ['livraison'], taslim: ['livraison'], nsallem: ['livraison'], 'نسلم': ['livraison'],
  'باسبور': ['passeport'], 'جواز': ['passeport'], basbor: ['passeport'], passport: ['passeport'],
  bank: ['banque'], banka: ['banque'], 'بنك': ['banque'], 'البنك': ['banque'], 'بانكة': ['banque'],
  '9addech': ['montant'], qaddech: ['montant'], kadech: ['montant'], '9adeh': ['montant'],
  'قداش': ['montant', 'combien'], 'قدّاش': ['montant', 'combien'], 'كم': ['montant', 'combien'],
  wa9tech: ['quand', 'moment'], 'وقتاش': ['quand', 'moment'], 'متى': ['quand', 'moment'],
  chnowa: ['quoi'], chnia: ['quoi'], 'شنوة': ['quoi'], 'شنوّة': ['quoi'], 'شنية': ['quoi'],
  kifech: ['comment', 'etape'], 'كيفاش': ['comment', 'etape'], 'كيف': ['comment'],
  'كوموند': ['commande'], komond: ['commande'], commande: ['commande'], 'طلبية': ['commande'], talabiya: ['commande'],
  'سكاير': ['sac'], 'ساك': ['sac'], sakk: ['sac'], sacs: ['sac'],
  'ضمان': ['garantie'], dhamen: ['garantie'], 'مخاطر': ['risque'],
  'ربح': ['gagne', 'remuneration'], nerba7: ['gagne', 'remuneration'], 'نربح': ['gagne', 'remuneration'], gagner: ['gagne'],
  'كلفة': ['cout'], 'تكلفة': ['cout'], 'مصاريف': ['frais'], kolfa: ['cout'],
  score: ['score'], 'سكور': ['score'], note: ['score'],
  'وثيقة': ['document'], 'فاتورة': ['facture'], ocr: ['ocr', 'bon'],
  wallet: ['portefeuille'], 'محفظة': ['portefeuille'],
  qr: ['qr', 'fournisseur'],
  'شروط': ['condition'], chrout: ['condition'],
  'مرحلة': ['etape'], 'مراحل': ['etape'], marhla: ['etape'],
  nkhalles: ['paiement', 'versement'], khlas: ['paiement', 'versement'], 'نخلص': ['paiement', 'versement'],
  'خلاص': ['paiement', 'versement'], 'يخلص': ['paiement', 'versement'], ikhalles: ['paiement', 'versement'],
  nzid: ['deposer', 'ajouter'], nhot: ['deposer'], nab3ath: ['envoyer', 'deposer'], 'نبعث': ['envoyer', 'deposer'],
  'نحط': ['deposer'], tawa: ['maintenant'], ba3d: ['apres'], 'بعد': ['apres'],
  na3mel: ['creer', 'faire'], n3mel: ['creer', 'faire'], 'نعمل': ['creer', 'faire'], 'نعمّل': ['creer', 'faire'],
  jdida: ['nouvelle', 'nouveau'], jdid: ['nouveau', 'nouvelle'], 'جديدة': ['nouvelle', 'nouveau'], 'جديد': ['nouveau'],
  n7ell: ['ouvrir', 'creer'], 'نحل': ['ouvrir', 'creer'], 'نحلّ': ['ouvrir', 'creer'],
  compte: ['compte'], '7seb': ['compte'], 'حساب': ['compte'], 'كونت': ['compte'], kont: ['compte'],
  'نخدم': ['utiliser'], nekhdem: ['utiliser'], 'ميكرو': ['micro'], mikro: ['micro'], 'صوت': ['voix', 'micro'],
  'نشكي': ['litige', 'signaler'], nechki: ['litige', 'signaler'], 'شكوى': ['litige'], chekwa: ['litige'],
  'مشكل': ['litige', 'probleme'], 'مشكلة': ['litige', 'probleme'], mochkel: ['litige', 'probleme'], mochkla: ['litige', 'probleme'],
  'نزاع': ['litige'], 'خلاف': ['litige'],
  'وين': ['ou'], win: ['ou'], 'نوصل': ['recevoir'], nousel: ['recevoir'], 'ناخذ': ['recevoir', 'recoit', 'solde'], nekhou: ['recevoir', 'recoit', 'solde'],
};

const normalize = (text) => String(text)
  .toLowerCase()
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[ً-ٰٟ]/g, '') // diacritiques arabes
  .replace(/[أإآ]/g, 'ا')
  .replace(/’/g, "'");

const stem = (token) => {
  if (/^[a-z]+$/.test(token) && token.length > 4) return token.replace(/(ements|ement|ations|ation|es|s|x)$/, '');
  return token;
};

function tokenize(text) {
  const raw = normalize(text).split(/[^a-z0-9؀-ۿ]+/).filter(Boolean);
  const tokens = [];
  for (const word of raw) {
    if (STOPWORDS.has(word) || word.length < 2) continue;
    const bare = /^ال[\u0600-\u06FF]{2,}/.test(word) ? word.slice(2) : word;
    const synonyms = SYNONYMS[word] || SYNONYMS[bare];
    if (synonyms) tokens.push(...synonyms.map(stem));
    tokens.push(stem(word));
  }
  return tokens;
}

function loadChunks(dir = KNOWLEDGE_DIR) {
  const chunks = [];
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.md')).sort()) {
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    const docTitle = (content.match(/^#\s+(.+)$/m) || [])[1] || file;
    const sections = content.split(/^##\s+/m).slice(1);
    sections.forEach((section, index) => {
      const [heading, ...body] = section.split('\n');
      const text = body.join('\n').trim();
      if (!text) return;
      chunks.push({
        glossary: /^glossaire/i.test(heading.trim()),
        id: `${file.replace(/\.md$/, '')}#${index + 1}`,
        document: docTitle.trim(),
        title: heading.trim(),
        text,
        tokens: tokenize(`${heading} ${heading} ${text}`),
      });
    });
  }
  return chunks;
}

function buildIndex(chunks) {
  const documentFrequency = new Map();
  for (const chunk of chunks) {
    for (const token of new Set(chunk.tokens)) documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
  }
  const averageLength = chunks.reduce((sum, chunk) => sum + chunk.tokens.length, 0) / Math.max(chunks.length, 1);
  return { chunks, documentFrequency, averageLength };
}

function bm25(index, queryTokens) {
  const { chunks, documentFrequency, averageLength } = index;
  const k1 = 1.4;
  const b = 0.75;
  const unique = [...new Set(queryTokens)];
  return chunks.map((chunk) => {
    const counts = new Map();
    for (const token of chunk.tokens) counts.set(token, (counts.get(token) || 0) + 1);
    let score = 0;
    for (const token of unique) {
      const frequency = counts.get(token);
      if (!frequency) continue;
      const df = documentFrequency.get(token) || 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      score += idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * chunk.tokens.length) / averageLength)));
    }
    return score;
  });
}

const cosine = (a, b) => {
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

function createRetriever({ llm = null, dir = KNOWLEDGE_DIR, logger = console } = {}) {
  const allChunks = loadChunks(dir);
  // Le glossaire derja est toujours fourni au modèle ; il n'entre pas dans la recherche
  // (il contient tous les mots derja et écraserait les autres passages).
  const glossary = allChunks.filter((chunk) => chunk.glossary).map((chunk) => chunk.text).join('\n');
  const index = buildIndex(allChunks.filter((chunk) => !chunk.glossary));
  let chunkEmbeddings = null;
  let embeddingsRetryAt = 0;

  async function ensureEmbeddings() {
    if (!llm || !llm.embedModel || chunkEmbeddings || Date.now() < embeddingsRetryAt) return chunkEmbeddings;
    try {
      chunkEmbeddings = await llm.embed(index.chunks.map((chunk) => `search_document: ${chunk.title}\n${chunk.text}`));
      logger.info?.(`[assistant] ${chunkEmbeddings.length} passages indexés avec ${llm.embedModel}`);
    } catch (error) {
      embeddingsRetryAt = Date.now() + 5 * 60 * 1000; // on réessaie dans 5 minutes
      logger.warn?.(`[assistant] embeddings indisponibles, recherche par mots-clés seule : ${error.message}`);
    }
    return chunkEmbeddings;
  }

  async function search(query, { limit = 4, minScore = 0.8 } = {}) {
    const keywordScores = bm25(index, tokenize(query));
    const maxKeyword = Math.max(...keywordScores, 0);
    let scores = keywordScores.map((score) => (maxKeyword ? score / maxKeyword : 0));
    let mode = 'keywords';

    const embeddings = await ensureEmbeddings();
    if (embeddings) {
      try {
        const [queryEmbedding] = await llm.embed([`search_query: ${query}`]);
        scores = scores.map((score, i) => 0.6 * score + 0.4 * Math.max(0, cosine(queryEmbedding, embeddings[i])));
        mode = 'hybrid';
      } catch (_error) {
        // Recherche par mots-clés seule.
      }
    }

    const ranked = index.chunks
      .map((chunk, i) => ({ chunk, score: scores[i], keywordScore: keywordScores[i] }))
      .filter((entry) => entry.keywordScore >= minScore || (mode === 'hybrid' && entry.score >= 0.45))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return {
      mode,
      passages: ranked.map(({ chunk, score }) => ({
        id: chunk.id,
        document: chunk.document,
        title: chunk.title,
        text: chunk.text,
        score: Math.round(score * 100) / 100,
      })),
    };
  }

  return { search, glossary, size: index.chunks.length };
}

module.exports = { createRetriever, tokenize, loadChunks, buildIndex, bm25 };

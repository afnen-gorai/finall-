// Assistant conversationnel Arboun : RAG + Qwen via Ollama, appelé uniquement par le backend.
// L'assistant explique ; il ne décide jamais d'un financement et ne déclenche aucun paiement.

const { LlmUnavailableError } = require('./llm');

const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY = 6;
const MAX_HISTORY_CHARS = 1200;
const RATE_LIMIT_PER_MINUTE = 12;

const DERJA_WORDS = new Set(`
chnowa chnoua chnia chniya kifech kifeh kifach 9addech qaddech kadech 9adech wa9tech wakteh 3lech 3leh aslema
ahla ya3tik sa7a saha barcha barsha mta3 mte3i mta3i nheb n7eb n7ebb bech besh tawa famma fama mouch mich
nekhou nekhdhou flous flousi kredi 7anout nzid nhot nab3ath chbih ena enti inti howa hiya ama wela walla yezzi
behi mrigel 3andi 3andek nejem najem nnajem mte3ek lezem lazem kima
`.split(/\s+/).filter(Boolean));

function detectLanguage(text) {
  const value = String(text || '');
  const arabicChars = (value.match(/[؀-ۿ]/g) || []).length;
  const letters = (value.match(/[A-Za-zÀ-ɏ؀-ۿ]/g) || []).length;
  if (letters && arabicChars / letters > 0.3) return 'ar';
  const words = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const derjaHits = words.filter((word) => DERJA_WORDS.has(word) || /[a-z][379][a-z]|^[379][a-z]{2,}/.test(word)).length;
  if (derjaHits >= 1 && derjaHits / Math.max(words.length, 1) >= 0.15) return 'derja';
  return 'fr';
}

const LANGUAGE_RULE = {
  fr: 'La question est en français : réponds en français simple.',
  ar: 'La question est en écriture arabe : réponds en arabe simple. Si elle est en derja tunisienne, réponds en derja tunisienne en écriture arabe. Garde les montants en DT.',
  derja: 'La question est en derja tunisienne écrite en lettres latines (3 = ع, 7 = ح, 9 = ق). Réponds en derja tunisienne simple en lettres latines, en gardant les mots techniques en français (arboun, lot, fournisseur, financeur).',
};

const OFFLINE_INTRO = {
  fr: 'L’assistant IA est hors ligne pour le moment. Voici les passages des documents Arboun les plus proches de votre question :',
  ar: 'المساعد الذكي غير متاح حاليا. هذه أقرب المقاطع من وثائق Arboun لسؤالك :',
  derja: 'L’assistant IA mouch disponible tawa. Hedhom les passages mel documents Arboun elli 9rab l so2alek :',
};

const NOT_FOUND = {
  fr: 'Je ne sais pas : cette information ne figure pas dans les documents Arboun. Un conseiller pourra vous répondre.',
  ar: 'لا أعرف : هذه المعلومة غير موجودة في وثائق Arboun. يمكن لمستشار أن يجيبك.',
  derja: 'Ma na3rafch : el ma3louma hedhi mouch mawjouda fel documents Arboun. Conseiller ynajjem yjewbek.',
};

function buildSystemPrompt({ language, sources, glossary, hasOrders }) {
  const sourceBlock = sources.length
    ? sources.map((source) => `[${source.number}] ${source.label}\n${source.text}`).join('\n\n')
    : 'AUCUNE SOURCE PERTINENTE TROUVÉE.';
  return `Tu es l'assistant d'Arboun, une plateforme tunisienne de préfinancement de commandes pour les artisanes (exemple : Baya, 100 sacs pour 4 500 DT).

RÈGLES OBLIGATOIRES
1. Réponds uniquement à partir des SOURCES ci-dessous${hasOrders ? ' et des données de commandes fournies' : ''}. N'invente jamais un montant, un taux, une date ou une règle.
2. Cite les sources utilisées avec leur numéro entre crochets, par exemple [1] ou [2][3].
3. Si les sources ne suffisent pas, dis clairement que tu ne sais pas et propose de contacter un conseiller. Pour une simple salutation, salue et propose ton aide sur le parcours Arboun.
4. Tu ne décides jamais d'accorder un financement, tu ne modifies aucun montant, tu ne déclenches aucun paiement et tu ne promets aucune approbation : c'est le financeur qui décide. Les litiges, soupçons de fraude, refus contestés et questions sensibles vont à un conseiller humain.
5. ${LANGUAGE_RULE[language]}
6. Sois bref et concret : 2 à 6 phrases ou une courte liste. Les montants sont en dinars tunisiens (DT). Tous les paiements du prototype sont simulés.

GLOSSAIRE DERJA / ARABE / FRANÇAIS
${glossary}

SOURCES
${sourceBlock}`;
}

const formatDate = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);

async function loadOrderContext(db, userId) {
  const [rows] = await db.query(
    `SELECT o.reference, o.title, o.amount, o.deposit, o.status, o.funding_model,
       o.offer_accepted_at, o.buyer_arboun_confirmed_at, o.finance_approved_at, o.receipt_confirmed_at,
       (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id AND l.status = 'approved') AS approved_lots,
       (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id) AS total_lots,
       (SELECT l.status FROM order_production_lots l WHERE l.order_id = o.id AND l.status <> 'approved'
        ORDER BY l.lot_number LIMIT 1) AS current_lot_status
     FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 5`,
    [userId],
  );
  if (!rows.length) return 'L’utilisateur n’a encore aucune commande.';
  const lotStatus = { awaiting_proof: 'photo attendue', pending_review: 'photo en revue chez le financeur', rejected: 'photo refusée, à renvoyer' };
  const statusLabel = { review: 'en étude', in_progress: 'en cours', completed: 'terminée' };
  return rows.map((order) => {
    const parts = [
      `Commande ${order.reference} « ${order.title} » : ${Number(order.amount)} DT, statut ${statusLabel[order.status] || order.status}`,
      `offre acceptée : ${order.offer_accepted_at ? `oui (${formatDate(order.offer_accepted_at)})` : 'non'}`,
      `arboun bloqué par la boutique : ${order.buyer_arboun_confirmed_at ? 'oui' : 'non'}`,
      `dossier approuvé par le financeur : ${order.finance_approved_at ? 'oui' : 'non'}`,
    ];
    if (Number(order.total_lots)) {
      parts.push(`lots validés : ${order.approved_lots} / ${order.total_lots}`);
      if (order.current_lot_status) parts.push(`lot en cours : ${lotStatus[order.current_lot_status] || order.current_lot_status}`);
    }
    parts.push(`réception confirmée : ${order.receipt_confirmed_at ? 'oui' : 'non'}`);
    return `- ${parts.join(' ; ')}.`;
  }).join('\n');
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((entry) => entry && ['user', 'assistant'].includes(entry.role) && typeof entry.content === 'string' && entry.content.trim())
    .slice(-MAX_HISTORY)
    .map((entry) => ({ role: entry.role, content: entry.content.slice(0, MAX_HISTORY_CHARS) }));
}

function citedSources(answer, sources) {
  const cited = new Set([...answer.matchAll(/\[(\d{1,2})\]/g)].map((match) => Number(match[1])));
  const used = sources.filter((source) => cited.has(source.number));
  return used.length ? used : sources;
}

const publicSource = ({ number, title, document, id }) => ({ number, title, document, id });

function createAssistantHandlers({ db, getLlm, getRetriever, logger = console }) {
  const recentCalls = new Map();

  const rateLimited = (userId) => {
    const now = Date.now();
    const calls = (recentCalls.get(userId) || []).filter((time) => now - time < 60000);
    if (calls.length >= RATE_LIMIT_PER_MINUTE) {
      recentCalls.set(userId, calls);
      return true;
    }
    calls.push(now);
    recentCalls.set(userId, calls);
    return false;
  };

  async function ask(req, res) {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) return res.status(400).json({ error: 'Écrivez une question.' });
    if (message.length > MAX_MESSAGE_CHARS) {
      return res.status(400).json({ error: `La question doit faire ${MAX_MESSAGE_CHARS} caractères maximum.` });
    }
    if (rateLimited(req.userId)) {
      return res.status(429).json({ error: 'Trop de questions en peu de temps. Patientez une minute.' });
    }

    const history = sanitizeHistory(req.body?.history);
    const language = detectLanguage(message);
    const retriever = getRetriever();
    const llm = getLlm();

    // Une question courte (« et après ? ») reprend la question précédente pour la recherche.
    const previousQuestion = [...history].reverse().find((entry) => entry.role === 'user')?.content || '';
    const searchQuery = message.split(/\s+/).length < 4 ? `${message} ${previousQuestion}` : message;
    const { passages, mode: retrievalMode } = await retriever.search(searchQuery, { limit: 4 });

    const sources = passages.map((passage, index) => ({
      number: index + 1,
      id: passage.id,
      title: passage.title,
      document: passage.document,
      label: `${passage.document} — ${passage.title}`,
      text: passage.text,
    }));

    let hasOrders = false;
    if (req.userRole === 'entrepreneur') {
      try {
        const orderContext = await loadOrderContext(db, req.userId);
        sources.push({
          number: sources.length + 1,
          id: 'mes-commandes',
          title: 'Vos commandes',
          document: 'Données de votre compte',
          label: 'Données en direct des commandes de l’utilisateur connecté',
          text: orderContext,
        });
        hasOrders = true;
      } catch (error) {
        logger.warn?.(`[assistant] contexte commandes indisponible : ${error.message}`);
      }
    }

    const startedAt = Date.now();
    try {
      const answer = await llm.chat([
        { role: 'system', content: buildSystemPrompt({ language, sources, glossary: retriever.glossary, hasOrders }) },
        ...history,
        { role: 'user', content: message },
      ]);
      logger.info?.(`[assistant] user=${req.userId} langue=${language} recherche=${retrievalMode} passages=${passages.length} durée=${Date.now() - startedAt}ms`);
      return res.json({
        answer,
        language,
        mode: 'llm',
        model: llm.model,
        sources: citedSources(answer, sources).map(publicSource),
      });
    } catch (error) {
      if (!(error instanceof LlmUnavailableError)) throw error;
      logger.warn?.(`[assistant] LLM indisponible (${error.reason}) : ${error.message}`);
      const knowledgeSources = sources.filter((source) => source.id !== 'mes-commandes').slice(0, 2);
      const answer = knowledgeSources.length
        ? `${OFFLINE_INTRO[language]}\n\n${knowledgeSources
          .map((source) => `[${source.number}] ${source.title} : ${source.text.replace(/\s+/g, ' ').slice(0, 420)}${source.text.length > 420 ? '…' : ''}`)
          .join('\n\n')}`
        : NOT_FOUND[language];
      return res.json({
        answer,
        language,
        mode: 'sources_only',
        notice: error.message,
        sources: knowledgeSources.map(publicSource),
      });
    }
  }

  async function status(_req, res) {
    const llm = getLlm();
    const retriever = getRetriever();
    const state = await llm.status();
    return res.json({ ...state, knowledgePassages: retriever.size });
  }

  return { ask, status };
}

module.exports = { createAssistantHandlers, detectLanguage, buildSystemPrompt, sanitizeHistory, citedSources };

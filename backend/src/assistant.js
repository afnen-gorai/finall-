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

// Mots qui distinguent la derja tunisienne en écriture arabe de l'arabe standard.
const DERJA_ARABIC_WORDS = new Set(`
قداش باش بش شنوة شنية شنو كيفاش وقتاش علاش نحب تحب موش مش برشا توا تاو فما ياسر متاع متاعي متاعك نجم تنجم
نخلص تخلص الكوموند كوموند حانوت الحانوت باهي ناخو ناخذ تاخو نبعث نحط وين زادة برك هاذا هاذي هذاكا
`.split(/\s+/).filter(Boolean));

function detectLanguage(text) {
  const value = String(text || '');
  const arabicChars = (value.match(/[؀-ۿ]/g) || []).length;
  const letters = (value.match(/[A-Za-zÀ-ɏ؀-ۿ]/g) || []).length;
  if (letters && arabicChars / letters > 0.3) {
    const words = value.replace(/[ً-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').split(/[^؀-ۿ]+/).filter(Boolean);
    return words.some((word) => DERJA_ARABIC_WORDS.has(word)) ? 'derja_ar' : 'ar';
  }
  const words = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const derjaHits = words.filter((word) => DERJA_WORDS.has(word) || /[a-z][379][a-z]|^[379][a-z]{2,}/.test(word)).length;
  if (derjaHits >= 1 && derjaHits / Math.max(words.length, 1) >= 0.15) return 'derja';
  return 'fr';
}

const LANGUAGE_RULE = {
  fr: 'La question est en français : réponds en français simple.',
  // Pour l'arabe et la derja, le modèle répond d'abord en français (là où il est le plus fiable),
  // puis la réponse est traduite par translateAnswer().
  ar: 'La question est en arabe : comprends-la, puis réponds en français simple (ta réponse sera traduite ensuite).',
  derja_ar: 'La question est en derja tunisienne écrite en lettres arabes : comprends-la avec le glossaire, puis réponds en français simple (ta réponse sera traduite ensuite).',
  derja: 'La question est en derja tunisienne écrite en lettres latines (3 = ع, 7 = ح, 9 = ق) : comprends-la avec le glossaire, puis réponds en français simple (ta réponse sera traduite ensuite).',
};

// Règle derja du prompt système, et 3 exemples question / réponse sur le parcours Baya
// (arboun, lots, paiement), en lettres latines et en lettres arabes.
const DERJA_RULE = 'Si l’utilisateur parle en derja, la réponse qu’il reçoit est en derja tunisienne simple : phrases courtes, tutoiement, mots techniques en français (arboun, commande, lot, boutique, financeur, fournisseur), montants en chiffres et en DT.';

const DERJA_EXAMPLES = {
  derja: [
    ['chnowa el arboun w 9addech ?',
      'El arboun howa avance mta3 10 % mel commande, ya3ni 450 DT. El boutique t7ottou bloqué fi séquestre, w ma yetla3 7atta flous 9bal ma el financeur yvalidi el dossier.'],
    ['kifech yemchi el financement b les lots ?',
      'El commande mta3 100 sac tet9assem 3la 4 lots, kol lot 25 sac. Ki tkammel lot, t7ott taswira fel application ; ki el financeur yvalidiha, takhou 150 DT w el fournisseur yakhou 750 DT bech tebda el lot elli ba3dou.'],
    ['wa9tech nekhou flousi lkol ?',
      'Takhou 600 DT wa9t el production (4 lots × 150 DT), w 675 DT ba3d ma el boutique tconfirmi elli wselha el commande. El total 1 275 DT brut.'],
  ],
  derja_ar: [
    ['شنوّة العربون وقدّاش ؟',
      'العربون هو تسبقة متاع 10 % من الكوموند، يعني 450 DT. البوتيك تحطّو مجمّد في séquestre، وما يخرج حتّى فلس قبل ما الفينانسور يقبل الدوسي.'],
    ['كيفاش يمشي التمويل باللوطات ؟',
      'الكوموند متاع 100 ساك تتقسم على 4 لوطات، كل لوط 25 ساك. كي تكمّل لوط، تحط تصويرة في الأبليكاسيون ؛ كي الفينانسور يقبلها، تاخو 150 DT والفورنيسور ياخو 750 DT باش تبدا اللوط اللي بعدو.'],
    ['وقتاش ناخو فلوسي الكل ؟',
      'تاخو 600 DT وقت الخدمة (4 لوطات × 150 DT)، و 675 DT بعد ما البوتيك تأكّد إلّي الكوموند وصلتها. الجملة 1 275 DT بروت.'],
  ],
};

const derjaExamplesBlock = (language) => (DERJA_EXAMPLES[language] || [])
  .map(([question, answer], index) => `Exemple ${index + 1}
Question : ${question}
Réponse : ${answer}`)
  .join('\n\n');

// Exemples de traduction : le modèle 7B imite bien un style montré, mal un style seulement décrit.
const TRANSLATION_TARGETS = {
  derja: {
    name: 'derja tunisienne écrite en lettres latines (arabizi : 3 = ع, 7 = ح, 9 = ق, 5 = خ)',
    style: 'Tutoie l\'artisane (enti). Phrases courtes du quotidien tunisien : ya3ni, ba3d ma, ki, lezem, tawa, barcha, mta3ek, famma, mouch. Garde en français les mots techniques : arboun, commande, lot, boutique, fournisseur, financeur, assurance, séquestre, wallet.',
    examples: [
      ['Le financement coûte 225 DT : 135 DT de frais et 90 DT d\'assurance [1].',
        'El financement ykallfek 225 DT : 135 DT frais w 90 DT assurance [1].'],
      ['L\'arboun est un acompte de 10 % de la commande, soit 450 DT. La boutique le bloque dans un séquestre [2].',
        'El arboun howa avance mta3 10 % mel commande, ya3ni 450 DT. El boutique t7ottou bloqué fi séquestre [2].'],
      ['Vous recevez 675 DT quand la boutique confirme la réception de la commande [1].',
        'Takhou 675 DT ki el boutique tconfirmi elli el commande wsoltha [1].'],
      ['Prenez en photo le lot terminé et déposez-la dans l\'application. Le financeur valide ou refuse le lot [1].',
        'Sawwer el lot ki tkammlou w 7ott taswira fel application. El financeur howa elli yvalidi wela yrefusi el lot [1].'],
      ['Je ne peux pas approuver votre dossier : seul le financeur décide.',
        'Ma nnajjamch nvalidi dossier mta3ek : el financeur wa7dou elli yqarrer.'],
    ],
  },
  derja_ar: {
    name: 'derja tunisienne écrite en lettres arabes',
    style: 'Tutoie l\'artisane. Phrases courtes du quotidien tunisien : يعني، بعد ما، كي، لازم، توا، برشا، متاعك، فمّا، موش. Écris les montants en chiffres occidentaux (450 DT).',
    examples: [
      ['Le financement coûte 225 DT : 135 DT de frais et 90 DT d\'assurance [1].',
        'التمويل يكلّفك 225 DT : 135 DT مصاريف و 90 DT تأمين [1].'],
      ['Vous gagnez 1 275 DT bruts : 600 DT pendant la production et 675 DT à la livraison [1].',
        'تربح 1 275 DT بالجملة : 600 DT وقت الخدمة و 675 DT كي تسلّم الكوموند [1].'],
      ['Vous recevez 675 DT quand la boutique confirme la réception de la commande [1].',
        'تاخو 675 DT كي البوتيك تأكّد إلّي الكوموند وصلتها [1].'],
      ['Je ne peux pas approuver votre dossier : seul le financeur décide.',
        'ما نجّمش نقبل الدوسي متاعك : الممول وحدو إلّي يقرّر.'],
    ],
  },
  ar: {
    name: 'arabe standard simple',
    style: 'Phrases courtes et claires. Écris les montants en chiffres occidentaux (450 DT).',
    examples: [
      ['Le financement coûte 225 DT : 135 DT de frais et 90 DT d\'assurance [1].',
        'يكلّف التمويل 225 DT : 135 DT رسوم و 90 DT تأمين [1].'],
      ['L\'assurance-crédit couvre une partie de l\'impayé ; le reste demeure à la charge de l\'institution [1].',
        'يغطي تأمين القرض جزءًا من المبلغ غير المدفوع، ويبقى الباقي على عاتق المؤسسة [1].'],
    ],
  },
};

function buildTranslationMessages(language, frenchAnswer) {
  const target = TRANSLATION_TARGETS[language];
  const system = `Tu traduis des réponses de l'assistant Arboun du français vers la ${target.name}.
RÈGLES
- Traduis fidèlement : n'ajoute, ne retire et ne modifie aucune information.
- Recopie à l'identique chaque nombre, montant, pourcentage et référence (ARB-…), ainsi que les citations [1], [2]…
- ${target.style}
- Réponds uniquement par la traduction, sans commentaire.${DERJA_EXAMPLES[language] ? `

${DERJA_RULE}
EXEMPLES DE BONNES RÉPONSES EN DERJA (parcours Baya) — imite ce ton et ce vocabulaire :
${derjaExamplesBlock(language)}` : ''}`;
  const messages = [{ role: 'system', content: system }];
  for (const [fr, translated] of target.examples) {
    messages.push({ role: 'user', content: fr }, { role: 'assistant', content: translated });
  }
  messages.push({ role: 'user', content: frenchAnswer });
  return messages;
}

// Nombres d'un texte (chiffres arabes-indiens convertis, espaces de milliers retirés).
const numbersIn = (text) => {
  const western = String(text).replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
  const matches = western.match(/\d{1,3}(?:[   ]\d{3})+(?!\d)|\d+(?:[.,٫]\d+)?/g) || [];
  return new Set(matches.map((value) => String(Number(value.replace(/[   ]/g, '').replace(/[,٫]/g, '.')))));
};

// Défauts typiques d'un petit modèle : caractères d'autres écritures (thaï, vietnamien, CJK, cyrillique…)
// ou lettres latines collées à des lettres arabes (« بaya »).
const FOREIGN_SCRIPT = /[Ѐ-ӿ฀-๿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯đơưẠ-ỹ]/;
const MIXED_WORD = /[؀-ۿ][A-Za-z]|[A-Za-z][؀-ۿ]/;

function checkTranslation(frenchAnswer, translated) {
  const found = numbersIn(translated);
  const missing = [...numbersIn(frenchAnswer)].filter((value) => !found.has(value));
  const foreign = FOREIGN_SCRIPT.test(translated);
  const mixed = MIXED_WORD.test(translated);
  // Une traduction bien plus courte que l'original a perdu une partie de la réponse.
  const truncated = translated.length < 0.4 * frenchAnswer.length;
  const problems = [...missing.map((value) => `montant ${value} absent`)];
  if (foreign) problems.push('caractères étrangers');
  if (truncated) problems.push('traduction incomplète');
  if (mixed) problems.push('mot mi-latin mi-arabe');
  // « safe » : rien de perdu, montants intacts et texte lisible ; un mot mi-latin reste un défaut mineur.
  return { translated, valid: problems.length === 0, safe: missing.length === 0 && !foreign && !truncated, missing, problems };
}

const TRANSLATION_TEMPERATURES = [0.2, 0.5, 0.8];

// Jusqu'à 3 essais : le premier valide gagne, sinon le premier sans danger (montants intacts, lisible).
async function translateAnswer(llm, language, frenchAnswer) {
  const attempts = [];
  for (const temperature of TRANSLATION_TEMPERATURES) {
    const translated = await llm.chat(buildTranslationMessages(language, frenchAnswer), {
      temperature,
      ...(llm.translateModel ? { model: llm.translateModel } : {}),
    });
    const result = checkTranslation(frenchAnswer, translated);
    attempts.push(result);
    if (result.valid) break;
  }
  const best = attempts.find((attempt) => attempt.valid) || attempts.find((attempt) => attempt.safe) || attempts[attempts.length - 1];
  return { ...best, attempts: attempts.length };
}

// Avant de répondre, une question en derja / arabe est reformulée en français :
// le modèle la comprend mieux et la recherche trouve mieux les passages.
const QUESTION_EXAMPLES = [
  ['ahla, nheb na3ref win wselt commande mte3i', 'Bonjour, où en est ma commande ?'],
  ['9adeh nekhou flous mel commande ?', 'Combien d\'argent vais-je recevoir pour la commande ?'],
  ['wa9tech yetla3 el flous ?', 'Quand l\'argent est-il versé ?'],
  ['قدّاش باش نربح من الكوموند ؟', 'Combien vais-je gagner avec la commande ?'],
  ['شنوّة يصير كان الحانوت ما خلّصش ؟', 'Que se passe-t-il si la boutique ne paie pas ?'],
];

// Questions dictées : la transcription automatique de la derja déforme les sons.
// Ces exemples apprennent au modèle à retrouver la question voulue derrière les erreurs.
const VOICE_EXAMPLES = [
  ['شون هو موال عربوك', 'Qu\'est-ce que l\'arboun ?'],
  ['قداش باش نربح من الكوم دي', 'Combien vais-je gagner avec la commande ?'],
  ['وقتاش الناخ الفلوس متاعي', 'Quand vais-je recevoir mon argent ?'],
  ['كي فاش نبعث تصويرة اللو', 'Comment envoyer la photo du lot ?'],
];

const VOICE_RULE = `
La question a été DICTÉE puis transcrite automatiquement : la transcription contient souvent des erreurs de sons
(mots coupés, collés ou mal entendus, par exemple « عربوك » ou « موال عربوك » pour « العربون », « الكوم دي » pour « الكوموند »).
Devine la question la plus probable sur Arboun (arboun, commande, lots, photo, paiements, boutique, fournisseur, financeur, compte, application).
Si vraiment rien n'est reconnaissable, réponds exactement : « Question inaudible ».`;

async function questionInFrench(llm, message, glossary, { spoken = false } = {}) {
  const messages = [{
    role: 'system',
    content: `Tu reformules en français la question d'une artisane tunisienne, écrite en derja (lettres latines : 3 = ع, 7 = ح, 9 = ق, 5 = خ) ou en arabe.
Réponds uniquement par la question en français, sans y répondre et sans rien ajouter.${spoken ? VOICE_RULE : ''}

GLOSSAIRE
${glossary}`,
  }];
  const examples = spoken ? [...VOICE_EXAMPLES, ...QUESTION_EXAMPLES.slice(3)] : QUESTION_EXAMPLES;
  for (const [question, french] of examples) messages.push({ role: 'user', content: question }, { role: 'assistant', content: french });
  messages.push({ role: 'user', content: message });
  const french = await llm.chat(messages, { temperature: 0, maxTokens: 120 });
  return french.split('\n')[0].trim().slice(0, 300);
}

const INAUDIBLE = {
  fr: 'Je n’ai pas bien compris votre question. Pouvez-vous la répéter plus lentement, près du micro ?',
  derja: 'Ma fhemtekch mli7. Tnajjem t3awed so2alek b chwaya, 9rib mel micro ?',
  derja_ar: 'ما فهمتكش مليح. تنجّم تعاود سؤالك بشويّة، قريب من الميكرو ؟',
  ar: 'لم أفهم سؤالك جيدًا. هل يمكنك إعادته ببطء وقرب الميكروفون ؟',
};

// Dernier recours : on prévient dans la langue de l'utilisateur, puis on donne la réponse fiable en français.
const TRANSLATION_FAILED = {
  derja: 'Sme7li, ma najjamtech nekteb el jweb bel derja b sa7a. Hedha el jweb bel français :',
  derja_ar: 'سامحني، ما نجّمتش نكتب الجواب بالدارجة بالصحيح. هاذا الجواب بالفرنسية :',
  ar: 'عذرًا، لم أتمكن من كتابة الإجابة بالعربية بشكل صحيح. هذه الإجابة بالفرنسية :',
};

const OFFLINE_INTRO = {
  fr: 'L’assistant IA est hors ligne pour le moment. Voici les passages des documents Arboun les plus proches de votre question :',
  ar: 'المساعد الذكي غير متاح حاليا. هذه أقرب المقاطع من وثائق Arboun لسؤالك :',
  derja: 'L’assistant IA mouch disponible tawa. Hedhom les passages mel documents Arboun elli 9rab l so2alek :',
  derja_ar: 'المساعد الذكي موش متوفّر توا. هاذم أقرب المقاطع من وثائق Arboun لسؤالك :',
};

const NOT_FOUND = {
  fr: 'Je ne sais pas : cette information ne figure pas dans les documents Arboun. Un conseiller pourra vous répondre.',
  ar: 'لا أعرف : هذه المعلومة غير موجودة في وثائق Arboun. يمكن لمستشار أن يجيبك.',
  derja: 'Ma na3rafch : el ma3louma hedhi mouch mawjouda fel documents Arboun. Conseiller ynajjem yjewbek.',
  derja_ar: 'ما نعرفش : المعلومة هاذي موش موجودة في وثائق Arboun. مستشار ينجّم يجاوبك.',
};

function buildSystemPrompt({ language, sources, glossary, hasOrders }) {
  const sourceBlock = sources.length
    ? sources.map((source) => `[${source.number}] ${source.label}\n${source.text}`).join('\n\n')
    : 'AUCUNE SOURCE PERTINENTE TROUVÉE.';
  return `Tu es l'assistant d'Arboun, une plateforme tunisienne de préfinancement de commandes pour les artisanes (exemple : Baya, 100 sacs pour 4 500 DT).

RÈGLES OBLIGATOIRES
1. Réponds uniquement à partir des SOURCES ci-dessous${hasOrders ? ' et des données de commandes fournies' : ''}. N'invente jamais un montant, un taux, une date ou une règle. Recopie les montants tels qu'ils figurent dans les sources : ne fais aucun calcul qui n'y est pas déjà écrit.
2. Cite les sources utilisées avec leur numéro entre crochets, par exemple [1] ou [2][3].
3. Si les sources ne suffisent pas, dis clairement que tu ne sais pas et propose de contacter un conseiller. Pour une simple salutation, salue et propose ton aide sur le parcours Arboun.
4. Tu ne décides jamais d'accorder un financement, tu ne modifies aucun montant, tu ne déclenches aucun paiement et tu ne promets aucune approbation : c'est le financeur qui décide. Les litiges, soupçons de fraude, refus contestés et questions sensibles vont à un conseiller humain.
5. ${LANGUAGE_RULE[language]}
6. Sois bref et concret : 2 à 6 phrases ou une courte liste. Les montants sont en dinars tunisiens (DT). Tous les paiements du prototype sont simulés.
7. ${DERJA_RULE}${DERJA_EXAMPLES[language] ? ' Dans cette étape, rédige OBLIGATOIREMENT en français : une seconde étape écrit ensuite la réponse en derja (avec des exemples du parcours Baya), en vérifiant qu’aucun montant ne change.' : ''}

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

function createAssistantHandlers({ db, getLlm, getRetriever, getTts = () => null, getStt = () => null, logger = console }) {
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
    // Question dictée : « ar-TN » (micro réglé sur Derja / عربي) ou « fr-FR ».
    const voice = ['ar-TN', 'fr-FR'].includes(req.body?.voice) ? req.body.voice : null;
    let language = detectLanguage(message);
    // Dictée en derja : la transcription, même déformée, est de la derja et non de l'arabe standard.
    if (voice === 'ar-TN' && language === 'ar') language = 'derja_ar';
    const retriever = getRetriever();
    const llm = getLlm();

    // Derja / arabe : la question est d'abord reformulée en français (ignoré si le modèle est indisponible).
    let frenchQuestion = '';
    if (language !== 'fr') {
      try {
        frenchQuestion = await questionInFrench(llm, message, retriever.glossary, { spoken: Boolean(voice) });
      } catch (error) {
        if (!(error instanceof LlmUnavailableError)) throw error;
      }
    }
    if (voice && /question inaudible/i.test(frenchQuestion)) {
      return res.json({ answer: INAUDIBLE[language] || INAUDIBLE.fr, language, mode: 'llm', model: llm.model, sources: [] });
    }

    // Une question courte (« et après ? ») reprend la question précédente pour la recherche.
    const previousQuestion = [...history].reverse().find((entry) => entry.role === 'user')?.content || '';
    const baseQuery = frenchQuestion ? `${message} ${frenchQuestion}` : message;
    const searchQuery = message.split(/\s+/).length < 4 ? `${baseQuery} ${previousQuestion}` : baseQuery;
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
      const frenchAnswer = await llm.chat([
        { role: 'system', content: buildSystemPrompt({ language, sources, glossary: retriever.glossary, hasOrders }) },
        ...history,
        { role: 'user', content: frenchQuestion ? `${message}\n(En français : ${frenchQuestion})` : message },
      ], { temperature: 0.1 });

      // Arabe / derja : traduction de la réponse française, refusée si un montant a changé.
      let answer = frenchAnswer;
      let translation = 'none';
      if (language !== 'fr') {
        const result = await translateAnswer(llm, language, frenchAnswer);
        if (result.safe) {
          answer = result.translated;
          translation = result.valid ? 'ok' : 'ok_minor';
        } else {
          answer = `${TRANSLATION_FAILED[language]}\n\n${frenchAnswer}`;
          translation = 'rejected';
        }
        if (!result.valid) {
          logger.warn?.(`[assistant] traduction ${language} (${result.attempts} essais) : ${result.problems.join(', ')}`);
        }
      }
      logger.info?.(`[assistant] user=${req.userId} langue=${language} recherche=${retrievalMode} passages=${passages.length} traduction=${translation} durée=${Date.now() - startedAt}ms`);
      return res.json({
        answer,
        ...(language !== 'fr' ? { answerFr: frenchAnswer, translation } : {}),
        language,
        mode: 'llm',
        model: llm.model,
        sources: citedSources(frenchAnswer, sources).map(publicSource),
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

  // Lecture vocale d'une réponse en derja latine : aucune voix ne sait lire « 9addech » ou « 3arboun ».
  // On réécrit la version française en derja en lettres arabes (mêmes contrôles de montants que la traduction).
  async function speechText(req, res) {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ error: 'Texte vide.' });
    if (text.length > 4000) return res.status(400).json({ error: 'Texte trop long pour la lecture vocale.' });
    if (rateLimited(req.userId)) return res.status(429).json({ error: 'Trop de demandes en peu de temps. Patientez une minute.' });
    try {
      const result = await translateAnswer(getLlm(), 'derja_ar', text);
      if (!result.safe) return res.status(422).json({ error: 'Réécriture en derja impossible pour cette réponse.' });
      return res.json({ text: result.translated });
    } catch (error) {
      if (!(error instanceof LlmUnavailableError)) throw error;
      return res.status(503).json({ error: error.message });
    }
  }

  async function status(_req, res) {
    const llm = getLlm();
    const retriever = getRetriever();
    const state = await llm.status();
    const tts = getTts();
    return res.json({ ...state, knowledgePassages: retriever.size, serverVoices: { ar: Boolean(tts?.available('ar')) }, serverTranscription: Boolean(await getStt()?.available()) });
  }

  return { ask, status, speechText };
}

module.exports = {
  DERJA_EXAMPLES, DERJA_RULE,
  createAssistantHandlers, detectLanguage, buildSystemPrompt, sanitizeHistory, citedSources, translateAnswer, numbersIn,
};

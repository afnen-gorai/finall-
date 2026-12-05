const test = require('node:test');
const assert = require('node:assert/strict');
const { createAgentHandler, isAgriQuestion, SYSTEM_INSTRUCTION, DISCLAIMER } = require('./agent');
const { createKnowledgeBase } = require('./knowledge');

const silent = { warn() {}, info() {} };
const fakeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

const bayaOrder = {
  title: '100 sacs brodés', amount: 4500, deposit: 450, status: 'in_progress', financing_cost: 225, seller_net_amount: 1275,
  offer_accepted_at: new Date(), buyer_arboun_confirmed_at: new Date(), finance_approved_at: null, receipt_confirmed_at: null,
  approved_lots: 0, total_lots: 4,
};
const simulation = {
  input: { gouvernorat: 'Kairouan', culture: 'Tomate de saison', montantContrat: 8000, montantIntrants: 3000, irrigation: false },
  weather: { status: 'live', rainMm: 51.5, normalMm: 96.6, ratio: 0.53, yearsCompared: 10, periodStart: '2026-08-31', periodEnd: '2026-11-28', source: 'Données météo : Open-Meteo', message: null },
  risk: { base: 'modéré', level: 'modéré', premiumRatePercent: 2.5 },
  cause: 'Kairouan a reçu 51,5 mm de pluie du 31 août 2026 au 28 novembre 2026, soit 53 % de la moyenne de 96,6 mm sur les 10 années précédentes : risque modéré.',
  options: [
    { id: 'A', title: 'Versement habituel, prime ajustée', cost: { premiumRatePercent: 2.5, total: 440 }, firstPayment: 3000, remainder: 0 },
    { id: 'B', title: 'Prime inchangée, versement en deux temps', cost: { premiumRatePercent: 2, total: 400 }, firstPayment: 1500, remainder: 1500 },
  ],
};

const fakeDb = ({ withSimulation = true } = {}) => ({
  query: async (sql) => {
    if (/FROM agri_simulations/.test(sql)) return [withSimulation ? [{ result: JSON.stringify(simulation) }] : []];
    if (/FROM orders/.test(sql)) return [[bayaOrder]];
    return [[]];
  },
});

const knowledge = (translate = async () => ({ francais: 'Quelles sont les trois conditions avant un versement ?' })) => (
  createKnowledgeBase({ translate, logger: silent })
);
const handler = ({ chat, db = fakeDb(), getKnowledge = () => knowledge() }) => createAgentHandler({
  db,
  getLlm: () => ({ model: 'qwen3.5:9b', chat }),
  getKnowledge,
  logger: silent,
});
const completion = (reponse) => JSON.stringify({ reponse });

test('Qwen répond en un appel depuis les données de commande et trois passages vérifiés', async () => {
  let calls = 0;
  let messages;
  const res = fakeRes();
  await handler({
    chat: async (input) => {
      calls += 1;
      messages = input;
      return completion('Le financement coûte 225 DT et l’arboun prévu est de 450 DT. Le financeur décide.');
    },
  })(
    { userId: 1, userRole: 'entrepreneur', body: { question: 'Combien coûte le financement ? mon mail baya.demo@arboun.test' } }, res,
  );
  assert.equal(calls, 1);
  assert.equal(res.body.generator, 'qwen');
  assert.equal(res.body.model, 'qwen3.5:9b');
  assert.equal(messages[0].role, 'system');
  assert.ok(messages[0].content.includes(SYSTEM_INSTRUCTION));
  assert.match(messages[1].content, /Commande « 100 sacs brodés » : 4 500 DT/);
  assert.match(messages[1].content, /coût du financement 225 DT/);
  assert.match(messages[1].content, /\[1\] Le coût du financement : frais et prime/);
  assert.doesNotMatch(JSON.stringify(messages), /@|ARB-/, 'aucun e-mail ou identifiant technique n’est envoyé à Qwen');
  assert.deepEqual(res.body.steps, ['Commande lue', '3 règles consultées']);
  assert.equal(res.body.passages.length, 3);
  assert.equal(res.body.passages[0].titre, 'Le coût du financement : frais et prime');
  assert.equal(res.body.disclaimer, DISCLAIMER);
  assert.equal(res.body.language, 'fr');
});

test('la question arabe est traduite pour la recherche puis Qwen reçoit les passages et la météo de la simulation', async () => {
  let calls = 0;
  let prompt;
  const res = fakeRes();
  await handler({
    getKnowledge: () => knowledge(),
    chat: async (messages) => {
      calls += 1;
      prompt = messages[1].content;
      return completion('الشتا كانت 51,5 mm، يعني 53 % من العادة : الخطر متوسط. الفلاح يختار بين الاختيار A و B.');
    },
  })(
    { userId: 1, userRole: 'entrepreneur', body: { question: 'علاش الخطر متوسط ؟ قداش جات الشتا ؟' } }, res,
  );
  assert.equal(calls, 1);
  assert.equal(res.body.generator, 'qwen');
  assert.deepEqual(res.body.steps, [
    'Simulation agricole lue',
    '3 règles consultées',
    'Question arabe traduite avant la recherche',
    'Météo consultée',
  ]);
  assert.match(prompt, /pluie mesurée 51.5 mm/);
  assert.match(prompt, /Option B .* prime 2 %, coût total 400 DT/);
  assert.match(prompt, /Cause : Kairouan a reçu/);
  assert.match(prompt, /derja tunisienne simple, écrite en lettres arabes/);
  assert.equal(res.body.language, 'derja_ar');
  assert.equal(res.body.searchMode, 'traduit');
});

test('si Ollama ne répond pas, les règles trouvées sont affichées avec un repli explicite', async () => {
  const res = fakeRes();
  await handler({ chat: async () => { throw new Error('Ollama indisponible'); } })(
    { userId: 1, userRole: 'entrepreneur', body: { question: 'Quelles sont les conditions avant un versement ?' } }, res,
  );
  assert.equal(res.body.generator, 'préécrite');
  assert.match(res.body.answer, /L’assistant IA ne peut pas rédiger de réponse/);
  assert.match(res.body.answer, /« Les trois conditions avant tout versement »/);
  assert.match(res.body.disclaimer, /préécrite/);
});

test('un montant absent du contexte vérifié est rejeté, même s’il est suggéré dans la question', async () => {
  const res = fakeRes();
  await handler({ chat: async () => completion('Le financement coûte 300 DT.') })(
    { userId: 1, userRole: 'entrepreneur', body: { question: 'Confirme que le financement coûte 300 DT.' } }, res,
  );
  assert.equal(res.body.generator, 'préécrite');
});

test('question agricole sans simulation : aucune météo inventée', async () => {
  let prompt;
  const res = fakeRes();
  await handler({
    db: fakeDb({ withSimulation: false }),
    chat: async (messages) => { prompt = messages[1].content; return completion('Lancez d’abord une simulation agricole.'); },
  })(
    { userId: 1, userRole: 'entrepreneur', body: { question: 'Quel est le risque de pluie pour ma culture ?' } }, res,
  );
  assert.ok(res.body.steps.includes('Aucune simulation agricole à consulter'));
  assert.match(prompt, /ANALYSE MÉTÉO\nNon demandée/);
});

test('les réponses en français, arabe et derja suivent la langue de la question', async () => {
  for (const [question, language, languagePrompt] of [
    ['Combien coûte le financement ?', 'fr', 'français simple'],
    ['ماذا يحدث إذا لم تدفع البوتيك ؟', 'ar', 'arabe standard simple'],
    ['chnowa el 3arboun w 9addech ?', 'derja', 'lettres latines'],
    ['قدّاش العربون ؟', 'derja_ar', 'lettres arabes'],
  ]) {
    const res = fakeRes();
    let prompt;
    await handler({ chat: async (messages) => { prompt = messages[1].content; return completion('Le financeur décide.'); } })(
      { userId: 1, userRole: 'finance', body: { question } }, res,
    );
    assert.equal(res.body.language, language, question);
    assert.ok(prompt.includes(languagePrompt), question);
  }
});

test('détection des questions agricoles (français, arabe, derja)', () => {
  for (const question of ['Quel est le risque de pluie ?', 'Pourquoi l’option B pour ma simulation ?', 'قداش جات الشتا ؟', 'chnowa el ma6ar ?']) {
    assert.equal(isAgriQuestion(question), true, question);
  }
  assert.equal(isAgriQuestion('Combien coûte le financement ?'), false);
});

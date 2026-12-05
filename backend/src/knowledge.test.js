const test = require('node:test');
const assert = require('node:assert/strict');
const { createKnowledgeBase, loadPassages, stripIdentifiers, DEFAULT_PASSAGE_IDS } = require('./knowledge');

const silent = { warn() {}, info() {} };
const noGemini = async () => { throw new Error('Gemini ne doit pas être appelé'); };

test('la base contient 20 à 30 passages complets et uniques', () => {
  const passages = loadPassages();
  assert.ok(passages.length >= 20 && passages.length <= 30, `${passages.length} passages`);
  assert.equal(new Set(passages.map((passage) => passage.id)).size, passages.length);
  for (const passage of passages) assert.ok(passage.titre && passage.texte && passage.source, passage.id);
});

test('cinq questions types retrouvent le bon passage en tête', () => {
  const kb = createKnowledgeBase({ translate: noGemini, logger: silent });
  const cases = [
    ['Quelles sont les conditions avant un versement ?', 'trois-conditions'],
    ['Combien coûte le financement en frais et en prime ?', 'cout-financement'],
    ['Quelle tolérance de comptage sur la photo du lot ?', 'tolerance-comptage'],
    ['Le passeport de fiabilité est-il une note de solvabilité ?', 'passeport'],
    ['Est-ce que les paiements sont réels ou simulés ?', 'paiements-simules'],
  ];
  for (const [question, expected] of cases) {
    const results = kb.search(question);
    assert.ok(results.length > 0 && results.length <= 3, question);
    assert.equal(results[0].id, expected, `${question} → ${results.map((r) => r.id).join(', ')}`);
  }
  assert.equal(kb.search('Combien coûte le financement de ma commande ?')[0].id, 'cout-financement');
});

test('la normalisation ignore majuscules et accents', () => {
  const kb = createKnowledgeBase({ translate: noGemini, logger: silent });
  assert.equal(kb.search('TOLERANCE DE COMPTAGE')[0].id, kb.search('tolérance de comptage')[0].id);
});

test('une question en arabe est traduite par Gemini, sans identifiant, avant la recherche', async () => {
  let sentPrompt;
  const kb = createKnowledgeBase({
    translate: async (prompt) => { sentPrompt = prompt; return { francais: 'Quelles sont les trois conditions avant un versement ?' }; },
    logger: silent,
  });
  const result = await kb.find('شنوّة الشروط قبل ما يخرج الفلوس ؟ baya.demo@arboun.test ARB-BAYA-001');
  assert.equal(result.mode, 'traduit');
  assert.equal(result.passages[0].id, 'trois-conditions');
  assert.doesNotMatch(sentPrompt, /@|ARB-BAYA/, 'ni e-mail ni référence technique envoyés à Gemini');
});

test('si Gemini échoue, les passages des règles principales sont renvoyés', async () => {
  const kb = createKnowledgeBase({ translate: async () => { throw new Error('quota'); }, logger: silent });
  const result = await kb.find('قدّاش العربون ؟');
  assert.equal(result.mode, 'défaut');
  assert.deepEqual(result.passages.map((passage) => passage.id), DEFAULT_PASSAGE_IDS);
});

test('une question en français ne passe jamais par Gemini', async () => {
  const kb = createKnowledgeBase({ translate: noGemini, logger: silent });
  const result = await kb.find('Comment déposer la photo d’un lot ?');
  assert.equal(result.mode, 'direct');
  assert.equal(result.passages[0].id, 'photo-formats');
});

test('les identifiants sont retirés du texte envoyé', () => {
  assert.equal(stripIdentifiers('Bonjour a@b.tn ARB-BAYA-001 1234567 ok'), 'Bonjour ok');
});

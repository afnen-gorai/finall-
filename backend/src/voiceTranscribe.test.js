const test = require('node:test');
const assert = require('node:assert/strict');
const { createVoiceService, createVoiceTranscribeHandler } = require('./voiceTranscribe');

const silent = { info() {}, warn() {} };
const audio = () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(2000)]);
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

const fakeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

test('l’audio est transmis au service faster-whisper avec la langue', async () => {
  let call;
  const voice = createVoiceService({
    whisperUrl: 'http://127.0.0.1:8001/',
    logger: silent,
    fetchImpl: async (url, options) => { call = { url, form: options.body }; return json(200, { text: ' شنوّة العربون ' }); },
  });
  const result = await voice.transcribe(audio(), 'ar', 'audio/wav');
  assert.deepEqual(result, { text: 'شنوّة العربون', engine: 'faster-whisper' });
  assert.equal(call.url, 'http://127.0.0.1:8001/transcribe');
  assert.equal(call.form.get('language'), 'ar');
  assert.equal(call.form.get('audio').type, 'audio/wav');
});

test('service arrêté : repli sur whisper.cpp ; sans repli : erreur 503 lisible', async () => {
  const down = async () => { throw new TypeError('fetch failed'); };
  const fallbackStt = { available: () => true, transcribe: async (_audio, language) => `repli ${language}` };
  const withFallback = createVoiceService({ fetchImpl: down, fallbackStt, logger: silent });
  assert.deepEqual(await withFallback.transcribe(audio(), 'ar', 'audio/wav'), { text: 'repli ar', engine: 'whisper.cpp' });
  assert.equal(await withFallback.available(), true);

  const alone = createVoiceService({ fetchImpl: down, logger: silent });
  await assert.rejects(alone.transcribe(audio(), 'ar', 'audio/wav'), { status: 503, message: /injoignable/ });
  assert.equal(await alone.available(), false);
});

test('un audio illisible renvoyé par le service ne déclenche pas le repli', async () => {
  let fallbackUsed = false;
  const voice = createVoiceService({
    fetchImpl: async () => json(422, { detail: 'Audio illisible : format inconnu' }),
    fallbackStt: { available: () => true, transcribe: async () => { fallbackUsed = true; return 'x'; } },
    logger: silent,
  });
  await assert.rejects(voice.transcribe(audio(), 'ar', 'audio/wav'), { status: 422 });
  assert.equal(fallbackUsed, false);
});

test('POST /api/voice/transcribe : texte, audio trop court, rien compris, service absent', async () => {
  const handler = (transcribe) => createVoiceTranscribeHandler({ getVoice: () => ({ transcribe }), logger: silent });
  const req = (body, lang = 'ar', userId = 1) => ({ userId, body, query: { lang }, get: () => 'audio/wav' });

  const ok = fakeRes();
  await handler(async (_a, language) => ({ text: `ok ${language}`, engine: 'faster-whisper' }))(req(audio(), 'fr'), ok);
  assert.deepEqual(ok.body, { text: 'ok fr', engine: 'faster-whisper' });

  const short = fakeRes();
  await handler(async () => ({ text: 'x' }))(req(Buffer.alloc(10), 'ar', 2), short);
  assert.equal(short.statusCode, 400);

  const empty = fakeRes();
  await handler(async () => ({ text: '', engine: 'faster-whisper' }))(req(audio(), 'ar', 3), empty);
  assert.equal(empty.statusCode, 422);

  const unavailable = fakeRes();
  await handler(async () => { const error = new Error('Service vocal injoignable.'); error.status = 503; throw error; })(req(audio(), 'ar', 4), unavailable);
  assert.equal(unavailable.statusCode, 503);
});

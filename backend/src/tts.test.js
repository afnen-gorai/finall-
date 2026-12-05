const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createTtsService, createSpeechHandler, cleanForSpeech } = require('./tts');

const silent = { info() {}, warn() {} };

const fakeRes = () => {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.set = (name, value) => { res.headers[name] = value; return res; };
  res.send = (body) => { res.body = body; return res; };
  return res;
};

// Faux Piper : écrit un WAV factice dans --output_file et mémorise le texte reçu.
const fakePiper = (calls, { code = 0 } = {}) => (_bin, args) => {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    end: (text) => {
      calls.push({ args, text });
      if (code === 0) fs.writeFileSync(args[args.indexOf('--output_file') + 1], Buffer.from('RIFFfake'));
      setImmediate(() => child.emit('close', code));
    },
  };
  return child;
};

const tempVoice = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arboun-tts-test-'));
  const piperPath = path.join(dir, 'piper.exe');
  const voice = path.join(dir, 'ar.onnx');
  fs.writeFileSync(piperPath, '');
  fs.writeFileSync(voice, '');
  return { piperPath, voice };
};

test('le texte lu est nettoyé des citations et de la mise en forme', () => {
  assert.equal(cleanForSpeech('تربح **1 275 DT** [1].\n- 600 DT [2]'), 'تربح 1 275 DT . - 600 DT');
});

test('Piper reçoit le texte nettoyé et renvoie un WAV', async () => {
  const calls = [];
  const { piperPath, voice } = tempVoice();
  const tts = createTtsService({ piperPath, voices: { ar: voice }, spawnImpl: fakePiper(calls), logger: silent });
  assert.equal(tts.available('ar'), true);
  const audio = await tts.synthesize('تاخو 675 DT [1]', 'ar');
  assert.equal(audio.toString(), 'RIFFfake');
  assert.equal(calls[0].text, 'تاخو 675 DT');
  assert.equal(calls[0].args[calls[0].args.indexOf('--model') + 1], voice);
});

test('POST /api/assistant/speech renvoie un audio, et 503 si la voix manque', async () => {
  const { piperPath, voice } = tempVoice();
  const ok = createSpeechHandler({ getTts: () => createTtsService({ piperPath, voices: { ar: voice }, spawnImpl: fakePiper([]), logger: silent }), logger: silent });
  const res = fakeRes();
  await ok({ userId: 1, body: { text: 'مرحبا', lang: 'ar' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'audio/wav');

  const missing = createSpeechHandler({ getTts: () => createTtsService({ piperPath: 'absent.exe', voices: { ar: 'absent.onnx' }, logger: silent }), logger: silent });
  const res503 = fakeRes();
  await missing({ userId: 1, body: { text: 'مرحبا', lang: 'ar' } }, res503);
  assert.equal(res503.statusCode, 503);

  const res400 = fakeRes();
  await ok({ userId: 1, body: { text: 'bonjour', lang: 'fr' } }, res400);
  assert.equal(res400.statusCode, 400);
});

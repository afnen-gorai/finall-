import { useEffect, useRef, useState } from 'react';
import { canListen, canRecord, canSpeak, LISTEN_LANGUAGES, speak, speechFor, startListening, startRecording, stopSpeaking } from './voice';

const STORAGE_KEY = 'arboun-assistant-history';

const SUGGESTIONS = {
  entrepreneur: [
    'Combien je gagne sur la commande de 100 sacs ?',
    'Où en est ma commande ?',
    'chnowa el 3arboun w 9addech ?',
    'kifech nab3ath taswira mta3 lot ?',
    'قدّاش باش نربح من الكوموند ؟',
  ],
  finance: [
    'Quelles sont les trois conditions avant un versement ?',
    'Quelle est l’exposition maximale avant livraison ?',
    'Que faire si la photo est un doublon ?',
    'chnowa ysir ken el boutique ma tkhallasch ?',
  ],
};

const loadHistory = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch (_error) {
    return [];
  }
};

async function postAssistant(token, body) {
  const response = await fetch('/api/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'L’assistant ne répond pas. Vérifiez que l’API est démarrée.');
  return data;
}

// Voix arabe produite par le backend (Piper, local) quand le navigateur n'en a pas.
async function fetchServerSpeech(token, text, lang) {
  const response = await fetch('/api/assistant/speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text, lang }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Voix du serveur indisponible.');
  }
  return response.blob();
}

// Transcription locale par Whisper sur le serveur (bien meilleure en derja que celle du navigateur).
async function transcribeOnServer(token, wav, lang) {
  const response = await fetch(`/api/assistant/transcribe?lang=${lang.startsWith('fr') ? 'fr' : 'ar'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/wav', Authorization: `Bearer ${token}` },
    body: wav,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Transcription impossible.');
  return data.text;
}

export default function AssistantPage({ token, role }) {
  const [messages, setMessages] = useState(loadHistory);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failedQuestion, setFailedQuestion] = useState('');
  const [status, setStatus] = useState(null);
  const [listening, setListening] = useState(false);
  const [listenLang, setListenLang] = useState(() => {
    try { return localStorage.getItem('arboun-assistant-voice-lang') || 'ar-TN'; } catch (_error) { return 'ar-TN'; }
  });
  const [speakingIndex, setSpeakingIndex] = useState(null);
  const [transcribing, setTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const listRef = useRef(null);
  const stopListeningRef = useRef(null);

  useEffect(() => () => { stopListeningRef.current?.(); stopSpeaking(); }, []);

  const readAloud = (message, index) => {
    if (speakingIndex === index) {
      stopSpeaking();
      setSpeakingIndex(null);
      return;
    }
    setSpeakingIndex(index);
    speak(speechFor(message), {
      onEnd: () => setSpeakingIndex((current) => (current === index ? null : current)),
      onError: setError,
      fetchSpeech: status?.serverVoices?.ar ? (text, lang) => fetchServerSpeech(token, text, lang) : undefined,
    });
  };

  const useServerTranscription = Boolean(status?.serverTranscription) && canRecord;
  const recordingModeRef = useRef(false);

  // Statut de l'assistant (modèle, voix, Whisper). Revérifié au clic sur le micro : la page a pu se charger
  // pendant un redémarrage de l'API et croire à tort que Whisper n'était pas disponible.
  const loadStatus = async () => {
    try {
      const response = await fetch('/api/assistant/status', { headers: { Authorization: `Bearer ${token}` } });
      const data = response.ok ? await response.json() : null;
      setStatus(data);
      return data;
    } catch (_error) {
      setStatus(null);
      return null;
    }
  };

  const toggleListening = async () => {
    if (listening) {
      stopListeningRef.current?.();
      if (!recordingModeRef.current) setListening(false);
      return;
    }
    stopSpeaking();
    setSpeakingIndex(null);
    setError('');
    setDraft('');
    setListening(true);
    let serverMode = useServerTranscription;
    if (!serverMode && canRecord) serverMode = Boolean((await loadStatus())?.serverTranscription);
    recordingModeRef.current = serverMode;
    if (serverMode) {
      // Enregistrement → WAV 16 kHz → Whisper sur le serveur → question envoyée.
      stopListeningRef.current = await startRecording({
        onError: setError,
        onLevel: setMicLevel,
        onAudio: async (wav) => {
          stopListeningRef.current = null;
          setListening(false);
          setMicLevel(0);
          if (!wav) return;
          setTranscribing(true);
          try {
            const text = await transcribeOnServer(token, wav, listenLang);
            setDraft(text);
            ask(text, { spoken: true });
          } catch (transcribeError) {
            setError(transcribeError.message);
          } finally {
            setTranscribing(false);
          }
        },
      });
      return;
    }
    stopListeningRef.current = startListening({
      lang: listenLang,
      onText: setDraft,
      onError: setError,
      onEnd: (text) => {
        setListening(false);
        stopListeningRef.current = null;
        if (text) ask(text, { spoken: true });
      },
    });
  };

  const changeListenLang = (code) => {
    setListenLang(code);
    try { localStorage.setItem('arboun-assistant-voice-lang', code); } catch (_error) { /* préférence non mémorisée */ }
  };

  useEffect(() => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    // Si l'API redémarre au même moment, on réessaie une fois quelques secondes plus tard.
    let retry = null;
    loadStatus().then((data) => { if (!data) retry = setTimeout(loadStatus, 4000); });
    return () => clearTimeout(retry);
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const ask = async (question, { spoken = false } = {}) => {
    const text = question.trim();
    if (!text || busy) return;
    stopSpeaking();
    setSpeakingIndex(null);
    setError('');
    setFailedQuestion('');
    const history = messages.slice(-6).map(({ role: messageRole, content }) => ({ role: messageRole, content }));
    setMessages((current) => [...current, { role: 'user', content: text }]);
    setDraft('');
    setBusy(true);
    try {
      const result = await postAssistant(token, { message: text, history, ...(spoken ? { voice: listenLang } : {}) });
      const answer = {
        role: 'assistant',
        content: result.answer,
        answerFr: result.answerFr,
        language: result.language,
        sources: result.sources || [],
        mode: result.mode,
      };
      setMessages((current) => [...current, answer]);
      // Question posée à la voix : la réponse est lue automatiquement.
      // Index de la réponse : messages d'avant + la question + la réponse.
      if (spoken && canSpeak) readAloud(answer, messages.length + 1);
      if (result.mode === 'sources_only') setStatus((current) => ({ ...(current || {}), online: false }));
    } catch (requestError) {
      setMessages((current) => current.slice(0, -1));
      setError(requestError.message);
      setFailedQuestion(text);
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = status === null
    ? 'Statut inconnu'
    : status.online && status.modelInstalled
      ? `En ligne · ${status.model}`
      : status.online
        ? `Modèle ${status.model} non installé`
        : 'IA hors ligne · réponses par extraits';

  return (
    <section className="assistant-page">
      <div className="page-heading assistant-heading">
        <div>
          <div className="eyebrow">ASSISTANT ARBOUN</div>
          <h1>Posez vos questions</h1>
          <p className="page-subtitle">Français, العربية ou derja. Les réponses viennent des documents Arboun ; l’assistant ne décide d’aucun financement ni paiement.</p>
        </div>
        <span className={`assistant-status ${status?.online && status?.modelInstalled ? 'online' : 'offline'}`}>
          <i /> {statusLabel}
        </span>
      </div>

      <div className="panel assistant-panel">
        <div className="assistant-messages" ref={listRef} aria-live="polite">
          {messages.length === 0 && (
            <div className="assistant-empty">
              <div className="empty-symbol">؟</div>
              <strong>Aslema ! Comment puis-je vous aider ?</strong>
              <p>Essayez une de ces questions :</p>
              <div className="assistant-suggestions">
                {(SUGGESTIONS[role] || SUGGESTIONS.entrepreneur).map((suggestion) => (
                  <button key={suggestion} type="button" dir="auto" onClick={() => ask(suggestion)}>{suggestion}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message, index) => (
            <div key={index} className={`assistant-bubble ${message.role}`}>
              {message.mode === 'sources_only' && <span className="assistant-tag">Mode hors ligne</span>}
              <p dir="auto">{message.content}</p>
              {message.role === 'assistant' && canSpeak && (
                <button
                  type="button"
                  className={`assistant-listen ${speakingIndex === index ? 'active' : ''}`}
                  onClick={() => readAloud(message, index)}
                  aria-label={speakingIndex === index ? 'Arrêter la lecture' : 'Écouter la réponse'}
                >
                  {speakingIndex === index ? '■ Arrêter' : '🔊 Écouter'}
                  {message.language === 'derja' && speakingIndex !== index && <small> (en français)</small>}
                </button>
              )}
              {message.role === 'assistant' && message.sources?.length > 0 && (
                <div className="assistant-sources">
                  <span>Sources :</span>
                  {message.sources.map((source) => (
                    <span key={`${source.number}-${source.id}`} className="assistant-source" title={source.document}>
                      [{source.number}] {source.title}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="assistant-bubble assistant loading">
              <span className="assistant-dots"><i /><i /><i /></span>
              L’assistant réfléchit… (cela peut prendre jusqu’à une minute)
            </div>
          )}
        </div>

        {error && (
          <div className="assistant-error" role="alert">
            <span>{error}</span>
            {failedQuestion && <button type="button" onClick={() => ask(failedQuestion)}>Réessayer</button>}
          </div>
        )}

        <form
          className="assistant-form"
          onSubmit={(event) => { event.preventDefault(); ask(draft); }}
        >
          {(canListen || useServerTranscription) && (
            <div className="assistant-voice">
              <button
                type="button"
                className={`assistant-mic ${listening ? 'active' : ''}`}
                style={listening && micLevel > 0.05 ? { boxShadow: `0 0 0 ${Math.round(3 + micLevel * 12)}px rgba(194, 65, 45, .25)`, animation: 'none' } : undefined}
                disabled={busy || transcribing}
                onClick={toggleListening}
                aria-label={listening ? 'Arrêter la dictée' : 'Poser la question à la voix'}
                title={listening ? 'Arrêter' : useServerTranscription ? 'Parler (transcription locale Whisper)' : 'Parler (reconnaissance du navigateur)'}
              >
                {listening ? '■' : '🎤'}
              </button>
              <select
                value={listenLang}
                disabled={listening || busy}
                onChange={(event) => changeListenLang(event.target.value)}
                aria-label="Langue de la dictée"
              >
                {LISTEN_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
              </select>
            </div>
          )}
          <textarea
            dir="auto"
            rows={2}
            maxLength={1000}
            value={draft}
            readOnly={listening || transcribing}
            placeholder={transcribing ? 'Transcription… / نكتب في كلامك…' : listening ? 'Je vous écoute… parlez puis taisez-vous / احكي، ووقت توفى نبعث' : 'Écrivez ou dictez votre question… / اكتب سؤالك… / Ekteb so2alek…'}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                ask(draft);
              }
            }}
          />
          <div className="assistant-actions">
            {messages.length > 0 && (
              <button type="button" className="assistant-clear" disabled={busy} onClick={() => { setMessages([]); setError(''); }}>
                Nouvelle conversation
              </button>
            )}
            <button type="submit" className="assistant-send" disabled={busy || listening || !draft.trim()}>
              {busy ? 'Envoi…' : 'Envoyer'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

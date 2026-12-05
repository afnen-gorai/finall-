import { useEffect, useRef, useState } from 'react';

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

export default function AssistantPage({ token, role }) {
  const [messages, setMessages] = useState(loadHistory);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failedQuestion, setFailedQuestion] = useState('');
  const [status, setStatus] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    fetch('/api/assistant/status', { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then(setStatus)
      .catch(() => setStatus(null));
  }, [token]);

  const ask = async (question) => {
    const text = question.trim();
    if (!text || busy) return;
    setError('');
    setFailedQuestion('');
    const history = messages.slice(-6).map(({ role: messageRole, content }) => ({ role: messageRole, content }));
    setMessages((current) => [...current, { role: 'user', content: text }]);
    setDraft('');
    setBusy(true);
    try {
      const result = await postAssistant(token, { message: text, history });
      setMessages((current) => [...current, {
        role: 'assistant',
        content: result.answer,
        sources: result.sources || [],
        mode: result.mode,
      }]);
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
          <textarea
            dir="auto"
            rows={2}
            maxLength={1000}
            value={draft}
            placeholder="Écrivez votre question… / اكتب سؤالك… / Ekteb so2alek…"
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
            <button type="submit" className="assistant-send" disabled={busy || !draft.trim()}>
              {busy ? 'Envoi…' : 'Envoyer'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

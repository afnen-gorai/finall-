// Service LLM : appelle l'API locale d'Ollama (Qwen) depuis le backend uniquement.
// Le navigateur ne parle jamais directement à Ollama.

const DEFAULT_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'qwen2.5:7b';
const DEFAULT_TIMEOUT_MS = 120000;
const MAX_PROMPT_CHARS = 24000;
const MAX_ANSWER_CHARS = 4000;

class LlmUnavailableError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'LlmUnavailableError';
    this.reason = reason;
  }
}

const isLoopbackUrl = (value) => {
  try {
    const { hostname } = new URL(value);
    return ['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal'].includes(hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
};

function createLlmService({
  baseUrl = process.env.OLLAMA_URL || DEFAULT_URL,
  model = process.env.OLLAMA_MODEL || DEFAULT_MODEL,
  embedModel = process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text',
  timeoutMs = Number(process.env.OLLAMA_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const url = String(baseUrl).replace(/\/+$/, '');
  if (!isLoopbackUrl(url) && process.env.OLLAMA_ALLOW_REMOTE !== 'true') {
    logger.warn?.('[assistant] OLLAMA_URL ne pointe pas vers la machine locale. Vérifiez que ce serveur Ollama est protégé.');
  }

  async function post(path, body, ms = timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    let response;
    try {
      response = await fetchImpl(`${url}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new LlmUnavailableError('timeout', `Le modèle n'a pas répondu en ${Math.round(ms / 1000)} s.`);
      }
      throw new LlmUnavailableError('unreachable', 'Ollama est injoignable. Lancez Ollama sur la machine du backend.');
    } finally {
      clearTimeout(timer);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 404) {
        throw new LlmUnavailableError('model_missing', `Modèle introuvable dans Ollama. Exécutez : ollama pull ${body.model}`);
      }
      throw new LlmUnavailableError('error', `Ollama a renvoyé une erreur ${response.status}.`);
    }
    return data;
  }

  async function chat(messages, { temperature = 0.2, maxTokens = 500 } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) throw new Error('messages doit être une liste non vide.');
    const totalChars = messages.reduce((sum, message) => sum + String(message.content || '').length, 0);
    if (totalChars > MAX_PROMPT_CHARS) throw new Error('Le contexte envoyé au modèle est trop long.');

    const startedAt = Date.now();
    const data = await post('/api/chat', {
      model,
      messages,
      stream: false,
      options: { temperature, num_predict: maxTokens, num_ctx: 8192 },
    });
    const content = typeof data?.message?.content === 'string' ? data.message.content.trim() : '';
    if (!content) throw new LlmUnavailableError('empty', 'Le modèle a renvoyé une réponse vide.');
    logger.info?.(`[assistant] réponse ${model} en ${Date.now() - startedAt} ms (${content.length} caractères)`);
    return content.slice(0, MAX_ANSWER_CHARS);
  }

  async function embed(texts) {
    if (!embedModel) throw new LlmUnavailableError('disabled', 'Embeddings désactivés.');
    const data = await post('/api/embed', { model: embedModel, input: texts }, Math.min(timeoutMs, 60000));
    if (!Array.isArray(data?.embeddings) || data.embeddings.length !== texts.length) {
      throw new LlmUnavailableError('error', 'Réponse d’embeddings invalide.');
    }
    return data.embeddings;
  }

  async function status() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetchImpl(`${url}/api/tags`, { signal: controller.signal });
      if (!response.ok) return { online: false, model, modelInstalled: false };
      const data = await response.json().catch(() => ({}));
      const names = (data.models || []).map((entry) => entry.name || entry.model || '');
      const matches = (name) => names.some((installed) => installed === name || installed === `${name}:latest`);
      return {
        online: true,
        model,
        modelInstalled: matches(model),
        embedModel: embedModel || null,
        embedModelInstalled: embedModel ? matches(embedModel) : false,
      };
    } catch (_error) {
      return { online: false, model, modelInstalled: false };
    } finally {
      clearTimeout(timer);
    }
  }

  return { chat, embed, status, model, embedModel };
}

module.exports = { createLlmService, LlmUnavailableError, isLoopbackUrl };

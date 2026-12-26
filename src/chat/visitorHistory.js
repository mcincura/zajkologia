const DATABASE = 'zajkologia-chat';
const STORE = 'visitor';
const CURRENT = 'current';
const CACHE_LIMIT = 100;

export function createVisitorSession() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { token, thread: null, messages: [] };
}

// A single transaction serialises first opens across tabs. Checking the current
// token inside the same transaction also keeps a late response from undoing a reset.
function accessSession(update) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Chat storage blocked'));
    request.onsuccess = () => {
      const database = request.result;
      try {
        const transaction = database.transaction(STORE, update ? 'readwrite' : 'readonly');
        const store = transaction.objectStore(STORE);
        const read = store.get(CURRENT);
        let result;
        read.onsuccess = () => {
          const saved = read.result;
          const session = /^[0-9a-f]{64}$/.test(saved?.token) && Array.isArray(saved.messages)
            ? saved
            : null;
          result = update ? update(session) : session;
          if (result !== session) store.put(result, CURRENT);
        };
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(transaction.error);
      } catch (error) {
        reject(error);
      } finally {
        database.close();
      }
    };
  });
}

export async function readVisitorSession() {
  // Avoid creating storage on a first visit in browsers with database discovery.
  if (indexedDB.databases && !(await indexedDB.databases()).some(({ name }) => name === DATABASE)) {
    return null;
  }
  return accessSession();
}

export function startVisitorSession() {
  return accessSession((existing) => existing ?? createVisitorSession());
}

export function resetVisitorSession(token) {
  return accessSession((existing) => (
    !existing || existing.token === token ? createVisitorSession() : existing
  ));
}

export function saveVisitorHistory(token, thread, messages) {
  return accessSession((existing) => {
    if (existing?.token !== token) return existing;
    if (!thread) return { token, thread: null, messages: [] };
    // A minimized tab only polls the thread summary. Its older snapshot must
    // not replace messages already cached by a tab reading the conversation.
    const sameThread = thread.id === existing.thread?.id;
    const recent = new Map((sameThread ? existing.messages : []).map((item) => [item.id, item]));
    const confirmed = messages.filter((message) => Number.isSafeInteger(message.id) && message.id > 0);
    for (const message of confirmed.slice(-CACHE_LIMIT)) recent.set(message.id, message);
    return {
      token,
      thread,
      messages: [...recent.values()].sort((a, b) => a.id - b.id).slice(-CACHE_LIMIT),
    };
  });
}

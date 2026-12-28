// Store the input thumbnail and a snapshot of each result so later catalog changes
// cannot alter a saved match. Catalog thumbnails are kept separately for offline use.
let database;
function openDatabase() {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open('same-color-cinema', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('matches', { keyPath: 'id' });
      request.result.createObjectStore('catalog');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('浏览器存储被占用'));
  });
  return database;
}
async function dbOperation(store, mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}
const recordStore = {
  all: () => dbOperation('matches', 'readonly', store => store.getAll()),
  put: record => dbOperation('matches', 'readwrite', store => store.put(record)),
  savePoster: (id, index, poster) => dbOperation('matches', 'readwrite', store => {
    // Read and merge inside one transaction so simultaneous downloads keep each other's snapshots.
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result;
      if (!record) return;
      if (index === 'winner') {
        if (record.winner.version !== poster.version) return;
        record.winner = poster;
      } else {
        if (record.recommendations[index]?.version !== poster.version) return;
        record.recommendations[index] = poster;
      }
      store.put(record);
    };
    return request;
  }),
  legacyCache: () => dbOperation('catalog', 'readonly', store => store.get('posters')),
  cached: () => dbOperation('catalog', 'readonly', store => store.get('poster-cache-v2')),
  cache: films => dbOperation('catalog', 'readwrite', store => store.put(films, 'poster-cache-v2')),
};

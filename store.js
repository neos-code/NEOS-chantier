/* ═══════════════════════════════════════════════════════════════
   NEOS Chantier — Stockage des photos (IndexedDB)
   ───────────────────────────────────────────────────────────────
   Le localStorage du navigateur est limité à ~5 Mo pour TOUTE
   l'application : une quinzaine de photos suffisaient à le remplir
   (« plus d'espace de stockage »). Les photos sont donc rangées dans
   IndexedDB, dont la capacité se compte en centaines de Mo / en Go.

   - Au chargement, les photos encore présentes dans le localStorage
     (anciennes versions de l'application) sont déplacées ici, ce qui
     libère immédiatement la place.
   - Lecture synchrone depuis une copie en mémoire (chargée au
     démarrage), écriture asynchrone en base.
   - Si IndexedDB n'est pas disponible, repli sur le localStorage.

   Usage :
     await NeosStore.init();            // avant de construire la page
     NeosStore.get(key, défaut)         // synchrone
     await NeosStore.set(key, valeur)   // → true / false (plein)
     await NeosStore.removePrefix(p)    // supprime toutes les clés p*
═══════════════════════════════════════════════════════════════ */
(function(global){
  const DB_NAME = 'neos-chantier', STORE = 'kv';
  // Clés contenant des photos : doc_<id>_photos, doc_<id>_action_photos_<action>
  const PHOTO_KEY = /^doc_.+?_(photos|action_photos_.+)$/;

  const cache = new Map();
  let db = null, initPromise = null;

  function openDb(){
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in global)) return reject(new Error('IndexedDB indisponible'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function run(mode, fn){
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result && result.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  function loadAll(){
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) { cache.set(cur.key, cur.value); cur.continue(); }
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  /* Déplace les photos du localStorage vers IndexedDB */
  async function migrate(){
    const keys = Object.keys(localStorage).filter(k => PHOTO_KEY.test(k));
    for (const k of keys) {
      try {
        const val = JSON.parse(localStorage.getItem(k));
        if (!cache.has(k)) {
          await run('readwrite', st => st.put(val, k));
          cache.set(k, val);
        }
        localStorage.removeItem(k);
      } catch(e) {
        console.warn('NeosStore: migration impossible pour', k, e);
      }
    }
  }

  function init(){
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        db = await openDb();
        await loadAll();
        await migrate();
        // Demande au navigateur de ne pas effacer ces données s'il manque de place
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
      } catch(e) {
        console.warn('NeosStore: IndexedDB indisponible, repli sur localStorage', e);
        db = null;
      }
    })();
    return initPromise;
  }

  function get(key, def){
    if (db) return cache.has(key) ? cache.get(key) : def;
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch(e) { return def; }
  }

  async function set(key, val){
    if (!db) {
      try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch(e) { return false; }
    }
    const had = cache.has(key), prev = cache.get(key);
    cache.set(key, val);
    try { await run('readwrite', st => st.put(val, key)); return true; }
    catch(e) {
      console.warn('NeosStore: écriture impossible', e);
      if (had) cache.set(key, prev); else cache.delete(key);
      return false;
    }
  }

  async function remove(key){
    cache.delete(key);
    try { localStorage.removeItem(key); } catch(e) {}
    if (db) { try { await run('readwrite', st => st.delete(key)); } catch(e) {} }
  }

  async function removePrefix(prefix){
    [...cache.keys()].filter(k => String(k).startsWith(prefix)).forEach(k => cache.delete(k));
    Object.keys(localStorage).filter(k => k.startsWith(prefix) && PHOTO_KEY.test(k)).forEach(k => localStorage.removeItem(k));
    if (db) {
      try { await run('readwrite', st => st.delete(IDBKeyRange.bound(prefix, prefix + '￿'))); } catch(e) {}
    }
  }

  /* Espace utilisé / disponible (en octets), si le navigateur le permet */
  async function usage(){
    try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; }
    catch(e) { return null; }
  }

  global.NeosStore = { init, get, set, remove, removePrefix, usage };
})(window);

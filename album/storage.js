/*
 * Local storage for the GitHub Pages version of the album.
 * The starting photos come from photos.json. Photos you upload, captions you
 * change and photos you delete are kept in this browser (IndexedDB), so each
 * device keeps its own changes. It offers the same small interface the album
 * page uses (db / user / assets), so the page code stays identical.
 */
(function () {
  const DB_NAME = "album-foto", STORE = "kv";
  let idbP = null;
  function idb() {
    if (idbP) return idbP;
    idbP = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return idbP;
  }
  async function kvGet(k) {
    try { const db = await idb(); return await new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
    catch (e) { return undefined; }
  }
  async function kvSet(k, v) {
    const db = await idb();
    await new Promise((res, rej) => { const t = db.transaction(STORE, "readwrite"); t.objectStore(STORE).put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  async function kvDel(k) {
    const db = await idb();
    await new Promise((res, rej) => { const t = db.transaction(STORE, "readwrite"); t.objectStore(STORE).delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }

  let base = { title: "Album Kenangan", photos: [] };
  let local = { title: null, captions: {}, deleted: [], added: [] };
  const urls = {};          // local asset id -> object URL
  const listeners = { photos: [], meta: [] };
  let ready = null;

  function load() {
    if (ready) return ready;
    ready = (async () => {
      try { const r = await fetch("photos.json", { cache: "no-cache" }); if (r.ok) base = await r.json(); } catch (e) {}
      const saved = await kvGet("state");
      if (saved) local = Object.assign(local, saved);
      for (const a of local.added) {
        const b = await kvGet("blob:" + a.asset);
        if (b) urls[a.asset] = URL.createObjectURL(b);
      }
    })();
    return ready;
  }
  const save = () => kvSet("state", local);

  function photos() {
    const del = new Set(local.deleted);
    const list = base.photos.filter(p => !del.has(p.id)).map(p => ({ id: p.id, src: p.src, caption: p.id in local.captions ? local.captions[p.id] : (p.caption || ""), order: p.order || 0 }));
    for (const a of local.added) if (!del.has(a.id)) list.push({ id: a.id, asset: a.asset, src: urls[a.asset] || "", caption: a.id in local.captions ? local.captions[a.id] : (a.caption || ""), order: a.order, createdAt: a.createdAt });
    return list.sort((x, y) => x.order - y.order);
  }
  const snapOf = (id, data) => ({ id, exists: data != null, data: () => data, metadata: { fromCache: false, hasPendingWrites: false } });
  function emit() {
    const docs = photos().map(p => { const d = Object.assign({}, p); delete d.id; return snapOf(p.id, d); });
    const q = { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] };
    listeners.photos.forEach(f => f(q));
    const m = snapOf("album", { title: local.title || base.title || "Album Kenangan" });
    listeners.meta.forEach(f => f(m));
  }
  const newId = () => "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const db = {
    collection(path) {
      const c = {
        orderBy() { return c; },
        onSnapshot(next) { listeners.photos.push(next); load().then(emit); return () => { listeners.photos = listeners.photos.filter(f => f !== next); }; },
        async add(data) {
          await load();
          const id = newId();
          local.added.push({ id, asset: data.asset, caption: data.caption || "", order: data.order || Date.now(), createdAt: data.createdAt || new Date().toISOString() });
          await save(); emit(); return { id };
        }
      };
      return c;
    },
    doc(path) {
      const [col, id] = path.split("/");
      return {
        onSnapshot(next) { if (col === "meta") { listeners.meta.push(next); load().then(emit); } return () => { listeners.meta = listeners.meta.filter(f => f !== next); }; },
        async set(data) { await load(); if (col === "meta") { local.title = data.title; await save(); emit(); } },
        async update(data) { await load(); if (col === "photos" && "caption" in data) { local.captions[id] = data.caption; await save(); emit(); } },
        async delete() {
          await load();
          if (col !== "photos") return;
          const i = local.added.findIndex(a => a.id === id);
          if (i >= 0) local.added.splice(i, 1); else if (!local.deleted.includes(id)) local.deleted.push(id);
          delete local.captions[id];
          await save(); emit();
        }
      };
    }
  };

  const assets = {
    async upload(blob) {
      const id = "a" + newId();
      try { await kvSet("blob:" + id, blob); }
      catch (e) { throw { code: "quota_or_state", message: String(e) }; }
      urls[id] = URL.createObjectURL(blob);
      return { id, url: urls[id], sizeBytes: blob.size, contentType: blob.type };
    },
    async delete(id) {
      if (urls[id]) { URL.revokeObjectURL(urls[id]); delete urls[id]; }
      await kvDel("blob:" + id);
      return { deleted: true };
    }
  };

  const user = { can: async () => true };
  window.claude = { use: async name => name === "db" ? db : name === "assets" ? assets : name === "user" ? user : null };
})();

/* Consultation hors connexion.
   Règle : avec du réseau, la version en ligne passe toujours en premier ; la copie ne sert que sans réseau, ou si le réseau ne répond pas.
   Les fichiers à garder sont lus dans index.html : rien à tenir à jour ici quand on ajoute un texte ou une image.
   Pour tout arrêter : remplacer ce fichier par celui de la procédure de retour en arrière, sans jamais le supprimer simplement. */
const COPIE = 'autodeonto-copie', ACCUEIL = new URL('./', self.location).href, ETAT = ACCUEIL + '__etat';
const ATTENTE = 5000, UN_JOUR = 864e5;
const fichiers = html => [...new Set([...html.matchAll(/['"(]((?:images|polices)\/[\w.-]+|[\w-]+\.(?:json|webmanifest))['")]/g)].map(m => new URL(m[1], ACCUEIL).href))];
const enLigne = url => fetch(url, {cache: 'no-cache', credentials: 'same-origin'});
const version = r => [r.headers.get('etag'), r.headers.get('last-modified')].join('|');

// copie complète du site : tout est téléchargé avant d'être enregistré, pour ne jamais mélanger deux versions
async function copier(page) {
  const html = await page.clone().text();
  const reponses = await Promise.all(fichiers(html).map(async u => [u, await enLigne(u)]));
  const c = await caches.open(COPIE);
  const garder = new Set([ACCUEIL, ETAT]);
  await c.put(ACCUEIL, page.clone());
  for (const [u, r] of reponses) if (r.ok) { await c.put(u, r); garder.add(u); }
  for (const k of await c.keys()) if (!garder.has(k.url)) await c.delete(k);
  await c.put(ETAT, new Response(JSON.stringify({version: version(page), t: Date.now()})));
}
let enCours = null;
async function actualiser(page) { // à chaque nouvelle version, et au moins une fois par jour de visite
  const e = await (await caches.match(ETAT))?.json().catch(() => null);
  if (e && e.version === version(page) && Date.now() - e.t < UN_JOUR) return;
  return enCours ??= copier(page).finally(() => { enCours = null; });
}

self.addEventListener('install', e => e.waitUntil(enLigne(ACCUEIL).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return copier(r); }).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), page = e.request.mode === 'navigate';
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  u.search = ''; u.hash = '';
  if (u.href === ACCUEIL + 'index.html') u.href = ACCUEIL;
  if (page && u.href !== ACCUEIL) return;
  const reseau = enLigne(u.href);
  if (page) e.waitUntil(reseau.then(r => r.ok && actualiser(r.clone())).catch(() => {}));
  e.respondWith((async () => {
    const copie = await caches.match(u.href);
    if (!copie) return reseau;
    try {
      const r = await Promise.race([reseau, new Promise((_, non) => setTimeout(() => non(new Error('réseau trop lent')), ATTENTE))]);
      return r.ok || r.status === 304 ? r : copie;
    } catch (err) { return copie; }
  })());
});

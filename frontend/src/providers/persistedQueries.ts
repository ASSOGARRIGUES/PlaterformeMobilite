import { Query, QueryKey } from "@tanstack/react-query";
import { API_URL, REFRESH_TOKEN_KEY } from "../constants";
import { queryClient } from "./queryClient";

/**
 * Droits et identité gardés sur l'appareil (story 6.2) : ouverte sans réseau, l'application retrouve les menus et les droits
 * de l'utilisateur. **Liste fermée** : le cache contient aussi des bénéficiaires et des contrats, qui ne sortent jamais de
 * la mémoire. Hors ligne, cette copie fait foi ; en ligne, elle est relue. Le serveur reste seul juge.
 */
export const PERSIST_STORAGE_KEY = "mobilite.persistedQueries";
/** Comme le jeton de renouvellement. */
export const PERSIST_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const PERSISTED_URLS = ["/whoami/", "/user-actions/", "/garage/config/"].map((path) => `${API_URL}${path}`);

/** Clés (partielles) des requêtes gardées : l'identité de Refine, puis les lectures `useCustom` des trois adresses. */
export const PERSISTED_QUERY_KEYS: QueryKey[] = [
  ["auth", "identity"],
  ...PERSISTED_URLS.map((url) => ["data", "default", "custom", { method: "get", url }]),
];

// Sans composant, elles resteraient 5 minutes en mémoire, puis disparaîtraient de la copie : gardées aussi longtemps qu'elle
PERSISTED_QUERY_KEYS.forEach((queryKey) => queryClient.setQueryDefaults(queryKey, { cacheTime: PERSIST_MAX_AGE }));

export function isPersistedQuery(queryKey: QueryKey): boolean {
  if (queryKey[0] === "auth") return queryKey[1] === "identity" && queryKey.length === 2;
  const params = queryKey[3] as { method?: string; url?: string } | undefined;
  return queryKey[0] === "data" && queryKey[2] === "custom" && params?.method === "get" && PERSISTED_URLS.includes(params?.url ?? "");
}

type Persisted = { owner: number | null; savedAt: number; queries: { queryKey: QueryKey; data: unknown; updatedAt: number }[] };

/** Compte du jeton de renouvellement : la copie d'un autre compte (autre onglet, déconnexion ratée) n'est jamais reprise. */
export function tokenOwner(): number | null {
  const token = localStorage.getItem(REFRESH_TOKEN_KEY);
  try {
    const payload = JSON.parse(atob(token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    // Selon la version de simplejwt, `user_id` est un nombre ou une chaîne
    const id = typeof payload.user_id === "string" ? Number(payload.user_id) : payload.user_id;
    return typeof id === "number" && Number.isInteger(id) ? id : null;
  } catch {
    return null;
  }
}

/** Les adresses de médias signées expirent : jamais gardées (project-context, fichiers et médias). */
function withoutAvatar(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const { avatar: _avatar, ...rest } = data as Record<string, unknown>; // eslint-disable-line @typescript-eslint/no-unused-vars
  if (rest.data && typeof rest.data === "object" && !Array.isArray(rest.data)) rest.data = withoutAvatar(rest.data);
  return rest;
}

/** Compte pour lequel la copie s'écrit, fixé au démarrage de l'abonnement (ouverture, connexion). */
let persistingFor: number | null = null;

function write() {
  const owner = tokenOwner();
  // Jeton remplacé depuis (connexion à un autre compte dans un autre onglet) : le cache de cet onglet est celui de
  // l'ancien compte, il ne doit jamais être écrit sous le nouveau
  if (owner === null || owner !== persistingFor) return;
  // « A des données », pas « réussie » : une actualisation ratée passe en erreur en gardant ses données, qu'il faut garder
  const queries = queryClient
    .getQueryCache()
    .findAll({ predicate: (query: Query) => isPersistedQuery(query.queryKey) && query.state.data !== undefined })
    .map((query) => ({ queryKey: query.queryKey, data: withoutAvatar(query.state.data), updatedAt: query.state.dataUpdatedAt }));
  try {
    localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({ owner, savedAt: Date.now(), queries } satisfies Persisted));
  } catch {
    // Stockage plein ou bloqué : l'application marche, seulement pas sans réseau à la prochaine ouverture. L'ancienne
    // copie est retirée, sinon des droits périmés reviendraient à l'ouverture suivante
    try {
      localStorage.removeItem(PERSIST_STORAGE_KEY);
    } catch {
      // Stockage bloqué : rien à retirer
    }
  }
}

let unsubscribe: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Écrit la copie à chaque changement d'une requête gardée (regroupés). */
export function startPersisting() {
  if (unsubscribe) return;
  persistingFor = tokenOwner();
  unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (!isPersistedQuery(event.query.queryKey) || timer) return;
    timer = setTimeout(() => {
      timer = null;
      write();
    }, 100);
  });
}

/** Déconnexion, changement de compte : l'abonnement s'arrête AVANT d'effacer, sinon le prochain événement réécrirait la copie. */
export function stopPersisting() {
  unsubscribe?.();
  unsubscribe = null;
  persistingFor = null;
  if (timer) clearTimeout(timer);
  timer = null;
  localStorage.removeItem(PERSIST_STORAGE_KEY);
}

/**
 * À l'ouverture, avant le premier rendu : remet la copie dans le cache, puis la marque périmée pour qu'elle soit relue dès
 * qu'il y a du réseau. Copie trop vieille, d'un autre compte ou illisible : effacée. Ne bloque jamais l'ouverture.
 */
export function restorePersistedQueries() {
  try {
    const owner = tokenOwner();
    if (owner === null) {
      stopPersisting();
      return;
    }
    const raw = localStorage.getItem(PERSIST_STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as Persisted) : null;
    if (saved && (saved.owner !== owner || Date.now() - saved.savedAt > PERSIST_MAX_AGE)) {
      localStorage.removeItem(PERSIST_STORAGE_KEY);
    } else if (saved) {
      // Et 7 jours depuis la dernière lecture réussie de chaque requête : une écriture (autre requête, données remises à
      // l'ouverture) ne renouvelle pas la limite
      saved.queries
        .filter((query) => isPersistedQuery(query.queryKey) && Date.now() - query.updatedAt <= PERSIST_MAX_AGE)
        .forEach((query) => queryClient.setQueryData(query.queryKey, query.data, { updatedAt: query.updatedAt }));
      void queryClient.invalidateQueries({ predicate: (query) => isPersistedQuery(query.queryKey), refetchType: "none" });
    }
  } catch {
    localStorage.removeItem(PERSIST_STORAGE_KEY);
  }
  startPersisting();
}

import { QueryClient } from "@tanstack/react-query";
import { isNetworkError } from "../utils/networkError";

/**
 * Cache unique des requêtes, partagé avec Refine. Vidé à chaque connexion (authProvider.login, pas au renouvellement
 * du jeton) : sinon le compte suivant garde les droits (`/whoami/`, gardé 10 minutes) et les données du précédent tant
 * que la page n'est pas rechargée. Jamais à la déconnexion : authProvider.logout est aussi appelé sur un 401, et le
 * cache vidé relancerait les requêtes, qui renverraient un 401 (boucle sur la page de connexion).
 *
 * Réseau (story 6.2) :
 * - les lectures gardent `networkMode: 'online'` : hors ligne, elles attendent en pause, les données affichées restent et
 *   tout repart seul au retour du réseau (en `always`, une actualisation ratée ferait passer `isError` à vrai) ;
 * - les envois sont en `always` : hors ligne, ils échouent tout de suite (axios.ts) et ne sont **jamais** rejoués au
 *   retour du réseau. Refine ne fixe pas ce réglage : connexion et déconnexion comprises ;
 * - la vérification de session ne lit que le stockage local : elle n'attend pas le réseau.
 */
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            retry: (failureCount, error: any) => {
                if (error.statusCode === 401 || error.statusCode === 404 || isNetworkError(error)) {
                    return failureCount < 1
                } else {
                    return failureCount < 3
                }
            }
        },
        mutations: {
            networkMode: "always",
        },
    }
});

queryClient.setQueryDefaults(["auth", "check"], { networkMode: "always" });


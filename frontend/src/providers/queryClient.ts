import { QueryClient } from "@tanstack/react-query";

/**
 * Cache unique des requêtes, partagé avec Refine. Vidé à chaque connexion (authProvider.login, pas au renouvellement
 * du jeton) : sinon le compte suivant garde les droits (`/whoami/`, gardé 10 minutes) et les données du précédent tant
 * que la page n'est pas rechargée. Jamais à la déconnexion : authProvider.logout est aussi appelé sur un 401, et le
 * cache vidé relancerait les requêtes, qui renverraient un 401 (boucle sur la page de connexion).
 */
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            retry: (failureCount, error: any) => {
                if (error.statusCode === 401 || error.statusCode === 404) {
                    return failureCount < 1
                } else {
                    return failureCount < 3
                }
            }
        }
    }
});

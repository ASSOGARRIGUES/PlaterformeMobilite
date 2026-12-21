import { QueryClient } from "@tanstack/react-query";

/**
 * Cache unique des requêtes, partagé avec Refine. Vidé à la connexion et à la déconnexion : sinon le compte suivant
 * garde les droits (`/whoami/`, gardé 10 minutes) et les données du précédent tant que la page n'est pas rechargée.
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

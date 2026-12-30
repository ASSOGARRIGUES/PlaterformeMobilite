import {AuthProvider, HttpError, useApiUrl} from "@refinedev/core";
import axios from "axios";
import * as Sentry from "@sentry/react";
import {TokenCreate} from "../types/auth";
import {ACCESS_TOKEN_KEY, API_URL, REFRESH_TOKEN_KEY} from "../constants";
import {AuthActionResponse} from "@refinedev/core/dist/contexts/auth/types";
import {axiosInstance} from "./rest-data-provider/utils";
import {queryClient} from "./queryClient";
import {startPersisting, stopPersisting} from "./persistedQueries";
import {READ_TIMEOUT_MS} from "../utils/networkError";
import {clearSyncSession} from "../hooks/garage/offlineInspection";


/** Issue d'un renouvellement du jeton : seul un vrai refus du serveur (400, 401) déconnecte. `stale` : la session a changé
 * pendant la requête (déconnexion, autre compte) : la réponse ne vaut plus rien, on n'écrit ni n'efface aucun jeton. */
/** Titres des erreurs de connexion sans réponse du serveur, repris par la page de connexion. */
export const NO_NETWORK = "Pas de réseau";
export const SERVER_UNREACHABLE = "Serveur injoignable";

type RefreshResult = "ok" | "refused" | "unreachable" | "stale";

let refreshing: Promise<RefreshResult> | null = null;

/** Un seul renouvellement à la fois : l'intercepteur d'axios et `checkError` de Refine le demandent pour le même 401. */
export const refreshAccessToken = (): Promise<RefreshResult> => {
  if (!refreshing) {
    refreshing = (async (): Promise<RefreshResult> => {
      const sent = localStorage.getItem(REFRESH_TOKEN_KEY);
      try {
        console.log("refreshing token")
        const {data} = await axios.post<any, TokenCreate, TokenCreate>(`${API_URL}/token/refresh/`, {refresh: sent}, {timeout: READ_TIMEOUT_MS});
        // Connexion à un autre compte pendant la requête : le jeton d'accès de l'ancien ne doit pas aller avec le nouveau
        if (localStorage.getItem(REFRESH_TOKEN_KEY) !== sent) return "stale";
        localStorage.setItem(ACCESS_TOKEN_KEY, data.access);
        return "ok";
      } catch (e: any) {
        if (localStorage.getItem(REFRESH_TOKEN_KEY) !== sent) return "stale";
        const status = e?.response?.status;
        return status === 400 || status === 401 ? "refused" : "unreachable";
      }
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
};

/** Page de connexion qui garde la page demandée (`?to=`), session expirée comprise. Déjà sur /login (la fenêtre des
 * annonces y reçoit un 401) : l'adresse ne change pas. */
export const loginPath = ({pathname, search} = window.location) =>
  pathname === "/login" ? pathname + search
    : pathname === "/" ? "/login" : `/login?to=${encodeURIComponent(pathname + search)}`;

export const authProvider: AuthProvider = {
  login: async ({email, password}) => {
    // Query /token endpoint with username and password
    try {
      if (!navigator.onLine) throw new Error("offline");
      const {data} = await axios.post<any, TokenCreate, TokenCreate>(`${API_URL}/token/`, {email, password}, {timeout: READ_TIMEOUT_MS});

      // Save the token to the local storage
      localStorage.setItem(ACCESS_TOKEN_KEY, data.access);
      localStorage.setItem(REFRESH_TOKEN_KEY, data.refresh);
      // Le compte qui se connecte part d'un cache vide, quelle que soit la sortie du précédent (déconnexion, session
      // expirée). Les requêtes seulement (droits, données) : la mutation de connexion en cours n'a rien à y perdre
      // La copie des droits gardée sur l'appareil repart de zéro, elle aussi (story 6.2)
      stopPersisting();
      queryClient.getQueryCache().clear();
      startPersisting();

      return {
        success: true, // or false if the login is not successful
        redirectTo: "/",
      };
    }catch (e: any) {


      if (e.response && e.response.status === 401) {
        console.log(e.response.data)
        return {
          success: false, // or false if the login is not successful
          error: {
            name: "Erreur de connexion",
            message: e.response.data.detail || "Nom d'utilisateur ou mot de passe incorrect"
          }
        };
      }

      // Pas de réseau ou serveur muet : un message clair, la saisie reste à l'écran (story 6.2, N4-3). Réseau présent :
      // c'est le serveur qui ne répond pas, on ne dit pas « pas de réseau »
      if (!e.response) {
        return {
          success: false,
          error: navigator.onLine
            ? {name: SERVER_UNREACHABLE, message: "Le serveur ne répond pas. Réessayez dans un instant."}
            : {name: NO_NETWORK, message: "La connexion à votre compte demande le réseau."},
        };
      }

      return {
          success: false, // or false if the login is not successful
          error: e
        };
    }
  },

  check: async (params) => {

    const accessToken = localStorage.getItem(ACCESS_TOKEN_KEY);
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);

    // Renouvellement en cours : le jeton d'accès est retiré le temps de la requête, la session n'est pas finie
    if (!accessToken && refreshToken && refreshing) {
      return {
        authenticated: true,
      };
    }

    if (!accessToken || !refreshToken) {
      return {
        authenticated: false,
      };
    }

    return {
      authenticated: true, // or false if the user is not authenticated
    };

  },

  logout: async (props) => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    // Plus de droits ni d'identité sur l'appareil ; le cache en mémoire reste (voir queryClient.ts)
    stopPersisting();
    // L'envoi des contrôles gardés s'arrête ; ils restent sur l'appareil pour la prochaine connexion (story 6.1, D6)
    await clearSyncSession();

    Sentry.setUser(null);

    return {
      success: true,
      redirectTo: props?.redirectPath || "/login",
    };
  },

  onError: async (error) => {
    // Handle error to refresh token
    if(error.statusCode !== 401 && error.statusCode !== 403) {
      return {};
    }

    //Try to refresh token
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken) {
      return {
        logout: true,
        redirectTo: loginPath(),
      };
    }

    const result = await refreshAccessToken();
    if (result === "ok") {
      return {
        retry: true,
      };
    }
    // Coupure pendant le renouvellement : la session reste, elle sera renouvelée au retour du réseau (story 6.2). Session
    // changée pendant la requête : les jetons en place sont ceux d'une autre session, ils ne sont pas touchés
    if (result === "unreachable" || result === "stale") {
      return {};
    }

    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);

    return {
      logout: true,
      redirectTo: loginPath(),
    };
  },


  register: async (params) => {
    console.log("register is no implemented");
    return {
      success: false, // or false if the register is not successful
      redirectTo: "/",
    };
  },

  forgotPassword: async (params) => {
    console.log("forgotPassword is not implemented");

    return {
      success: false, // or false if the forgot password is not successful
    };
  },

  updatePassword: async (params) => {
    console.log("updatePassword is not implemented", params);

    return {
      success: false, // or false if the update password is not successful
      redirectTo: "/login",
    };
  },

  getPermissions: async (params) => {
    console.log("getPermissions", params);

    // TODO: send request to the API to get permissions

    return {
      permissions: [],
    };
  },

  getIdentity: async (params) => {
    const {data} = await axiosInstance["get"](`${API_URL}/whoami/`)

    if (!data) {
      return undefined;
    }

    Sentry.setUser({ id: data.id, email: data.email });

    return {
        id: data.id,
        first_name: data.first_name,
        last_name: data.last_name,
        phone: data.phone,
        email: data.email,
        avatar: data.avatar,
        inspection_wear_input: data.inspection_wear_input,
    };
  },


};

import {HttpError} from "@refinedev/core";
import axios, {AxiosError} from "axios";
import {ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY} from "../../../constants";
import {authProvider} from "../../auth-provider";
import {NOT_SENT_MESSAGE, READ_FAILED_MESSAGE, READ_TIMEOUT_MS, UNKNOWN_MESSAGE} from "../../../utils/networkError";

const axiosInstance = axios.create();

const isRead = (method?: string) => !method || method.toLowerCase() === "get";

axiosInstance.interceptors.request.use((config) => {
  const access_token = localStorage.getItem(ACCESS_TOKEN_KEY);

  if (access_token) {
    config.headers.Authorization = `Bearer ${access_token}`;
  }

  if (isRead(config.method)) {
    // Serveur muet : la lecture échoue au lieu d'attendre sans fin
    config.timeout = config.timeout || READ_TIMEOUT_MS;
  } else if (!navigator.onLine) {
    // Story 6.2 : refusé avant de partir, « rien n'a été enregistré » est alors certain. Jamais de délai sur un envoi :
    // l'annuler côté client ne dirait pas si le serveur l'a traité.
    return Promise.reject(Object.assign(new AxiosError(NOT_SENT_MESSAGE, AxiosError.ERR_NETWORK, config), {network: "not_sent"}));
  }

  return config;
});

axiosInstance.interceptors.response.use(
    (response) => {
      return response;
    },
    async (error) => {

      let customError: HttpError = {
        ...error,
        message: error.response?.data ? JSON.stringify(error.response?.data) : error.message,
        statusCode: error.response?.status || error.code ,

      };

      // Pas de réponse : un message en français, jamais « Network Error » ; un envoi parti est « peut-être passé »
      if (!error.response && error.code !== AxiosError.ERR_CANCELED) {
        const network = error.network ?? (isRead(error.config?.method) ? undefined : "unknown");
        customError = {
          ...customError,
          network,
          message: network === "not_sent" ? NOT_SENT_MESSAGE : network === "unknown" ? UNKNOWN_MESSAGE : READ_FAILED_MESSAGE,
        };
      }

      if (customError.statusCode === 404){
        customError.message = error.message + " - Ressource introuvable";
      }

      if (customError.statusCode === 401) {
        const previousAccess = localStorage.getItem(ACCESS_TOKEN_KEY);
        const previousRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);
        if(previousAccess) {
          // Retiré avant le renouvellement : évite une boucle sur la page de connexion
          localStorage.removeItem(ACCESS_TOKEN_KEY);

          console.log("Calling authProvider onError")

          const onErrorResponse = await authProvider.onError(customError);

          // Renouvellement impossible faute de réseau : le jeton revient, sinon `check` déconnecterait quand même. Seulement
          // pour la même session : après une déconnexion ou une connexion entre-temps, il n'a plus rien à faire là
          if (!onErrorResponse.logout && !localStorage.getItem(ACCESS_TOKEN_KEY)
              && previousRefresh && localStorage.getItem(REFRESH_TOKEN_KEY) === previousRefresh) {
            localStorage.setItem(ACCESS_TOKEN_KEY, previousAccess);
          }
        }
      }

      return Promise.reject(customError);
    }
);

export { axiosInstance };

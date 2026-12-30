import {HttpError} from "@refinedev/core";
import axios, {AxiosError, InternalAxiosRequestConfig} from "axios";
import {ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY} from "../../../constants";
import {authProvider} from "../../auth-provider";
import {
  NOT_SENT_MESSAGE,
  READ_FAILED_MESSAGE,
  READ_TIMEOUT_MS,
  SEND_IDLE_MS,
  SEND_MAX_MS,
  UNKNOWN_MESSAGE
} from "../../../utils/networkError";

const axiosInstance = axios.create();

const isRead = (method?: string) => !method || method.toLowerCase() === "get";

type SendConfig = InternalAxiosRequestConfig & { idleTimer?: ReturnType<typeof setTimeout>; idleExpired?: boolean };

/**
 * Délai d'inactivité d'un envoi (décision de Simon, 2026-12-30) : coupé après 60 s sans aucun octet envoyé ni reçu, la
 * minuterie repartant à chaque progrès (une photo ou un PV long passe tant qu'il avance). Le plafond total de 5 min est
 * `timeout`. Dans les deux cas : « réponse non reçue », l'envoi a peut-être été traité.
 */
function armIdleTimeout(config: SendConfig) {
  const controller = new AbortController();
  const outer = config.signal as AbortSignal | undefined;
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener?.("abort", () => controller.abort(), {once: true});
  config.signal = controller.signal;
  const rearm = () => {
    clearTimeout(config.idleTimer);
    config.idleTimer = setTimeout(() => {
      config.idleExpired = true;
      controller.abort();
    }, SEND_IDLE_MS);
  };
  const {onUploadProgress, onDownloadProgress} = config;
  config.onUploadProgress = (event) => {
    rearm();
    onUploadProgress?.(event);
  };
  config.onDownloadProgress = (event) => {
    rearm();
    onDownloadProgress?.(event);
  };
  rearm();
}

const clearIdleTimeout = (config?: SendConfig) => clearTimeout(config?.idleTimer);

axiosInstance.interceptors.request.use((config) => {
  const access_token = localStorage.getItem(ACCESS_TOKEN_KEY);

  if (access_token) {
    config.headers.Authorization = `Bearer ${access_token}`;
  }

  if (isRead(config.method)) {
    // Serveur muet : la lecture échoue au lieu d'attendre sans fin
    config.timeout = config.timeout || READ_TIMEOUT_MS;
  } else if (!navigator.onLine) {
    // Story 6.2 : refusé avant de partir, « rien n'a été enregistré » est alors certain.
    return Promise.reject(Object.assign(new AxiosError(NOT_SENT_MESSAGE, AxiosError.ERR_NETWORK, config), {network: "not_sent"}));
  } else {
    // Connexion à moitié ouverte (Wi-Fi sans Internet…) : jamais « Envoi toujours en cours » sans fin
    config.timeout = config.timeout || SEND_MAX_MS;
    armIdleTimeout(config);
  }

  return config;
});

axiosInstance.interceptors.response.use(
    (response) => {
      clearIdleTimeout(response.config);
      return response;
    },
    async (error) => {
      clearIdleTimeout(error.config);
      // Coupé faute d'activité : une réponse perdue, pas une annulation voulue (changement de page, « Réessayer »)
      const idleExpired = !!(error.config as SendConfig | undefined)?.idleExpired;

      let customError: HttpError = {
        ...error,
        message: error.response?.data ? JSON.stringify(error.response?.data) : error.message,
        statusCode: error.response?.status || error.code ,

      };

      // Pas de réponse : un message en français, jamais « Network Error » ; un envoi parti est « peut-être passé »
      if (!error.response && (error.code !== AxiosError.ERR_CANCELED || idleExpired)) {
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

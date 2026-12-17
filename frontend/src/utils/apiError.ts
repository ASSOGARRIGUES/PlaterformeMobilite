import {HttpError} from "@refinedev/core";

/** Corps de la réponse d'une requête refusée, absent en cas de coupure réseau ou d'erreur 500. */
export const getErrorBody = (error: unknown): Record<string, unknown> | undefined => {
    const {response} = (error ?? {}) as HttpError;
    return response?.status === 400 && typeof response.data === "object" ? response.data : undefined;
};

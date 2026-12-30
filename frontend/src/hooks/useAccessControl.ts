import {useApiUrl, useCustom} from "@refinedev/core";
import {WhoAmI} from "../types/auth";
import {PermissionType} from "../types/PermissionType";
import {errorStatus} from "../utils/networkError";
import {networkWaitOf} from "../components/network/NeedsNetwork";
import {useSlowAfter} from "../components/network/useSlowAfter";

/**
 * Droits introuvables (story 6.2, décision de Simon du 2026-12-30) : chaque cas a son message.
 * - `offline` : pas de réseau, « Cette page a besoin du réseau » ;
 * - `slow` : réseau présent, serveur en panne (5xx), muet ou lent (8 s) : « Le chargement est long » avec « Réessayer » ;
 * - `session` : 401, le flux de session s'en charge (renouvellement ou déconnexion) : pas d'écran réseau ;
 * - `forbidden` : 403, « Vous n'avez pas accès à cette page ».
 */
export type RightsFailure = "offline" | "slow" | "session" | "forbidden";

const useAccessControl = () => {

    const apiUrl = useApiUrl();

    const {data, isLoading, isError, error, fetchStatus} = useCustom<WhoAmI>({
        url: `${apiUrl}/whoami/`,
        method: "get",
        queryOptions: {
            staleTime: 10*60*1000 // 10 minutes --> the data will be considered stale after 5 minutes and will be refetched
        }
    })

    const isAuthorized = (perm_key: PermissionType | PermissionType[]) => {
        if(perm_key === true) return true;

        // If perm_key is an array, check if the user has all the permissions in the array
        if(Array.isArray(perm_key)) {
            return perm_key.every((perm) => data?.data?.permissions?.includes(perm));
        }

        return data?.data?.permissions?.includes(perm_key);
    }

    // Story 6.2 : droits connus (lus ou gardés sur l'appareil), ou introuvables. Inconnus n'est pas refusés
    const isKnown = !!data?.data;
    const status = isError ? errorStatus(error) : undefined;
    // Lecture longue (la requête du cadre échappe à NetworkGate), ou 401 resté sans suite : renouvellement impossible,
    // serveur injoignable ; un vrai refus aurait déconnecté
    const [slow] = useSlowAfter(!isKnown && (fetchStatus === "fetching" || status === 401));
    const wait = isKnown ? false : networkWaitOf({fetchStatus, isError, error});
    const rightsFailure: RightsFailure | undefined = isKnown ? undefined
        : wait ? wait
        : status === 403 ? "forbidden"
        : slow ? "slow"
        : status === 401 ? "session"
        : isError ? "slow"
        : undefined;
    const isUnavailable = rightsFailure !== undefined;

    return {isAuthorized, isLoading, isKnown, isUnavailable, rightsFailure};
}

export default useAccessControl;

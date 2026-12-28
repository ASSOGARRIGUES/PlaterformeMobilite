import {useEffect, useRef, useState} from "react";
import {OpenNotificationParams, useApiUrl} from "@refinedev/core";
import {showNotification} from "@mantine/notifications";
import {axiosInstance} from "../../providers/rest-data-provider/utils";
import {BlockingCondition} from "../../types/garage";
import {getBlockingConditions, useBlockingPanel} from "../garage/useBlockingPanel";
import {extractStepError} from "../garage/interventionStepperUtils";
import {isNetworkError, networkFailure} from "../../utils/networkError";

type Params = {
    action: "create" | "renew";
    /** Les mêmes valeurs que l'envoi final : véhicule (création) ou contrat renouvelé, et kilométrage. */
    query: {vehicle?: number | string; renewed_from?: number | string; kilometer?: number};
    /** L'outrepassement est oublié quand le véhicule change. */
    vehicle: number | string | undefined;
    vehicleLabel?: string;
};

type Proceed = (overrideReason?: string) => unknown;

/** Blocages annoncés pendant la saisie d'un contrat (story 4.4). `guard` vérifie le véhicule puis continue ; le panneau ne s'ouvre
 * que si une condition active n'a pas déjà été montrée et acceptée. La raison donnée est gardée pour l'envoi final. */
export function useContractBlockingCheck({action, query, vehicle, vehicleLabel}: Params) {
    const apiUrl = useApiUrl();
    const {openPanel} = useBlockingPanel();
    const [accepted, setAccepted] = useState<{reason: string; keys: string[]}>();
    const [checking, setChecking] = useState(false);
    /** Dernier envoi parti sans réponse ou refusé faute de réseau : affiché dans le formulaire (story 6.2). */
    const [networkError, setNetworkError] = useState<unknown>();
    const busy = useRef(false);
    const inPanel = useRef(false);

    useEffect(() => setAccepted(undefined), [vehicle]);

    const askOverride = (conditions: BlockingCondition[], proceed: Proceed, forceLabel?: string) =>
        openPanel(conditions, action, async (reason) => {
            setAccepted((previous) => ({reason, keys: [...(previous?.keys ?? []), ...conditions.map((c) => c.key)]}));
            inPanel.current = true;
            try {
                await proceed(reason);
            } finally {
                inPanel.current = false;
            }
        }, vehicleLabel, forceLabel);

    const check = async (proceed: Proceed, endDate?: string, forceLabel?: string) => {
        let conditions: BlockingCondition[];
        try {
            const {data} = await axiosInstance.get(`${apiUrl}/contract/blocking-check/`, {params: {...query, end_date: endDate}});
            conditions = data.blocking_conditions;
        } catch (error) {
            const offline = isNetworkError(error) && !navigator.onLine;
            showNotification({color: "red", title: "Vérification du véhicule impossible", message: offline ? "Pas de réseau. Votre saisie est gardée." : extractStepError(error)});
            return;
        }
        if (!conditions.every((condition) => accepted?.keys.includes(condition.key))) {
            askOverride(conditions, proceed, forceLabel);
            return;
        }
        try {
            // Sans condition active, la raison n'est pas envoyée : elle couvrirait une condition apparue entre-temps
            await proceed(conditions.length ? accepted?.reason : undefined);
        } catch (error) {
            // La situation a changé depuis la vérification ; toute autre erreur est déjà notifiée (errorNotification)
            const refused = getBlockingConditions(error);
            if (refused) askOverride(refused, proceed, forceLabel);
        }
    };

    const guard = async (proceed: Proceed, endDate?: string, forceLabel?: string) => {
        if (busy.current) return;
        busy.current = true;
        setChecking(true);
        setNetworkError(undefined);
        try {
            await check(proceed, endDate, forceLabel);
        } finally {
            busy.current = false;
            setChecking(false);
        }
    };

    /** Pour Refine : pas de notification quand le panneau s'ouvre ou affiche déjà l'erreur ; `undefined` = notification par défaut. */
    const errorNotification = ((error: unknown) => {
        if (networkFailure(error)) {
            setNetworkError(error);
            return false;
        }
        return inPanel.current || getBlockingConditions(error) ? false : undefined;
    }) as (error?: unknown) => false | OpenNotificationParams;

    return {guard, checking, errorNotification, networkError};
}

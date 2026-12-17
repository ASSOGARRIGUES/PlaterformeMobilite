import * as Sentry from "@sentry/react";
import {BaseKey} from "@refinedev/core";
import {Trip} from "./endContract";

export type EndWarningOutcome = "confirmed" | "corrected" | "abandoned" | "deleted";

/** Alertes apparues pendant une ouverture de la fenêtre de clôture. */
export type SeenWarnings = {recent: boolean, unusualTrip?: Trip};

/**
 * Compte les alertes affichées à la clôture, pour vérifier qu'elles restent rares en usage normal.
 * Aucun nom ni plaque : seulement le numéro du contrat et les chiffres.
 */
export const reportEndWarning = (contractId: BaseKey, seen: SeenWarnings, outcome: EndWarningOutcome) => {
    if (!seen.recent && !seen.unusualTrip) return;

    Sentry.captureMessage("Alerte à la clôture d'un contrat", {
        level: "info",
        fingerprint: ["contract-end-warning"],
        tags: {
            end_warning: [seen.recent && "recent", seen.unusualTrip && "km"].filter(Boolean).join("+"),
            end_warning_outcome: outcome,
        },
        extra: {
            contract_id: contractId,
            km_per_day: seen.unusualTrip?.kmPerDay,
            distance: seen.unusualTrip?.distance,
            days: seen.unusualTrip?.days,
        },
    });
};

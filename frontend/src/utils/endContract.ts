/** Contrôles de vraisemblance à la clôture d'un contrat et délai d'annulation (story 8.2). */

/** Suppression d'un contrat et annulation d'une clôture : même délai, vérifié aussi par le serveur. */
export const UNDO_DELAY_MINUTES = 15;

/** Choisi sur les contrats réels (2024-2026) : médiane 34 km par jour, 99 % des contrats sous 194. */
export const MAX_KM_PER_DAY = 250;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export const minutesSince = (date: string, now = new Date()) => (now.getTime() - new Date(date).getTime()) / MINUTE;

export const isRecentContract = (createdAt: string, now = new Date()) => minutesSince(createdAt, now) < UNDO_DELAY_MINUTES;

/** Minutes restantes pour annuler la clôture, 0 si ce n'est plus possible. */
export const cancelEndMinutesLeft = (endedAt: string | null | undefined, now = new Date()) =>
    endedAt ? Math.max(0, Math.ceil(UNDO_DELAY_MINUTES - minutesSince(endedAt, now))) : 0;

/** Jours de calendrier entre une date (AAAA-MM-JJ) et aujourd'hui, négatif si elle est à venir. */
const daysSince = (date: string, now: Date) => {
    const [year, month, day] = date.split("-").map(Number);
    return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(year, month - 1, day)) / DAY);
};

/** Jours écoulés depuis la fin prévue du contrat, 0 si elle n'est pas dépassée. */
export const getDaysLate = (endDate: string, now = new Date()) => Math.max(0, daysSince(endDate, now));

/** Distance et moyenne par jour écoulé depuis le début du contrat (un jour au minimum). */
export const getTrip = (startDate: string, startKilometer: number, endKilometer: number, now = new Date()) => {
    const days = Math.max(1, daysSince(startDate, now));
    const distance = endKilometer - startKilometer;
    const kmPerDay = Math.round(distance / days);
    return {distance, days, kmPerDay, isUnusual: kmPerDay > MAX_KM_PER_DAY};
};

export type Trip = ReturnType<typeof getTrip>;

import {
    BugSeverityEnum,
    BugTypeEnum,
    ContractStatusEnum,
    FuelTypeEnum,
    PaymentModeEnum,
    ReasonEnum, VehicleStatusEnum,
    VehicleTypeEnum,
    SourceEnum,
    TechnicalControlKindEnum,
    TechnicalControlResultEnum,
    DefectSeverityEnum,
} from "./types/schema.d";
import {axiosInstance} from "./providers/rest-data-provider/utils";
import {networkErrorNotification} from "./utils/networkError";
import {showNotification} from "@mantine/notifications";
import {DateInputProps} from "@mantine/dates";
import dayjs from "dayjs";


export const ACCESS_TOKEN_KEY = 'auth_access';
export const REFRESH_TOKEN_KEY = 'auth_refresh';

export const API_URL = process.env["BASE_URL"] ?  process.env["BASE_URL"]+"/api" : '';

export const VERSION = process.env["VERSION"] || '0.0.0';

export const PAGE_SIZE = 15;

export const DEBOUNCE_TIME = 300;

export const APP_TITLE = 'Plateforme Mobilité';

export const contractReasonLabelMap: Record<string,string> = {
    [ReasonEnum.aided_contract]: "Contrat aidé",
    [ReasonEnum.cdd]: "CDD",
    [ReasonEnum.cdi]: "CDI",
    [ReasonEnum.interim]: "Intérim",
    [ReasonEnum.formation]: "Formation",
    [ReasonEnum.job_seeking]: "Recherche d'emploi",
    [ReasonEnum.part_time]: "Alternance",
}

export const contractStatusLabelMap: Record<string, string> = {
    [ContractStatusEnum.waiting]: "En attente d'EDL",
    [ContractStatusEnum.pending]: "En cours",
    [ContractStatusEnum.over]: "Clôturé",
    [ContractStatusEnum.payed]: "Payé",
}

export const vehicleTypeLabelMap: Record<string,string> = {
    [VehicleTypeEnum.voiture]: "Voiture",
    [VehicleTypeEnum.scouter]: "Scooter",
}

export const vehicleStatusLabelMap: Record<string,string> = {
    [VehicleStatusEnum.available]: "Disponible",
    [VehicleStatusEnum.rented]: "A disposition",
    [VehicleStatusEnum.maintenance]: "Maintenance",
}

export const fuelTypeLabelMap: Record<string,string> = {
    [FuelTypeEnum.electrique]: "Electrique",
    [FuelTypeEnum.essence]: "Essence",
    [FuelTypeEnum.diesel]: "Diesel",
}

export const paymentModeLabelMap: Record<string,string> = {
    [PaymentModeEnum.cash]: "Espèces",
    [PaymentModeEnum.card]: "Carte bancaire",
    [PaymentModeEnum.check]: "Chèque",
}

export const bugTypeLabelMap: Record<string,string> = {
    [BugTypeEnum.bug]: "Bug",
    [BugTypeEnum.feature]: "Fonctionnalité",
    [BugTypeEnum.suggestion]: "Suggestion",
}

export const bugSeverityLabelMap: Record<string,string> = {
    [BugSeverityEnum.low]: "Pas pressé",
    [BugSeverityEnum.medium]: "Génant: Un peu génant mais peu d'influence sur mon travail",
    [BugSeverityEnum.high]: "Ralentissant: Ne me bloque pas mais me ralentit fortement",
    [BugSeverityEnum.critical]: "Bloquant: je suis bloqué(e) dans mon travail",
}

export const mileageSourceLabelMap: Record<SourceEnum, string> = {
    [SourceEnum.contract]: "Contrat (historique)",
    [SourceEnum.contract_start]: "Régularisation à la création du contrat",
    [SourceEnum.contract_end]: "Clôture du contrat",
    [SourceEnum.intervention]: "Fiche d'intervention",
    [SourceEnum.inspection]: "Fiche de contrôle",
    [SourceEnum.correction]: "Correction",
    [SourceEnum.migration]: "Migration initiale",
    [SourceEnum.creation]: "Création du véhicule",
    [SourceEnum.manual_edit]: "Modification manuelle",
    [SourceEnum.technical_control]: "Contrôle technique",
};

// ── Contrôles techniques (story 4.1) ──
export const technicalControlKindLabelMap: Record<TechnicalControlKindEnum, string> = {
    [TechnicalControlKindEnum.periodic]: "CT périodique",
    [TechnicalControlKindEnum.counter_visit]: "Contre-visite",
};

export const technicalControlResultLabelMap: Record<TechnicalControlResultEnum, string> = {
    [TechnicalControlResultEnum.favorable]: "Favorable",
    [TechnicalControlResultEnum.major_defects]: "Défavorable — défaillances majeures",
    [TechnicalControlResultEnum.critical_defects]: "Défavorable — défaillances critiques",
};

/** Code officiel du résultat, imprimé sur le procès-verbal. */
export const technicalControlResultCodeMap: Record<TechnicalControlResultEnum, string> = {
    [TechnicalControlResultEnum.favorable]: "A",
    [TechnicalControlResultEnum.major_defects]: "S",
    [TechnicalControlResultEnum.critical_defects]: "R",
};

export const technicalControlResultColorMap: Record<TechnicalControlResultEnum, string> = {
    [TechnicalControlResultEnum.favorable]: "teal",
    [TechnicalControlResultEnum.major_defects]: "orange",
    [TechnicalControlResultEnum.critical_defects]: "red",
};

export const defectSeverityLabelMap: Record<DefectSeverityEnum, string> = {
    [DefectSeverityEnum.critical]: "Critique",
    [DefectSeverityEnum.major]: "Majeure",
    [DefectSeverityEnum.minor]: "Mineure",
};

export const StatusConsideredOngoing = [ContractStatusEnum.pending,ContractStatusEnum.over,ContractStatusEnum.waiting];


export function capitalizeFirstLetter(string: string) {
    return string.charAt(0).toUpperCase() + string.slice(1);
}

export function humanizeDate(date: string) {
    return new Date(date).toLocaleDateString('fr-FR');
}

/** « Aujourd'hui, 06:00 », « Hier, 16:42 » ou « 08/12/2026, 11:15 ». */
export function humanizeDateTime(date: string) {
    const day = dayjs(date), today = dayjs().startOf('day');
    const prefix = day.isSame(today, 'day') ? "Aujourd'hui" : day.isSame(today.subtract(1, 'day'), 'day') ? 'Hier' : humanizeDate(date);
    return `${prefix}, ${day.format('HH:mm')}`;
}

export function humanizeNumber(number: number) {
    return number.toLocaleString('fr-FR');
}

export function plural(count: number, singular: string, pluralForm: string) {
    return count > 1 ? pluralForm : singular;
}

export function humanizeFirstName(name: string | undefined){
    if (!name) return '';
    return capitalizeFirstLetter(name.toLowerCase());
}

export function humanizeLastName(name: string | undefined){
    if (!name) return '';
    return name.toUpperCase();
}

export const downloadInBrowser = (
    content: string,
    type?: string,
) => {
    if (typeof window === "undefined") {
        return;
    }

    const blob = new Blob([content], { type });

    const link = document.createElement("a");
    link.setAttribute("visibility", "hidden");
    //link.download = filename;
    link.target = "_blank";
    const blobUrl = URL.createObjectURL(blob);
    link.href = blobUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // As per documentation, call URL.revokeObjectURL to remove the blob from memory.
    setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
    });
};

/** Un PDF est généré à la demande et peut être long : il échappe au délai de 20 s des lectures (story 6.2). */
const PDF_TIMEOUT_MS = 120_000;

export const openPdfInNewTab = async (pdfUrl: string) => {
    try{
        const pdfData = await axiosInstance["get"](pdfUrl, {timeout: PDF_TIMEOUT_MS});

        downloadInBrowser(pdfData.data, "application/pdf");
    }catch (e){
        console.error(e);
        // Sans réseau, le bouton ne ferait rien : on le dit
        const network = networkErrorNotification(e);
        if (network) showNotification({color: "red", ...network});
    }
}


/**
 * Parse a date string in the fr format (DD/MM/YYYY) to a Date object
 * @param input
 */
const dateParser: DateInputProps['dateParser'] = (input) => {
    //pars the date in the format DD/MM/YYYY using dayjs
    return input ? new Date(input) : null;
}
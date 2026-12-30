import { ReactNode } from "react";
import { Center, Loader } from "@mantine/core";
import useAccessControl from "../hooks/useAccessControl";
import { PermissionType } from "../types/PermissionType";
import { ErrorComponent } from "./ErrorComponent";
import { RightsUnavailable } from "./network/RightsUnavailable";

/**
 * Garde de route : sans la permission, une page d'erreur au lieu de la page (dont l'API refuserait les données en 403).
 * Le menu masque déjà ces pages ; ceci couvre l'accès par URL ou par un lien.
 */
const RequirePermission = ({ permKey, children }: { permKey: PermissionType | PermissionType[]; children: ReactNode }) => {
    const { isAuthorized, isLoading, rightsFailure } = useAccessControl();
    // Droits introuvables : chaque cas son message, jamais un rond sans fin (story 6.2)
    if (rightsFailure) return <RightsUnavailable failure={rightsFailure} />;
    if (isLoading) return <Center h="60vh"><Loader /></Center>;
    if (!isAuthorized(permKey)) return <ErrorComponent errorMessage="Vous n'avez pas accès à cette page" />;
    return <>{children}</>;
};

export default RequirePermission;

import { ReactNode } from "react";
import { Center, Loader } from "@mantine/core";
import useAccessControl from "../hooks/useAccessControl";
import { PermissionType } from "../types/PermissionType";
import { ErrorComponent } from "./ErrorComponent";

/**
 * Garde de route : sans la permission, une page d'erreur au lieu de la page (dont l'API refuserait les données en 403).
 * Le menu masque déjà ces pages ; ceci couvre l'accès par URL ou par un lien.
 */
const RequirePermission = ({ permKey, children }: { permKey: PermissionType | PermissionType[]; children: ReactNode }) => {
    const { isAuthorized, isLoading } = useAccessControl();
    if (isLoading) return <Center h="60vh"><Loader /></Center>;
    if (!isAuthorized(permKey)) return <ErrorComponent errorMessage="Vous n'avez pas accès à cette page" />;
    return <>{children}</>;
};

export default RequirePermission;

import {useEffect, useRef, useState} from "react";
import {Alert, Button, LoadingOverlay, Table, Text} from "@mantine/core";
import {notifications} from "@mantine/notifications";
import {IconBan, IconInfoCircle} from "@tabler/icons-react";
import {BaseKey, HttpError, useApiUrl, useCustom, useCustomMutation, useGo} from "@refinedev/core";
import {contractStatusLabelMap, humanizeNumber, vehicleStatusLabelMap} from "../../constants";
import {CancelEndContract, CancelEndRefusal} from "../../types/contract";
import {VehicleStatusEnum} from "../../types/schema.d";
import useRefreshContractData from "../../hooks/contract/useRefreshContractData";
import {getErrorBody} from "../../utils/apiError";
import {networkFailure} from "../../utils/networkError";
import ContractDialog from "./ContractDialog";
import ContractIdentity from "./ContractIdentity";

/** Données qui changent si la clôture est annulée : libellé, maintenant, après. */
const getChanges = (contract: CancelEndContract): [string, string, string][] => {
    const km = (value: number) => `${humanizeNumber(value)} km`;
    const euros = (value: number | null) => value === null ? "" : `${humanizeNumber(value)} €`;
    const rows: [string, string, string][] = [
        ["Contrat", contractStatusLabelMap[contract.status], contractStatusLabelMap[contract.restored_status ?? ""]],
        ["Véhicule", vehicleStatusLabelMap[contract.vehicle.status ?? ""], vehicleStatusLabelMap[VehicleStatusEnum.rented]],
        ["Compteur", km(contract.vehicle.kilometer), km(contract.restored_vehicle_kilometer)],
        ["Prix", euros(contract.price), euros(contract.restored_price)],
        ["Remise", euros(contract.discount), euros(contract.restored_discount)],
        ["Caution", euros(contract.deposit), euros(contract.restored_deposit)],
    ];
    return rows.filter(([, now, after]) => now !== after);
};

const CancelEndContractModal = ({contractId, onClose}: {contractId: BaseKey | undefined, onClose: () => void}) => {
    const apiUrl = useApiUrl();
    const go = useGo();
    const refreshContractData = useRefreshContractData();
    const [postRefusal, setPostRefusal] = useState<Partial<CancelEndRefusal>>();

    const opened = contractId !== undefined;
    // Le contenu reste affiché pendant l'animation de fermeture
    const shownId = useRef(contractId);
    if (opened) shownId.current = contractId;
    const url = `${apiUrl}/contract/${shownId.current}/cancel-end/`;

    const {data, isFetching, isError} = useCustom<CancelEndContract, HttpError>({
        url,
        method: "get",
        queryOptions: {enabled: opened, staleTime: 0, cacheTime: 0, keepPreviousData: false},
        errorNotification: false,
    });
    const {mutateAsync, isLoading: isSubmitting} = useCustomMutation();

    useEffect(() => {
        if (opened) setPostRefusal(undefined);
    }, [contractId]);

    const contract = isFetching ? undefined : data?.data;
    const refusal = postRefusal ?? contract?.refusal ?? (isError ? {error: "Impossible de charger ce contrat. Fermez la fenêtre et réessayez."} : undefined);

    const cancelEnd = async () => {
        setPostRefusal(undefined);
        try {
            await mutateAsync({url, method: "post", values: {}, successNotification: false, errorNotification: false});
        } catch (error) {
            const body = getErrorBody(error) as CancelEndRefusal | undefined;
            const failure = networkFailure(error);
            if (failure === "unknown") {
                // Réponse perdue : l'annulation est peut-être passée, le contrat est relu (story 6.2)
                setPostRefusal({error: "Réponse non reçue. L'annulation est peut-être passée. Vérifiez le contrat avant de recommencer."});
                refreshContractData();
                return;
            }
            setPostRefusal(body ?? {error: failure === "not_sent"
                ? "Pas de réseau. Rien n'a été enregistré. Réessayez quand il revient."
                : "La clôture n'a pas été annulée. Vérifiez la connexion et réessayez."});
            return;
        }
        onClose();
        refreshContractData();
        notifications.show({
            title: "Clôture annulée",
            message: `Le contrat n° ${contractId} est de nouveau en cours.`,
            color: "teal",
            withBorder: true,
        });
    };

    // Sans code, c'est un échec technique : on peut réessayer
    const isRefused = !!refusal?.code || isError;

    return (
        <ContractDialog
            opened={opened}
            onClose={onClose}
            title={refusal?.code ? "Annulation impossible" : "Annuler la clôture"}
            footer={<>
                <Button variant="default" onClick={onClose}>{isRefused ? "Fermer" : "Laisser clôturé"}</Button>
                {!isRefused && <Button onClick={cancelEnd} loading={isSubmitting} disabled={!contract}>Annuler la clôture</Button>}
                {refusal?.contract_id && (
                    <Button onClick={() => {onClose(); go({to: `/contract/${refusal.contract_id}`})}}>Voir le contrat n° {refusal.contract_id}</Button>
                )}
            </>}
        >
            <LoadingOverlay visible={opened && !contract && !isError}/>
            {contract && <ContractIdentity contract={contract}/>}
            {refusal && <Alert color="red" icon={<IconBan/>}>{refusal.error}</Alert>}

            {contract && !isRefused && <>
                <Text size="sm">Le contrat reprend comme avant la clôture :</Text>
                <Table>
                    <Table.Thead>
                        <Table.Tr><Table.Th/><Table.Th>Maintenant</Table.Th><Table.Th>Après annulation</Table.Th></Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {getChanges(contract).map(([label, now, after]) => (
                            <Table.Tr key={label}>
                                <Table.Th scope="row" fw={400}>{label}</Table.Th>
                                <Table.Td>{now}</Table.Td>
                                <Table.Td fw={700}>{after}</Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
                <Alert color="gray" icon={<IconInfoCircle/>}>
                    {contract.payments_sum > 0 && `Les paiements déjà enregistrés (${humanizeNumber(contract.payments_sum)} €) sont conservés. `}
                    Si le bilan de participation a déjà été remis au bénéficiaire, il faudra lui en donner un nouveau après la prochaine clôture.
                </Alert>
            </>}
        </ContractDialog>
    );
};

export default CancelEndContractModal;

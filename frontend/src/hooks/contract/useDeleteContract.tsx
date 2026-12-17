import {Text} from "@mantine/core";
import {openConfirmModal} from "@mantine/modals";
import {BaseKey, useDelete, useGo} from "@refinedev/core";
import useRefreshContractData from "./useRefreshContractData";

const useDeleteContract = () => {
    const { mutate } = useDelete();
    const go = useGo();
    // La suppression peut changer le kilométrage et le statut du véhicule
    const refreshContractData = useRefreshContractData();

    /** Demande confirmation, supprime le contrat puis revient à la liste. */
    const askToDeleteContract = (contractId: BaseKey, onDeleted?: () => void) => {
        openConfirmModal({
            title: "Supprimer le contrat",
            children: (
                <Text size="sm">
                    Êtes-vous sûr de vouloir supprimer ce contrat ? <br/>
                    Cette action est <b><u>irréversible</u></b>.
                </Text>
            ),
            labels: {confirm: "Supprimer", cancel: "Annuler"},
            confirmProps: {color: "red"},
            zIndex: 300, // au-dessus de la fenêtre de clôture
            onConfirm: () => {
                mutate({
                    resource: "contract",
                    id: contractId
                }, {
                    onSuccess: () => {
                        refreshContractData();
                        onDeleted?.();
                        go({to: "/contract"})
                    }
                });
            }
        })
    }

    return {askToDeleteContract};
}

export default useDeleteContract;

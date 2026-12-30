import {BaseKey, useUpdate, useApiUrl} from "@refinedev/core";
import {Button, ButtonProps, Loader} from "@mantine/core";
import {closeAllModals, openConfirmModal, openModal} from "@mantine/modals";
import {axiosInstance} from "../providers/rest-data-provider/utils";
import ContractBadge from "./contract/ContractBadge";
import {showNotification} from "@mantine/notifications";
import {isNetworkError} from "../utils/networkError";

const ArchiveButton = ({ id, ressource, modalContent, ...otherProps }: { id: BaseKey | undefined; ressource: string, modalContent: React.ReactNode } & ButtonProps) => {

    const apiUrl = useApiUrl();

    const {mutate, isLoading} = useUpdate()


    const showErrorModal = (validation_data:any) => {
        const detailsNode = validation_data.details.map((detail: any, index:number) => {
            return (
                <p key={index}><ContractBadge contract={detail.contract}/></p>
            )
        })
        const children = (
            <div>
                <p>Vous ne pouvez pas archiver cet élément</p>
                <p>{validation_data.message}</p>
                {detailsNode.length > 0 && (<>
                    <p>Details:</p>
                    <div>
                        {detailsNode}
                    </div>
                </>)}

                <Button fullWidth onClick={()=>closeAllModals()} mt="md">
                    Fermer
                </Button>
            </div>
        )

        openModal({
            title: "Erreur",
            children: children,
        })
    }

    const showArchiveModal = () => {
        openConfirmModal({
            title: "Archiver",
            children:  modalContent,
            labels: {
                cancel: "Annuler",
                confirm: "Archiver"
            },

            onConfirm: () => {
                if(!id) return;
                mutate({
                    resource: ressource,
                    id: id,
                    meta:{
                        special_action: "archive"
                    },
                    values: {},
                })
            },
        })
    }

    const showModal = async () => {

        let data;
        try {
            ({data} = await axiosInstance.get(`${apiUrl}/${ressource}/${id}/archive`));
        } catch (error) {
            // Sans réponse, le bouton ne restait pas muet (story 6.2) : rien n'est archivé, on le dit
            showNotification({
                color: "red",
                title: isNetworkError(error) ? (navigator.onLine ? "Serveur injoignable" : "Pas de réseau") : "Archivage impossible",
                message: "Rien n'a été archivé.",
            });
            return;
        }


        if (!data) showArchiveModal();
        else if (data.can_archive === false) {
            showErrorModal(data)
        }else{
            showArchiveModal()
        }

    }


    return (
        <Button onClick={showModal} {...otherProps}>
            {isLoading ? <Loader size="xs"/> : "Archiver"}
        </Button>
    )
}

export default ArchiveButton;

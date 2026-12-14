import {CompleteContract, Contract} from "../../types/contract";
import {ActionIcon, Menu, Text} from "@mantine/core";
import {IconDots} from "@tabler/icons-react";
import {ContractStatusEnum} from "../../types/schema.d";
import {useApiUrl, useResource, useInvalidate} from "@refinedev/core";
import {openConfirmModal} from "@mantine/modals";
import {axiosInstance} from "../../providers/rest-data-provider/utils";
import usePayContract from "../../hooks/contract/usePayContract";
import {useState} from "react";
import useCancelEndWindow from "../../hooks/contract/useCancelEndWindow";
import CancelEndContractModal from "./CancelEndContractModal";

const ContractExtraActionMenu = ({contract, showEndModal}: {contract: Contract | CompleteContract,showEndModal: (id: number)=>any}) => {

    const apiUrl = useApiUrl();
    const {resource} = useResource()

    const invalidate = useInvalidate()
    const {handlePayContract} = usePayContract()
    const cancelEndMinutesLeft = useCancelEndWindow(contract)
    const [isCancelEndOpened, setCancelEndOpened] = useState(false)


    const openModal = async () => {

        openConfirmModal({
            title: "Marquer le contrat comme payé",
            children: (
                <Text>Êtes-vous certain de vouloir marquer ce contrat comme payé ?</Text>
            ),
            labels: {confirm: "Oui", cancel: "Non"},
            onConfirm: () => {handlePayContract(contract.id)}
        });

    };

    const endContractItem = (
        <Menu.Item onClick={(e) => {e.stopPropagation(); showEndModal(contract.id)}}>
            Clôturer
        </Menu.Item>
    )

    const payContractItem = (
        <Menu.Item onClick={(e)=>{e.stopPropagation(); openModal}}>
            Marquer comme payé
        </Menu.Item>
    )

    const cancelEndItem = (
        <Menu.Item onClick={(e) => {e.stopPropagation(); setCancelEndOpened(true)}}>
            Annuler la clôture
        </Menu.Item>
    )

    const getContractPDFItem = (
        <Menu.Item component="a" href={`${apiUrl}/${resource?.name}/${contract.id}/get_contract_pdf/`} target="_blank" onClick={(e)=>{e.stopPropagation(); openModal()}}>
            Télécharger le contrat
        </Menu.Item>
    )


    return (
        // Un clic dans la fenêtre ne doit pas ouvrir la ligne du tableau
        <span onClick={(e) => e.stopPropagation()}>
        <Menu>
            <Menu.Target>
                <ActionIcon variant="subtle" color="blue" onClick={(e)=>e.stopPropagation()}>
                    <IconDots size={25} />
                </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
                {contract.status === ContractStatusEnum.over || contract.status === ContractStatusEnum.payed ? getContractPDFItem : endContractItem}
                {contract.status === ContractStatusEnum.over ? payContractItem : ""}
                {cancelEndMinutesLeft > 0 && cancelEndItem}
            </Menu.Dropdown>
        </Menu>
        <CancelEndContractModal contractId={isCancelEndOpened ? contract.id : undefined} onClose={() => setCancelEndOpened(false)}/>
        </span>
    )
}

export default ContractExtraActionMenu;
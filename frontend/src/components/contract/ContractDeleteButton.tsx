import {Button} from "@mantine/core";
import {Contract} from "../../types/contract";
import CanAccess from "../CanAccess";
import useDeleteContract from "../../hooks/contract/useDeleteContract";

const ContractDeleteButton = ({ contract }: { contract: Contract | undefined }) => {

    const {askToDeleteContract} = useDeleteContract();


    if (!contract) return null;

    //Check if the contract has been created more than 15 minutes ago
    //If yes, don't show the button
    const creationDate = new Date(contract.created_at);
    const now = new Date();
    const diff = now.getTime() - creationDate.getTime();
    const diffMinutes = diff / (1000 * 60);
    if (diffMinutes > 15) {
        return null;
    }
    // Un contrat clôturé ne se supprime pas : on annule d'abord la clôture
    if (contract.status !== "pending" && contract.status !== "waiting") {
        return null;
    }

    return (
        <CanAccess permKey={"api.delete_contract"}>
            <Button
                color="red"
                onClick={() => askToDeleteContract(contract.id)}
            >
                Supprimer
            </Button>
        </CanAccess>
    )
}

export default ContractDeleteButton;

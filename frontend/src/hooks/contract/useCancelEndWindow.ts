import {useEffect, useState} from "react";
import {Contract} from "../../types/contract";
import {ContractStatusEnum} from "../../types/schema.d";
import {cancelEndMinutesLeft} from "../../utils/endContract";
import useAccessControl from "../useAccessControl";

/** Minutes restantes pour annuler la clôture de ce contrat, 0 si l'utilisateur ne peut pas ou plus le faire. */
const useCancelEndWindow = (contract: Contract | undefined) => {
    const {isAuthorized} = useAccessControl();
    const [, refresh] = useState(0);

    const isEnded = contract?.status === ContractStatusEnum.over || contract?.status === ContractStatusEnum.payed;
    const minutesLeft = isEnded && !contract.archived && isAuthorized("api.delete_contract")
        ? cancelEndMinutesLeft(contract.ended_at)
        : 0;
    const isOpen = minutesLeft > 0;

    useEffect(() => {
        if(!isOpen) return;
        const interval = setInterval(() => refresh((count) => count + 1), 15000);
        return () => clearInterval(interval);
    }, [isOpen]);

    return minutesLeft;
};

export default useCancelEndWindow;

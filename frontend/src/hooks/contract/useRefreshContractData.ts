import {useInvalidate} from "@refinedev/core";
import {useQueryClient} from "@tanstack/react-query";

/** Recharge ce qui dépend de la clôture d'un contrat : contrats, véhicules et résumé des paiements. */
const useRefreshContractData = () => {
    const invalidate = useInvalidate();
    const queryClient = useQueryClient();

    return () => {
        invalidate({resource: "contract", invalidates: ["resourceAll"]});
        invalidate({resource: "vehicle", invalidates: ["resourceAll"]});
        queryClient.invalidateQueries(["contract-payment-summary"]);
    };
};

export default useRefreshContractData;

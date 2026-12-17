import {useInvalidate} from "@refinedev/core";
import {useQueryClient} from "@tanstack/react-query";

/** Recharge ce qui dépend de la clôture d'un contrat : contrats, véhicules, paiements, entretien et historique kilométrique. */
const useRefreshContractData = () => {
    const invalidate = useInvalidate();
    const queryClient = useQueryClient();

    return () => {
        invalidate({resource: "contract", invalidates: ["resourceAll"]});
        invalidate({resource: "vehicle", invalidates: ["resourceAll"]});
        invalidate({resource: "garage/maintenance", invalidates: ["resourceAll"]});
        queryClient.invalidateQueries(["contract-payment-summary"]);
        // La ressource de l'historique porte l'id du véhicule : ["data", "default", "garage/mileage/12", …]
        queryClient.invalidateQueries({predicate: ({queryKey}) => String(queryKey[2]).startsWith("garage/mileage/")});
    };
};

export default useRefreshContractData;

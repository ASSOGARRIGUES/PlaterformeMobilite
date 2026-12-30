import {useEffect, useRef, useState} from "react";
import {Button, Text} from "@mantine/core";
import {useForm} from "@mantine/form";
import {notifications} from "@mantine/notifications";
import {BaseKey, HttpError, useOne, useUpdate} from "@refinedev/core";
import {EndContract} from "../types/contract";
import {getTrip, isRecentContract} from "../utils/endContract";
import {EndWarningOutcome, reportEndWarning, SeenWarnings} from "../utils/reportEndWarning";
import {getErrorBody} from "../utils/apiError";
import useAccessControl from "./useAccessControl";
import useRefreshContractData from "./contract/useRefreshContractData";
import {networkFailure} from "../utils/networkError";

const NOTIFICATION_ID = "contract-ended";

type EndContractFormValues = {
    price: number | string,
    deposit: number | string,
    discount: number | string,
    end_kilometer: number | string,
};

export type UseEndContractFormType = ReturnType<typeof useEndContractForm>;

const useEndContractForm = () => {
    const [contractId, setContractId] = useState<BaseKey>();
    const [visible, setVisible] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    const [refusal, setRefusal] = useState<{message: string, final: boolean}>();
    const [cancelId, setCancelId] = useState<BaseKey>();

    const initialized = useRef(false);
    const seen = useRef<SeenWarnings>({recent: false});

    const refreshContractData = useRefreshContractData();
    const {isAuthorized} = useAccessControl();
    const {mutateAsync, isLoading: isSubmitting} = useUpdate<EndContract, HttpError>();

    const {data, isFetching, isError} = useOne<EndContract, HttpError>({
        resource: "contract",
        id: contractId,
        meta: {special_action: "end"},
        queryOptions: {enabled: visible && contractId !== undefined, staleTime: 0, cacheTime: 0, keepPreviousData: false},
    });
    // Ne jamais montrer le contrat ouvert précédemment
    const contract = data?.data && String(data.data.id) === String(contractId) ? data.data : undefined;

    const form = useForm<EndContractFormValues>({
        initialValues: {price: "", deposit: "", discount: "", end_kilometer: ""},
        validateInputOnBlur: true,

        validate: {
            deposit: (value) => {
                if(value === "") return "La caution est obligatoire";
            },
            price: (value) => {
                if(value === "") return "Le prix est obligatoire";
            },
            discount: (value) => {
                if(value === "") return "La remise est obligatoire";
            },
            end_kilometer: (value) => {
                if(value === "") {
                    return "Le kilométrage de fin est obligatoire";
                }else if(contract && Number(value) < contract.start_kilometer) {
                    return `Le kilométrage de fin ne peut pas être inférieur au kilométrage de début (${contract.start_kilometer} km)`;
                }else if(contract && Number(value) < contract.vehicle_kilometer) {
                    return `Le kilométrage de fin ne peut pas être inférieur au kilométrage du véhicule (${contract.vehicle_kilometer} km)`;
                }
            },
        }
    })

    useEffect(() => {
        // Une seule fois par ouverture : un rechargement en cours de saisie n'efface rien
        if(!visible || !contract || isFetching || initialized.current) return;
        initialized.current = true;
        form.setValues({price: contract.price, deposit: contract.deposit, discount: contract.discount, end_kilometer: ""});
    }, [visible, contract, isFetching]);

    const {end_kilometer} = form.values;
    const trip = contract && end_kilometer !== "" && Number(end_kilometer) >= contract.start_kilometer
        ? getTrip(contract.start_date, contract.start_kilometer, Number(end_kilometer))
        : undefined;
    const isRecent = contract ? isRecentContract(contract.created_at) : false;
    const isUnusual = trip?.isUnusual ?? false;

    useEffect(() => {
        // Une nouvelle alerte de kilométrage redemande la confirmation
        if(isUnusual) setConfirmed(false);
    }, [isUnusual]);

    useEffect(() => {
        if(!visible) return;
        if(isRecent) seen.current.recent = true;
        if(trip?.isUnusual) seen.current.unusualTrip = trip;
    }, [visible, isRecent, trip?.kmPerDay]);

    // Le bouton de la notification ouvre une fenêtre de cette page
    useEffect(() => () => {notifications.hide(NOTIFICATION_ID)}, []);

    const show = (id: BaseKey | undefined) => {
        initialized.current = false;
        seen.current = {recent: false};
        form.reset();
        setConfirmed(false);
        setRefusal(undefined);
        setContractId(id);
        setVisible(true);
    }

    const finish = (outcome: EndWarningOutcome) => {
        if(contractId !== undefined) reportEndWarning(contractId, seen.current, outcome);
        seen.current = {recent: false};
        setVisible(false);
    }

    const notifyEnded = (ended: EndContract) => {
        notifications.hide(NOTIFICATION_ID);
        notifications.show({
            id: NOTIFICATION_ID,
            title: `Contrat n° ${ended.id} clôturé`,
            message: (
                <>
                    <Text size="sm">
                        {ended.vehicle.fleet_id} - {ended.vehicle.brand} {ended.vehicle.modele},{" "}
                        <span className="sentry-mask">{ended.beneficiary.first_name} {ended.beneficiary.last_name}</span>
                    </Text>
                    {isAuthorized("api.delete_contract") && (
                        <Button size="xs" mt="xs" variant="default" onClick={() => {
                            notifications.hide(NOTIFICATION_ID);
                            setCancelId(ended.id);
                        }}>
                            Annuler la clôture
                        </Button>
                    )}
                </>
            ),
            color: "teal",
            withBorder: true,
            autoClose: 20000,
        });
    }

    const submit = form.onSubmit(async (values) => {
        if(!contract || isSubmitting) return;
        setRefusal(undefined);
        try {
            await mutateAsync({
                resource: "contract",
                id: contract.id,
                values,
                meta: {special_action: "end"},
                successNotification: false,
                errorNotification: false,
            });
        } catch (error) {
            const {error: message, ...fieldErrors} = getErrorBody(error) ?? {};
            if(typeof message === "string") {
                setRefusal({message, final: true});
                // Contrat déjà clôturé par quelqu'un d'autre : la page derrière n'est plus à jour
                refreshContractData();
            } else if(Object.keys(fieldErrors).length > 0) {
                form.setErrors(fieldErrors as Record<string, string[]>);
            } else if(networkFailure(error) === "unknown") {
                // Réponse perdue : la clôture est peut-être passée, la page derrière est relue (story 6.2)
                setRefusal({message: "Réponse non reçue. La clôture est peut-être passée. Vérifiez le contrat avant de recommencer.", final: false});
                refreshContractData();
            } else if(networkFailure(error) === "not_sent") {
                setRefusal({message: "Pas de réseau. Rien n'a été enregistré. Réessayez quand il revient.", final: false});
            } else {
                setRefusal({message: "La clôture n'a pas été enregistrée. Vérifiez la connexion et réessayez.", final: false});
            }
            return;
        }
        finish(seen.current.unusualTrip && !isUnusual ? "corrected" : "confirmed");
        refreshContractData();
        notifyEnded(contract);
    })

    return {
        form,
        contract,
        trip,
        isRecent,
        isUnusual,
        confirmed,
        setConfirmed,
        refusal,
        isLoading: !contract && !isError,
        isError,
        isSubmitting,
        canSubmit: !!contract && form.isValid() && !refusal?.final && (confirmed || (!isRecent && !isUnusual)),
        modal: {visible, show, submit, close: () => finish("abandoned"), onDeleted: () => finish("deleted")},
        cancelEnd: {contractId: cancelId, close: () => setCancelId(undefined)},
    };
}

export default useEndContractForm;

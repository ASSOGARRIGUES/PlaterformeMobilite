import { useState } from "react";
import { useApiUrl, useCustomMutation, useInvalidate } from "@refinedev/core";
import { closeAllModals, openModal } from "@mantine/modals";
import { Button, NumberInput, Stack, Textarea } from "@mantine/core";
import { MileageEntry, MileageCorrectionPayload } from "../../types/garage";
import useAccessControl from "../useAccessControl";
import { NetworkErrorAlert, unlessNetworkError } from "../../components/network/NetworkErrorAlert";

type CorrectionFormProps = {
    initialValue: number;
    onSubmit: (value: number, reason: string) => Promise<unknown>;
};

/** L'envoi est suivi ici : la fenêtre (openModal) ne voit pas l'état du hook qui l'a ouverte (story 6.2). */
const CorrectionForm = ({ initialValue, onSubmit }: CorrectionFormProps) => {
    const [value, setValue] = useState<number | "">(initialValue);
    const [reason, setReason] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<unknown>();

    const submit = async () => {
        setLoading(true);
        setError(undefined);
        try {
            await onSubmit(value as number, reason);
        } catch (e) {
            setError(e);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Stack>
            <NumberInput
                label="Nouveau kilométrage"
                value={value}
                onChange={(v) => setValue(v === "" ? "" : Number(v))}
                min={0}
            />
            <Textarea
                label="Raison de la correction"
                required
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
            />
            <NetworkErrorAlert error={error} pending={loading} />
            <Button
                onClick={submit}
                disabled={!reason.trim() || value === ""}
                loading={loading}
            >
                Valider
            </Button>
        </Stack>
    );
};

export const useMileageCorrection = (vehicleId: number) => {
    const apiUrl = useApiUrl();
    const { mutateAsync } = useCustomMutation<MileageEntry>();
    const invalidate = useInvalidate();
    const { isAuthorized } = useAccessControl();

    const openCorrectionModal = (entry: MileageEntry) => {
        openModal({
            title: "Corriger le kilométrage",
            children: (
                <CorrectionForm
                    initialValue={entry.value}
                    onSubmit={(newValue, newReason) =>
                        mutateAsync({
                            url: `${apiUrl}/garage/mileage/${vehicleId}/correct/`,
                            method: "post",
                            values: { entry: entry.id, value: newValue, reason: newReason } as MileageCorrectionPayload,
                            successNotification: { type: "success", message: "Kilométrage corrigé" },
                            errorNotification: unlessNetworkError,
                        }).then(() => {
                            invalidate({ resource: `garage/mileage/${vehicleId}`, invalidates: ["list"] });
                            invalidate({ resource: "vehicle", id: vehicleId, invalidates: ["detail"] });
                            // Une correction modifie sheet.start_mileage, donc les échéances km (story 2.11)
                            invalidate({ resource: "garage/maintenance", id: vehicleId, invalidates: ["detail"] });
                            // ... et le km affiché des fiches de contrôle (liste et détail), story 3.3
                            invalidate({ resource: "garage/inspection", invalidates: ["resourceAll"] });
                            closeAllModals();
                        })
                    }
                />
            ),
        });
    };

    return {
        openCorrectionModal,
        canCorrect: !!isAuthorized("garage.correct_mileage"),
    };
};

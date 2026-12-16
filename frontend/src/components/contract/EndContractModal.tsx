import {Alert, Anchor, Box, Button, Checkbox, LoadingOverlay, NumberInput, SimpleGrid, Text} from "@mantine/core";
import {IconAlertTriangle, IconCircleX, IconGauge} from "@tabler/icons-react";
import {humanizeNumber} from "../../constants";
import type {UseEndContractFormType} from "../../hooks/useEndContractForm";
import useDeleteContract from "../../hooks/contract/useDeleteContract";
import {minutesSince} from "../../utils/endContract";
import CanAccess from "../CanAccess";
import CancelEndContractModal from "./CancelEndContractModal";
import ContractDialog from "./ContractDialog";
import ContractIdentity from "./ContractIdentity";
import EndContractSummary from "./EndContractSummary";
import ReturnMaintenanceAlert from "./ReturnMaintenanceAlert";

const FORM_ID = "end-contract-form";

const EndContractModal = ({
                              form,
                              contract,
                              trip,
                              isRecent,
                              isUnusual,
                              confirmed,
                              setConfirmed,
                              refusal,
                              isLoading,
                              isError,
                              isSubmitting,
                              canSubmit,
                              modal,
                              cancelEnd,
                          }: UseEndContractFormType) => {

    const {askToDeleteContract} = useDeleteContract();
    const amountProps = {suffix: " €", allowNegative: false, allowDecimal: false, hideControls: true, inputMode: "numeric"} as const;

    return (
        <>
            <ContractDialog
                opened={modal.visible}
                onClose={modal.close}
                title="Clôturer le contrat"
                footer={<>
                    <Button variant="default" onClick={modal.close}>Ne pas clôturer</Button>
                    <Button color="red" type="submit" form={FORM_ID} disabled={!canSubmit} loading={isSubmitting}>Clôturer le contrat</Button>
                </>}
            >
                <LoadingOverlay visible={isLoading}/>
                {isError && <Alert color="red" icon={<IconCircleX/>}>Impossible de charger ce contrat. Fermez la fenêtre et réessayez.</Alert>}

                {contract && <>
                    <ContractIdentity contract={contract}/>

                    {refusal && <Alert color="red" icon={<IconCircleX/>}>{refusal.message}</Alert>}

                    {isRecent && (
                        <Alert color="orange" icon={<IconAlertTriangle/>} title={`Ce contrat vient d'être créé, il y a ${Math.max(0, Math.floor(minutesSince(contract.created_at)))} min`}>
                            Vérifiez que ce n'est pas un autre contrat que vous vouliez clôturer.
                            <CanAccess permKey="api.delete_contract">
                                <Text size="sm" mt={4}>
                                    S'il a été créé par erreur :{" "}
                                    <Anchor component="button" type="button" size="sm" c="red.9" underline="always" onClick={() => askToDeleteContract(contract.id, modal.onDeleted)}>
                                        supprimer ce contrat
                                    </Anchor>
                                </Text>
                            </CanAccess>
                        </Alert>
                    )}

                    <form id={FORM_ID} onSubmit={modal.submit}>
                        <NumberInput
                            label="Kilométrage au retour"
                            suffix=" km"
                            thousandSeparator=" "
                            allowNegative={false}
                            allowDecimal={false}
                            hideControls
                            inputMode="numeric"
                            {...form.getInputProps("end_kilometer")}
                        />
                        <Text size="sm" c="gray.7" mt={4}>
                            Au départ : {humanizeNumber(contract.start_kilometer)} km
                            {trip && <> · {humanizeNumber(trip.kmPerDay)} km par jour en moyenne</>}
                        </Text>

                        {isUnusual && trip && (
                            <Alert mt="md" color="orange" icon={<IconGauge/>} title={`${humanizeNumber(trip.kmPerDay)} km par jour, c'est inhabituel`}>
                                {humanizeNumber(trip.distance)} km en {trip.days} jour{trip.days > 1 ? "s" : ""}. Relisez le compteur et vérifiez que c'est le bon véhicule.
                            </Alert>
                        )}

                        {modal.visible && trip && <ReturnMaintenanceAlert contractId={contract.id} endKilometer={form.values.end_kilometer}/>}

                        <EndContractSummary contract={contract} trip={trip}/>

                        <SimpleGrid cols={3} spacing="sm" mt="md">
                            <NumberInput label="Prix" {...amountProps} {...form.getInputProps("price")}/>
                            <NumberInput label="Remise" {...amountProps} {...form.getInputProps("discount")}/>
                            <NumberInput label="Caution" {...amountProps} {...form.getInputProps("deposit")}/>
                        </SimpleGrid>

                        {(isRecent || isUnusual) && (
                            <Box mt="md">
                                <Checkbox
                                    checked={confirmed}
                                    onChange={(e) => setConfirmed(e.currentTarget.checked)}
                                    label={isUnusual ? "J'ai vérifié : c'est le bon contrat et le bon kilométrage" : "J'ai vérifié : c'est le bon contrat"}
                                />
                            </Box>
                        )}
                    </form>
                </>}
            </ContractDialog>

            <CancelEndContractModal contractId={cancelEnd.contractId} onClose={cancelEnd.close}/>
        </>
    );
}

export default EndContractModal;

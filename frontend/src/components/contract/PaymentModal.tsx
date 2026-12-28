import React from "react";
import {useFormNetwork} from "../network/useFormNetwork";
import {Box, Divider, LoadingOverlay, Modal, NumberInput, Select, Stack, TextInput, Title, Fieldset} from "@mantine/core";
import {SaveButton} from "../SaveButton";
import {PaymentModeEnum} from "../../types/schema.d";
import {paymentModeLabelMap} from "../../constants";
import {PaymentModalReturnType} from "../../hooks/contract/usePaymentModalForm";
import PaymentSummary from "./PaymentSummary";

const PaymentModal : React.FC<
    PaymentModalReturnType
> = ({
         getInputProps,
         contract,
         errors,
         modal: { visible, close, title },
         saveButtonProps,
         refineCore
     }) => {

    const paymentModeOptions = Object.values(PaymentModeEnum).map((mode) => ({ value: mode, label: paymentModeLabelMap[mode] }));

    const paymentModeInputProps = getInputProps("mode");

    // Story 6.2 : pas de voile sans fin hors ligne ; message réseau au-dessus du bouton
    const network = useFormNetwork(refineCore, "L'enregistrement est peut-être passé. Vérifiez la liste des paiements avant de recommencer.");

    return (
        <Modal opened={visible} onClose={close} title={"Edition paiements"}>
            <LoadingOverlay visible={network.overlay} overlayProps={{blur: 2}} />
            {network.unavailable}
            {/* Fiche pas lue faute de réseau : rien à modifier ni à envoyer, sinon des champs vides écraseraient la fiche */}
            <Fieldset variant="unstyled" disabled={network.blocked}>

            <Stack>
                <Stack>
                    <Title order={5}>Récapitulatif: </Title>
                    <PaymentSummary contract={contract}/>
                </Stack>

                <Divider/>

                <Stack>
                    <NumberInput label="Montant" {...getInputProps("amount")} error={errors.amount} withAsterisk/>

                    <Select label="Mode de paiement" {...paymentModeInputProps} error={errors.mode} data={paymentModeOptions} withAsterisk/>

                    {paymentModeInputProps.value === PaymentModeEnum.check && (
                        <TextInput label="Numéro de chèque" {...getInputProps("check_number")} error={errors.check_number} withAsterisk/>
                    )}

                    {network.alert}
                    <Box mt={8} style={{ display: "flex", justifyContent: "flex-end" }}>
                        <SaveButton {...saveButtonProps} />
                    </Box>
                </Stack>

            </Stack>



            </Fieldset>
        </Modal>
    )

}

export default PaymentModal;
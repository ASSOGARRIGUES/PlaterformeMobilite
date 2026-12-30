import {SaveButton, UseModalFormReturnType} from "@refinedev/mantine";
import {useFormNetwork} from "../network/useFormNetwork";
import React, {useEffect} from "react";
import {BaseRecord, HttpError} from "@refinedev/core";
import {BeneficiaryWritableFields} from "../../types/beneficiary";
import {Box, Group, LoadingOverlay, Modal, TextInput, Fieldset} from "@mantine/core";
import {DateInput, DateValue} from "@mantine/dates";
import dayjs from "dayjs";
import AddressAutocomplete from "./AddressAutocomplete";



const BeneficiaryModal: React.FC<
  UseModalFormReturnType<BaseRecord, HttpError, BeneficiaryWritableFields>
> = ({
    getInputProps,
    setFieldValue,
    errors,
    modal: { visible, close, title },
    saveButtonProps,
    refineCore
}) => {

    const licenseDeliveryDateInputProps = getInputProps("license_delivery_date");

    const [licenseDeliveryDate, setLicenseDeliveryDate] = React.useState<Date | null>(licenseDeliveryDateInputProps.value ? new Date(licenseDeliveryDateInputProps.value) : null);


    useEffect(() => {
        if(!visible) return;
        setLicenseDeliveryDate(licenseDeliveryDateInputProps.value ? new Date(licenseDeliveryDateInputProps.value) : null);
    }, [licenseDeliveryDateInputProps.value, visible]);

    const handleLicenseDeliveryDateChange = (date: DateValue) => {
        setLicenseDeliveryDate(date);
        if(!date) return licenseDeliveryDateInputProps.onChange(undefined);
        licenseDeliveryDateInputProps.onChange(dayjs((date)).format("YYYY-MM-DD"));
    }

    // Story 6.2 : pas de voile sans fin hors ligne ; message réseau au-dessus du bouton
    const network = useFormNetwork(refineCore, "L'enregistrement est peut-être passé. Vérifiez la liste des bénéficiaires avant de recommencer.");

    return (
        <Modal opened={visible} onClose={close} title={title}>
             <LoadingOverlay visible={network.overlay} overlayProps={{blur:2}} />
            {network.unavailable}
            {/* Fiche pas lue faute de réseau : rien à modifier ni à envoyer, sinon des champs vides écraseraient la fiche */}
            <Fieldset variant="unstyled" disabled={network.blocked}>
            <TextInput label="Prénom" {...getInputProps("first_name")} error={errors.first_name} withAsterisk/>
            <TextInput label="Nom" {...getInputProps("last_name")} error={errors.last_name} withAsterisk/>
            <AddressAutocomplete
                label="Adresse"
                {...getInputProps("address")}
                error={errors.address}
                withAsterisk
                onAddressSelect={({ name, city, postcode }) => {
                    setFieldValue("city", city);
                    setFieldValue("postal_code", postcode);
                }}
            />
            <TextInput label="Complement d'adresse" {...getInputProps("address_complement")} error={errors.adress_complement} />

            <Group>
                <TextInput label="Ville" {...getInputProps("city")} error={errors.city} style={{flex:"auto"}} withAsterisk/>
                <TextInput label="Code postal" {...getInputProps("postal_code")} error={errors.postal_code} style={{flex:"auto"}} withAsterisk/>
            </Group>

            <TextInput label="Email" {...getInputProps("email")} error={errors.email} withAsterisk/>
            <TextInput label="Téléphone" {...getInputProps("phone")} error={errors.phone} withAsterisk/>
            <Group grow>
                <TextInput label="Numéro de permis" {...getInputProps("license_number")} error={errors.license_number} />
                <DateInput locale="fr" valueFormat="DD/MM/YYYY" placeholder="Date de délivrance " label="Délivré le" value={licenseDeliveryDate} onChange={handleLicenseDeliveryDateChange} error={errors.license_delivery_date}/>
            </Group>
            {network.alert}
            <Box mt={8} style={{ display: "flex", justifyContent: "flex-end" }}>
                <SaveButton {...saveButtonProps} />
            </Box>
            </Fieldset>
        </Modal>
    );

}

export default BeneficiaryModal;
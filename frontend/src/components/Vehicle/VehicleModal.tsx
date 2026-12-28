import {SaveButton, UseModalFormReturnType} from "@refinedev/mantine";
import {useFormNetwork} from "../network/useFormNetwork";
import React from "react";
import {BaseRecord, HttpError} from "@refinedev/core";
import {Autocomplete, Box, Group, Input, LoadingOverlay, Modal, NumberInput, Select, TextInput, Fieldset} from "@mantine/core";
import {VehicleTransformedFields, VehicleWritableFields} from "../../types/vehicle";
import {FuelTypeEnum, TransmissionEnum, VehicleTypeEnum} from "../../types/schema.d";
import AvatarUpload from "./AvatarUpload";
import {useId} from "@mantine/hooks";
import InputMask from "react-input-mask";
import {vehicleTypeLabelMap} from "../../constants";
import vehicleData from "../../data/vehicleData";


const VehicleModal: React.FC<
    UseModalFormReturnType<BaseRecord, HttpError, VehicleWritableFields, VehicleTransformedFields>
> = ({
         getInputProps,
         errors,
         values,
         modal: { visible, close, title },
         saveButtonProps,
         refineCore

     }) => {

    const typeData = values.type ? vehicleData[values.type] : undefined;
    const brandSuggestions = Object.keys(typeData ?? {});
    const modelSuggestions = typeData?.[values.brand ?? ""] ?? [];



    const fueltypedata = Object.keys(FuelTypeEnum).map((key) =>  ({value: key, label: FuelTypeEnum[key as keyof typeof FuelTypeEnum]}));
    const transmissiondata = Object.keys(TransmissionEnum).map((key) =>  ({value: key, label: TransmissionEnum[key as keyof typeof TransmissionEnum]}));
    const vehicledata = Object.keys(VehicleTypeEnum).map((key) =>  ({value: key, label: vehicleTypeLabelMap[key]}));

    const imat_in_id = useId();

    // Story 6.2 : pas de voile sans fin hors ligne ; message réseau au-dessus du bouton
    const network = useFormNetwork(refineCore, "L'enregistrement est peut-être passé. Vérifiez la liste des véhicules avant de recommencer.");

    return (
        <Modal opened={visible} onClose={close} title={title} size="lg">
            <LoadingOverlay visible={network.overlay} overlayProps={{blur:2}} />
            {network.unavailable}
            {/* Fiche pas lue faute de réseau : rien à modifier ni à envoyer, sinon des champs vides écraseraient la fiche */}
            <Fieldset variant="unstyled" disabled={network.blocked}>

            {/*<FileInput label="Photo" {...getInputProps("photo")} error={errors.photo} />*/}
            <AvatarUpload {...getInputProps("photo")}/>
            <Select label="Type de véhicule" data={vehicledata} {...getInputProps("type")} error={errors.type}/>
            <NumberInput label="Numéro de flotte" {...getInputProps("fleet_id")} error={errors.fleet_id} />
            {/*<TextInput label="Immatriculation" {...getInputProps("imat")} error={errors.imat} />*/}

            <Group grow>
                <Input.Wrapper id={imat_in_id} label="Immatriculation"  error={errors.imat}>
                    <Input component={InputMask} mask="aa-999-aa" id={imat_in_id} {...getInputProps("imat")} />
                </Input.Wrapper>
                <TextInput label="Année" {...getInputProps("year")} error={errors.year}/>
            </Group>


            <Group grow>
                <Autocomplete label="Marque" data={brandSuggestions} {...getInputProps("brand")} error={errors.brand} />
                <Autocomplete label="Modèle" data={modelSuggestions} {...getInputProps("modele")} error={errors.modele} />
                <TextInput label="Couleur" {...getInputProps("color")} error={errors.color} />
            </Group>

            <Group grow>
                <Select label="Carburant" data={fueltypedata} {...getInputProps("fuel_type")} error={errors.fuel_type}/>
                <Select label="Transmission" data={transmissiondata} {...getInputProps("transmission")} error={errors.transmission}/>
            </Group>

            <NumberInput label="Kilometrage" {...getInputProps("kilometer")} error={errors.kilometer} />
            {network.alert}
            <Box mt={8} style={{ display: "flex", justifyContent: "flex-end" }}>
                <SaveButton {...saveButtonProps} />
            </Box>
            </Fieldset>
        </Modal>
    );

}

export default VehicleModal;
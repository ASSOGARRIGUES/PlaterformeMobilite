import {Button, LoadingOverlay, Modal, NumberInput, Space} from "@mantine/core";
import React from "react";
import type {UseEndContractFormType} from "../../hooks/useEndContractForm";
import {SaveButton} from "@refinedev/mantine";
import ReturnMaintenanceAlert from "./ReturnMaintenanceAlert";


const EndContractModal = ({
                              getInputProps,
                              errors,
                              contractId,
                              modal: { visible, close, title, submit},
                              isFormValid
                          }: UseEndContractFormType) => {

    return (
        <Modal opened={visible} onClose={close} title={title}>
            <LoadingOverlay visible={false} overlayProps={{blur:2}} />

            <form onSubmit={submit}>
                <NumberInput label="Prix du contrat" {...getInputProps("price")} error={errors.price} />
                <NumberInput label="Caution" {...getInputProps("deposit")} error={errors.deposit} />
                <NumberInput label="Remise" {...getInputProps("discount")} error={errors.discount} />

                <Space h="xl" />

                <NumberInput label="Kilométrage de la voiture" {...getInputProps("end_kilometer")} error={errors.end_kilometer} />

                {visible && contractId && <ReturnMaintenanceAlert contractId={contractId} endKilometer={getInputProps("end_kilometer").value}/>}

                <Button type="submit" color="red" style={{marginTop: 20, width: "100%"}} disabled={isFormValid ? !isFormValid(): true}>Clôturer</Button>
            </form>
        </Modal>
    );
}

export default EndContractModal;
import {MultiSelect} from "@mantine/core";
import type {ColumnFilter} from "../../SearchableDataTable";
import {Vehicle} from "../../../types/vehicle";
import {useUserActions} from "../../../context/UserActionsProvider";

/** Filtre de la colonne Action (story 5.3) : parmi les Actions de l'utilisateur. */
const ActionMultiSelect = ({value, onChange}: {value?: string[], onChange: (values: string[]) => void}) => {
    const {actions} = useUserActions();
    return (
        <MultiSelect
            label="Action"
            description="Filtrer par Action"
            data={(actions ?? []).map((action) => ({value: String(action.id), label: action.name}))}
            value={value}
            placeholder="Choisir une ou plusieurs Actions"
            onChange={onChange}
            clearable
            comboboxProps={{ withinPortal: false }}
            w={250}
        />
    );
}

const VehicleActionFilter: ColumnFilter<Vehicle> = (accessor, value, setValue) => (
    <ActionMultiSelect
        value={value?.[0]?.value}
        onChange={(values) => setValue(values.length ? [{value: values, field: accessor, operator: "in"}] : undefined)}
    />
);

export default VehicleActionFilter;

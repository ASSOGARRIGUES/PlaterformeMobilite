import {Loader, Select, SelectProps} from "@mantine/core"
import {CrudFilters, useList} from "@refinedev/core";
import {humanizeFirstName, humanizeLastName} from "../../constants";
import React, {useState} from "react";
import {useDebouncedValue} from "@mantine/hooks";
import {User} from "../../types/auth";
import {ComboboxItem} from "@mantine/core/lib/components/Combobox";
import {useUserActions} from "../../context/UserActionsProvider";
import {offlineSelectProps} from "../network/offlineSelect";


const ReferentSelect = ({ value, onChange, filters, onChangeCompleteReferent, ...otherProps }: Omit<SelectProps, "data"> & {filters?:CrudFilters, onChangeCompleteReferent?:(referent: User)=>any}) => {

    const [search, setSearch] = useState("")
    const [searchDebounced] = useDebouncedValue(search, 300)

    const useUserAction = useUserActions()



    const {data, isLoading, ...query} = useList<User>({
        resource: "referent",
        pagination: {pageSize: 10},
        filters: [
            {
                field: "search",
                operator: "eq",
                value:searchDebounced,
            },
            {
                field: "actions",
                operator: "eq",
                value: useUserAction?.current_action?.id
            },
            ...(filters || [])
        ]
    })

    const referentOptions = data?.data.map((referent) => ({
        value: referent.id.toString(),
        label: humanizeFirstName(referent.first_name)+" "+humanizeLastName(referent.last_name),
    })) || []

    const onChangeHandler = (value: string | null, option: ComboboxItem) => {
        if(onChange) onChange(value, option)
        const referent = data?.data.find((referent) => referent.id.toString() === value)
        if(referent && onChangeCompleteReferent) onChangeCompleteReferent(referent)
    }

    return (
        <Select
            comboboxProps={{withinPortal: false}}
            label="Référent"
            value={value?.toString()}
            onChange={onChangeHandler}
            data={referentOptions}
            searchable
            clearable
            searchValue={search}
            onSearchChange={setSearch}
            rightSection={isLoading && query.fetchStatus !== "paused" ? <Loader  size="xs" variant="bars"/>: undefined}
            {...offlineSelectProps(query)}
            {...otherProps}
        />
    )
}

export default ReferentSelect
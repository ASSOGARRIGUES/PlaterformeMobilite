import {Loader, Select, SelectProps} from "@mantine/core"
import {useList} from "@refinedev/core";
import {Beneficiary} from "../../types/beneficiary";
import {humanizeFirstName, humanizeLastName} from "../../constants";
import React, {useState} from "react";
import {useDebouncedValue} from "@mantine/hooks";
import {ComboboxItem} from "@mantine/core/lib/components/Combobox";
import {offlineSelectProps} from "../network/offlineSelect";


const BeneficiarySelect = ({ value, onChange, onChangeCompleteBeneficiary, ...otherProps }: Omit<SelectProps, "data"> & {onChangeCompleteBeneficiary?: (beneficiry: Beneficiary) => any}) => {

    const [search, setSearch] = useState("")
    const [searchDebounced] = useDebouncedValue(search, 300)


    const {data, isFetching, ...query} = useList<Beneficiary>({
        resource: "beneficiary",
        pagination: {pageSize: 30},
        filters: [
            {
                field: "search",
                operator: "eq",
                value:searchDebounced,
            },
        ]
    })

    const beneficiaryOptions = data?.data.map((beneficiary) => ({
        value: beneficiary.id.toString(),
        label: humanizeFirstName(beneficiary.first_name)+" "+humanizeLastName(beneficiary.last_name),
    })) || []

    const onChangeHandler = (value: string | null, option: ComboboxItem) => {
        if(onChange) onChange(value, option)
        const beneficiary = data?.data.find((beneficiary) => beneficiary.id.toString() === value)
        if(beneficiary && onChangeCompleteBeneficiary) onChangeCompleteBeneficiary(beneficiary)
    }


    return (
        <Select
            styles={{dropdown:{position:"fixed" }}}
            classNames={{option: "sentry-mask"}}
            label="Bénéficiaire"
            value={value?.toString()}
            onChange={onChangeHandler}
            data={beneficiaryOptions}
            searchable
            clearable
            searchValue={search}
            onSearchChange={setSearch}
            rightSection={isFetching ? <Loader  size="xs" type="bars"/>: undefined}
            {...offlineSelectProps(query)}
            {...otherProps}
        />
    )
}

export default BeneficiarySelect
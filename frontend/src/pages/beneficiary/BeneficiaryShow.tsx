import {useShow} from "@refinedev/core";
import BeneficiaryCard from "../../components/beneficiary/BeneficiaryCard";
import {Group, Paper, Stack, Title, useMantineTheme} from "@mantine/core";
import {Beneficiary} from "../../types/beneficiary";
import {useMemo} from "react";
import {CompleteContract} from "../../types/contract";
import {Vehicle} from "../../types/vehicle";
import VehicleBadge from "../../components/Vehicle/VehicleBadge";
import ContractTable from "../../components/contract/ContractTable";
import OnePDFButton from "../../components/contract/OnePDFButton";
import ContractExtraActionMenu from "../../components/contract/ContractExtraActionMenu";
import ContractModal from "../../components/contract/ContractModal";
import EndContractModal from "../../components/contract/EndContractModal";
import useContractModalForm from "../../hooks/contract/useContractModalForm";
import useEndContractForm from "../../hooks/useEndContractForm";
import ContractStatusBadge from "../../components/contract/ContractStatusBadge";
import ContractEditButton from "../../components/contract/ContractEditButton";
import {humanizeDate} from "../../constants";
import ContractSearchTooltip from "../../components/contract/ContractSearchTooltip";
import BeneficiaryBadge from "../../components/beneficiary/BeneficiaryBadge";
import {DataTableColumn} from "mantine-datatable";
import {PAGE_HEIGHT, PageBar} from "../../components/layout/PageBar";
import {useGoBack} from "../../hooks/useReturnTo";
import {useMediaQuery} from "@mantine/hooks";
import {isWaitingForNetwork, NeedsNetwork} from "../../components/network/NeedsNetwork";


const BeneficiaryShow = () => {
    const goBack = useGoBack("/beneficiary");
    const theme = useMantineTheme();
    const smallerThanMd = useMediaQuery(`(max-width: ${theme.breakpoints.md})`);

    const { queryResult: showResponse } = useShow<Beneficiary>()

    const beneficiary  = showResponse.data?.data;

    const editModalForm = useContractModalForm({action: "edit"});
    const {modal: { show: showEditModal}} = editModalForm;

    const endModalForm = useEndContractForm();
    const {modal: { show: showEndModal}} = endModalForm;

    const columns = useMemo<DataTableColumn<CompleteContract>[]>(
        () => [
            {
                accessor: 'vehicle', //access nested data with dot notation
                title: 'Véhicule',
                sortable: true,
                render: (contract) => {
                    const vehicle = contract.vehicle as Vehicle
                    return vehicle?.hasOwnProperty("id") ? <VehicleBadge vehicle={vehicle}/> : "Loading..."
                }

            },
            {
                accessor: 'start_date', //normal accessorKey
                title: 'Début',
                sortable: true,
                render: (contract) => (humanizeDate(contract.start_date)),
            },
            {
                accessor: 'end_date',
                title: 'Fin',
                sortable: true,
                render: (contract) => (humanizeDate(contract.end_date)),
            },
            {
                accessor: "status",
                title:"Status",
                textAlignment:"center",
                sortable: true,
                render: (contract) => (<ContractStatusBadge contract={contract}/>),
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
            },
            {
                accessor: "action",
                title:"Actions",
                render: (contract) => {
                    return (
                        <Group>
                            <ContractEditButton  contract={contract} showEditModal={showEditModal} />
                            <OnePDFButton contract={contract}/>
                            <ContractExtraActionMenu contract={contract} showEndModal={showEndModal}/>
                        </Group>
                    );
                },
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
            }
        ],
        [],
    );

    // Sans réseau et sans fiche en cache (story 6.2)
    const wait = isWaitingForNetwork(showResponse);
    if (wait) return <><PageBar title="Bénéficiaire" crumbs={[{label: "Bénéficiaires", to: "/beneficiary"}]} onBack={goBack}/><NeedsNetwork slow={wait === "slow"}/></>;

    return (
        <>
            <ContractModal {...editModalForm}/>
            <EndContractModal {...endModalForm}/>


            <Stack style={smallerThanMd ? {minHeight:PAGE_HEIGHT} : {height:PAGE_HEIGHT}}>

                <PageBar title={beneficiary ? <BeneficiaryBadge beneficiary={beneficiary} noLink/> : "Bénéficiaire"} crumbs={[{label: "Bénéficiaires", to: "/beneficiary"}]} onBack={goBack}/>

                <BeneficiaryCard beneficiary={beneficiary} withEdit />

                <Paper shadow="sm" p="md" style={{flex: "auto", minHeight:(smallerThanMd ? "100vh" : 0), display: "flex", flexDirection: "column", alignItems:"center", gap:"10px", paddingRight:20, paddingLeft:20, paddingTop:10}}>
                    <Title order={2}>Contrats</Title>
                    <ContractTable
                        searchPlaceHolder={"Rechercher un contrat"}
                        columns={columns}
                        /*@ts-ignore*/
                        verticalSpacing="md"
                        style={{flex: "auto", minHeight:0}}
                        permanentFilters={[{field: "beneficiary", operator: "in", value: [beneficiary?.id]}]}
                        syncWithLocation={false}
                        defaultSortedColumn="start_date"
                        defaultSortedDirection="desc"
                        searchInfoTooltip={ContractSearchTooltip}
                    />
                </Paper>

            </Stack>
        </>
    )

}

export default BeneficiaryShow;
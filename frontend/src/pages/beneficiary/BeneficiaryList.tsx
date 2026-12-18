import {Beneficiary} from "../../types/beneficiary";
import {useMemo, useState} from "react";
import {plural} from "../../constants";
import {PAGE_HEIGHT, PageBar} from "../../components/layout/PageBar";
import {List} from "@refinedev/mantine";
import SearchableDataTable, {SearchableDataTableColumn} from "../../components/SearchableDataTable";
import BeneficiaryModal from "../../components/beneficiary/BeneficiaryModal";
import {useGetToPath, useGo} from "@refinedev/core";
import useBeneficiaryModalForm from "../../hooks/beneficiary/useBeneficiaryModalForm";
import BeneficiarySearchTooltip from "../../components/beneficiary/BeneficiarySearchTooltip";
import {DataTableRowClickHandler} from "mantine-datatable";
import EditButton from "../../components/EditButton";


function BeneficiaryList() {
    const [total, setTotal] = useState<number>();

    const go = useGo();
    const getToPath = useGetToPath();


    const createModalForm = useBeneficiaryModalForm({action: "create"});
    const {modal: { show: showCreateModal },  } = createModalForm;

    const editModalForm = useBeneficiaryModalForm({action: "edit"});
    const {modal: { show: showEditModal },  } = editModalForm;

    const columns = useMemo<SearchableDataTableColumn<Beneficiary>[]>(
        () => [
            {
                accessor: 'first_name', //access nested data with dot notation
                title: 'Prénom',
                sortable: true,
                render: (b) => <span className="sentry-mask">{b.first_name}</span>,
            },
            {
                accessor: 'last_name',
                title: 'Nom',
                sortable: true,
                render: (b) => <span className="sentry-mask">{b.last_name}</span>,
            },
            {
                accessor: 'address', //normal accessorKey
                title: 'Addresse',
                sortable: true,
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`,
                render: (b) => <span className="sentry-mask">{b.address}</span>,
            },
            {
                accessor: 'city',
                title: 'Ville',
                sortable: true,
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`,
                render: (b) => <span className="sentry-mask">{b.city}</span>,
            },
            {
                accessor: "actions",
                title:"Actions",
                textAlignment:"center",
                render: (beneficiary) => (<EditButton record={beneficiary} showEditModal={showEditModal} permKey={'api.change_beneficiary'}/>),
            }
        ],
        [],
    );

    const rowClickHandler: DataTableRowClickHandler<Beneficiary> = ({record : beneficiary, index, event}) => {
        const path = getToPath({
            action: "show",
            meta: {
                id: beneficiary.id
            }
        });

        go({
            to: path
        });
    }

    return (
        <>
            <PageBar title="Bénéficiaires" subtitle={total === undefined ? undefined : `${total} ${plural(total, "bénéficiaire", "bénéficiaires")}`}/>
            <BeneficiaryModal {...createModalForm}/>
            <BeneficiaryModal {...editModalForm}/>

            <List title="" wrapperProps={{children: undefined, style:{height:PAGE_HEIGHT, display:"flex", flexDirection:"column", paddingBottom:2}}} contentProps={{style:{flex:"auto", minHeight:0}}}>
                <SearchableDataTable
                    onTotalChange={setTotal}
                    searchPlaceHolder={"Rechercher un beneficiaire"}
                    columns={columns}

                    withAddIcon={true}
                    addCallback={() => {showCreateModal()}}
                    addPermKey={'api.add_beneficiary'}

                    /*@ts-ignore*/
                    verticalSpacing="md"
                    onRowClick={rowClickHandler}
                    searchInfoTooltip={BeneficiarySearchTooltip}
                />
            </List>
        </>
    )
}

export default BeneficiaryList;

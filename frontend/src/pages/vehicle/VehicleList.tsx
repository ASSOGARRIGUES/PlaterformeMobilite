import {List} from "@refinedev/mantine";
import {Group, Skeleton, Text, useMantineTheme} from "@mantine/core";
import {useMediaQuery} from "@mantine/hooks";
import {useMemo, useState} from "react";
import {humanizeNumber, plural} from "../../constants";
import {PAGE_HEIGHT, PageBar} from "../../components/layout/PageBar";
import SearchableDataTable, {SearchableDataTableColumn} from "../../components/SearchableDataTable";
import {Vehicle} from "../../types/vehicle";
import {FuelTypeEnum, TransmissionEnum} from "../../types/schema.d";
import VehicleModal from "../../components/Vehicle/VehicleModal";
import TransmissionIcon from "../../components/Vehicle/TransmissionIcon";
import FuelIcon from "../../components/Vehicle/FuelIcon";
import {useGetToPath, useGo} from "@refinedev/core";
import useVehicleModalForm from "../../hooks/vehicle/useVehicleModalForm";
import EditButton from "../../components/EditButton";
import VehicleStatusBadge from "../../components/Vehicle/VehicleStatusBadge";
import VehicleSearchTooltip from "../../components/Vehicle/VehicleSearchTooltip";
import VehicleAvatar from "../../components/Vehicle/VehicleAvatar";
import PlateText from "../../components/Vehicle/PlateText";
import {DataTableRowClickHandler} from "mantine-datatable";
import VehicleBadge from "../../components/Vehicle/VehicleBadge";
import VehicleStatusFilter from "../../components/Vehicle/filters/VehicleStatusFilter";
import VehicleTypeFilter from "../../components/Vehicle/filters/VehicleTypeFilter";
import VehicleActionFilter from "../../components/Vehicle/filters/VehicleActionFilter";
import VehicleTodo, {isBlockedAway} from "../../components/Vehicle/VehicleTodo";
import VehicleColumnsMenu from "../../components/Vehicle/VehicleColumnsMenu";
import VehicleMobileList from "../../components/Vehicle/VehicleMobileList";
import {useVehicleScanField} from "../../hooks/vehicle/useVehicleScanField";
import {useVehicleColumns} from "../../hooks/vehicle/useVehicleColumns";
import useAccessControl from "../../hooks/useAccessControl";
import {useIsMobileLayout} from "../../hooks/useMobileLayout";
import {VehicleColumnKey, isWorkshopUser, mobileTableColumns} from "../../vehicleColumns";


const VehicleList = () => {
    const [total, setTotal] = useState<number>();
    // Recherche du tableau, pour surligner la plaque trouvée (story 9.1)
    const [search, setSearch] = useState('');


    const go = useGo();
    const getToPath = useGetToPath();

    const createModalForm = useVehicleModalForm({action: "create"});
    const {modal: { show: showCreateModal },  } = createModalForm;

    const editModalForm = useVehicleModalForm({action: "edit"});
    const {modal: { show: showEditModal},  getInputProps} = editModalForm;

    const VehicleCaracteristics = ({car}: {car: Vehicle}) => {
        return (
            <Group>
                <TransmissionIcon transmission={car.transmission as TransmissionEnum}/>
                <FuelIcon fuel={car.fuel_type as FuelTypeEnum}/>
            </Group>
        )
    }

    const {ready, available, visible, toggle, reset, isDefault, defaultSort} = useVehicleColumns();
    const {isAuthorized} = useAccessControl();
    const isMobile = useIsMobileLayout();
    const scanField = useVehicleScanField();
    const theme = useMantineTheme();
    const isNarrow = !!useMediaQuery(`(max-width: ${theme.breakpoints.md})`, false, { getInitialValueInEffect: false });
    // Filtre par Action seulement pour qui voit plusieurs Actions : un référent ne voit que l'Action courante
    const canFilterActions = !!isAuthorized('garage.view_all_actions');

    // Colonnes déclarables (story 5.3) : l'ordre et le choix viennent de vehicleColumns.ts
    const columnsByKey = useMemo<Record<VehicleColumnKey, SearchableDataTableColumn<Vehicle>[]>>(
        () => ({
            fleet_id: [
                {
                    accessor: 'fleet_id', //access nested data with dot notation
                    title: 'ID',
                    sortable: true,
                    width:80,
                    visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
                },
                {
                    accessor: 'mobile-badge',
                    title: "ID",
                    render: (vehicle) => (<VehicleBadge vehicle={vehicle} noLink noColor/>),
                    visibleMediaQuery: (theme) => `(max-width: ${theme.breakpoints.md})`
                },
            ],
            photo: [{
                accessor: 'photo',
                title: 'Photo',
                render: (vehicle) => (<VehicleAvatar vehicle={vehicle} size={40}/>),
                width: 60,
                cellsStyle: ()=>({paddingTop: 0, paddingBottom: 0})
            }],
            'type-icon': [{
                accessor: 'type-icon',
                title: 'Type',
                render: (car) => (<VehicleCaracteristics car={car}/>),
                filter: VehicleTypeFilter,
                filteredKeys: ["fuel_type", "transmission"],
                width: 110,
            }],
            brand: [{
                accessor: 'brand',
                title: 'Marque',
                sortable: true,
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
            }],
            modele: [{
                accessor: 'modele', //normal accessorKey
                title: 'Modèle',
                sortable: true,
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
            }],
            plate_model: [{
                accessor: 'plate_model',
                title: 'Plaque et modèle',
                sortable: true,
                width: 220,
                sortKey: 'imat',
                render: (v) => (
                    <>
                        <PlateText imat={v.imat} search={search} size="sm" fw={700} display="block"/>
                        <Text size="xs" c="dimmed">{v.brand} {v.modele}</Text>
                    </>
                ),
            }],
            imat: [{
                accessor: 'imat',
                title: 'IMMAT',
                sortable: true,
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`,
                render: (v) => <PlateText imat={v.imat} search={search} size="sm"/>,
            }],
            action: [{
                accessor: 'action',
                title: 'Action',
                render: (v) => v.action?.name,
                filter: canFilterActions ? VehicleActionFilter : undefined,
                width: 160,
            }],
            status: [{
                accessor: 'status',
                title: 'Statut',
                sortable: true,
                render:(vehicle) => (<VehicleStatusBadge vehicle={vehicle}/>),
                filter: VehicleStatusFilter,
                width: 170,
            }],
            kilometer: [{
                accessor: 'kilometer',
                title: 'Kilométrage',
                sortable: true,
                textAlign: 'right',
                width: 140,
                render: (v) => <Text size="sm" style={{whiteSpace: 'nowrap'}}>{humanizeNumber(v.kilometer)} km</Text>,
            }],
            todo: [{
                accessor: 'todo',
                title: 'À faire',
                render: (v) => <VehicleTodo todo={v.todo} rented={v.status === 'rented'}/>,
            }],
            actions: [{
                accessor: "actions",
                title:"Actions",
                textAlign: "center",
                width: 90,
                render: (car) => (<EditButton record={car} showEditModal={showEditModal} permKey={'api.change_vehicle'}/>),
                visibleMediaQuery: (theme) => `(min-width: ${theme.breakpoints.md})`
            }],
        }),
        [canFilterActions, search],
    );
    // Téléphone : lignes pour le garagiste ; pour les autres, leur tableau, Marque, Modèle et IMMAT fusionnées
    // Sous md (tablette comprise), Marque, Modèle et IMMAT sont aussi fusionnées : elles y étaient déjà masquées
    const showLines = isMobile && isWorkshopUser(isAuthorized);
    const tableKeys = isNarrow ? mobileTableColumns(visible) : visible;
    // Le badge « 101 - Renault Clio » redirait « Plaque et modèle » : le numéro seul
    const idOnly: SearchableDataTableColumn<Vehicle>[] = [{accessor: 'fleet_id', title: 'ID', sortable: true}];
    const columns = tableKeys.flatMap((key) =>
        key === 'fleet_id' && isNarrow && tableKeys.includes('plate_model') ? idOnly
            // Largeurs du PC inutiles sous md : chaque colonne prend celle de son contenu (sauf la photo, et Type,
            // dont les icônes passeraient l'une sous l'autre)
            : isNarrow && key !== 'photo' && key !== 'type-icon' ? columnsByKey[key].map((column) => ({...column, width: undefined}))
            : columnsByKey[key]);
    // Largeurs fixes à partir de md : 150 px au moins par colonne sans largeur, sinon le tableau défile
    const minWidth = isNarrow ? undefined
        : tableKeys.reduce((sum, key) => sum + (typeof columnsByKey[key][0].width === 'number' ? columnsByKey[key][0].width as number : 150), 0);

    const rowClickHandler: DataTableRowClickHandler<Vehicle> = ({record : vehicle, index, event}) => {
        const path = getToPath({
            action: "show",
            meta: {
                id: vehicle.id
            }
        });

        go({
            to: path
        });
    }


    return (
        <>
            <PageBar title="Véhicules" subtitle={total === undefined ? undefined : `${total} ${plural(total, "véhicule", "véhicules")}`}/>
            <VehicleModal {...createModalForm}/>
            <VehicleModal {...editModalForm}/>

            {!ready || defaultSort === null ? (
                <Skeleton height={320} radius="md" m="md"/>
            ) : showLines ? (
                <VehicleMobileList
                    sortField={defaultSort === 'plate_model' ? 'imat' : defaultSort}
                    withTodo={!!isAuthorized('garage.view_vehicle')}
                    onTotalChange={setTotal}
                    onAdd={() => {showCreateModal()}}
                />
            ) : (
                <List title="" wrapperProps={{children: undefined, style:{height:PAGE_HEIGHT, display:"flex", flexDirection:"column"}}} contentProps={{style:{flex:"auto", minHeight:0}}}>
                    <SearchableDataTable
                        onTotalChange={setTotal}
                        onSearchChange={setSearch}
                        searchPlaceHolder={"Rechercher un véhicule"}
                        noResultText={(search) => `Aucun véhicule ne correspond à « ${search} ».`}
                        columns={columns}
                        // « Plaque et modèle » masquée : trier sur imat, que l'API connaît (plate_model serait ignoré, pages sans ordre)
                        defaultSortedColumn={(defaultSort === 'plate_model' && !tableKeys.includes('plate_model') ? 'imat' : defaultSort) as keyof Vehicle}

                        withAddIcon={true}
                        addCallback={() => {showCreateModal()}}
                        addPermKey={'api.add_vehicle'}
                        extraButtons={
                            <VehicleColumnsMenu available={available} visible={visible} onToggle={toggle} onReset={reset} isDefault={isDefault}/>
                        }

                        /*@ts-ignore*/
                        verticalSpacing="md"
                        onRowClick={rowClickHandler}
                        // Rayures calculées ici : celles de Mantine l'emporteraient sur le rouge (comme au tableau de bord)
                        striped={false}
                        fixedLayoutMinWidth={minWidth}
                        rowBackgroundColor={(vehicle: Vehicle, index: number) => (visible.includes('todo') && isBlockedAway(vehicle) ? 'red.1' : index % 2 === 0 ? 'gray.0' : undefined)}
                        searchInfoTooltip={VehicleSearchTooltip}
                        searchInputProps={scanField}
                    />
                </List>
            )}
        </>
    )

}

export default VehicleList;
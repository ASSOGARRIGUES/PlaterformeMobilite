import {useOne, useShow} from "@refinedev/core";
import {useParams, useSearchParams} from "react-router-dom";
import {Beneficiary} from "../../types/beneficiary";
import {useEffect, useMemo, useRef, useState} from "react";
import {CompleteContract} from "../../types/contract";
import {Vehicle} from "../../types/vehicle";
import VehicleBadge from "../../components/Vehicle/VehicleBadge";
import {Badge, Group, Paper, Stack, Tabs, Text, useMantineTheme} from "@mantine/core";
import ContractTable from "../../components/contract/ContractTable";
import BeneficiaryBadge from "../../components/beneficiary/BeneficiaryBadge";
import VehicleCard from "../../components/Vehicle/VehicleCard";
import ContractExtraActionMenu from "../../components/contract/ContractExtraActionMenu";
import OnePDFButton from "../../components/contract/OnePDFButton";
import ContractModal from "../../components/contract/ContractModal";
import EndContractModal from "../../components/contract/EndContractModal";
import useContractModalForm from "../../hooks/contract/useContractModalForm";
import useEndContractForm from "../../hooks/useEndContractForm";
import ContractStatusBadge from "../../components/contract/ContractStatusBadge";
import ContractEditButton from "../../components/contract/ContractEditButton";
import {humanizeDate, humanizeNumber} from "../../constants";
import ContractSearchTooltip from "../../components/contract/ContractSearchTooltip";
import VehicleActions from "../../components/Vehicle/VehicleActions";
import {DataTableColumn} from "mantine-datatable";
import {PAGE_BAR_BOTTOM, PAGE_HEIGHT, PageBar} from "../../components/layout/PageBar";
import VehicleStatusBadge from "../../components/Vehicle/VehicleStatusBadge";
import {useGoBack} from "../../hooks/useReturnTo";
import {useMediaQuery} from "@mantine/hooks";
import {ErrorComponent} from "../../components/ErrorComponent";
import CanAccess from "../../components/CanAccess";
import MileageHistoryChart from "../../components/garage/MileageHistoryChart";
import {IconHistory, IconFileText, IconTool, IconClipboardCheck, IconCertificate} from "@tabler/icons-react";
import {InspectionsPanel} from "../../components/garage/inspection/InspectionsPanel";
import {MobileTabLabel, MOBILE_TAB_STYLE} from "../../components/garage/MobileTabLabel";
import {MaintenanceSummary} from "../../types/garage";
import useAccessControl from "../../hooks/useAccessControl";
import {MaintenanceTab} from "../../components/garage/maintenance/MaintenanceTab";
import {maintenanceBadge} from "../../components/garage/maintenance/maintenanceUtils";
import {MaintenanceInfoLine} from "../../components/garage/maintenance/MaintenanceInfoLine";
import VehicleMobileHeader from "../../components/Vehicle/VehicleMobileHeader";
import {TechnicalControlsPanel} from "../../components/garage/technicalControl/TechnicalControlsPanel";
import {useRecentVehicles} from "../../hooks/garage/useRecentVehicles";
import {isWaitingForNetwork, NeedsNetwork} from "../../components/network/NeedsNetwork";

/** Onglets accessibles par ?tab= (retour depuis un contrôle, un CT, un formulaire ou un lien). */
const VEHICLE_TABS = ['maintenance', 'inspections', 'technical-controls', 'contracts', 'mileage'];

const VehicleShowContent = () => {

    const theme = useMantineTheme();
    const smallerThanMd = useMediaQuery(`(max-width: ${theme.breakpoints.md})`);
    const isMobile = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, {getInitialValueInEffect: false});
    const goBack = useGoBack("/vehicle");

    const { queryResult: showResponse } = useShow<Vehicle>()
    const vehicle  = showResponse.data?.data;

    // « Ouverts récemment » du tableau de bord sur téléphone (story 5.2) : id, immatriculation et libellé seulement
    const {addRecentVehicle} = useRecentVehicles();
    useEffect(() => {
        if (vehicle?.id == null) return;
        addRecentVehicle({id: vehicle.id, imat: vehicle.imat, label: `${vehicle.brand} ${vehicle.modele}`});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [vehicle?.id, addRecentVehicle]);

    // Synthèse d'entretien chargée une seule fois : onglet, pastille et ligne Informations.
    // Jamais demandée sans garage.view_vehicle (un 403 déclencherait une notification d'erreur).
    const {isAuthorized} = useAccessControl();
    const canViewGarage = !!isAuthorized('garage.view_vehicle');
    const {data: maintenanceData, isLoading: maintenanceLoading, isError: maintenanceError, refetch: refetchMaintenance} = useOne<MaintenanceSummary>({
        resource: 'garage/maintenance',
        id: vehicle?.id,
        queryOptions: {enabled: vehicle?.id != null && canViewGarage},
    });
    // Les échéances km dépendent du kilométrage : resynchronise après une édition du véhicule sur cette page
    const lastKilometer = useRef(vehicle?.kilometer);
    useEffect(() => {
        if (vehicle?.kilometer === undefined) return;
        if (lastKilometer.current !== undefined && lastKilometer.current !== vehicle.kilometer && canViewGarage) refetchMaintenance();
        lastKilometer.current = vehicle.kilometer;
    }, [vehicle?.kilometer, canViewGarage, refetchMaintenance]);
    const maintenance = maintenanceData?.data;
    const badge = maintenance ? maintenanceBadge(maintenance.counts) : null;

    // Tabs contrôlés : le défaut dépend de whoami (asynchrone) tant que l'utilisateur n'a rien choisi
    // ?tab=inspections / technical-controls / mileage : retour sur l'onglet depuis un contrôle, un CT ou son formulaire
    const [searchParams, setSearchParams] = useSearchParams();
    const tabParam = searchParams.get('tab');
    const [chosenTab, setChosen] = useState<string | null>(tabParam && VEHICLE_TABS.includes(tabParam) ? tabParam : null);
    // L'onglet choisi est écrit dans l'adresse (sans nouvelle entrée d'historique) : un retour arrière depuis un
    // contrôle ou un CT revient sur le bon onglet (revue de code epic 4)
    const setChosenTab = (tab: string | null) => {
        setChosen(tab);
        if (tab) setSearchParams((params) => { params.set('tab', tab); return params }, {replace: true});
    };
    const defaultTab = isAuthorized(['garage.view_vehicle', 'garage.manage_intervention']) ? 'maintenance' : 'contracts';
    const activeTab = chosenTab ?? defaultTab;
    // Onglet actif repérable d'un coup d'œil (story 5.7) : souligné de la couleur de l'appli et libellé en gras
    const activeFw = (value: string) => activeTab === value ? 700 : undefined;

    // Ligne « Entretien » des Informations : bascule sur l'onglet, fait défiler jusqu'aux onglets
    // et éclaire brièvement l'onglet pour montrer où l'on arrive.
    const tabsRef = useRef<HTMLDivElement>(null);
    const [maintenanceTabFlash, setMaintenanceTabFlash] = useState(false);
    const goToMaintenanceTab = () => {
        setChosenTab('maintenance');
        tabsRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
        setMaintenanceTabFlash(true);
    };
    useEffect(() => {
        if (!maintenanceTabFlash) return;
        const timeout = setTimeout(() => setMaintenanceTabFlash(false), 900);
        return () => clearTimeout(timeout);
    }, [maintenanceTabFlash]);

    const editModalForm = useContractModalForm({action: "edit"});
    const {modal: { show: showEditModal}} = editModalForm;

    const endModalForm = useEndContractForm();
    const {modal: { show: showEndModal}} = endModalForm;


    const columns = useMemo<DataTableColumn<CompleteContract>[]>(
        () => [
            {
                accessor: 'beneficiary',
                title: 'Bénéficiaire',
                sortable: true,
                render: (contract) => {
                    const beneficiary = contract.beneficiary as Beneficiary
                    return beneficiary.hasOwnProperty("id") ? <BeneficiaryBadge beneficiary={beneficiary}/> : "Loading..."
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

    // If the vehicle is not found, show an error
    if(showResponse.error?.statusCode === 404) return <ErrorComponent errorMessage={"Le vehicule n'existe pas ou n'est pas accessible"}/>;
    // Sans réseau et sans fiche en cache (story 6.2)
    const wait = isWaitingForNetwork(showResponse);
    if(wait) return <><PageBar title="Véhicule" crumbs={[{label: "Véhicules", to: "/vehicle"}]} onBack={goBack}/><NeedsNetwork slow={wait === "slow"}/></>;

    return (
        <>
            <ContractModal {...editModalForm}/>
            <EndContractModal {...endModalForm}/>

            <PageBar
                title={vehicle ? <VehicleBadge vehicle={vehicle} noLink noColor/> : "Véhicule"}
                badge={vehicle && <VehicleStatusBadge vehicle={vehicle}/>}
                crumbs={[{label: "Véhicules", to: "/vehicle"}]}
                subtitle={vehicle && <><Text span inherit ff="monospace" className="sentry-mask">{vehicle.imat}</Text> · {humanizeNumber(vehicle.kilometer)} km</>}
                onBack={goBack}
            />

            {/* Mobile : la page grandit avec son contenu, pour garder l'espace de la barre du bas (PWA) */}
            <Stack style={isMobile ? {minHeight:PAGE_HEIGHT} : {height:PAGE_HEIGHT}} gap={isMobile ? "xs" : undefined}>

                {isMobile ? (
                    <>
                        <VehicleMobileHeader
                            vehicle={vehicle}
                            infoFooter={canViewGarage && maintenance ? (close) => (
                                <MaintenanceInfoLine summary={maintenance} onClick={() => {close(); goToMaintenanceTab();}}/>
                            ) : undefined}
                        />
                    </>
                ) : (
                    <>
                        <Group grow style={{alignItems:"stretch"}}>
                            <VehicleCard
                                vehicle={vehicle}
                                withEdit
                                withTechnicalControl
                                style={{flexGrow:2, maxWidth:"100%"}}
                                footer={canViewGarage && maintenance ? (
                                    <MaintenanceInfoLine summary={maintenance} onClick={goToMaintenanceTab}/>
                                ) : undefined}
                            />
                            <VehicleActions vehicle={vehicle} style={{flexGrow:1, maxWidth:"100%"}}/>
                        </Group>
                    </>
                )}

                {/* L'onglet Entretien grandit avec son contenu (la page défile) ; les autres onglets restent à la hauteur de l'écran */}
                <Paper ref={tabsRef} shadow="sm" p={isMobile ? "xs" : "md"} style={{flex: activeTab === 'maintenance' || activeTab === 'inspections' || activeTab === 'technical-controls' ? "0 0 auto" : "auto", minHeight:(smallerThanMd ? "100vh" : 0), display: "flex", flexDirection: "column"}}>
                    <Tabs color="brand" value={activeTab} onChange={setChosenTab} keepMounted={false} style={{display: "flex", flexDirection: "column", flex: "1 1 auto"}}>
                        <Tabs.List grow={isMobile} style={isMobile ? {position: "sticky", top: PAGE_BAR_BOTTOM, zIndex: 10, backgroundColor: "white", flexWrap: "nowrap"} : undefined}>
                            <CanAccess permKey="garage.view_vehicle">
                                <Tabs.Tab
                                    leftSection={isMobile ? undefined : <IconTool size={18}/>}
                                    style={{...(isMobile ? MOBILE_TAB_STYLE : {}), backgroundColor: maintenanceTabFlash ? "var(--mantine-color-brand-1)" : undefined, transition: "background-color 600ms ease"}}
                                    rightSection={!isMobile && badge ? <Badge size="sm" circle color={badge.color}>{badge.count}</Badge> : undefined}
                                    value="maintenance"
                                    fw={activeFw("maintenance")}
                                >
                                    {isMobile
                                        ? <MobileTabLabel icon={<IconTool size={20}/>} label="Entretien" active={activeTab === "maintenance"} badge={badge ? <Badge size="sm" color={badge.color} px={5} styles={{label: {overflow: "visible"}}}>{badge.count}</Badge> : undefined}/>
                                        : "Entretien"}
                                </Tabs.Tab>
                            </CanAccess>
                            <CanAccess permKey="garage.view_vehicle">
                                <Tabs.Tab leftSection={isMobile ? undefined : <IconClipboardCheck size={18}/>} style={isMobile ? MOBILE_TAB_STYLE : undefined} value="inspections" fw={activeFw("inspections")}>
                                    {isMobile ? <MobileTabLabel icon={<IconClipboardCheck size={20}/>} label="Contrôles" active={activeTab === "inspections"}/> : "Contrôles"}
                                </Tabs.Tab>
                            </CanAccess>
                            <CanAccess permKey="garage.view_technicalcontrol">
                                <Tabs.Tab leftSection={isMobile ? undefined : <IconCertificate size={18}/>} style={isMobile ? MOBILE_TAB_STYLE : undefined} value="technical-controls" fw={activeFw("technical-controls")}>
                                    {isMobile ? <MobileTabLabel icon={<IconCertificate size={20}/>} label="CT" active={activeTab === "technical-controls"}/> : "Contrôle technique"}
                                </Tabs.Tab>
                            </CanAccess>
                            <CanAccess permKey="api.view_contract">
                                <Tabs.Tab leftSection={isMobile ? undefined : <IconFileText size={18}/>} style={isMobile ? MOBILE_TAB_STYLE : undefined} value="contracts" fw={activeFw("contracts")}>
                                    {isMobile ? <MobileTabLabel icon={<IconFileText size={20}/>} label="Contrats" active={activeTab === "contracts"}/> : "Contrats"}
                                </Tabs.Tab>
                            </CanAccess>
                            <CanAccess permKey="garage.view_vehicle">
                                <Tabs.Tab leftSection={isMobile ? undefined : <IconHistory size={18}/>} style={isMobile ? MOBILE_TAB_STYLE : undefined} value="mileage" fw={activeFw("mileage")}>
                                    {isMobile ? <MobileTabLabel icon={<IconHistory size={20}/>} label="Km" active={activeTab === "mileage"}/> : "Historique kilométrique"}
                                </Tabs.Tab>
                            </CanAccess>
                        </Tabs.List>

                        <CanAccess permKey="garage.view_vehicle">
                            <Tabs.Panel value="maintenance" p="md">
                                {vehicle && (
                                    <MaintenanceTab
                                        summary={maintenance}
                                        isLoading={maintenanceLoading}
                                        isError={maintenanceError}
                                    />
                                )}
                            </Tabs.Panel>
                        </CanAccess>

                        <CanAccess permKey="garage.view_vehicle">
                            <Tabs.Panel value="inspections" p="md">
                                {vehicle && <InspectionsPanel origin="vehicle" originId={vehicle.id}/>}
                            </Tabs.Panel>
                        </CanAccess>

                        <CanAccess permKey="garage.view_technicalcontrol">
                            <Tabs.Panel value="technical-controls" p={isMobile ? "xs" : "md"}>
                                {vehicle && <TechnicalControlsPanel vehicleId={vehicle.id} summary={vehicle.technical_control}/>}
                            </Tabs.Panel>
                        </CanAccess>

                        <CanAccess permKey="api.view_contract">
                        <Tabs.Panel value="contracts" style={{flex: "1 1 auto", display: "flex", flexDirection: "column", alignItems:"center", gap:"10px", paddingRight:20, paddingLeft:20, paddingTop:10}}>
                            <ContractTable
                                searchPlaceHolder={"Rechercher un contrat"}
                                columns={columns}
                                /*@ts-ignore*/
                                verticalSpacing="md"
                                style={{flex: "auto", minHeight:0}}
                                permanentFilters={[{field: "vehicle", operator: "in", value: [vehicle?.id]}]}
                                syncWithLocation={false}
                                defaultSortedColumn="start_date"
                                defaultSortedDirection="desc"
                                searchInfoTooltip={ContractSearchTooltip}
                                defaultArchived={vehicle?.archived? true : undefined}
                                withArchivedSwitch={!vehicle?.archived}
                            />
                        </Tabs.Panel>
                        </CanAccess>

                        <CanAccess permKey="garage.view_vehicle">
                            <Tabs.Panel value="mileage" p="md">
                                {vehicle && (
                                    <MileageHistoryChart
                                        vehicleId={vehicle.id}
                                        currentKilometer={vehicle.kilometer}
                                    />
                                )}
                            </Tabs.Panel>
                        </CanAccess>

                    </Tabs>
                </Paper>

            </Stack>
        </>
    )

}

// Un autre véhicule = un autre état : onglet choisi, recherche, liste dépliée et visionneuse repartent de zéro (key)
const VehicleShow = () => {
    const {id} = useParams();
    return <VehicleShowContent key={id}/>;
};

export default VehicleShow;

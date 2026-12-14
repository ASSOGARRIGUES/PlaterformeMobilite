import {Paper, Tabs} from "@mantine/core";
import AttributedVehicleReview from "../components/dashboard/vehicleReview/AttributedVehicleReview";
import ParkedVehicleReview from "../components/dashboard/vehicleReview/ParkedVehicleReview";
import SummaryVehicleReview from "../components/dashboard/vehicleReview/SummaryVehicleReview";
import {useState} from "react";
import {PageBar} from "../components/layout/PageBar";
import ReferentGroup from "../components/dashboard/vehicleReview/ReferentGroup";

const VehicleReview = () => {
    const [referentGroups, setReferentGroups] = useState<ReferentGroup[]>([]);

    return (
        <Paper shadow="sm" p="md" style={{display:"flex", flexDirection:"column"}}>
            <PageBar title="Revue des véhicules"/>

            <Tabs variant="outline" style={{display:"flex", flexDirection:"column"}} defaultValue="summary">
                <Tabs.List grow>
                    <Tabs.Tab value={"summary"}>Résumé</Tabs.Tab>
                    <Tabs.Tab value={"attributed"}>Attribués</Tabs.Tab>
                    <Tabs.Tab value={"depot"}>En dépot</Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel value={"summary"}>
                    <SummaryVehicleReview referentGroups={referentGroups} setReferentGroups={setReferentGroups}/>
                </Tabs.Panel>

                <Tabs.Panel value={"attributed"}>
                    <AttributedVehicleReview referentGroups={referentGroups}/>
                </Tabs.Panel>

                <Tabs.Panel value={"depot"}>
                    <ParkedVehicleReview/>
                </Tabs.Panel>
            </Tabs>
        </Paper>
    );
}

export default VehicleReview;
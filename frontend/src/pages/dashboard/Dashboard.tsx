import {Center, Group, Loader, Paper, Stack, Text, Title, ActionIcon, Button} from "@mantine/core";
import BackTodayTable from "../../components/dashboard/BackTodayTable";
import {useGetIdentity} from "@refinedev/core";
import LateReturnTable from "../../components/dashboard/LateReturnTable";
import OnGoingContractTable from "../../components/dashboard/OnGoingContractTable";
import WaitingForPaymentTable from "../../components/dashboard/WaitingForPaymentTable";
import {IconInfoCircle} from "@tabler/icons-react";
import React from "react";
import {closeAllModals, closeModal, openModal} from "@mantine/modals";
import CanAccess from "../../components/CanAccess";
import {PageBar} from "../../components/layout/PageBar";


const Dashboard = () => {
    const {data: myIdentity, isLoading} = useGetIdentity();

    function info() {
        openModal({
            title: "Tableau de bord",
            children: (<div>
                    <p>
                        Le tableau de bord vous permet de consulter les informations importantes concernant les contrats dont vous êtes le référent.<br/>
                        Pour obtenir plus de détails sur un contrat, cliquez sur la ligne correspondante.
                    </p>

                    <Button onClick={() => {closeAllModals()}}>Ok</Button>
                </div>
            )
        })
    }

    return (
        <Stack>
            <PageBar title="Tableau de bord"/>

            {/* Tableaux de contrats : seulement avec api.view_contract (le tableau de bord garage viendra avec l'epic 5). */}
            <CanAccess permKey="api.view_contract">
            <Group gap="xs" px="xs" wrap="nowrap">
                <Text c="dimmed">Les contrats dont vous êtes le référent</Text>
                <ActionIcon aria-label="À propos du tableau de bord" variant="subtle" radius="xl" onClick={info}>
                    <IconInfoCircle/>
                </ActionIcon>
            </Group>
            {/* Sans l'utilisateur, les listes chargeraient les contrats de tous les référents */}
            {!myIdentity ? (
                <Center>
                    {isLoading ? <Loader/> : <Text>Impossible de charger vos contrats. Rechargez la page.</Text>}
                </Center>
            ) : (
                <>
                    <Group justify="space-between" grow style={{alignItems: "stretch"}}>
                        <Paper style={{display:"flex", flexDirection: "column"}}>
                            <Center><Title order={2}>Retour du jour</Title></Center>
                            <div style={{flex: "auto", padding:"0 0.4em"}}>
                                <BackTodayTable onlyForUser={myIdentity}/>
                            </div>
                        </Paper>
                        <Paper style={{display:"flex", flexDirection: "column"}}>
                            <Center><Title order={2}>En attente de paiement</Title></Center>
                            <div style={{flex: "auto", padding:"0 0.4em"}}>
                                <WaitingForPaymentTable onlyForUser={myIdentity}/>
                            </div>
                        </Paper>
                    </Group>

                    <Paper style={{display:"flex", flexDirection: "column"}}>
                        <Center><Title order={2}>Retard</Title></Center>
                        <div style={{flex: "auto", padding:"0 0.4em"}}>
                            <LateReturnTable onlyForUser={myIdentity}/>
                        </div>
                    </Paper>
                    <Paper style={{flex:"auto", display:"flex", flexDirection: "column"}}>
                        <Center><Title order={2}>Contrat en cours</Title></Center>
                        <div style={{flex: "auto", padding:"0 0.4em"}}>
                            <OnGoingContractTable onlyForUser={myIdentity}/>
                        </div>
                    </Paper>
                </>
            )}
            </CanAccess>

        </Stack>
    )

}

export default Dashboard;
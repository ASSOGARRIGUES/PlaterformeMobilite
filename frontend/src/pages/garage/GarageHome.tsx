import { Stack } from '@mantine/core'
import dayjs from 'dayjs'
import 'dayjs/locale/fr'
import { OpenSheetBanner } from '../../components/garage/OpenSheetBanner'
import CanAccess from '../../components/CanAccess'
import { PageBar } from '../../components/layout/PageBar'
import { WorkshopTaskList } from '../../components/garage/dashboard/WorkshopTaskList'
import { RecentVehicles } from '../../components/garage/dashboard/RecentVehicles'
import { useIsMobileLayout } from '../../hooks/useMobileLayout'
import { useWorksOffline } from '../../components/network/NetworkGate'

/** Tableau de bord du garagiste (story 5.2) : la liste des travaux sur le PC de l'atelier, les véhicules ouverts
 * récemment sur le téléphone. Aucun bouton de création : un véhicule s'ouvre sur sa fiche. */
export default function GarageHome() {
  // Même seuil que le layout (barre du bas, tirer pour actualiser) : une fenêtre étroite du PC garde la liste au-dessus
  const isMobile = useIsMobileLayout()
  // Sur téléphone, les véhicules récents sont sur l'appareil : l'accueil s'affiche sans réseau (story 6.2, N4-1)
  useWorksOffline(isMobile)
  return (
    <Stack p="md">
      <PageBar title="Tableau de bord" subtitle={`Garage · ${dayjs().locale('fr').format('dddd D MMMM')}`} />
      <OpenSheetBanner />
      <CanAccess permKey="garage.view_inspectionsheet">
        <OpenSheetBanner kind="controle" />
      </CanAccess>
      {isMobile ? <RecentVehicles /> : <WorkshopTaskList />}
    </Stack>
  )
}

import {Badge, Tooltip} from "@mantine/core";
import {VehicleStatusEnum} from "../../types/schema.d";
import {vehicleStatusLabelMap} from "../../constants";

// Le statut seul suffit (tableau de bord garage, story 5.2) : pas besoin du véhicule complet
const VehicleStatusBadge = ({vehicle}: {vehicle: {status?: string; archived?: boolean}}) => {

    if(vehicle.archived) return (<Badge color="gray">Archivé</Badge>);

    const status = vehicle.status as keyof typeof VehicleStatusEnum;

    const statusColorMap: Record<string, string> = {
        [VehicleStatusEnum.available]: "teal",
        [VehicleStatusEnum.rented]: "blue.8",
        [VehicleStatusEnum.maintenance]: "orange",
    }

    const tooltipTextMap: Record<string, string> = {
        [VehicleStatusEnum.available]: "Véhicule disponible.",
        [VehicleStatusEnum.rented]: "Véhicule à disposition.",
        [VehicleStatusEnum.maintenance]: "Véhicule en maintenance.",
    }

    return <Tooltip label={tooltipTextMap[status]}><Badge color={statusColorMap[status]}>{vehicleStatusLabelMap[status]}</Badge></Tooltip>
}

export default VehicleStatusBadge;
import {useGo} from "@refinedev/core";
import {Vehicle} from "../../types/vehicle";
import {Button, Tooltip} from "@mantine/core";
import {VehicleStatusEnum} from "../../types/schema.d";
import CanAccess from "../CanAccess";
import {useUserActions} from "../../context/UserActionsProvider";

const VehicleTransferButton = ({vehicle} : {vehicle: Vehicle | undefined}) => {

    const go = useGo();

    const userActions = useUserActions();

    if (!vehicle) return null;
    if (userActions.actions.length < 2) return null; // if the user have access to less than 2 actions, don't show the transfer option

    // Story 5.3 : le transfert reste sur l'Action courante, même pour qui voit toutes ses Actions
    // Sans Action courante, le serveur ne trouverait pas le véhicule non plus
    const otherAction = vehicle.action && vehicle.action.id !== userActions.current_action?.id ? vehicle.action : null;

    // data-disabled et non disabled : un bouton disabled ne reçoit pas le survol, la bulle ne s'ouvrirait pas
    return (
        <CanAccess permKey={"api.can_transfer_vehicle"}>
            <Tooltip label={`Pour transférer ce véhicule, passez sur l'Action ${otherAction?.name}`} disabled={!otherAction}>
                <Button
                    onClick={() => { if (!otherAction) go({to:`/vehicle/${vehicle.id}/transfer/`}) }}
                    disabled={vehicle.status === VehicleStatusEnum.rented && !otherAction}
                    data-disabled={otherAction ? true : undefined}
                    aria-disabled={otherAction ? true : undefined}
                >
                    Transférer
                </Button>
            </Tooltip>
        </CanAccess>
    )

}

export default VehicleTransferButton;
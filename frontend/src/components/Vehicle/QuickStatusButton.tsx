import {Vehicle} from "../../types/vehicle";
import {MouseEventHandler, useEffect, useState} from "react";
import {Button, ButtonProps, Loader, useMantineTheme} from "@mantine/core";
import {VehicleStatusEnum} from "../../types/schema.d";
import {useApiUrl, useCustomMutation, useInvalidate} from "@refinedev/core";
import {useTimeout} from "@mantine/hooks";
import {showNotification} from "@mantine/notifications";
import useAccessControl from "../../hooks/useAccessControl";
import {useBlockingPanel} from "../../hooks/garage/useBlockingPanel";
import {extractStepError} from "../../hooks/garage/interventionStepperUtils";
import {networkErrorNotification} from "../../utils/networkError";

const QuickStatusButton = ({ vehicle, disabled: disabledProps, ...otherProps}: {vehicle: Vehicle | undefined} & ButtonProps) => {

    const apiUrl = useApiUrl();
    const {mutateAsync, isLoading} = useCustomMutation();
    const invalidate = useInvalidate();
    const {isAuthorized} = useAccessControl();
    const {openIfBlocked} = useBlockingPanel();

    //Add a delay to the loading state to prevent flickering
    const [debouncedLoading, setDebouncedLoading] = useState(false);
    const {start, clear} = useTimeout(()=>{setDebouncedLoading(false)}, 300);

    useEffect(() => {
        if(isLoading){
            setDebouncedLoading(true);
            clear();
        }else{
            start();
        }
    }, [isLoading]);

    const theme = useMantineTheme();

    const label = vehicle?.status === VehicleStatusEnum.maintenance ?  "Remettre en disponible" : "Placer en maintenance";

    const disabled = (vehicle?.status !== VehicleStatusEnum.maintenance && vehicle?.status !== VehicleStatusEnum.available) || isLoading || debouncedLoading || disabledProps;

    const color = vehicle?.status === VehicleStatusEnum.maintenance ? "teal" : "yellow";

    const textColor = theme.colors.dark[5];

    const handleClick: MouseEventHandler<HTMLButtonElement> = (e) => {
        e.stopPropagation();
        if(!vehicle) return;
        const status = vehicle.status === VehicleStatusEnum.maintenance ? VehicleStatusEnum.available : VehicleStatusEnum.maintenance;

        const send = async (override_reason?: string) => {
            await mutateAsync({
                url: `${apiUrl}/garage/vehicle/${vehicle.id}/status/`,
                method: "post",
                values: {status, override_reason},
                successNotification: {
                    message: `Le véhicule a été ${status === VehicleStatusEnum.available ? "remis en disponible" : "placé en maintenance"}`,
                    type: "success",
                },
                errorNotification: false,
            });
            invalidate({resource: "vehicle", id: vehicle.id, invalidates: ["list", "many", "detail"]});
        };

        send().catch((error) => {
            if(!openIfBlocked(error, "set_available", send, vehicle.imat)) showNotification({color: "red", ...(networkErrorNotification(error) ?? {message: extractStepError(error)})});
        });
    }

    if(!isAuthorized("garage.change_vehicle_status") && !isAuthorized("api.change_vehicle")) return null;

    const loader = <Loader size="xs" color={textColor}/>;

    return (
        <Button {...otherProps} onClick={handleClick} disabled={disabled} color={color}>{isLoading? loader : label}</Button>
    )
}

export default QuickStatusButton;
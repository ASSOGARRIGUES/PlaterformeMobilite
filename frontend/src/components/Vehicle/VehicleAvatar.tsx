import {Vehicle} from "../../types/vehicle";
import {Avatar, AvatarProps, Image} from "@mantine/core";
import carIcon from "../../assets/car.svg";
import scooterIcon from "../../assets/scooter.svg";
import {VehicleTypeEnum} from "../../types/schema.d";


const VehicleAvatar = ({ vehicle, ...avatarProps}: { vehicle: Vehicle } & Omit<AvatarProps, "props">) => {

    const defaultIcon = vehicle?.type === VehicleTypeEnum.scouter ? scooterIcon : carIcon;

    return (
        <Avatar src={vehicle?.photo} alt="Véhicule" size={120} radius={60} color="brand" {...avatarProps}>
            <Image src={defaultIcon} alt="Véhicule"/>
        </Avatar>
    )
}

export default VehicleAvatar;
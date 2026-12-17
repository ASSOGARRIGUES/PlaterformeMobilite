import {Paper, Text} from "@mantine/core";
import {humanizeDate} from "../../constants";
import {CancelEndContract, EndContract} from "../../types/contract";
import BeneficiaryBadge from "../beneficiary/BeneficiaryBadge";
import VehicleBadge from "../Vehicle/VehicleBadge";

/** Véhicule, bénéficiaire et contrat concernés par une action : à lire avant de confirmer. */
const ContractIdentity = ({contract}: {contract: EndContract | CancelEndContract}) => (
    <Paper withBorder bg="gray.0" p="sm">
        <Text fw={700} size="lg" lh={1.3}>
            <VehicleBadge vehicle={contract.vehicle} noLink/>{" "}
            <Text span size="sm" fw={600} c="gray.7" className="sentry-mask">{contract.vehicle.imat}</Text>
        </Text>
        <Text><BeneficiaryBadge beneficiary={contract.beneficiary} noLink/></Text>
        <Text size="sm" c="gray.7">
            Contrat n° {contract.id} · Du {humanizeDate(contract.start_date)} au {humanizeDate(contract.end_date)}
        </Text>
    </Paper>
);

export default ContractIdentity;

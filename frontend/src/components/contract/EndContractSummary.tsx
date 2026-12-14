import {Table, Text} from "@mantine/core";
import {humanizeDate, humanizeNumber} from "../../constants";
import {EndContract} from "../../types/contract";
import {getDaysLate, Trip} from "../../utils/endContract";

/** Écart avec ce qui était prévu : mis en avant seulement s'il y a un dépassement. */
const Gap = ({over, children}: {over: boolean, children: string}) => (
    <Text size="sm" fw={over ? 700 : 400} c={over ? "orange.9" : "gray.7"}>{children}</Text>
);

/** Prévu et réel à la clôture, pour ajuster le prix : durée et distance. */
const EndContractSummary = ({contract, trip}: {contract: EndContract, trip: Trip | undefined}) => {
    const daysLate = getDaysLate(contract.end_date);
    // 0 est la valeur par défaut du formulaire de contrat : aucune limite n'a été saisie
    const maxDistance = contract.max_kilometer || undefined;
    const extraDistance = trip && maxDistance ? trip.distance - maxDistance : undefined;

    return (
        <Table mt="md" withTableBorder>
            <Table.Thead>
                <Table.Tr><Table.Th/><Table.Th>Prévu</Table.Th><Table.Th>Réel</Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
                <Table.Tr>
                    <Table.Th scope="row" fw={400}>Fin du contrat</Table.Th>
                    <Table.Td>{humanizeDate(contract.end_date)}</Table.Td>
                    <Table.Td>
                        {humanizeDate(new Date().toISOString())}
                        <Gap over={daysLate > 0}>
                            {daysLate > 0 ? `${daysLate} jour${daysLate > 1 ? "s" : ""} après la fin prévue` : "Dans les délais"}
                        </Gap>
                    </Table.Td>
                </Table.Tr>
                <Table.Tr>
                    <Table.Th scope="row" fw={400}>Distance</Table.Th>
                    <Table.Td>{maxDistance ? `${humanizeNumber(maxDistance)} km` : "Non renseignée"}</Table.Td>
                    <Table.Td>
                        {trip ? `${humanizeNumber(trip.distance)} km` : "Saisissez le kilométrage"}
                        {extraDistance !== undefined && (
                            <Gap over={extraDistance > 0}>
                                {extraDistance > 0 ? `${humanizeNumber(extraDistance)} km de trop` : "Dans la limite"}
                            </Gap>
                        )}
                    </Table.Td>
                </Table.Tr>
            </Table.Tbody>
        </Table>
    );
};

export default EndContractSummary;

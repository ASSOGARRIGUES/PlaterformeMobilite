import {Alert, List, Paper, Text} from "@mantine/core";
import {useDebouncedValue} from "@mantine/hooks";
import {IconTool} from "@tabler/icons-react";
import {BaseKey, useApiUrl, useCustom} from "@refinedev/core";
import {DEBOUNCE_TIME, humanizeDate} from "../../constants";
import {ContractReturnCheck} from "../../types/garage";

/** Clôture d'un contrat (story 4.4) : annonce le passage en maintenance et ses raisons, avec le kilométrage saisi. */
const ReturnMaintenanceAlert = ({contractId, endKilometer}: {contractId: BaseKey, endKilometer: number | string | undefined}) => {
    const apiUrl = useApiUrl();
    const [kilometer] = useDebouncedValue(endKilometer, DEBOUNCE_TIME);

    const {data, isError} = useCustom<ContractReturnCheck>({
        url: `${apiUrl}/contract/${contractId}/return-check/`,
        method: "get",
        config: {query: {end_kilometer: kilometer || undefined}},
        queryOptions: {keepPreviousData: true, cacheTime: 0},
        errorNotification: false,
    });

    if(isError) return <Text size="sm" c="dimmed" mt="md">Impossible de vérifier si ce véhicule passera en maintenance.</Text>;

    const {blocking_conditions: conditions = [], overrides = []} = data?.data ?? {};
    if(conditions.length === 0) return null;

    return (
        <Alert color="gray" mt="md" styles={{title: {color: "var(--mantine-color-text)"}}} icon={<IconTool/>} title="À la clôture, ce véhicule passera en maintenance">
            <List size="sm" spacing={4} styles={{itemWrapper: {display: "inline"}}}>
                {conditions.map((condition) => <List.Item key={condition.key}>{condition.label}</List.Item>)}
            </List>
            {overrides.map((override, index) => (
                <Paper key={index} p="xs" mt="sm">
                    <Text size="sm" fw={600}>Ce blocage avait été outrepassé pour ce contrat</Text>
                    <Text size="sm">« {override.reason} »</Text>
                    <Text size="sm" c="gray.7">{override.created_by}, le {humanizeDate(override.created_at)}</Text>
                </Paper>
            ))}
        </Alert>
    );
};

export default ReturnMaintenanceAlert;

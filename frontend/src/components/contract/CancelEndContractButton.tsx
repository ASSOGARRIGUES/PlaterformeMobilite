import {useState} from "react";
import {Box, Button, Text} from "@mantine/core";
import {IconArrowBackUp} from "@tabler/icons-react";
import {Contract} from "../../types/contract";
import {minutesSince} from "../../utils/endContract";
import CancelEndContractModal from "./CancelEndContractModal";

const CancelEndContractButton = ({contract, minutesLeft}: {contract: Contract, minutesLeft: number}) => {
    const [opened, setOpened] = useState(false);
    const author = contract.ended_by ? ` par ${contract.ended_by.first_name} ${contract.ended_by.last_name}` : "";

    return (
        <Box style={{flex: "1 1 100%"}}>
            <Button fullWidth color="red" variant="outline" leftSection={<IconArrowBackUp size={18}/>} onClick={() => setOpened(true)}>
                Annuler la clôture
            </Button>
            <Text size="sm" c="gray.7" mt={4}>
                Clôturé il y a {Math.max(0, Math.floor(minutesSince(contract.ended_at ?? "")))} min{author}. Annulation possible encore {minutesLeft} min.
            </Text>
            <CancelEndContractModal contractId={opened ? contract.id : undefined} onClose={() => setOpened(false)}/>
        </Box>
    );
};

export default CancelEndContractButton;

import {Group, Modal, Stack} from "@mantine/core";
import {useMediaQuery} from "@mantine/hooks";
import {ReactNode} from "react";

type ContractDialogProps = {
    opened: boolean,
    onClose: () => void,
    title: string,
    children: ReactNode,
    footer: ReactNode,
};

/** Fenêtre de clôture et d'annulation : plein écran sur téléphone, boutons toujours visibles, pas de fermeture par un clic à côté. */
const ContractDialog = ({opened, onClose, title, children, footer}: ContractDialogProps) => {
    const isMobile = useMediaQuery("(max-width: 48em)");

    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title={title}
            size="lg"
            fullScreen={isMobile}
            closeOnClickOutside={false}
            closeButtonProps={{"aria-label": "Fermer"}}
            styles={{title: {fontWeight: 700}, body: {paddingBottom: 0}}}
        >
            <Stack gap="md" pos="relative" mih={180}>{children}</Stack>
            <Group grow pos="sticky" bottom={0} bg="white" py="md" mt="xs" style={{zIndex: 1}}>{footer}</Group>
        </Modal>
    );
};

export default ContractDialog;

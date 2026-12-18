import { IconMenu2 } from "@tabler/icons-react";
import React from "react";
import { useThemedLayoutContext } from "@refinedev/mantine";
import { ActionIcon } from "@mantine/core";

/** Ouvre le menu sur mobile. Sur ordinateur, le menu est toujours visible et se réduit depuis le menu lui-même (sider). */
export const HamburgerMenu: React.FC = () => {
    const { mobileSiderOpen, setMobileSiderOpen } = useThemedLayoutContext();

    return (
        <ActionIcon
            hiddenFrom="md"
            aria-label="Menu"
            variant="transparent"
            c="white"
            style={{
                border: "none",
            }}
            size={48}
            onClick={() => setMobileSiderOpen(!mobileSiderOpen)}
        >
            <IconMenu2 size={22} />
        </ActionIcon>
    );
};

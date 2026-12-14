import {
    IconMenu2,
    IconIndentDecrease,
    IconIndentIncrease,
} from "@tabler/icons-react";
import React from "react";
import { useThemedLayoutContext } from "@refinedev/mantine";
import { ActionIcon } from "@mantine/core";

export const HamburgerMenu: React.FC = () => {
    const {
        siderCollapsed,
        setSiderCollapsed,
        mobileSiderOpen,
        setMobileSiderOpen,
    } = useThemedLayoutContext();

    return (
        <>
            <ActionIcon
                visibleFrom="md"
                aria-label={siderCollapsed ? "Agrandir le menu" : "Réduire le menu"}
                variant="transparent"
                c="white"
                style={{
                    border: "none",
                }}
                size={48}
                onClick={() => setSiderCollapsed(!siderCollapsed)}
            >
                {siderCollapsed ? (
                    <IconIndentIncrease size={22} />
                ) : (
                    <IconIndentDecrease size={22} />
                )}
            </ActionIcon>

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
        </>
    );
};

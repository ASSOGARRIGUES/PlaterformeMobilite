import React, {CSSProperties} from "react";
import { ThemedLayoutContextProvider } from "@refinedev/mantine";
import Header from "./header";
import {AppShell, useMantineTheme} from "@mantine/core";
import type { RefineThemedLayoutV2Props } from "@refinedev/mantine";
import NavBar from "./sider";
import {useThemedLayoutContext} from "@refinedev/mantine";
import {useMediaQuery} from "@mantine/hooks";
import {ErrorBoundary} from "react-error-boundary";
import ErrorFallback from "../ErrorFallback";
import {OfflineBanner} from "../garage/OfflineBanner";
import {GarageBottomNav} from "../garage/GarageBottomNav";
import {useLocation} from "react-router-dom";
import {PAGE_HEIGHT, PageBarProvider, usePageRefreshable} from "./PageBar";
import {PullToRefresh} from "./PullToRefresh";

/** Flow plein écran (fiche d'intervention en cours de saisie) : la nav globale et le FAB
 * n'ont pas leur place ici (action hors-contexte, distraction sur un flow tactile linéaire) —
 * le stepper fournit sa propre sortie (flèche retour du header). */
const isFocusedFlowPath = (pathname: string) =>
    /^\/garage\/(intervention|inspection)\/(create|\d+)(\/edit)?\/?$/.test(pathname)
    // Formulaire d'un contrôle technique et son étape « Suivi d'entretien » : leur barre d'actions est collée en bas
    || /^\/vehicle\/\d+\/technical-control\/(create|\d+\/edit|\d+\/signalements)\/?$/.test(pathname);

/** Pages de stepper (InterventionStepperShell) : elles affichent le bandeau « Hors ligne » dans leur flux. */
const hasInlineOfflineBanner = (pathname: string) =>
    /^\/garage\/(intervention|inspection)\/\d+(\/edit)?\/?$/.test(pathname);

const LayoutContent: React.FC<RefineThemedLayoutV2Props> = ({Title, children}) => {

    const { siderCollapsed, mobileSiderOpen } = useThemedLayoutContext();
    const navBarWidth = siderCollapsed ? 80 : 200;

    // Même seuil que la barre et les pages : sinon, entre les deux, ni bouton Actualiser ni geste
    const theme = useMantineTheme();
    const isMobile = !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, {getInitialValueInEffect: false})
    const isStandalone = !!useMediaQuery('(display-mode: standalone)', false, {getInitialValueInEffect: false})
    const location = useLocation()
    const refreshable = usePageRefreshable()

    const isPWAMobile = isMobile && isStandalone
    const showBottomNav = isPWAMobile && !isFocusedFlowPath(location.pathname)

    const headerHeight = `calc(${isMobile ? 52 : 56}px + env(safe-area-inset-top))`;
    const bottomNavHeight = 'calc(64px + env(safe-area-inset-bottom))';
    const pagePadding = hasInlineOfflineBanner(location.pathname) && isMobile ? '0px' : isMobile ? '12px' : '16px';

    const pageHeight = `calc(var(--viewport-height) - ${headerHeight} - ${pagePadding} - ${showBottomNav ? bottomNavHeight : '0px'})`;

    return (
        <div style={{'--page-bar-height': headerHeight, '--page-height': pageHeight} as CSSProperties}>
            <AppShell
                layout="alt"
                header={{height: headerHeight, offset: false}}
                navbar={{width:navBarWidth, breakpoint:"md", collapsed:{mobile:!mobileSiderOpen}}}
                footer={{height: bottomNavHeight, collapsed: !showBottomNav}}
            >
                <Header isMobile={isMobile} isPWAMobile={isPWAMobile} />
                <NavBar Title={Title} />

                <AppShell.Main
                    pt={`calc(${headerHeight} + ${pagePadding})`}
                    style={{backgroundColor: "var(--mantine-color-scheme-dark)", minHeight: "var(--viewport-height)"}}
                >
                    {!hasInlineOfflineBanner(location.pathname) && <OfflineBanner />}
                    <ErrorBoundary FallbackComponent={ErrorFallback}>
                        <PullToRefresh enabled={isMobile && refreshable} style={{paddingRight: 8, paddingLeft: 8, minHeight: PAGE_HEIGHT}}>
                            {children}
                        </PullToRefresh>
                    </ErrorBoundary>

                </AppShell.Main>

                {showBottomNav && (
                    <AppShell.Footer style={{borderTop: 'none'}}>
                        <GarageBottomNav />
                    </AppShell.Footer>
                )}

            </AppShell>
        </div>
    );
};

export const Layout: React.FC<RefineThemedLayoutV2Props> = (props) => (
    <PageBarProvider>
        <LayoutContent {...props} />
    </PageBarProvider>
);

import React, {CSSProperties, useState} from "react";
import { ThemedLayoutContextProvider } from "@refinedev/mantine";
import Header from "./header";
import {AppShell} from "@mantine/core";
import type { RefineThemedLayoutV2Props } from "@refinedev/mantine";
import NavBar from "./sider";
import {useThemedLayoutContext} from "@refinedev/mantine";
import {ErrorBoundary} from "react-error-boundary";
import ErrorFallback from "../ErrorFallback";
import {InlineBannerContext, OFFLINE_BANNER_HEIGHT, OfflineBanner, useBannerState} from "../garage/OfflineBanner";
import {NetworkGate} from "../network/NetworkGate";
import {GarageBottomNav} from "../garage/GarageBottomNav";
import {OfflineSync} from "../garage/OfflineSync";
import {useLocation} from "react-router-dom";
import {PAGE_HEIGHT, PageBarProvider, usePageRefreshable} from "./PageBar";
import {PullToRefresh} from "./PullToRefresh";
import {useIsMobileLayout, useIsStandalone} from "../../hooks/useMobileLayout";

/** Flow plein écran (fiche d'intervention en cours de saisie) : la nav globale et le FAB
 * n'ont pas leur place ici (action hors-contexte, distraction sur un flow tactile linéaire) —
 * le stepper fournit sa propre sortie (flèche retour du header). */
const isFocusedFlowPath = (pathname: string) =>
    /^\/garage\/(intervention|inspection)\/(create|\d+)(\/edit)?\/?$/.test(pathname)
    // Formulaire d'un contrôle technique et son étape « Suivi d'entretien » : leur barre d'actions est collée en bas
    || /^\/vehicle\/\d+\/technical-control\/(create|\d+\/edit|\d+\/signalements)\/?$/.test(pathname);

const LayoutContent: React.FC<RefineThemedLayoutV2Props> = ({Title, children}) => {

    const { siderCollapsed, mobileSiderOpen } = useThemedLayoutContext();
    const navBarWidth = siderCollapsed ? 80 : 200;

    // Même seuil que la barre et les pages : sinon, entre les deux, ni bouton Actualiser ni geste
    const isMobile = useIsMobileLayout()
    const isStandalone = useIsStandalone()
    const location = useLocation()
    const refreshable = usePageRefreshable()
    // Fiche en cours (InterventionStepperShell) : le bandeau est dans son flux, pas sous la barre. Déclaré par la page, pas
    // deviné par l'adresse : une intervention validée a la même adresse et n'a pas de bandeau à elle (story 6.2)
    const [inlineBanner, setInlineBanner] = useState(false)
    const bannerState = useBannerState()
    const bannerHeight = !inlineBanner && bannerState !== 'online' ? `${OFFLINE_BANNER_HEIGHT}px` : '0px'

    const isPWAMobile = isMobile && isStandalone
    const showBottomNav = isPWAMobile && !isFocusedFlowPath(location.pathname)

    const headerHeight = `calc(${isMobile ? 52 : 56}px + env(safe-area-inset-top))`;
    const bottomNavHeight = 'calc(64px + env(safe-area-inset-bottom))';
    const pagePadding = inlineBanner && isMobile ? '0px' : isMobile ? '12px' : '16px';

    const pageHeight = `calc(var(--viewport-height) - ${headerHeight} - ${pagePadding} - ${bannerHeight} - ${showBottomNav ? bottomNavHeight : '0px'})`;

    return (
        <InlineBannerContext.Provider value={setInlineBanner}>
        <div style={{'--page-bar-height': headerHeight, '--offline-banner-height': bannerHeight, '--page-height': pageHeight} as CSSProperties}>
            <AppShell
                layout="alt"
                header={{height: headerHeight, offset: false}}
                navbar={{width:navBarWidth, breakpoint:"md", collapsed:{mobile:!mobileSiderOpen}}}
                footer={{height: bottomNavHeight, collapsed: !showBottomNav}}
            >
                <OfflineSync />
                <Header isMobile={isMobile} isPWAMobile={isPWAMobile} />
                <NavBar Title={Title} />

                <AppShell.Main
                    pt={`calc(${headerHeight} + ${pagePadding})`}
                    style={{backgroundColor: "var(--mantine-color-scheme-dark)", minHeight: "var(--viewport-height)"}}
                >
                    {!inlineBanner && <OfflineBanner />}
                    <ErrorBoundary FallbackComponent={ErrorFallback}>
                        <PullToRefresh enabled={isMobile && refreshable} style={{paddingRight: 8, paddingLeft: 8, minHeight: PAGE_HEIGHT}}>
                            <NetworkGate>{children}</NetworkGate>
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
        </InlineBannerContext.Provider>
    );
};

export const Layout: React.FC<RefineThemedLayoutV2Props> = (props) => (
    <PageBarProvider>
        <LayoutContent {...props} />
    </PageBarProvider>
);

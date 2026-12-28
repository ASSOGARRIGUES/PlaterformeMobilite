import { createContext, ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useGo, useResource } from '@refinedev/core'
import { ActionIcon, Anchor, Box, Breadcrumbs, Group, Text, Title, Tooltip, useMantineTheme } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { IconArrowLeft, IconRefresh, IconX } from '@tabler/icons-react'
import { useRefreshPage } from '../../hooks/useRefreshPage'
import { useGoBack } from '../../hooks/useReturnTo'

/**
 * Barre unique de l'application (story 5.5) : à gauche la page (retour, titre, contexte), à droite l'utilisateur.
 * Chaque page rend `<PageBar … />` ; son contenu est envoyé dans la barre par un portail. Jamais d'action de page ici
 * (Modifier, Ajouter…) : elles vont dans la page.
 */

/** Bas de la barre, zone sûre et bandeau « Hors ligne » compris (story 6.2) : à utiliser pour tout élément collant
 * (`position: sticky`). */
export const PAGE_BAR_BOTTOM = 'calc(var(--page-bar-height, 0px) + var(--offline-banner-height, 0px))'
/** Hauteur visible d'une page, sous la barre et au-dessus de la barre du bas (PWA). En `height` pour une page à défilement
 * interne (listes, steppers) ; jamais `100%`, la zone principale grandit avec son contenu. */
export const PAGE_HEIGHT = 'var(--page-height, 100vh)'

type Registration = { id: symbol; refreshable: boolean }
type PageBarContextValue = {
  slot: HTMLElement | null
  setSlot: (slot: HTMLElement | null) => void
  pages: Registration[]
  register: (page: Registration) => () => void
}

const PageBarContext = createContext<PageBarContextValue | null>(null)

export function PageBarProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [pages, setPages] = useState<Registration[]>([])
  // Stable : sinon chaque inscription en relancerait une autre
  const register = useCallback((page: Registration) => {
    setPages((all) => [...all, page])
    return () => setPages((all) => all.filter((other) => other.id !== page.id))
  }, [])
  const value = useMemo(() => ({ slot, setSlot, pages, register }), [slot, pages, register])
  return <PageBarContext.Provider value={value}>{children}</PageBarContext.Provider>
}

/** Vrai si la page affichée accepte d'être rechargée (bouton ou geste) : jamais pendant une saisie. */
export const usePageRefreshable = () => {
  const pages = useContext(PageBarContext)?.pages ?? []
  return pages.length > 0 && pages.every((page) => page.refreshable)
}

export type Crumb = { label: ReactNode; to: string; query?: Record<string, string> }

export type PageBarProps = {
  title: ReactNode
  /** Seconde ligne sur mobile ; sur ordinateur, affichée seulement sans fil d'Ariane. */
  subtitle?: ReactNode
  badge?: ReactNode
  /** Fil d'Ariane (ordinateur), sans la page elle-même. */
  crumbs?: Crumb[]
  onBack?: () => void
  backLabel?: string
  /** Croix « Fermer » à droite, contre l'avatar : **réservée aux fiches en cours de saisie** (contrôle, intervention), pour
   * sortir de la fiche sans la perdre. Seule exception à « pas d'action de page dans la barre » (Simon, 22/12/2026). */
  onClose?: () => void
  /** Faux sur un écran de saisie : recharger pourrait écraser ce qui est en cours. */
  refreshable?: boolean
  /** Passage obligé de toute sortie par la barre (retour, fil d'Ariane), ex. enregistrer avant de quitter. */
  leave?: (navigate: () => void) => void
}

const direct = (navigate: () => void) => navigate()
const crumbHref = (crumb: Crumb) => crumb.query ? `${crumb.to}?${new URLSearchParams(crumb.query)}` : crumb.to

function RefreshButton() {
  const { refresh, refreshing } = useRefreshPage()
  return (
    <Tooltip label="Actualiser" openDelay={300}>
      <ActionIcon variant="transparent" c="white" size={28} loading={refreshing} loaderProps={{ color: 'white' }} aria-label="Actualiser les données" onClick={() => void refresh()}>
        <IconRefresh size={18} />
      </ActionIcon>
    </Tooltip>
  )
}

export function PageBarContent({ title, subtitle, badge, crumbs, onBack, backLabel = 'Retour', onClose, refreshable = true, leave = direct }: PageBarProps) {
  const go = useGo()
  const theme = useMantineTheme()
  const isMobile = !!useMediaQuery(`(max-width: ${theme.breakpoints.sm})`, false, { getInitialValueInEffect: false })
  const withCrumbs = !isMobile && !!crumbs?.length
  return (
    <Group gap={isMobile ? 0 : 4} wrap="nowrap" c="white" style={{ flex: 1, minWidth: 0 }}>
      {onBack && (
        <ActionIcon variant="transparent" c="white" size={isMobile ? 48 : 40} aria-label={backLabel} onClick={() => leave(onBack)}>
          <IconArrowLeft size={22} />
        </ActionIcon>
      )}
      <Box pl={onBack ? 4 : 'sm'} style={{ flex: 1, minWidth: 0 }}>
        {withCrumbs && (
          <Box component="nav" aria-label="Fil d'Ariane"><Breadcrumbs separator="›" separatorMargin={6} fz={12} lh={1.35} styles={{ root: { flexWrap: 'nowrap' }, separator: { color: 'inherit' } }}>
            {crumbs.map((crumb) => (
              <Anchor key={crumbHref(crumb)} href={crumbHref(crumb)} inherit c="white" underline="always" truncate
                onClick={(event) => {
                  // Ctrl/Cmd/Maj-clic, clic du milieu : nouvel onglet, comme un lien ordinaire
                  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  leave(() => go({ to: crumb.to, query: crumb.query }))
                }}>
                {crumb.label}
              </Anchor>
            ))}
          </Breadcrumbs></Box>
        )}
        <Group gap={8} wrap="nowrap">
          <Title order={1} fz={isMobile ? 16 : 17} lh={1.35} lineClamp={1} style={{ minWidth: 0, wordBreak: 'break-all' }}>{title}</Title>
          {!isMobile && badge && <Box style={{ flexShrink: 0, display: 'flex' }}>{badge}</Box>}
          {!isMobile && refreshable && <RefreshButton />}
        </Group>
        {!withCrumbs && subtitle && <Text fz={12} lh={1.35} truncate>{subtitle}</Text>}
      </Box>
      {onClose && (
        // Écart avec l'avatar : on ne touche pas l'un pour l'autre
        <ActionIcon variant="transparent" c="white" size={isMobile ? 48 : 40} mr={8} aria-label="Fermer" onClick={() => leave(onClose)}>
          <IconX size={24} />
        </ActionIcon>
      )}
    </Group>
  )
}

export function PageBar(props: PageBarProps) {
  const context = useContext(PageBarContext)
  const register = context?.register
  const refreshable = props.refreshable ?? true
  useLayoutEffect(() => register?.({ id: Symbol('page'), refreshable }), [register, refreshable])

  // Hors du layout (tests, aperçus) : sur place
  if (!context) return <PageBarContent {...props} />
  return context.slot && createPortal(<PageBarContent {...props} />, context.slot)
}

/** Pages du menu : pas de retour. */
const ROOT_PATH = /^\/(beneficiary|vehicle|contract|vehicle_review|garage|garage\/intervention|buglist)?\/?$/

/** Emplacement dans la barre. Tant qu'aucune page n'a rendu la sienne (chargement), nom de la rubrique et retour. */
export function PageBarSlot() {
  const context = useContext(PageBarContext)
  const { pathname } = useLocation()
  const goBack = useGoBack('/')
  const { resource } = useResource()
  const waiting = !context?.pages.length
  return (
    <>
      <Box ref={context?.setSlot} style={{ flex: 1, minWidth: 0, display: waiting ? 'none' : 'flex' }} />
      {waiting && (
        <PageBarContent title={resource?.meta?.label ?? ''} refreshable={false} onBack={ROOT_PATH.test(pathname) ? undefined : goBack} />
      )}
    </>
  )
}

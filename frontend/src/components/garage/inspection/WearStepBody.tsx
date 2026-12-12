import { useLayoutEffect, useRef } from 'react'
import { Alert, Box, Collapse, Group, List, Stack, Text, Title, UnstyledButton } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconAlertTriangle, IconChevronDown, IconChevronUp, IconClipboardOff } from '@tabler/icons-react'
import { MeasurableTask } from '../../../types/garage'
import { PagerDots } from '../PagerDots'
import { WearInput, WearTaskCard } from '../WearTaskCard'
import { WearConfig, wearZoneKey } from '../wearUtils'
import { chunkWearTasks, packWearPages } from '../../../hooks/garage/inspectionStepperUtils'

/** Espace entre deux cartes (px) : sert au rendu et au calcul de la pagination. */
const CARD_GAP = 12

/** Les cartes du calque de mesure ne sont jamais manipulées. */
const ignoreChange = () => undefined

type WearStepBodyProps = {
  tasks: MeasurableTask[]
  values: Record<number, number>
  onSet: (taskId: number, value: number | null) => void
  page: number
  /** Nombre de cartes par page, calculé ici et remonté par `onPageSizes`. */
  pageSizes: number[]
  onPageSizes: (sizes: number[]) => void
  input: WearInput
  config: WearConfig
  /** Dernière mesure connue par tâche : repère et avertissement sur chaque carte, détail en clair quand il n'y a qu'une tâche. */
  last?: Record<number, { level: number; date: string | null }>
  /** Statut du véhicule : annonce du passage en maintenance si une mesure est critique (story 4.6). */
  vehicleStatus?: string
}

/**
 * Étape Usure : titre + points de page sur une ligne, puis autant de cartes que la hauteur visible le permet.
 *
 * Pagination mesurée, sans hauteur supposée : un calque invisible rend toutes les cartes dans leur état courant,
 * `packWearPages` les range selon la place réellement disponible. Elle est recalculée à l'entrée dans l'étape,
 * quand la zone change de taille (clavier, rotation, alerte d'erreur) ou de mode de saisie, mais pas pendant
 * la saisie : une carte qui grandit (avertissement) ne change pas de page sous le doigt du garagiste.
 */
export function WearStepBody({ tasks, values, onSet, page, pageSizes, onPageSizes, input, config, last, vehicleStatus }: WearStepBodyProps) {
  const pages = chunkWearTasks(tasks, pageSizes)
  const current = pages[Math.min(page, Math.max(0, pages.length - 1))] ?? []
  const single = tasks.length === 1
  // Story 4.6 (D4) : déduit de la zone « critique » des cartes, toutes pages comprises ; la liste exacte vient du serveur à la validation.
  const critical = vehicleStatus === 'maintenance' ? [] : tasks.filter((task) => wearZoneKey(values[task.id], config) === 'critical')
  const [detailOpened, { toggle: toggleDetail }] = useDisclosure(false)

  const cardsRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  // Dernière version des valeurs pour la mesure, sans en faire une dépendance du recalcul.
  const sizesRef = useRef(pageSizes)
  sizesRef.current = pageSizes
  const onPageSizesRef = useRef(onPageSizes)
  onPageSizesRef.current = onPageSizes
  const taskKey = tasks.map((task) => task.id).join(',')

  useLayoutEffect(() => {
    const cards = cardsRef.current
    const measure = measureRef.current
    // La zone visible est le viewport du ScrollArea du stepper : c'est lui qui rétrécit avec le clavier ou une alerte.
    const viewport = cards?.closest<HTMLElement>('.mantine-ScrollArea-viewport')
    if (!cards || !measure || !viewport) return

    const recompute = () => {
      const bottom = viewport.getBoundingClientRect().bottom - parseFloat(getComputedStyle(viewport).paddingBottom || '0')
      const available = bottom - cards.getBoundingClientRect().top
      const heights = [...measure.children].map((child) => (child as HTMLElement).offsetHeight)
      const sizes = packWearPages(heights, available, CARD_GAP)
      if (sizes.join(',') !== sizesRef.current.join(',')) onPageSizesRef.current(sizes)
    }

    recompute()
    const observer = new ResizeObserver(recompute)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [taskKey, input])

  return (
    <Stack gap={12} h="100%">
      <Group justify="space-between" mih={30} wrap="nowrap">
        <Title order={3}>Usure</Title>
        <PagerDots count={pages.length} index={page} />
      </Group>
      {/* Une ligne courte (décision de Simon du 2026-12-13), sans nouvelle pagination à son apparition : la carte en
          cours de saisie ne change pas de page. Le détail (pièces et valeurs) s'ouvre en la touchant, et défile. */}
      {critical.length > 0 && (
        <Alert color="red" p="xs" icon={<IconAlertTriangle size={20} />}>
          <UnstyledButton onClick={toggleDetail} aria-expanded={detailOpened} w="100%">
            <Group justify="space-between" gap="xs" wrap="nowrap">
              <Text size="sm" fw={700} c="red.9">
                {vehicleStatus === 'rented'
                  ? 'Le véhicule passera en maintenance à son retour'
                  : 'Le véhicule passera en maintenance à la validation'}
              </Text>
              {detailOpened ? <IconChevronUp size={18} aria-hidden /> : <IconChevronDown size={18} aria-hidden />}
            </Group>
          </UnstyledButton>
          <Collapse in={detailOpened}>
            <Box mah={96} mt={4} style={{ overflowY: 'auto' }}>
              <List size="sm" spacing={2}>
                {critical.map((task) => <List.Item key={task.id}>{task.name} : {values[task.id]}/10</List.Item>)}
              </List>
            </Box>
          </Collapse>
        </Alert>
      )}
      {tasks.length === 0 ? (
        <Stack align="center" justify="center" gap={12} ta="center" px="md" style={{ flex: 1 }}>
          <Box w={72} h={72} bg="gray.1" c="dimmed" style={{ borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <IconClipboardOff size={36} aria-hidden />
          </Box>
          <Text fw={700} fz={17}>Aucune mesure d&apos;usure pour ce type de véhicule.</Text>
          <Text c="dimmed">Passez à l&apos;étape suivante.</Text>
        </Stack>
      ) : (
        <div ref={cardsRef} style={{ position: 'relative' }}>
          <Stack gap={CARD_GAP} data-testid="wear-cards">
            {current.map((task) => (
              <WearTaskCard
                key={task.id}
                task={task}
                value={values[task.id]}
                onChange={(value) => onSet(task.id, value)}
                input={input}
                config={config}
                roomy={single}
                last={last?.[task.id]}
              />
            ))}
          </Stack>
          {/* Calque de mesure : mêmes cartes, même largeur, invisible, hors du flux et du défilement. */}
          <div aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 0, overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' }}>
            <div ref={measureRef}>
              {tasks.map((task) => (
                <WearTaskCard
                  key={task.id}
                  task={task}
                  value={values[task.id]}
                  onChange={ignoreChange}
                  input={input}
                  config={config}
                  roomy={single}
                  last={last?.[task.id]}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </Stack>
  )
}

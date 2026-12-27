import { useEffect, useRef, useState } from 'react'
import { useGo } from '@refinedev/core'
import { ActionIcon, TextInputProps } from '@mantine/core'
import { IconCamera } from '@tabler/icons-react'
import { PlateScanner } from '../../components/Vehicle/plateScan/PlateScanner'
import { canScanPlates } from '../../components/Vehicle/plateScan/loadPlateEngine'
import { Vehicle } from '../../types/vehicle'
import { useStepBackButton } from '../garage/useStepBackButton'
import { useIsMobileLayout } from '../useMobileLayout'

type SearchInputProps = Omit<TextInputProps, 'value' | 'onChange'> & { ref?: React.Ref<HTMLInputElement> }

/** Bouton de scan dans le champ de recherche des véhicules (story 9.3), à étaler sur le `TextInput` : téléphone avec
 * appareil photo seulement, sinon rien. */
export function useVehicleScanField(): SearchInputProps {
  const go = useGo()
  const isMobile = useIsMobileLayout()
  const inputRef = useRef<HTMLInputElement>(null)
  const [opened, setOpened] = useState(false)
  // « Taper la plaque » : le curseur va dans la recherche une fois le scanner refermé
  const typeNext = useRef(false)
  // Retour du téléphone : ferme le scanner, sans quitter la liste ; toute sortie passe par `leave`
  const leave = useStepBackButton(opened, () => setOpened(false))
  const close = (then?: () => void) => leave(() => {
    setOpened(false)
    then?.()
  })

  useEffect(() => {
    if (opened || !typeNext.current) return
    typeNext.current = false
    inputRef.current?.focus()
  }, [opened])

  // Téléphone tourné, scanner ouvert : il reste affiché
  if ((!isMobile && !opened) || !canScanPlates()) return {}
  return {
    ref: inputRef,
    // Sans largeur naturelle : les boutons du tableau restent à côté du champ, qui grandit pour remplir la ligne
    styles: { input: { height: 48, minHeight: 48, width: 0, minWidth: '100%' } },
    rightSectionWidth: 48,
    rightSection: (
      <>
        <ActionIcon variant="subtle" color="cyan.9" size={44} aria-label="Scanner une plaque" onClick={() => setOpened(true)}>
          <IconCamera size={26} />
        </ActionIcon>
        <PlateScanner
          opened={opened}
          onClose={() => close()}
          onType={() => { typeNext.current = true; close() }}
          onFound={(vehicle: Vehicle) => close(() => go({ to: `/vehicle/${vehicle.id}` }))}
        />
      </>
    ),
  }
}

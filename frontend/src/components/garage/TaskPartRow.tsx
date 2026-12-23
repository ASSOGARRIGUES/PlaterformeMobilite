import { KeyboardEvent, useRef } from 'react'
import { ActionIcon, Group, Input, NumberInput, TextInput } from '@mantine/core'
import { IconX } from '@tabler/icons-react'
import { LocalTaskPart } from '../../types/garage'

type TaskPartRowProps = {
  part: LocalTaskPart
  onChange: (patch: Partial<LocalTaskPart>) => void
  /** Enregistrement de la pièce : à la sortie de chaque champ */
  onCommit: () => void
  onRemove: () => void
}

/** Touche « Suivant » (ou Entrée) du clavier : champ suivant ; sur le dernier, ferme le clavier (blur → onCommit). */
const nextOnEnter = (next: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== 'Enter') return
  event.preventDefault()
  next()
}

/** Une pièce d'une tâche réalisée (Désignation, P.U., Qté), en édition. */
export function TaskPartRow({ part, onChange, onCommit, onRemove }: TaskPartRowProps) {
  const priceRef = useRef<HTMLInputElement>(null)
  const quantityRef = useRef<HTMLInputElement>(null)

  return (
    // Passe à la ligne quand la carte est étroite (téléphone) : Désignation pleine largeur, puis P.U., Qté et la croix
    <Group wrap="wrap" align="flex-end" gap="sm">
      <TextInput
        label="Désignation"
        value={part.name}
        onChange={(e) => onChange({ name: e.currentTarget.value })}
        onBlur={onCommit}
        enterKeyHint="next"
        onKeyDown={nextOnEnter(() => priceRef.current?.focus())}
        style={{ flex: '2 1 160px' }}
      />
      <NumberInput
        ref={priceRef}
        label="P.U."
        min={0}
        decimalScale={2}
        value={part.unitPrice}
        onChange={(value) => onChange({ unitPrice: Math.max(0, Number(value) || 0) })}
        onBlur={onCommit}
        enterKeyHint="next"
        onKeyDown={nextOnEnter(() => quantityRef.current?.focus())}
        style={{ flex: '1 1 90px' }}
      />
      <NumberInput
        ref={quantityRef}
        label="Qté"
        min={1}
        value={part.quantity}
        onChange={(value) => onChange({ quantity: Math.max(1, Number(value) || 1) })}
        onBlur={onCommit}
        enterKeyHint="done"
        onKeyDown={nextOnEnter(() => quantityRef.current?.blur())}
        style={{ flex: '1 1 70px' }}
      />
      <Input.Wrapper label=" ">
        <ActionIcon size="lg" color="red" variant="subtle" onClick={onRemove} aria-label="Supprimer la pièce">
          <IconX size={18} stroke={2} />
        </ActionIcon>
      </Input.Wrapper>
    </Group>
  )
}

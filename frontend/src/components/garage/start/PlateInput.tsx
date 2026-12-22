import { forwardRef } from 'react'
import { Box, Text, TextInput } from '@mantine/core'

export type PlateInputState = 'idle' | 'focus' | 'none'

type Props = {
  value: string
  /** Absent en lecture seule. */
  onChange?: (value: string) => void
  onFocus?: () => void
  state?: PlateInputState
  small?: boolean
  readOnly?: boolean
}

const BORDER: Record<PlateInputState, string> = {
  idle: '#1d2329',
  focus: 'var(--mantine-color-cyan-7)',
  none: 'var(--mantine-color-red-8)',
}
const HALO: Record<PlateInputState, string> = {
  idle: '',
  focus: '0 0 0 4px rgba(16, 152, 173, .45), ',
  none: '0 0 0 4px rgba(201, 42, 42, .3), ',
}

/** Champ en forme de plaque française (story 9.1) : bande bleue « F », grosses lettres à chasse fixe, majuscules. */
export const PlateInput = forwardRef<HTMLInputElement, Props>(({ value, onChange, onFocus, state = 'idle', small, readOnly }, ref) => (
  <Box
    w={small ? 240 : 262}
    h={small ? 54 : 62}
    bg="white"
    style={{
      display: 'flex',
      border: `3px solid ${BORDER[state]}`,
      borderRadius: 9,
      overflow: 'hidden',
      boxShadow: `${HALO[state]}0 6px 18px rgba(0, 0, 0, .35)`,
    }}
  >
    <Box w={34} bg="#1f3f9e" c="white" pb={5} style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', flexShrink: 0 }} aria-hidden>
      <Text fw={700} fz={15} c="white">F</Text>
    </Box>
    <TextInput
      ref={ref}
      label="Immatriculation"
      placeholder="AB-123-CD"
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange?.(event.currentTarget.value.toUpperCase().replace(/[^A-Z0-9\- ]/g, ''))}
      onFocus={onFocus}
      variant="unstyled"
      inputMode="text"
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      style={{ flex: 1, minWidth: 0 }}
      styles={{
        root: { height: '100%' },
        // Libellé caché (lecteurs d'écran seulement), sans place dans la plaque
        label: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' },
        wrapper: { height: '100%' },
        input: {
          height: '100%',
          fontFamily: 'var(--mantine-font-family-monospace)',
          fontWeight: 800,
          fontSize: small ? 24 : 27,
          letterSpacing: '.03em',
          textAlign: 'center',
          color: '#111',
          padding: '0 6px',
        },
      }}
      classNames={{ input: 'sentry-mask' }}
    />
  </Box>
))
PlateInput.displayName = 'PlateInput'

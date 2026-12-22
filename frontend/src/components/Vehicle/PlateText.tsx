import { Mark, Text, TextProps } from '@mantine/core'
import { plateMatchRange } from './plate'

type Props = { imat: string; search?: string } & TextProps

/** Plaque, avec la partie cherchée surlignée, tirets compris (story 9.1, D10) : page Véhicules et lignes du +. */
const PlateText = ({ imat, search = '', ...textProps }: Props) => {
  const range = plateMatchRange(imat, search)
  return (
    <Text component="span" className="sentry-mask" {...textProps}>
      {range ? (
        <>
          {imat.slice(0, range[0])}
          <Mark color="yellow.2">{imat.slice(range[0], range[1])}</Mark>
          {imat.slice(range[1])}
        </>
      ) : imat}
    </Text>
  )
}

export default PlateText

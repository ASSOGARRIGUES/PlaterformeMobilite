import { Center, Loader } from '@mantine/core'
import { RightsFailure } from '../../hooks/useAccessControl'
import { ErrorComponent } from '../ErrorComponent'
import { NeedsNetwork } from './NeedsNetwork'

/** Ce qu'affiche une page dont les droits n'ont pas pu être lus (story 6.2) : voir `RightsFailure`. */
export function RightsUnavailable({ failure }: { failure: RightsFailure }) {
  if (failure === 'forbidden') return <ErrorComponent errorMessage="Vous n'avez pas accès à cette page" />
  if (failure === 'session') return <Center h="60vh"><Loader /></Center>
  return <NeedsNetwork slow={failure === 'slow'} />
}

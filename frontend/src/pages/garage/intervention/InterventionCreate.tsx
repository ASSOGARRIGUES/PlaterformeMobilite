import { StartSheetPage } from '../../../components/garage/start/StartSheetPage'
import { useGoBack } from '../../../hooks/useReturnTo'

const InterventionCreate = () => {
  const goBack = useGoBack('/garage/intervention')
  return <StartSheetPage kind="intervention" onBack={goBack} />
}

export default InterventionCreate

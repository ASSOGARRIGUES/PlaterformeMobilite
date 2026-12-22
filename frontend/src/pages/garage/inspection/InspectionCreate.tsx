import { StartSheetPage } from '../../../components/garage/start/StartSheetPage'
import { useReturnTo } from '../../../hooks/useReturnTo'

const InspectionCreate = () => {
  const returnTo = useReturnTo()
  return <StartSheetPage kind="inspection" onBack={() => returnTo('/garage')} />
}

export default InspectionCreate

import {
  IconAlarm, IconAlertOctagon, IconAlertTriangle, IconCertificate, IconCertificateOff, IconHandStop, IconInfoCircle, IconRotateClockwise2,
} from '@tabler/icons-react'
import { DefectSeverityEnum, TechnicalControlResultEnum } from '../../../types/schema.d'
import { CtIconKey } from './technicalControlUtils'

export const CT_ICONS: Record<CtIconKey, typeof IconCertificate> = {
  certificate: IconCertificate,
  certificateOff: IconCertificateOff,
  alarm: IconAlarm,
  counterVisit: IconRotateClockwise2,
  immobilized: IconHandStop,
}

export const RESULT_ICON: Record<TechnicalControlResultEnum, typeof IconCertificate> = {
  [TechnicalControlResultEnum.favorable]: IconCertificate,
  [TechnicalControlResultEnum.major_defects]: IconAlertTriangle,
  [TechnicalControlResultEnum.critical_defects]: IconAlertOctagon,
}

export const SEVERITY_ICON: Record<DefectSeverityEnum, typeof IconCertificate> = {
  [DefectSeverityEnum.critical]: IconAlertOctagon,
  [DefectSeverityEnum.major]: IconAlertTriangle,
  [DefectSeverityEnum.minor]: IconInfoCircle,
}

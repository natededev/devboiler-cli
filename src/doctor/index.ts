export {
  PROJECT_CHECKS,
  PROJECT_CHECK_IDS,
  runProjectChecks,
} from './projectChecks.js';
export type { ProjectCheckId, ProjectCheckOutcome } from './projectChecks.js';
export {
  ENVIRONMENT_CHECK_IDS,
  buildDoctorReport,
  doctorExitCode,
  environmentFinding,
  projectVerdict,
  summarize,
} from './report.js';
export type { DoctorVerdict } from './report.js';

/**
 * ATTENDANCE PRO — Domain model
 * Mirrors the Google Spreadsheet schema (one interface per sheet) so the
 * frontend, the local transactional engine and the Google Apps Script backend
 * share exactly the same contracts.
 */

export type Role = "SUPER_ADMIN" | "PROJECT_MANAGER" | "HR" | "EMPLOYEE";

export type AttendanceStatus =
  | "PRESENT"
  | "INCOMPLETE"
  | "PENDING_REVIEW"
  | "LEAVE"
  | "SICK"
  | "ABSENT";

export type VerificationStatus = "VERIFIED" | "REVIEW" | "REJECTED";

export type ProjectStatus = "ACTIVE" | "PLANNED" | "ON_HOLD" | "COMPLETED";

export type AssignmentStatus = "ACTIVE" | "PLANNED" | "ENDED" | "SUSPENDED";

export type LeaveType = "LEAVE" | "SICK" | "PERMISSION" | "REMOTE";
export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export type CheckType = "CHECK_IN" | "CHECK_OUT";

export interface User {
  user_id: string;
  employee_id: string;
  email: string;
  username: string;
  role: Role;
  /** PBKDF2-SHA256 hash + per-user salt (never plain text) */
  password_hash: string;
  password_salt: string;
  password_algo: string;
  must_change_password: boolean;
  active: boolean;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Department {
  department_id: string;
  code: string;
  name: string;
  head_employee_id: string | null;
  created_at: string;
}

export interface Employee {
  employee_id: string;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string;
  department_id: string;
  job_title: string;
  join_date: string;
  employment_status: "PERMANENT" | "CONTRACT" | "PROBATION" | "DAILY";
  active: boolean;
  face_enrolled: boolean;
  face_enrolled_at: string | null;
  face_template_ref: string | null;
  biometric_consent: boolean;
  biometric_consent_at: string | null;
  face_threshold_override: number | null;
  policy_override_id: string | null;
  profile_photo_ref: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  project_id: string;
  project_code: string;
  project_name: string;
  client: string;
  manager_employee_id: string;
  address: string;
  latitude: number;
  longitude: number;
  geofence_radius_m: number;
  max_gps_accuracy_m: number;
  start_date: string;
  end_date: string | null;
  status: ProjectStatus;
  description: string;
  /** optional per-project working policy */
  work_policy_id: string | null;
  allow_multiple_active_assignments: boolean;
  created_at: string;
  updated_at: string;
}

/** One project may have several work locations (towers, gates, site offices). */
export interface ProjectLocation {
  location_id: string;
  project_id: string;
  code: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  geofence_radius_m: number;
  max_gps_accuracy_m: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmployeeAssignment {
  assignment_id: string;
  employee_id: string;
  project_id: string;
  location_id: string;
  role_in_project: string;
  start_date: string;
  end_date: string | null;
  status: AssignmentStatus;
  granted_by: string;
  created_at: string;
  updated_at: string;
}

/** Reference only — the encrypted biometric payload lives in the private
 *  backend storage bucket (Drive folder with restricted ACL), never in Sheets. */
export interface FaceRegistry {
  registry_id: string;
  employee_id: string;
  template_ref: string;
  template_checksum: string;
  embedding_dim: number;
  algorithm: string;
  model_version: string;
  quality_score: number;
  threshold_used: number;
  enrolled_at: string;
  enrolled_by: string;
  consent_documented: boolean;
  revoked_at: string | null;
  last_rotated_at: string;
}

export interface Attendance {
  attendance_id: string;
  employee_id: string;
  project_id: string;
  location_id: string;
  assignment_id: string;
  attendance_date: string;
  check_in: string | null;
  check_out: string | null;
  check_in_latitude: number | null;
  check_in_longitude: number | null;
  check_out_latitude: number | null;
  check_out_longitude: number | null;
  gps_accuracy: number | null;
  distance_from_project: number | null;
  face_verified: boolean;
  face_match_score: number | null;
  liveness_verified: boolean;
  geofence_verified: boolean;
  working_duration: number; // minutes, total elapsed
  break_duration: number; // minutes, approved break
  effective_working_hours: number; // decimal hours
  overtime_hours: number;
  attendance_status: AttendanceStatus;
  verification_status: VerificationStatus;
  failure_reason: string;
  source: "MOBILE" | "MANUAL" | "CORRECTION";
  device_id: string;
  client_nonce: string;
  server_nonce: string;
  created_at: string;
  updated_at: string;
}

export interface WorkPolicy {
  policy_id: string;
  name: string;
  scope: "GLOBAL" | "PROJECT" | "DEPARTMENT" | "EMPLOYEE";
  scope_ref: string | null;
  target_daily_hours: number;
  target_weekly_hours: number;
  min_working_hours: number;
  max_working_hours: number;
  break_duration: number;
  flexible_start_time: string; // "06:00"
  flexible_end_time: string; // "10:00"
  overtime_threshold_minutes: number;
  overtime_multiplier: number;
  overtime_requires_approval: boolean;
  working_days: number[]; // 0=Sunday .. 6=Saturday
  auto_absent_after_minutes: number | null;
  grace_minutes: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkBreak {
  break_id: string;
  attendance_id: string;
  employee_id: string;
  project_id: string;
  start_at: string;
  end_at: string | null;
  minutes: number;
  status: "ACTIVE" | "COMPLETED" | "APPROVED" | "REJECTED";
  approved_by: string | null;
  note: string;
  created_at: string;
}

export interface Holiday {
  holiday_id: string;
  date: string;
  name: string;
  type: "NATIONAL" | "COMPANY" | "CUTI_BERSAMA";
  recurring: boolean;
  project_id: string | null;
}

export interface LeaveRequest {
  request_id: string;
  employee_id: string;
  project_id: string | null;
  type: LeaveType;
  start_date: string;
  end_date: string;
  days: number;
  reason: string;
  status: RequestStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
  document_ref: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceCorrection {
  correction_id: string;
  employee_id: string;
  attendance_id: string | null;
  project_id: string;
  attendance_date: string;
  requested_check_in: string | null;
  requested_check_out: string | null;
  reason: string;
  evidence_ref: string | null;
  status: RequestStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
  applied: boolean;
  created_at: string;
  updated_at: string;
}

export interface ManualAttendanceRequest {
  request_id: string;
  employee_id: string;
  project_id: string;
  location_id: string;
  attendance_date: string;
  requested_type: CheckType;
  requested_at: string;
  distance_m: number | null;
  reason: string;
  status: RequestStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
  created_at: string;
}

export interface Setting {
  key: string;
  value: string;
  type: "string" | "number" | "boolean";
  category: string;
  description: string;
  updated_at: string;
}

export interface AuditLog {
  audit_id: string;
  ts: string;
  actor_user_id: string;
  actor_role: Role | "SYSTEM";
  actor_name: string;
  action: string;
  entity: string;
  entity_id: string;
  ip: string;
  user_agent: string;
  severity: "INFO" | "WARN" | "CRITICAL";
  detail: string;
}

export interface Session {
  token: string;
  user_id: string;
  employee_id: string;
  role: Role;
  issued_at: string;
  expires_at: string;
  device_id: string;
}

/* ------------------------------------------------------------------ */
/* API layer contracts                                                 */
/* ------------------------------------------------------------------ */

export interface LoginResult {
  session: Session;
  user: PublicUser;
  employee: Employee;
}

export interface PublicUser {
  user_id: string;
  username: string;
  email: string;
  role: Role;
  employee_id: string;
  must_change_password: boolean;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude?: number | null;
  heading?: number | null;
  speed?: number | null;
  age_ms?: number;
  timestamp?: number;
  source: "GPS" | "NETWORK" | "MANUAL";
}

export interface GeoValidationResult {
  ok: boolean;
  distance_m: number;
  radius_m: number;
  accuracy_m: number;
  within: boolean;
  accuracy_ok: boolean;
  accuracy_required_m: number;
  risk_flags: string[];
  risk_score: number;
  reason: string;
}

export interface AssignmentResolution {
  ok: boolean;
  reason: string;
  options: Array<{
    assignment_id: string;
    project_id: string;
    project_name: string;
    project_code: string;
    location_id: string;
    location_name: string;
    latitude: number;
    longitude: number;
    radius_m: number;
    max_accuracy_m: number;
  }>;
}

export interface FaceEnrollRequest {
  employee_id: string;
  embedding: number[];
  quality: number;
  threshold: number;
  algorithm: string;
  model_version: string;
  consent_accepted: boolean;
  samples: string[]; // encrypted data URLs of enrollment evidence
}

export interface FaceVerifyRequest {
  employee_id: string;
  project_id: string;
  location_id: string;
  type: CheckType;
  /** live embedding extracted in the browser; the server performs the 1:1 match
   *  against the decrypted enrolled template — the frontend score is never used
   *  as proof of identity. */
  embedding: number[];
  client_hint_score?: number;
  threshold?: number;
  liveness: {
    verified: boolean;
    score: number;
    challenges: Array<{ id: string; label: string; passed: boolean; evidence: number }>;
    nonce: string;
    frames: number;
    duration_ms: number;
  };
  geo: GeoPoint;
  evidence_frame: string; // encrypted JPEG data URL
  client_nonce: string;
  device_id: string;
}

export interface FaceVerifyResult {
  accepted: boolean;
  attendance?: Attendance;
  reason: string;
  code:
    | "OK"
    | "ASSIGNMENT_NOT_FOUND"
    | "GEOFENCE_OUT"
    | "GPS_ACCURACY_LOW"
    | "GPS_ANOMALY"
    | "FACE_LOW_SCORE"
    | "FACE_NOT_ENROLLED"
    | "LIVENESS_FAILED"
    | "NO_CHALLENGE"
    | "DUPLICATE"
    | "NO_CHECK_IN"
    | "OFFLINE"
    | "RATE_LIMITED"
    | "PROJECT_INACTIVE"
    | "PERMISSION_DENIED";
  manual_request_id?: string;
}

export interface DashboardStats {
  total_employees: number;
  active_projects: number;
  present_today: number;
  incomplete_today: number;
  pending_review: number;
  on_leave_today: number;
  face_failed: number;
  geofence_rejected: number;
  absent_today: number;
  avg_working_hours: number;
}

export interface LiveRow {
  attendance_id: string;
  employee_id: string;
  employee_name: string;
  department: string;
  project_name: string;
  location_name: string;
  check_in: string | null;
  check_out: string | null;
  face_verified: boolean;
  face_match_score: number | null;
  liveness_verified: boolean;
  geofence_verified: boolean;
  gps_accuracy: number | null;
  distance_m: number | null;
  working_minutes: number;
  effective_hours: number;
  status: AttendanceStatus;
}

export interface ApiAdapter {
  readonly kind: "LOCAL" | "GAS";
  login(username: string, password: string): Promise<LoginResult>;
  logout(): Promise<void>;
  bootstrap(): Promise<{
    settings: Setting[];
    policies: WorkPolicy[];
    departments: Department[];
    holidays: Holiday[];
  }>;
  me(): Promise<{ user: PublicUser; employee: Employee }>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;

  listProjects(): Promise<Project[]>;
  saveProject(p: Project): Promise<Project>;
  deleteProject(projectId: string): Promise<void>;
  listLocations(projectId?: string): Promise<ProjectLocation[]>;
  saveLocation(l: ProjectLocation): Promise<ProjectLocation>;
  deleteLocation(locationId: string): Promise<void>;

  listEmployees(): Promise<Employee[]>;
  saveEmployee(e: Employee, initialPassword?: string): Promise<Employee>;
  deleteEmployee(employeeId: string): Promise<void>;
  listUsers(): Promise<User[]>;

  listAssignments(filter?: { employeeId?: string; projectId?: string }): Promise<EmployeeAssignment[]>;
  saveAssignment(a: EmployeeAssignment): Promise<EmployeeAssignment>;
  endAssignment(assignmentId: string, endDate: string): Promise<void>;

  resolveAssignments(employeeId: string): Promise<AssignmentResolution>;
  issueFaceChallenge(employeeId: string, type: CheckType): Promise<{ nonce: string; challenges: string[]; expires_in: number }>;
  enrollFace(req: FaceEnrollRequest): Promise<{ ok: boolean; reason: string }>;
  getFaceStatus(employeeId: string): Promise<{ enrolled: boolean; enrolled_at: string | null; threshold: number; consent: boolean }>;
  revokeFace(employeeId: string): Promise<void>;
  verifyAndSubmit(req: FaceVerifyRequest): Promise<FaceVerifyResult>;
  startBreak(attendanceId: string): Promise<WorkBreak>;
  stopBreak(breakId: string): Promise<WorkBreak>;

  listAttendance(filter?: AttendanceFilter): Promise<Attendance[]>;
  listLive(): Promise<LiveRow[]>;
  dashboardStats(filter?: { project_id?: string; date?: string }): Promise<DashboardStats>;
  requestManualAttendance(r: Omit<ManualAttendanceRequest, "request_id" | "status" | "decided_by" | "decided_at" | "decision_note" | "created_at">): Promise<ManualAttendanceRequest>;
  listManualRequests(status?: RequestStatus): Promise<ManualAttendanceRequest[]>;
  decideManualRequest(id: string, status: RequestStatus, note: string): Promise<void>;

  listLeaveRequests(filter?: { employeeId?: string; status?: RequestStatus }): Promise<LeaveRequest[]>;
  saveLeaveRequest(r: LeaveRequest): Promise<LeaveRequest>;
  decideLeaveRequest(id: string, status: RequestStatus, note: string): Promise<void>;
  listCorrections(filter?: { employeeId?: string; status?: RequestStatus }): Promise<AttendanceCorrection[]>;
  saveCorrection(r: AttendanceCorrection): Promise<AttendanceCorrection>;
  decideCorrection(id: string, status: RequestStatus, note: string): Promise<void>;

  savePolicy(p: WorkPolicy): Promise<WorkPolicy>;
  listSettings(): Promise<Setting[]>;
  saveSetting(key: string, value: string): Promise<void>;
  listAuditLogs(limit?: number): Promise<AuditLog[]>;
  reports(payload: ReportQuery): Promise<ReportResult>;
}

export interface AttendanceFilter {
  date?: string;
  from?: string;
  to?: string;
  project_id?: string;
  location_id?: string;
  department_id?: string;
  employee_id?: string;
  status?: AttendanceStatus | "";
}

export interface ReportQuery {
  kind:
    | "attendance_by_employee"
    | "attendance_by_project"
    | "attendance_by_department"
    | "monthly_attendance"
    | "daily_working_hours"
    | "overtime"
    | "incomplete"
    | "geofence_failure"
    | "face_failure"
    | "assignment_history";
  from: string;
  to: string;
  project_id?: string;
  department_id?: string;
}

export interface ReportResult {
  kind: string;
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  generated_at: string;
  summary: string;
}

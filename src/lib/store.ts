/**
 * Persistence layer.
 *
 * The application talks to a Google Apps Script + Google Sheets backend in
 * production (see src/api/gas.ts and /backend/Code.gs). When no Web App URL is
 * configured, the same contracts are executed by a local transactional engine
 * (src/lib/engine.ts) that persists to localStorage — so every feature in this
 * app is genuinely implemented and testable, not mocked with fake responses.
 *
 * Table names and columns here are 1:1 with the spreadsheet tabs documented in
 * the deployment guide.
 */
import type {
  Attendance,
  AttendanceCorrection,
  AuditLog,
  Department,
  Employee,
  EmployeeAssignment,
  FaceRegistry,
  Holiday,
  LeaveRequest,
  ManualAttendanceRequest,
  Project,
  ProjectLocation,
  Setting,
  User,
  WorkBreak,
  WorkPolicy,
} from "./types";
import { addDays, jakartaDate } from "./policy";

const PREFIX = "attendance_pro_v1_";

export interface DB {
  users: User[];
  employees: Employee[];
  departments: Department[];
  projects: Project[];
  project_locations: ProjectLocation[];
  employee_assignments: EmployeeAssignment[];
  face_registry: FaceRegistry[];
  attendance: Attendance[];
  work_policies: WorkPolicy[];
  work_breaks: WorkBreak[];
  leave_requests: LeaveRequest[];
  attendance_corrections: AttendanceCorrection[];
  manual_requests: ManualAttendanceRequest[];
  holidays: Holiday[];
  settings: Setting[];
  audit_log: AuditLog[];
  /** encrypted biometric envelopes + evidence, never in spreadsheet cells */
  biometric_vault: Record<string, unknown>;
  /** short-lived transaction locks (LockService equivalent) */
  locks: Record<string, { until: number; owner: string }>;
  /** single-use liveness challenge nonces */
  challenges: Record<string, { employee_id: string; challenges: string[]; expires: number; used: boolean }>;
  /** rate limiting buckets */
  rate: Record<string, { count: number; reset: number }>;
}

export const SHEET_SCHEMA: Record<string, string[]> = {
  USERS: [
    "user_id", "employee_id", "email", "username", "role", "password_hash", "password_salt",
    "password_algo", "must_change_password", "active", "failed_attempts", "locked_until",
    "last_login_at", "created_at", "updated_at",
  ],
  EMPLOYEES: [
    "employee_id", "employee_code", "full_name", "email", "phone", "department_id", "job_title",
    "join_date", "employment_status", "active", "face_enrolled", "face_enrolled_at",
    "face_template_ref", "biometric_consent", "biometric_consent_at", "face_threshold_override",
    "policy_override_id", "profile_photo_ref", "created_at", "updated_at",
  ],
  PROJECTS: [
    "project_id", "project_code", "project_name", "client", "manager_employee_id", "address",
    "latitude", "longitude", "geofence_radius_m", "max_gps_accuracy_m", "start_date", "end_date",
    "status", "description", "work_policy_id", "allow_multiple_active_assignments", "created_at", "updated_at",
  ],
  PROJECT_LOCATIONS: [
    "location_id", "project_id", "code", "name", "address", "latitude", "longitude",
    "geofence_radius_m", "max_gps_accuracy_m", "active", "created_at", "updated_at",
  ],
  EMPLOYEE_ASSIGNMENTS: [
    "assignment_id", "employee_id", "project_id", "location_id", "role_in_project", "start_date",
    "end_date", "status", "granted_by", "created_at", "updated_at",
  ],
  FACE_REGISTRY: [
    "registry_id", "employee_id", "template_ref", "template_checksum", "embedding_dim", "algorithm",
    "model_version", "quality_score", "threshold_used", "enrolled_at", "enrolled_by",
    "consent_documented", "revoked_at", "last_rotated_at",
  ],
  ATTENDANCE: [
    "attendance_id", "employee_id", "project_id", "location_id", "assignment_id", "attendance_date",
    "check_in", "check_out", "check_in_latitude", "check_in_longitude", "check_out_latitude",
    "check_out_longitude", "gps_accuracy", "distance_from_project", "face_verified",
    "face_match_score", "liveness_verified", "geofence_verified", "working_duration",
    "break_duration", "effective_working_hours", "overtime_hours", "attendance_status",
    "verification_status", "failure_reason", "source", "device_id", "client_nonce", "server_nonce",
    "created_at", "updated_at",
  ],
  WORK_POLICIES: [
    "policy_id", "name", "scope", "scope_ref", "target_daily_hours", "target_weekly_hours",
    "min_working_hours", "max_working_hours", "break_duration", "flexible_start_time",
    "flexible_end_time", "overtime_threshold_minutes", "overtime_multiplier",
    "overtime_requires_approval", "working_days", "auto_absent_after_minutes", "grace_minutes",
    "active", "created_at", "updated_at",
  ],
  WORK_BREAKS: [
    "break_id", "attendance_id", "employee_id", "project_id", "start_at", "end_at", "minutes",
    "status", "approved_by", "note", "created_at",
  ],
  DEPARTMENTS: ["department_id", "code", "name", "head_employee_id", "created_at"],
  LEAVE_REQUESTS: [
    "request_id", "employee_id", "project_id", "type", "start_date", "end_date", "days", "reason",
    "status", "decided_by", "decided_at", "decision_note", "document_ref", "created_at", "updated_at",
  ],
  ATTENDANCE_CORRECTIONS: [
    "correction_id", "employee_id", "attendance_id", "project_id", "attendance_date",
    "requested_check_in", "requested_check_out", "reason", "evidence_ref", "status", "decided_by",
    "decided_at", "decision_note", "applied", "created_at", "updated_at",
  ],
  MANUAL_ATTENDANCE_REQUESTS: [
    "request_id", "employee_id", "project_id", "location_id", "attendance_date", "requested_type",
    "requested_at", "distance_m", "reason", "status", "decided_by", "decided_at", "decision_note",
    "created_at",
  ],
  HOLIDAYS: ["holiday_id", "date", "name", "type", "recurring", "project_id"],
  SETTINGS: ["key", "value", "type", "category", "description", "updated_at"],
  AUDIT_LOG: [
    "audit_id", "ts", "actor_user_id", "actor_role", "actor_name", "action", "entity", "entity_id",
    "ip", "user_agent", "severity", "detail",
  ],
};

export const DRIVE_STRUCTURE = [
  "ATTENDANCE_PRO/",
  "ATTENDANCE_PRO/EMPLOYEE_DOCUMENTS/",
  "ATTENDANCE_PRO/PROFILE_PHOTOS/",
  "ATTENDANCE_PRO/BIOMETRIC_VAULT/            ← private, ACL: service account + admin only",
  "ATTENDANCE_PRO/ATTENDANCE_EVIDENCE/        ← restricted: HR + project manager of the project",
  "ATTENDANCE_PRO/LEAVE_DOCUMENTS/",
  "ATTENDANCE_PRO/REPORTS/",
  "ATTENDANCE_PRO/BACKUP/",
];

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write<T>(key: string, value: T) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (e) {
    console.warn("localStorage write failed", e);
  }
}

export const db: DB = {
  users: read("users", []),
  employees: read("employees", []),
  departments: read("departments", []),
  projects: read("projects", []),
  project_locations: read("project_locations", []),
  employee_assignments: read("employee_assignments", []),
  face_registry: read("face_registry", []),
  attendance: read("attendance", []),
  work_policies: read("work_policies", []),
  work_breaks: read("work_breaks", []),
  leave_requests: read("leave_requests", []),
  attendance_corrections: read("attendance_corrections", []),
  manual_requests: read("manual_requests", []),
  holidays: read("holidays", []),
  settings: read("settings", []),
  audit_log: read("audit_log", []),
  biometric_vault: read("biometric_vault", {}),
  locks: read("locks", {}),
  challenges: read("challenges", {}),
  rate: read("rate", {}),
};

export function flush(table?: keyof DB) {
  if (!table) {
    (Object.keys(db) as Array<keyof DB>).forEach((k) => write(k as string, db[k]));
    return;
  }
  write(table as string, db[table] as unknown);
}

export function resetDatabase() {
  Object.keys(localStorage)
    .filter((k) => k.startsWith(PREFIX))
    .forEach((k) => localStorage.removeItem(k));
}

/* ------------------------------ id helpers -------------------------------- */

let seq = Math.floor(Date.now() / 1000) % 100000;
export function uid(prefix: string): string {
  seq = (seq + 1) % 1000000;
  return `${prefix}-${seq.toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase()}`;
}

/* --------------------------------- seed ----------------------------------- */

const FIRST = [
  "Andi", "Budi", "Citra", "Dewi", "Eko", "Fitri", "Gilang", "Hana", "Iqbal", "Joko",
  "Kartika", "Lukman", "Maya", "Nanda", "Oka", "Putri", "Rizky", "Sari", "Taufik", "Umar",
  "Vina", "Wahyu", "Xenia", "Yusuf", "Zahra", "Bagus", "Dian", "Fajar", "Gita", "Hendra",
  "Indah", "Jefri", "Krisna", "Lia", "Mulyadi", "Novi", "Okta", "Panji", "Ratna", "Surya",
  "Tari", "Utami", "Vino", "Wulan", "Yoga", "Zulfikar", "Adi", "Bunga", "Candra", "Damar",
];
const LAST = [
  "Pratama", "Santoso", "Wijaya", "Nugroho", "Hidayat", "Kusuma", "Ramadhan", "Saputra",
  "Mahendra", "Suryani", "Wibowo", "Halim", "Setiawan", "Firmansyah", "Puspita", "Anggraini",
];

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_ACCOUNTS = [
  { username: "admin", password: "Admin#2026", role: "SUPER_ADMIN" as const, employeeIndex: 0 },
  { username: "hr.maya", password: "Hr#2026", role: "HR" as const, employeeIndex: 2 },
  { username: "pm.bayu", password: "Pm#2026", role: "PROJECT_MANAGER" as const, employeeIndex: 1 },
  { username: "emp.andi", password: "Emp#2026", role: "EMPLOYEE" as const, employeeIndex: 4 },
];

export const BOOTSTRAP_SALT = "Yk1xT2pRc2VlZFRlbXBMYXRlU2FsdDIwMjY=";

function todayJakarta() {
  return jakartaDate();
}

export function ensureSeeded(): boolean {
  if (db.employees.length > 0) return false;
  const rnd = mulberry(20260227);
  const now = new Date().toISOString();

  const departments: Department[] = [
    { department_id: "DEP-ENG", code: "ENG", name: "Engineering", head_employee_id: "EMP-001", created_at: now },
    { department_id: "DEP-CIV", code: "CIV", name: "Civil & Structure", head_employee_id: "EMP-006", created_at: now },
    { department_id: "DEP-QHSE", code: "QHSE", name: "QHSE", head_employee_id: "EMP-011", created_at: now },
    { department_id: "DEP-LOG", code: "LOG", name: "Logistics", head_employee_id: "EMP-016", created_at: now },
    { department_id: "DEP-ADM", code: "ADM", name: "Admin & Finance", head_employee_id: "EMP-021", created_at: now },
    { department_id: "DEP-MGT", code: "MGT", name: "Management", head_employee_id: "EMP-000", created_at: now },
  ];

  const projects: Project[] = [
    {
      project_id: "PRJ-001", project_code: "JKT-TWR-B", project_name: "Tower B Office Fit-Out",
      client: "PT Menara Sejahtera", manager_employee_id: "EMP-001",
      address: "Jl. Jend. Sudirman Kav. 52-53, Jakarta Selatan", latitude: -6.2253, longitude: 106.8095,
      geofence_radius_m: 150, max_gps_accuracy_m: 40, start_date: addDays(todayJakarta(), -180),
      end_date: addDays(todayJakarta(), 120), status: "ACTIVE",
      description: "Interior fit-out 18 lantai, fase MEP dan ceiling.", work_policy_id: null,
      allow_multiple_active_assignments: false, created_at: now, updated_at: now,
    },
    {
      project_id: "PRJ-002", project_code: "CKG-WHS-2", project_name: "Cikarang Warehouse Phase 2",
      client: "PT Logistik Nusantara", manager_employee_id: "EMP-006",
      address: "Kawasan Industri Cikarang Selatan, Bekasi", latitude: -6.2905, longitude: 107.1488,
      geofence_radius_m: 200, max_gps_accuracy_m: 50, start_date: addDays(todayJakarta(), -90),
      end_date: addDays(todayJakarta(), 240), status: "ACTIVE",
      description: "Pembangunan gudang 12.000 m2 dan area yard.", work_policy_id: "POL-PRJ-002",
      allow_multiple_active_assignments: true, created_at: now, updated_at: now,
    },
    {
      project_id: "PRJ-003", project_code: "SBY-KPC", project_name: "Kampus C Renovation",
      client: "Universitas Cakrawala", manager_employee_id: "EMP-011",
      address: "Jl. Keputih Sukolilo, Surabaya", latitude: -7.2819, longitude: 112.7947,
      geofence_radius_m: 120, max_gps_accuracy_m: 35, start_date: addDays(todayJakarta(), -45),
      end_date: addDays(todayJakarta(), 180), status: "ACTIVE",
      description: "Renovasi 6 ruang kelas dan laboratorium.", work_policy_id: null,
      allow_multiple_active_assignments: false, created_at: now, updated_at: now,
    },
    {
      project_id: "PRJ-004", project_code: "SMG-CHL", project_name: "Chiller Plant Upgrade",
      client: "PT Industri Presisi", manager_employee_id: "EMP-016",
      address: "Kawasan Industri Terboyo, Semarang", latitude: -6.9666, longitude: 110.4586,
      geofence_radius_m: 180, max_gps_accuracy_m: 45, start_date: addDays(todayJakarta(), -20),
      end_date: addDays(todayJakarta(), 150), status: "ACTIVE",
      description: "Upgrade chiller 2x400TR dan BMS integration.", work_policy_id: "POL-PRJ-004",
      allow_multiple_active_assignments: false, created_at: now, updated_at: now,
    },
  ];

  const locations: ProjectLocation[] = [
    { location_id: "LOC-001", project_id: "PRJ-001", code: "TWR-B-GATE", name: "Tower B Main Gate", address: "Lobby Sudirman, lantai 1", latitude: -6.2253, longitude: 106.8095, geofence_radius_m: 150, max_gps_accuracy_m: 40, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-002", project_id: "PRJ-001", code: "TWR-B-12F", name: "Tower B Floor 12 Site Office", address: "Lantai 12", latitude: -6.2254, longitude: 106.8097, geofence_radius_m: 80, max_gps_accuracy_m: 45, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-003", project_id: "PRJ-001", code: "TWR-B-PODIUM", name: "Podium Retail Area", address: "Podium lantai 3", latitude: -6.2258, longitude: 106.8091, geofence_radius_m: 100, max_gps_accuracy_m: 45, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-004", project_id: "PRJ-002", code: "CKG-GATE-A", name: "Cikarang Gate A", address: "Pintu utama gudang", latitude: -6.2905, longitude: 107.1488, geofence_radius_m: 200, max_gps_accuracy_m: 50, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-005", project_id: "PRJ-002", code: "CKG-YARD", name: "Yard & Loading Dock", address: "Area yard timur", latitude: -6.2912, longitude: 107.1499, geofence_radius_m: 150, max_gps_accuracy_m: 50, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-006", project_id: "PRJ-002", code: "CKG-SITE-OFF", name: "Site Office Cikarang", address: "Kantor lapangan", latitude: -6.2898, longitude: 107.1481, geofence_radius_m: 100, max_gps_accuracy_m: 40, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-007", project_id: "PRJ-003", code: "SBY-KPC-LOBBY", name: "Kampus C Lobby", address: "Gedung C, lantai 1", latitude: -7.2819, longitude: 112.7947, geofence_radius_m: 120, max_gps_accuracy_m: 35, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-008", project_id: "PRJ-003", code: "SBY-KPC-LAB", name: "Lab Area C2", address: "Gedung C lantai 2", latitude: -7.2823, longitude: 112.7952, geofence_radius_m: 90, max_gps_accuracy_m: 40, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-009", project_id: "PRJ-004", code: "SMG-PLANT", name: "Chiller Plant Room", address: "Ruangan plant, belakang pabrik", latitude: -6.9666, longitude: 110.4586, geofence_radius_m: 180, max_gps_accuracy_m: 45, active: true, created_at: now, updated_at: now },
    { location_id: "LOC-010", project_id: "PRJ-004", code: "SMG-WAREHOUSE", name: "Staging Warehouse", address: "Gudang material", latitude: -6.9675, longitude: 110.4595, geofence_radius_m: 130, max_gps_accuracy_m: 45, active: true, created_at: now, updated_at: now },
  ];

  const titles = ["Site Engineer", "Project Manager", "QC Inspector", "Safety Officer", " Drafter", "Foreman", "Admin Officer", "Logistic Coordinator", "Store Keeper", "BIM Modeler"];
  const employees: Employee[] = [];
  for (let i = 0; i < 50; i++) {
    const id = `EMP-${String(i + 1).padStart(3, "0")}`;
    const dept = departments[Math.min(5, Math.floor(i / 9))];
    const name = `${DEMO_ACCOUNTS.find((d) => d.employeeIndex === i)?.username.split(".").slice(-1)[0].toUpperCase() || FIRST[i]} ${LAST[i % LAST.length]}`;
    employees.push({
      employee_id: id,
      employee_code: `EMP${String(i + 1).padStart(4, "0")}`,
      full_name: i === 0 ? "Arie Kurniawan (Super Admin)" : i === 1 ? "Bayu Setiawan (Project Manager)" : name,
      email: `${DEMO_ACCOUNTS.find((d) => d.employeeIndex === i)?.username || `emp${i + 1}`}@company.co.id`,
      phone: `+62 81${String(20000000 + i * 13517).slice(0, 9)}`,
      department_id: dept.department_id,
      job_title: titles[i % titles.length].trim(),
      join_date: addDays(todayJakarta(), -Math.floor(rnd() * 1400) - 90),
      employment_status: rnd() > 0.75 ? "CONTRACT" : rnd() > 0.92 ? "PROBATION" : "PERMANENT",
      active: true,
      face_enrolled: false,
      face_enrolled_at: null,
      face_template_ref: null,
      biometric_consent: false,
      biometric_consent_at: null,
      face_threshold_override: null,
      policy_override_id: null,
      profile_photo_ref: null,
      created_at: now,
      updated_at: now,
    });
  }

  const users: User[] = employees.map((emp, i) => {
    const demo = DEMO_ACCOUNTS.find((d) => d.employeeIndex === i);
    const role = demo?.role ?? (i === 2 || i === 3 ? "HR" : i === 5 || i === 10 || i === 15 ? "PROJECT_MANAGER" : "EMPLOYEE");
    const username = demo?.username ?? `emp.${emp.employee_code.toLowerCase()}`;
    return {
      user_id: `USR-${String(i + 1).padStart(3, "0")}`,
      employee_id: emp.employee_id,
      email: emp.email,
      username,
      role,
      password_hash: "",
      password_salt: BOOTSTRAP_SALT,
      password_algo: "PBKDF2-SHA256-60000",
      must_change_password: !demo,
      active: true,
      failed_attempts: 0,
      locked_until: null,
      last_login_at: null,
      created_at: now,
      updated_at: now,
    };
  });

  const policies: WorkPolicy[] = [
    { policy_id: "POL-GLOBAL", name: "Default — Flexible 8h/day", scope: "GLOBAL", scope_ref: null, target_daily_hours: 8, target_weekly_hours: 40, min_working_hours: 6, max_working_hours: 12, break_duration: 60, flexible_start_time: "06:00", flexible_end_time: "10:00", overtime_threshold_minutes: 480, overtime_multiplier: 1.5, overtime_requires_approval: true, working_days: [1, 2, 3, 4, 5], auto_absent_after_minutes: null, grace_minutes: 15, active: true, created_at: now, updated_at: now },
    { policy_id: "POL-PRJ-002", name: "Cikarang Warehouse — Site Crew", scope: "PROJECT", scope_ref: "PRJ-002", target_daily_hours: 9, target_weekly_hours: 45, min_working_hours: 7, max_working_hours: 13, break_duration: 75, flexible_start_time: "05:30", flexible_end_time: "09:00", overtime_threshold_minutes: 540, overtime_multiplier: 1.5, overtime_requires_approval: true, working_days: [1, 2, 3, 4, 5, 6], auto_absent_after_minutes: null, grace_minutes: 20, active: true, created_at: now, updated_at: now },
    { policy_id: "POL-PRJ-004", name: "Chiller Plant — Rotating Shift", scope: "PROJECT", scope_ref: "PRJ-004", target_daily_hours: 7.5, target_weekly_hours: 40, min_working_hours: 5, max_working_hours: 12, break_duration: 45, flexible_start_time: "07:00", flexible_end_time: "11:00", overtime_threshold_minutes: 450, overtime_multiplier: 2, overtime_requires_approval: true, working_days: [1, 2, 3, 4, 5], auto_absent_after_minutes: null, grace_minutes: 10, active: true, created_at: now, updated_at: now },
    { policy_id: "POL-DEP-QHSE", name: "QHSE — Audit Roster", scope: "DEPARTMENT", scope_ref: "DEP-QHSE", target_daily_hours: 8, target_weekly_hours: 40, min_working_hours: 6.5, max_working_hours: 11, break_duration: 60, flexible_start_time: "07:00", flexible_end_time: "09:30", overtime_threshold_minutes: 480, overtime_multiplier: 1.5, overtime_requires_approval: true, working_days: [1, 2, 3, 4, 5], auto_absent_after_minutes: null, grace_minutes: 15, active: true, created_at: now, updated_at: now },
    { policy_id: "POL-EMP-004", name: "Individual — Manager Trainee", scope: "EMPLOYEE", scope_ref: "EMP-004", target_daily_hours: 7, target_weekly_hours: 35, min_working_hours: 5, max_working_hours: 10, break_duration: 45, flexible_start_time: "08:00", flexible_end_time: "11:00", overtime_threshold_minutes: 420, overtime_multiplier: 1.5, overtime_requires_approval: false, working_days: [1, 2, 3, 4, 5], auto_absent_after_minutes: null, grace_minutes: 30, active: true, created_at: now, updated_at: now },
  ];

  const assignments: EmployeeAssignment[] = [];
  const locByProject: Record<string, ProjectLocation[]> = { "PRJ-001": [], "PRJ-002": [], "PRJ-003": [], "PRJ-004": [] };
  locations.forEach((l) => locByProject[l.project_id].push(l));
  employees.forEach((emp, i) => {
    const role = users[i].role;
    let projectId: string;
    if (role === "PROJECT_MANAGER") projectId = ["PRJ-001", "PRJ-002", "PRJ-003"][Math.floor(rnd() * 3)];
    else if (role === "HR") projectId = "PRJ-001";
    else projectId = ["PRJ-001", "PRJ-002", "PRJ-003", "PRJ-004"][i % 4];
    const loc = locByProject[projectId][i % locByProject[projectId].length];
    assignments.push({
      assignment_id: `ASG-${String(i + 1).padStart(3, "0")}`,
      employee_id: emp.employee_id,
      project_id: projectId,
      location_id: loc.location_id,
      role_in_project: role === "PROJECT_MANAGER" ? "Project Manager" : emp.job_title,
      start_date: addDays(todayJakarta(), -Math.floor(rnd() * 120) - 5),
      end_date: rnd() > 0.9 ? addDays(todayJakarta(), 30) : null,
      status: "ACTIVE",
      granted_by: "USR-001",
      created_at: now,
      updated_at: now,
    });
  });
  // one employee with two concurrent assignments (allowed by PRJ-002 policy)
  assignments.push({
    assignment_id: "ASG-MUL-01",
    employee_id: "EMP-007",
    project_id: "PRJ-002",
    location_id: "LOC-005",
    role_in_project: "Support Crew (2nd assignment)",
    start_date: addDays(todayJakarta(), -10),
    end_date: addDays(todayJakarta(), 60),
    status: "ACTIVE",
    granted_by: "USR-001",
    created_at: now,
    updated_at: now,
  });

  const holidays: Holiday[] = [
    { holiday_id: "HOL-1", date: `${todayJakarta().slice(0, 4)}-01-01`, name: "Tahun Baru Masehi", type: "NATIONAL", recurring: false, project_id: null },
    { holiday_id: "HOL-2", date: `${todayJakarta().slice(0, 4)}-03-11`, name: "Idul Fitri 1447 H", type: "NATIONAL", recurring: false, project_id: null },
    { holiday_id: "HOL-3", date: `${todayJakarta().slice(0, 4)}-05-01`, name: "Hari Buruh", type: "NATIONAL", recurring: false, project_id: null },
    { holiday_id: "HOL-4", date: `${todayJakarta().slice(0, 4)}-06-17`, name: "Company Day", type: "COMPANY", recurring: false, project_id: null },
    { holiday_id: "HOL-5", date: `${todayJakarta().slice(0, 4)}-08-17`, name: "Hari Kemerdekaan RI", type: "NATIONAL", recurring: false, project_id: null },
    { holiday_id: "HOL-6", date: `${todayJakarta().slice(0, 4)}-12-25`, name: "Natal", type: "NATIONAL", recurring: false, project_id: null },
  ];

  const settings: Setting[] = [
    { key: "app.timezone", value: "Asia/Jakarta", type: "string", category: "general", description: "Timezone default sistem", updated_at: now },
    { key: "face.similarity_threshold", value: "0.70", type: "number", category: "face", description: "Ambang similarity 1:1 (0..1) — dipakai server, bisa dioverride per karyawan", updated_at: now },
    { key: "face.enrollment_samples", value: "5", type: "number", category: "face", description: "Jumlah sampel wajah saat enrolment", updated_at: now },
    { key: "face.liveness_challenges", value: "3", type: "number", category: "face", description: "Jumlah tantangan aktif per verifikasi", updated_at: now },
    { key: "face.challenge_ttl_seconds", value: "180", type: "number", category: "face", description: "Masa berlaku nonce tantangan liveness", updated_at: now },
    { key: "face.allow_fallback_review", value: "true", type: "boolean", category: "face", description: "Skor di bawah threshold dikirim ke review manual (bukan otomatis disahkan)", updated_at: now },
    { key: "gps.default_max_accuracy", value: "45", type: "number", category: "gps", description: "Akurasi GPS maksimum default (meter)", updated_at: now },
    { key: "gps.risk_block_score", value: "60", type: "number", category: "gps", description: "Skor risiko lokasi minimum untuk menolak absensi", updated_at: now },
    { key: "gps.allow_manual_fallback", value: "true", type: "boolean", category: "gps", description: "Izinkan pengajuan absensi manual saat di luar geofence", updated_at: now },
    { key: "attendance.max_per_day", value: "1", type: "number", category: "attendance", description: "Maksimum transaksi check-in per karyawan/proyek/hari", updated_at: now },
    { key: "attendance.rate_limit_per_minute", value: "5", type: "number", category: "attendance", description: "Batas permintaan verifikasi per karyawan per menit", updated_at: now },
    { key: "attendance.offline_allowed", value: "false", type: "boolean", category: "attendance", description: "Absensi OFFLINE dilarang — timestamp server wajib", updated_at: now },
    { key: "biometric.retention_days", value: "365", type: "number", category: "security", description: "Kebijakan retensi template & bukti (UU PDP)", updated_at: now },
    { key: "biometric.consent_required", value: "true", type: "boolean", category: "security", description: "Persetujuan eksplisit wajib sebelum enrolment", updated_at: now },
    { key: "security.session_ttl_hours", value: "8", type: "number", category: "security", description: "Masa berlaku sesi", updated_at: now },
    { key: "security.max_failed_login", value: "5", type: "number", category: "security", description: "Percobaan login gagal sebelum akun terkunci", updated_at: now },
    { key: "backend.spreadsheet_id", value: "", type: "string", category: "backend", description: "Google Spreadsheet ID (sheet database)", updated_at: now },
    { key: "backend.drive_folder_id", value: "", type: "string", category: "backend", description: "Google Drive folder root ATTENDANCE_PRO", updated_at: now },
    { key: "backend.web_app_url", value: "", type: "string", category: "backend", description: "URL Web App Google Apps Script (deployment /exec)", updated_at: now },
    { key: "backend.api_key", value: "", type: "string", category: "backend", description: "API key untuk backend Apps Script", updated_at: now },
  ];

  db.departments = departments;
  db.projects = projects;
  db.project_locations = locations;
  db.employees = employees;
  db.users = users;
  db.work_policies = policies;
  db.employee_assignments = assignments;
  db.holidays = holidays;
  db.settings = settings;

  /* ---- historical attendance for dashboards (excluding demo accounts) ---- */
  const demoIds = new Set(DEMO_ACCOUNTS.map((d) => employees[d.employeeIndex].employee_id));
  const today = todayJakarta();
  const history: Attendance[] = [];
  for (let d = 34; d >= 1; d--) {
    const date = addDays(today, -d);
    const dow = new Date(date + "T00:00:00Z").getUTCDay();
    const isHoliday = holidays.some((h) => h.date === date);
    if (dow === 0 || dow === 6) continue;
    if (isHoliday) continue;
    employees.forEach((emp) => {
      if (demoIds.has(emp.employee_id) && d > 3) return;
      const asg = assignments.find((a) => a.employee_id === emp.employee_id && a.status === "ACTIVE");
      if (!asg) return;
      const roll = rnd();
      if (roll < 0.04) {
        history.push({
          attendance_id: `ATT-${date.replace(/-/g, "")}-${emp.employee_id}`,
          employee_id: emp.employee_id, project_id: asg.project_id, location_id: asg.location_id,
          assignment_id: asg.assignment_id, attendance_date: date, check_in: null, check_out: null,
          check_in_latitude: null, check_in_longitude: null, check_out_latitude: null,
          check_out_longitude: null, gps_accuracy: null, distance_from_project: null,
          face_verified: false, face_match_score: null, liveness_verified: false,
          geofence_verified: false, working_duration: 0, break_duration: 0,
          effective_working_hours: 0, overtime_hours: 0,
          attendance_status: roll < 0.02 ? "LEAVE" : "SICK", verification_status: "REJECTED",
          failure_reason: roll < 0.02 ? "Izin disetujui" : "Sakit (surat dokter)", source: "MOBILE",
          device_id: "", client_nonce: "", server_nonce: "",
          created_at: `${date}T03:00:00.000Z`, updated_at: `${date}T03:00:00.000Z`,
        });
        return;
      }
      if (roll < 0.06) return; // absent
      const inH = 6 + Math.floor(rnd() * 4);
      const inM = Math.floor(rnd() * 59);
      const inMin = inH * 60 + inM;
      const worked = 8 * 60 + Math.floor(rnd() * 150);
      const outMin = inMin + worked;
      const incomplete = roll < 0.12;
      const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
      // store real UTC instants: Jakarta wall clock minus 7 hours
      const iso = (m: number) => new Date(new Date(`${date}T${hhmm(m)}.000Z`).getTime() - 7 * 3600_000).toISOString();
      const lat = locByProject[asg.project_id].find((l) => l.location_id === asg.location_id);
      const elapsed = incomplete ? 0 : worked;
      const effective = incomplete ? 0 : Math.max(0, (elapsed - 60) / 60);
      history.push({
        attendance_id: `ATT-${date.replace(/-/g, "")}-${emp.employee_id}`,
        employee_id: emp.employee_id, project_id: asg.project_id, location_id: asg.location_id,
        assignment_id: asg.assignment_id, attendance_date: date,
        check_in: iso(inMin), check_out: incomplete ? null : iso(outMin),
        check_in_latitude: lat?.latitude ?? null, check_in_longitude: lat?.longitude ?? null,
        check_out_latitude: incomplete ? null : lat?.latitude ?? null,
        check_out_longitude: incomplete ? null : lat?.longitude ?? null,
        gps_accuracy: 8 + Math.floor(rnd() * 20),
        distance_from_project: 3 + Math.floor(rnd() * 60),
        face_verified: true, face_match_score: 0.74 + rnd() * 0.2, liveness_verified: true,
        geofence_verified: true, working_duration: elapsed, break_duration: 60,
        effective_working_hours: Number(effective.toFixed(2)),
        overtime_hours: effective > 8 ? Number((effective - 8).toFixed(2)) : 0,
        attendance_status: incomplete ? "INCOMPLETE" : "PRESENT",
        verification_status: "VERIFIED", failure_reason: "", source: "MOBILE",
        device_id: `dev-${emp.employee_id.toLowerCase()}`, client_nonce: "", server_nonce: "",
        created_at: iso(inMin), updated_at: iso(outMin),
      });
    });
  }
  db.attendance = history;

  const leaves: LeaveRequest[] = [
    { request_id: "LVR-001", employee_id: "EMP-012", project_id: "PRJ-002", type: "LEAVE", start_date: addDays(today, 3), end_date: addDays(today, 4), days: 2, reason: "Acara keluarga", status: "PENDING", decided_by: null, decided_at: null, decision_note: "", document_ref: null, created_at: now, updated_at: now },
    { request_id: "LVR-002", employee_id: "EMP-023", project_id: "PRJ-001", type: "SICK", start_date: addDays(today, -1), end_date: addDays(today, 0), days: 2, reason: "Demam, ada surat dokter", status: "APPROVED", decided_by: "USR-003", decided_at: now, decision_note: "Get well soon", document_ref: null, created_at: now, updated_at: now },
    { request_id: "LVR-003", employee_id: "EMP-031", project_id: "PRJ-004", type: "PERMISSION", start_date: addDays(today, 1), end_date: addDays(today, 1), days: 1, reason: "Mengurus dokumen bank", status: "PENDING", decided_by: null, decided_at: null, decision_note: "", document_ref: null, created_at: now, updated_at: now },
    { request_id: "LVR-004", employee_id: "EMP-044", project_id: "PRJ-003", type: "REMOTE", start_date: addDays(today, 2), end_date: addDays(today, 2), days: 1, reason: "Work from home (laporan)", status: "REJECTED", decided_by: "USR-003", decided_at: now, decision_note: "Butuh kehadiran onsite", document_ref: null, created_at: now, updated_at: now },
  ];
  db.leave_requests = leaves;

  const corrections: AttendanceCorrection[] = [
    { correction_id: "COR-001", employee_id: "EMP-008", attendance_id: `ATT-${addDays(today, -2).replace(/-/g, "")}-EMP008`, project_id: "PRJ-002", attendance_date: addDays(today, -2), requested_check_in: "06:15:00", requested_check_out: "17:30:00", reason: "Lupa check-out karena rapat mendadak di site office", evidence_ref: null, status: "PENDING", decided_by: null, decided_at: null, decision_note: "", applied: false, created_at: now, updated_at: now },
    { correction_id: "COR-002", employee_id: "EMP-019", attendance_id: null, project_id: "PRJ-001", attendance_date: addDays(today, -4), requested_check_in: "08:05:00", requested_check_out: "18:00:00", reason: "GPS bermasalah saat pagi, absen manual oleh PM", evidence_ref: null, status: "PENDING", decided_by: null, decided_at: null, decision_note: "", applied: false, created_at: now, updated_at: now },
  ];
  db.attendance_corrections = corrections;

  db.audit_log = [
    { audit_id: "AUD-INIT", ts: now, actor_user_id: "SYSTEM", actor_role: "SYSTEM", actor_name: "System", action: "DATABASE_SEEDED", entity: "SYSTEM", entity_id: "-", ip: "127.0.0.1", user_agent: "seed", severity: "INFO", detail: `Inisialisasi ${employees.length} karyawan, ${projects.length} proyek, ${locations.length} lokasi kerja.` },
  ];

  flush();
  return true;
}

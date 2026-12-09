/**
 * Local transactional engine — implements every API action defined by the
 * Google Apps Script backend, so all business rules (RBAC, geofencing, face
 * verification, flexible-hours computation, audit trail) are enforced exactly
 * once, in one place. When a GAS Web App URL is configured, src/api/gas.ts
 * forwards the identical payloads to the real backend.
 */
import { BOOTSTRAP_SALT, db, ensureSeeded, flush, uid } from "./store";
import { euclideanDistance } from "./face";
import { pbkdf2, randomHex, sha256Hex } from "./crypto";
import { formatDistance, validateGeofence, type GeoContext } from "./geo";
import {
  computeWorkingTime,
  jakartaDate,
  jakartaTime,
  listDates,
  nowISO,
  resolvePolicy,
  weekdayOf,
} from "./policy";
import {
  summariseBreaks,
} from "./policy";
import type {
  ApiAdapter,
  AssignmentResolution,
  Attendance,
  AttendanceCorrection,
  AttendanceFilter,
  AttendanceStatus,
  DashboardStats,
  Department,
  Employee,
  EmployeeAssignment,
  FaceEnrollRequest,
  FaceRegistry,
  FaceVerifyRequest,
  FaceVerifyResult,
  GeoPoint,
  LeaveRequest,
  LiveRow,
  LoginResult,
  ManualAttendanceRequest,
  Project,
  ProjectLocation,
  PublicUser,
  ReportQuery,
  ReportResult,
  RequestStatus,
  Role,
  Session,
  Setting,
  User,
  WorkBreak,
  WorkPolicy,
  AttendanceCorrection as Correction,
} from "./types";

/* ------------------------------- permissions ------------------------------- */

export const PERMISSIONS: Record<Role, string[]> = {
  SUPER_ADMIN: ["*"],
  HR: [
    "employee.read", "employee.write", "attendance.read", "attendance.write", "attendance.correct",
    "policy.write", "leave.decide", "correction.decide", "manual.decide", "report.read",
    "audit.read", "settings.read", "face.review", "project.read", "assignment.read",
  ],
  PROJECT_MANAGER: [
    "project.read", "attendance.read", "attendance.correct", "employee.read", "assignment.read",
    "assignment.write", "report.read", "leave.decide", "correction.decide", "manual.decide",
    "face.review", "settings.read",
  ],
  EMPLOYEE: ["self.read", "self.attendance", "self.request", "self.face"],
};

export function hasPermission(role: Role, permission: string, scopeProjects: string[] | null = null, resourceProject?: string): boolean {
  const list = PERMISSIONS[role] ?? [];
  if (list.includes("*")) return true;
  if (!list.includes(permission)) return false;
  if (scopeProjects && resourceProject && !scopeProjects.includes(resourceProject)) return false;
  return true;
}

const INITIAL_PASSWORDS: Record<string, string> = {
  admin: "Admin#2026",
  hr_maya: "Hr#2026",
  pm_bayu: "Pm#2026",
  emp_andi: "Emp#2026",
};
const DEFAULT_INITIAL_PASSWORD = "Pro@2026";

export function initialPasswordFor(username: string): string {
  return INITIAL_PASSWORDS[username.replace(/\./g, "_")] ?? DEFAULT_INITIAL_PASSWORD;
}

/* --------------------------- bootstrap & passwords ------------------------- */

let bootstrapped: Promise<void> | null = null;

export function bootstrap(): Promise<void> {
  if (!bootstrapped) bootstrapped = doBootstrap();
  return bootstrapped;
}

async function doBootstrap(): Promise<void> {
  ensureSeeded();
  // hash initial passwords (one hash per distinct password, shared bootstrap salt)
  const cache = new Map<string, string>();
  const hashOf = async (pwd: string, salt: string) => {
    let h = cache.get(pwd + salt);
    if (!h) {
      h = await pbkdf2(pwd, salt, 60000);
      cache.set(pwd + salt, h);
    }
    return h;
  };
  let dirty = false;
  for (const u of db.users) {
    const expected = initialPasswordFor(u.username);
    if (u.password_hash) {
      // migrate legacy seeds that were hashed with the default password
      if (expected !== DEFAULT_INITIAL_PASSWORD) {
        const defHash = await hashOf(DEFAULT_INITIAL_PASSWORD, u.password_salt || BOOTSTRAP_SALT);
        if (u.password_hash === defHash) {
          u.password_hash = await hashOf(expected, u.password_salt || BOOTSTRAP_SALT);
          dirty = true;
        }
      }
      continue;
    }
    u.password_hash = await hashOf(expected, u.password_salt || BOOTSTRAP_SALT);
    u.password_algo = "PBKDF2-SHA256-60000";
    dirty = true;
  }
  if (!db.settings.some((s) => s.key === "biometric.master_secret")) {
    db.settings.push({
      key: "biometric.master_secret",
      value: randomHex(32),
      type: "string",
      category: "security",
      description: "Server-side secret used to derive AES-GCM keys for biometric envelopes (Script Property in production)",
      updated_at: nowISO(),
    });
    dirty = true;
  }
  if (dirty) flush();
}

export function biometricSecret(): string {
  const s = db.settings.find((x) => x.key === "biometric.master_secret");
  return s?.value ?? "attendance-pro-dev-secret";
}

export function settingValue(key: string, fallback: string): string {
  return db.settings.find((s) => s.key === key)?.value ?? fallback;
}
export function settingNumber(key: string, fallback: number): number {
  const v = Number(settingValue(key, String(fallback)));
  return Number.isFinite(v) ? v : fallback;
}
export function settingBool(key: string, fallback: boolean): boolean {
  const v = settingValue(key, String(fallback));
  return v === "" ? fallback : v === "true";
}

/* --------------------------------- helpers -------------------------------- */

function userName(userId: string): string {
  const u = db.users.find((x) => x.user_id === userId);
  if (!u) return "System";
  const e = db.employees.find((x) => x.employee_id === u.employee_id);
  return e?.full_name ?? u.username;
}

function audit(params: {
  actor_user_id: string;
  actor_role: Role | "SYSTEM";
  action: string;
  entity: string;
  entity_id: string;
  detail: string;
  severity?: "INFO" | "WARN" | "CRITICAL";
}) {
  db.audit_log.unshift({
    audit_id: uid("AUD"),
    ts: nowISO(),
    actor_user_id: params.actor_user_id,
    actor_role: params.actor_role,
    actor_name: params.actor_user_id === "SYSTEM" ? "System" : userName(params.actor_user_id),
    action: params.action,
    entity: params.entity,
    entity_id: params.entity_id,
    ip: "client",
    user_agent: navigator.userAgent.slice(0, 120),
    severity: params.severity ?? "INFO",
    detail: params.detail,
  });
  if (db.audit_log.length > 3000) db.audit_log.length = 3000;
}

function rateHit(key: string, limitPerMinute: number): boolean {
  const now = Date.now();
  const bucket = db.rate[key];
  if (!bucket || bucket.reset < now) {
    db.rate[key] = { count: 1, reset: now + 60_000 };
    flush("rate");
    return true;
  }
  bucket.count += 1;
  if (bucket.count > limitPerMinute) {
    flush("rate");
    return false;
  }
  flush("rate");
  return true;
}

/** LockService equivalent: short-lived exclusive lock per resource. */
function acquireLock(key: string, ttlMs = 8000): boolean {
  const now = Date.now();
  const lock = db.locks[key];
  if (lock && lock.until > now) return false;
  db.locks[key] = { until: now + ttlMs, owner: randomHex(6) };
  flush("locks");
  return true;
}
function releaseLock(key: string) {
  delete db.locks[key];
  flush("locks");
}

/**
 * Project scope of a user. null = unrestricted (SUPER_ADMIN / HR),
 * [] = unrestricted list but role-level self-scoping applies (EMPLOYEE),
 * otherwise the list of projects the user is responsible for (PROJECT_MANAGER).
 */
function managerProjects(user: User | null): string[] | null {
  if (!user) return null;
  if (user.role === "SUPER_ADMIN" || user.role === "HR" || user.role === "EMPLOYEE") return null;
  if (user.role === "PROJECT_MANAGER") {
    return db.projects.filter((p) => p.manager_employee_id === user.employee_id).map((p) => p.project_id);
  }
  return null;
}

const isSelfScoped = (user: User, employeeId: string) => user.role === "EMPLOYEE" && user.employee_id !== employeeId;

function assertPermission(user: User | null, permission: string, projectId?: string) {
  if (!user) throw new Error("Sesi tidak valid. Silakan login kembali.");
  const scope = managerProjects(user);
  if (!hasPermission(user.role, permission, scope, projectId)) {
    throw new Error(`Akses ditolak: izin '${permission}' tidak tersedia untuk peran ${user.role}.`);
  }
}

function employeeOf(user: User): Employee {
  const e = db.employees.find((x) => x.employee_id === user.employee_id);
  if (!e) throw new Error("Data karyawan tidak ditemukan untuk pengguna ini.");
  return e;
}

function departmentOf(emp: Employee | null): Department | null {
  if (!emp) return null;
  return db.departments.find((d) => d.department_id === emp.department_id) ?? null;
}

export function publicUser(u: User): PublicUser {
  return {
    user_id: u.user_id,
    username: u.username,
    email: u.email,
    role: u.role,
    employee_id: u.employee_id,
    must_change_password: u.must_change_password,
  };
}

const SESSION_KEY = "attendance_pro_session";
function storeSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}
function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function requireUser(): User {
  const u = currentUser();
  if (!u) throw new Error("Sesi berakhir. Silakan login kembali.");
  return u;
}

function currentUser(): User | null {
  const s = loadSession();
  if (!s) return null;
  if (new Date(s.expires_at).getTime() < Date.now()) {
    storeSession(null);
    return null;
  }
  return db.users.find((u) => u.user_id === s.user_id && u.active) ?? null;
}

function deviceHistory(employeeId: string): GeoContext {
  const raw = db.biometric_vault[`geo_history_${employeeId}`] as GeoPoint[] | undefined;
  const history = (raw ?? []).map((p) => ({ latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, timestamp: p.timestamp ?? Date.now() }));
  return { history, lastFixAgeMs: 0 };
}

function saveGeoHistory(employeeId: string, point: GeoPoint) {
  const ctx = deviceHistory(employeeId);
  ctx.history.push({ latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, timestamp: point.timestamp ?? Date.now() });
  while (ctx.history.length > 12) ctx.history.shift();
  db.biometric_vault[`geo_history_${employeeId}`] = ctx.history;
  flush("biometric_vault");
}

/* --------------------------- assignment resolution ------------------------ */

export function resolveAssignments(employeeId: string): AssignmentResolution {
  const today = jakartaDate();
  const active = db.employee_assignments.filter(
    (a) => a.employee_id === employeeId && a.status === "ACTIVE" && a.start_date <= today && (!a.end_date || a.end_date >= today)
  );
  const options = active
    .map((a) => {
      const project = db.projects.find((p) => p.project_id === a.project_id);
      const loc = db.project_locations.find((l) => l.location_id === a.location_id);
      if (!project || !loc || project.status !== "ACTIVE" || !loc.active) return null;
      return {
        assignment_id: a.assignment_id,
        project_id: project.project_id,
        project_name: project.project_name,
        project_code: project.project_code,
        location_id: loc.location_id,
        location_name: loc.name,
        latitude: loc.latitude,
        longitude: loc.longitude,
        radius_m: loc.geofence_radius_m,
        max_accuracy_m: loc.max_gps_accuracy_m,
      };
    })
    .filter(Boolean) as AssignmentResolution["options"];

  if (options.length === 0) {
    return { ok: false, reason: "Tidak ada penugasan aktif pada lokasi kerja yang aktif. Hubungi HR/Project Manager.", options: [] };
  }
  return { ok: true, reason: `${options.length} penugasan aktif ditemukan.`, options };
}

/* ------------------------------- attendance ------------------------------- */

function thresholdFor(employee: Employee): number {
  return employee.face_threshold_override ?? settingNumber("face.similarity_threshold", 0.7);
}

function buildAttendance(params: {
  employee_id: string;
  project_id: string;
  location_id: string;
  assignment_id: string;
  date: string;
  face_score: number | null;
  liveness: boolean;
  geofence: boolean;
  geo: GeoPoint | null;
  distance: number | null;
  accuracy: number | null;
  server_nonce: string;
  client_nonce: string;
  device_id: string;
  verification_status: Attendance["verification_status"];
  status: AttendanceStatus;
  failure_reason: string;
  source: Attendance["source"];
}): Attendance {
  const emp = db.employees.find((e) => e.employee_id === params.employee_id) ?? null;
  const project = db.projects.find((p) => p.project_id === params.project_id) ?? null;
  const policy = resolvePolicy(emp, project, departmentOf(emp), db.work_policies);
  const attendanceId = uid("ATT");
  const computed = computeWorkingTime({
    check_in: null,
    check_out: null,
    break_minutes: 0,
    date: params.date,
    policy,
    holidays: db.holidays,
    project_id: params.project_id,
    flagged: params.verification_status === "REVIEW",
  });
  const record: Attendance = {
    attendance_id: attendanceId,
    employee_id: params.employee_id,
    project_id: params.project_id,
    location_id: params.location_id,
    assignment_id: params.assignment_id,
    attendance_date: params.date,
    check_in: nowISO(),
    check_out: null,
    check_in_latitude: params.geo?.latitude ?? null,
    check_in_longitude: params.geo?.longitude ?? null,
    check_out_latitude: null,
    check_out_longitude: null,
    gps_accuracy: params.accuracy,
    distance_from_project: params.distance,
    face_verified: (params.face_score ?? 0) >= thresholdFor(emp ?? { face_threshold_override: null } as Employee),
    face_match_score: params.face_score,
    liveness_verified: params.liveness,
    geofence_verified: params.geofence,
    working_duration: 0,
    break_duration: 0,
    effective_working_hours: 0,
    overtime_hours: 0,
    attendance_status: params.status === "ABSENT" ? computed.status : params.status,
    verification_status: params.verification_status,
    failure_reason: params.failure_reason,
    source: params.source,
    device_id: params.device_id,
    client_nonce: params.client_nonce,
    server_nonce: params.server_nonce,
    created_at: nowISO(),
    updated_at: nowISO(),
  };
  return record;
}

function recomputeAttendance(rec: Attendance): Attendance {
  const emp = db.employees.find((e) => e.employee_id === rec.employee_id) ?? null;
  const project = db.projects.find((p) => p.project_id === rec.project_id) ?? null;
  const policy = resolvePolicy(emp, project, departmentOf(emp), db.work_policies);
  const breakMinutes = summariseBreaks(db.work_breaks, rec.attendance_id);
  const computed = computeWorkingTime({
    check_in: rec.check_in,
    check_out: rec.check_out,
    break_minutes: breakMinutes,
    date: rec.attendance_date,
    policy,
    holidays: db.holidays,
    project_id: rec.project_id,
    flagged: rec.verification_status === "REVIEW",
  });
  rec.working_duration = computed.elapsed_minutes;
  rec.break_duration = breakMinutes;
  rec.effective_working_hours = Number(computed.effective_hours.toFixed(2));
  rec.overtime_hours = Number(computed.overtime_hours.toFixed(2));
  rec.attendance_status = computed.status;
  rec.failure_reason = computed.notes.join(" ");
  rec.updated_at = nowISO();
  return rec;
}

/**
 * Server-side 1:1 verification: decrypts the enrolled template from the
 * biometric vault and compares it against the live embedding supplied by the
 * device. The threshold is resolved on the server (global setting or per-employee
 * override) so a tampered client cannot weaken it.
 */
async function verifyFaceServer(req: FaceVerifyRequest, employee: Employee) {
  const threshold = thresholdFor(employee);
  const challenges = db.challenges[req.liveness.nonce];
  if (!challenges) {
    return { code: "NO_CHALLENGE" as const, reason: "Tantangan liveness tidak dikenal (nonce tidak valid atau kedaluwarsa)." };
  }
  if (challenges.employee_id !== req.employee_id) {
    return { code: "NO_CHALLENGE" as const, reason: "Nonce tantangan bukan milik karyawan ini." };
  }
  if (challenges.used) {
    return { code: "NO_CHALLENGE" as const, reason: "Nonce sudah digunakan (perlindungan replay)." };
  }
  if (challenges.expires < Date.now()) {
    return { code: "NO_CHALLENGE" as const, reason: "Tantangan liveness kedaluwarsa, ulangi verifikasi." };
  }
  const passedAll =
    req.liveness.challenges.length === challenges.challenges.length &&
    req.liveness.challenges.every((c) => c.passed && c.evidence > 0);
  if (!req.liveness.verified || !passedAll) {
    return { code: "LIVENESS_FAILED" as const, reason: "Liveness gagal: tantangan aktif belum terpenuhi (indikasi foto/video)." };
  }
  if (!employee.face_enrolled || !employee.face_template_ref) {
    return { code: "FACE_NOT_ENROLLED" as const, reason: "Wajah belum terdaftar. Lakukan enrolment terlebih dahulu." };
  }
  if (!Array.isArray(req.embedding) || req.embedding.length < 64) {
    return { code: "FACE_LOW_SCORE" as const, reason: "Embedding wajah tidak valid." };
  }
  const envelope = db.biometric_vault[employee.face_template_ref] as import("./crypto").Envelope | undefined;
  if (!envelope) {
    return { code: "FACE_NOT_ENROLLED" as const, reason: "Template biometrik tidak ditemukan di vault. Registrasi ulang wajah." };
  }
  const { openEnvelope } = await import("./crypto");
  let template: number[];
  try {
    template = await openEnvelope(envelope, biometricSecret());
  } catch {
    audit({ actor_user_id: "SYSTEM", actor_role: "SYSTEM", action: "BIOMETRIC_DECRYPT_FAILED", entity: "FACE_REGISTRY", entity_id: employee.employee_id, detail: "Gagal dekripsi template (checksum/key mismatch)", severity: "CRITICAL" });
    flush("audit_log");
    return { code: "FACE_LOW_SCORE" as const, reason: "Template biometrik tidak dapat dibuka — registrasi ulang diperlukan." };
  }
  const distance = euclideanDistance(template, req.embedding);
  const score = Math.max(0, Math.min(1, 1 - distance / 2));
  if (score < threshold) {
    const marginal = score >= threshold - 0.05;
    return {
      code: "FACE_LOW_SCORE" as const,
      reason: marginal
        ? `Skor wajah ${score.toFixed(3)} sedikit di bawah ambang ${threshold.toFixed(2)} — dikirim ke review manual.`
        : `Skor wajah ${score.toFixed(3)} < ambang ${threshold.toFixed(2)}. Verifikasi ditolak.`,
      marginal,
      score,
    };
  }
  challenges.used = true;
  flush("challenges");
  return { code: "OK" as const, reason: "Face & liveness tervalidasi di sisi server.", marginal: false, score };
}

function validateAssignment(req: { employee_id: string; project_id: string; location_id: string }) {
  const res = resolveAssignments(req.employee_id);
  if (!res.ok) return { ok: false, reason: res.reason, assignment: null as EmployeeAssignment | null };
  const match = res.options.find((o) => o.project_id === req.project_id && o.location_id === req.location_id);
  if (!match) {
    return {
      ok: false,
      reason: "project_id/location_id tidak sesuai dengan penugasan aktif Anda. Pilih proyek yang ditugaskan.",
      assignment: null,
    };
  }
  const assignment = db.employee_assignments.find((a) => a.assignment_id === match.assignment_id) ?? null;
  return { ok: true, reason: "Assignment valid", assignment };
}

/* ------------------------------- the adapter ------------------------------ */

class LocalEngine implements ApiAdapter {
  readonly kind = "LOCAL" as const;

  async bootstrap() {
    await doBootstrap();
    return { settings: db.settings, policies: db.work_policies, departments: db.departments, holidays: db.holidays };
  }

  async login(username: string, password: string): Promise<LoginResult> {
    await bootstrap();
    const uname = username.trim().toLowerCase();
    const user = db.users.find((u) => u.username.toLowerCase() === uname || u.email.toLowerCase() === uname);
    const maxFailed = settingNumber("security.max_failed_login", 5);
    if (!user) {
      audit({ actor_user_id: "SYSTEM", actor_role: "SYSTEM", action: "LOGIN_FAILED", entity: "USERS", entity_id: uname, detail: "Pengguna tidak ditemukan", severity: "WARN" });
      flush("audit_log");
      throw new Error("Username atau password salah.");
    }
    if (!user.active) throw new Error("Akun tidak aktif. Hubungi HR.");
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      throw new Error(`Akun terkunci sampai ${jakartaTime(new Date(user.locked_until))}. Coba lagi nanti.`);
    }
    if (!rateHit(`login:${uname}`, 10)) throw new Error("Terlalu banyak percobaan login. Tunggu 1 menit.");

    const hash = await pbkdf2(password, user.password_salt || BOOTSTRAP_SALT, 60000);
    if (hash !== user.password_hash) {
      user.failed_attempts += 1;
      if (user.failed_attempts >= maxFailed) {
        user.locked_until = new Date(Date.now() + 5 * 60_000).toISOString();
        user.failed_attempts = 0;
      }
      flush("users");
      audit({ actor_user_id: user.user_id, actor_role: user.role, action: "LOGIN_FAILED", entity: "USERS", entity_id: user.user_id, detail: `Password salah (percobaan ${user.failed_attempts})`, severity: "WARN" });
      flush("audit_log");
      throw new Error("Username atau password salah.");
    }

    user.failed_attempts = 0;
    user.locked_until = null;
    user.last_login_at = nowISO();
    const ttl = settingNumber("security.session_ttl_hours", 8);
    const session: Session = {
      token: randomHex(24),
      user_id: user.user_id,
      employee_id: user.employee_id,
      role: user.role,
      issued_at: nowISO(),
      expires_at: new Date(Date.now() + ttl * 3600_000).toISOString(),
      device_id: await sha256Hex(navigator.userAgent).then((h) => h.slice(0, 12)),
    };
    storeSession(session);
    flush("users");
    audit({ actor_user_id: user.user_id, actor_role: user.role, action: "LOGIN_SUCCESS", entity: "USERS", entity_id: user.user_id, detail: `Login sebagai ${user.role}` });
    flush("audit_log");
    return { session, user: publicUser(user), employee: employeeOf(user) };
  }

  async logout(): Promise<void> {
    const u = currentUser();
    if (u) {
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "LOGOUT", entity: "USERS", entity_id: u.user_id, detail: "Logout" });
      flush("audit_log");
    }
    storeSession(null);
  }

  async me(): Promise<{ user: PublicUser; employee: Employee }> {
    await bootstrap();
    const u = requireUser();
    return { user: publicUser(u), employee: employeeOf(u) };
  }

  currentUserId(): string | null {
    return currentUser()?.user_id ?? null;
  }

  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    const u = requireUser();
    const hash = await pbkdf2(oldPassword, u.password_salt || BOOTSTRAP_SALT, 60000);
    if (hash !== u.password_hash) throw new Error("Password lama salah.");
    if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      throw new Error("Password minimal 8 karakter, mengandung huruf besar dan angka.");
    }
    const salt = randomHex(16);
    u.password_salt = salt;
    u.password_hash = await pbkdf2(newPassword, salt, 60000);
    u.password_algo = "PBKDF2-SHA256-60000";
    u.must_change_password = false;
    u.updated_at = nowISO();
    flush("users");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "PASSWORD_CHANGED", entity: "USERS", entity_id: u.user_id, detail: "Password diubah" });
    flush("audit_log");
  }

  /* ------------------------------ management ----------------------------- */

  async listProjects(): Promise<Project[]> {
    const u = requireUser();
    assertPermission(u, "project.read");
    const scope = managerProjects(u);
    return scope ? db.projects.filter((p) => scope.includes(p.project_id)) : db.projects;
  }

  async saveProject(p: Project): Promise<Project> {
    const u = requireUser();
    assertPermission(u, "project.write");
    const existing = db.projects.find((x) => x.project_id === p.project_id);
    if (existing) {
      Object.assign(existing, p, { updated_at: nowISO() });
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "PROJECT_UPDATED", entity: "PROJECTS", entity_id: p.project_id, detail: `${p.project_code} diperbarui` });
    } else {
      const created = { ...p, project_id: p.project_id || uid("PRJ"), created_at: nowISO(), updated_at: nowISO() };
      db.projects.push(created);
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "PROJECT_CREATED", entity: "PROJECTS", entity_id: created.project_id, detail: `${created.project_code} — ${created.project_name}` });
      flush("projects");
      return created;
    }
    flush("projects");
    flush("audit_log");
    return existing;
  }

  async deleteProject(projectId: string): Promise<void> {
    const u = requireUser();
    assertPermission(u, "project.write");
    if (db.attendance.some((a) => a.project_id === projectId)) {
      const p = db.projects.find((x) => x.project_id === projectId);
      if (!p) return;
      p.status = "COMPLETED";
      p.updated_at = nowISO();
      flush("projects");
      throw new Error("Proyek memiliki data absensi sehingga tidak dihapus, status diubah menjadi COMPLETED.");
    }
    db.projects = db.projects.filter((x) => x.project_id !== projectId);
    db.project_locations = db.project_locations.filter((l) => l.project_id !== projectId);
    db.employee_assignments = db.employee_assignments.filter((a) => a.project_id !== projectId);
    flush("projects");
    flush("project_locations");
    flush("employee_assignments");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "PROJECT_DELETED", entity: "PROJECTS", entity_id: projectId, detail: "Proyek dihapus", severity: "WARN" });
    flush("audit_log");
  }

  async listLocations(projectId?: string): Promise<ProjectLocation[]> {
    const u = requireUser();
    assertPermission(u, "project.read");
    const scope = managerProjects(u);
    return db.project_locations.filter((l) => {
      if (projectId && l.project_id !== projectId) return false;
      if (scope && !scope.includes(l.project_id)) return false;
      return true;
    });
  }

  async saveLocation(l: ProjectLocation): Promise<ProjectLocation> {
    const u = requireUser();
    assertPermission(u, "project.write", l.project_id);
    const idx = db.project_locations.findIndex((x) => x.location_id === l.location_id);
    if (idx >= 0) {
      db.project_locations[idx] = { ...l, updated_at: nowISO() };
    } else {
      db.project_locations.push({ ...l, location_id: l.location_id || uid("LOC"), created_at: nowISO(), updated_at: nowISO() });
    }
    flush("project_locations");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: idx >= 0 ? "LOCATION_UPDATED" : "LOCATION_CREATED", entity: "PROJECT_LOCATIONS", entity_id: l.location_id, detail: `${l.name} (${l.latitude},${l.longitude}) r=${l.geofence_radius_m}m` });
    flush("audit_log");
    return db.project_locations.find((x) => x.location_id === l.location_id)!;
  }

  async deleteLocation(locationId: string): Promise<void> {
    const u = requireUser();
    const loc = db.project_locations.find((l) => l.location_id === locationId);
    if (!loc) return;
    assertPermission(u, "project.write", loc.project_id);
    void u;
    if (db.employee_assignments.some((a) => a.location_id === locationId)) {
      loc.active = false;
      loc.updated_at = nowISO();
      flush("project_locations");
      throw new Error("Lokasi dipakai penugasan; dinonaktifkan alih-alih dihapus.");
    }
    db.project_locations = db.project_locations.filter((l) => l.location_id !== locationId);
    flush("project_locations");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "LOCATION_DELETED", entity: "PROJECT_LOCATIONS", entity_id: locationId, detail: loc.name, severity: "WARN" });
    flush("audit_log");
  }

  async listEmployees(): Promise<Employee[]> {
    const u = requireUser();
    assertPermission(u, "employee.read");
    const scope = managerProjects(u);
    if (!scope) return db.employees;
    const ids = new Set(db.employee_assignments.filter((a) => scope.includes(a.project_id)).map((a) => a.employee_id));
    return db.employees.filter((e) => ids.has(e.employee_id));
  }

  async saveEmployee(e: Employee, initialPassword?: string): Promise<Employee> {
    const u = requireUser();
    assertPermission(u, "employee.write");
    const idx = db.employees.findIndex((x) => x.employee_id === e.employee_id);
    if (idx >= 0) {
      db.employees[idx] = { ...e, updated_at: nowISO() };
    } else {
      const created: Employee = { ...e, employee_id: uid("EMP"), created_at: nowISO(), updated_at: nowISO() };
      db.employees.push(created);
      const salt = randomHex(16);
      const pwd = initialPassword || DEFAULT_INITIAL_PASSWORD;
      db.users.push({
        user_id: uid("USR"),
        employee_id: created.employee_id,
        email: created.email,
        username: created.employee_code.toLowerCase(),
        role: "EMPLOYEE",
        password_hash: await pbkdf2(pwd, salt, 60000),
        password_salt: salt,
        password_algo: "PBKDF2-SHA256-60000",
        must_change_password: true,
        active: true,
        failed_attempts: 0,
        locked_until: null,
        last_login_at: null,
        created_at: nowISO(),
        updated_at: nowISO(),
      });
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "EMPLOYEE_CREATED", entity: "EMPLOYEES", entity_id: created.employee_id, detail: `${created.full_name} (${created.employee_code})` });
      flush("users");
      flush("employees");
      flush("audit_log");
      return created;
    }
    flush("employees");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "EMPLOYEE_UPDATED", entity: "EMPLOYEES", entity_id: e.employee_id, detail: e.full_name });
    flush("audit_log");
    return db.employees[idx];
  }

  async deleteEmployee(employeeId: string): Promise<void> {
    const u = requireUser();
    assertPermission(u, "employee.write");
    const emp = db.employees.find((x) => x.employee_id === employeeId);
    if (!emp) return;
    if (db.attendance.some((a) => a.employee_id === employeeId)) {
      emp.active = false;
      emp.updated_at = nowISO();
      const usr = db.users.find((x) => x.employee_id === employeeId);
      if (usr) usr.active = false;
      flush("employees");
      flush("users");
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "EMPLOYEE_DEACTIVATED", entity: "EMPLOYEES", entity_id: employeeId, detail: "Karyawan dinonaktifkan (data absensi dipertahankan sesuai kebijakan retensi)", severity: "WARN" });
      flush("audit_log");
      throw new Error("Karyawan memiliki riwayat absensi — dinonaktifkan (bukan dihapus) sesuai kebijakan retensi data.");
    }
    db.employees = db.employees.filter((x) => x.employee_id !== employeeId);
    db.users = db.users.filter((x) => x.employee_id !== employeeId);
    db.employee_assignments = db.employee_assignments.filter((x) => x.employee_id !== employeeId);
    flush("employees");
    flush("users");
    flush("employee_assignments");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "EMPLOYEE_DELETED", entity: "EMPLOYEES", entity_id: employeeId, detail: "Data karyawan dihapus", severity: "CRITICAL" });
    flush("audit_log");
  }

  async listUsers(): Promise<User[]> {
    const u = requireUser();
    assertPermission(u, "employee.write");
    return db.users.map((x) => ({ ...x, password_hash: "", password_salt: "" }));
  }

  async listAssignments(filter?: { employeeId?: string; projectId?: string }): Promise<EmployeeAssignment[]> {
    const u = requireUser();
    assertPermission(u, "assignment.read");
    const scope = managerProjects(u);
    return db.employee_assignments.filter((a) => {
      if (filter?.employeeId && a.employee_id !== filter.employeeId) return false;
      if (filter?.projectId && a.project_id !== filter.projectId) return false;
      if (scope && !scope.includes(a.project_id)) return false;
      return true;
    });
  }

  async saveAssignment(a: EmployeeAssignment): Promise<EmployeeAssignment> {
    const u = requireUser();
    assertPermission(u, "assignment.write", a.project_id);
    const project = db.projects.find((p) => p.project_id === a.project_id);
    if (!project) throw new Error("Proyek tidak ditemukan.");
    const active = db.employee_assignments.filter((x) => x.employee_id === a.employee_id && x.status === "ACTIVE" && x.assignment_id !== a.assignment_id);
    if (active.length > 0 && !project.allow_multiple_active_assignments) {
      throw new Error(`${project.project_name} melarang penugasan ganda aktif. Selesaikan penugasan lama terlebih dahulu atau aktifkan opsi multi-penugasan.`);
    }
    const idx = db.employee_assignments.findIndex((x) => x.assignment_id === a.assignment_id);
    if (idx >= 0) {
      db.employee_assignments[idx] = { ...a, updated_at: nowISO() };
    } else {
      const created = { ...a, assignment_id: uid("ASG"), created_at: nowISO(), updated_at: nowISO(), granted_by: u.user_id };
      db.employee_assignments.push(created);
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "ASSIGNMENT_CREATED", entity: "EMPLOYEE_ASSIGNMENTS", entity_id: created.assignment_id, detail: `${a.employee_id} → ${a.project_id}/${a.location_id}` });
      flush("employee_assignments");
      flush("audit_log");
      return created;
    }
    flush("employee_assignments");
    return db.employee_assignments[idx];
  }

  async endAssignment(assignmentId: string, endDate: string): Promise<void> {
    const u = requireUser();
    const a = db.employee_assignments.find((x) => x.assignment_id === assignmentId);
    if (!a) return;
    assertPermission(u, "assignment.write", a.project_id);
    void u;
    a.end_date = endDate;
    a.status = "ENDED";
    a.updated_at = nowISO();
    flush("employee_assignments");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "ASSIGNMENT_ENDED", entity: "EMPLOYEE_ASSIGNMENTS", entity_id: assignmentId, detail: `Berakhir ${endDate}` });
    flush("audit_log");
  }

  /* -------------------------------- face --------------------------------- */

  async resolveAssignments(employeeId: string): Promise<AssignmentResolution> {
    await doBootstrap();
    const u = requireUser();
    if (u.role === "EMPLOYEE" && u.employee_id !== employeeId) throw new Error("Akses ditolak.");
    return resolveAssignments(employeeId);
  }

  async issueFaceChallenge(employeeId: string, type: "CHECK_IN" | "CHECK_OUT") {
    await bootstrap();
    const u = requireUser();
    if (u.role === "EMPLOYEE" && u.employee_id !== employeeId) throw new Error("Akses ditolak.");
    if (!rateHit(`face:${employeeId}`, settingNumber("attendance.rate_limit_per_minute", 5))) {
      throw new Error("Terlalu banyak percobaan verifikasi. Tunggu satu menit.");
    }
    const nonce = randomHex(16);
    const count = Math.max(2, Math.min(4, settingNumber("face.liveness_challenges", 3)));
    // deterministic challenge sequence is derived from the server nonce
    const pool = ["BLINK", "TURN_LEFT", "TURN_RIGHT", "OPEN_MOUTH", "SMILE", "NOD"];
    let state = parseInt(nonce.slice(0, 8), 16);
    const chosen: string[] = [];
    const p = [...pool];
    while (chosen.length < count) {
      state = (state * 1103515245 + 12345) >>> 0;
      chosen.push(p.splice(state % p.length, 1)[0]);
    }
    const ttl = settingNumber("face.challenge_ttl_seconds", 180) * 1000;
    db.challenges[nonce] = { employee_id: employeeId, challenges: chosen, expires: Date.now() + ttl, used: false };
    flush("challenges");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: `LIVENESS_CHALLENGE_ISSUED_${type}`, entity: "FACE_REGISTRY", entity_id: employeeId, detail: `Nonce ${nonce.slice(0, 8)}… ${chosen.join(",")}` });
    flush("audit_log");
    return { nonce, challenges: chosen, expires_in: Math.round(ttl / 1000) };
  }

  async getFaceStatus(employeeId: string) {
    await bootstrap();
    const reg = db.face_registry.find((r) => r.employee_id === employeeId && !r.revoked_at);
    const emp = db.employees.find((e) => e.employee_id === employeeId);
    return {
      enrolled: !!reg && !!emp?.face_enrolled,
      enrolled_at: reg?.enrolled_at ?? null,
      threshold: emp?.face_threshold_override ?? settingNumber("face.similarity_threshold", 0.7),
      consent: !!emp?.biometric_consent,
    };
  }

  async enrollFace(req: FaceEnrollRequest) {
    await bootstrap();
    const u = requireUser();
    if (!req.consent_accepted) return { ok: false, reason: "Persetujuan biometrik (UU PDP No. 27/2022) wajib disetujui sebelum enrolment." };
    if (u.role !== "EMPLOYEE" && !hasPermission(u.role, "employee.write")) throw new Error("Akses ditolak.");
    if (u.role === "EMPLOYEE" && u.employee_id !== req.employee_id) throw new Error("Akses ditolak.");
    if (req.embedding.length < 64) return { ok: false, reason: "Embedding wajah tidak valid (dimensi tidak sesuai)." };
    if (req.quality < 0.45) return { ok: false, reason: "Kualitas sampel wajah terlalu rendah. Ulangi dengan pencahayaan lebih baik." };

    const emp = db.employees.find((e) => e.employee_id === req.employee_id);
    if (!emp) return { ok: false, reason: "Karyawan tidak ditemukan." };

    // seal the template before it is persisted (never plaintext in a sheet)
    const { sealEmbedding, sealBlob } = await import("./crypto");
    const secret = biometricSecret();
    const envelope = await sealEmbedding(req.embedding, secret);
    const ref = `BIOMETRIC_VAULT/${req.employee_id}/template-${Date.now()}.bin`;
    db.biometric_vault[ref] = envelope;
    const evidenceRef = `ATTENDANCE_EVIDENCE/enrollment/${req.employee_id}-${Date.now()}.jpg`;
    db.biometric_vault[evidenceRef] = await sealBlob(req.samples[0] ?? "", secret);

    const emp2: Employee = emp;
    emp2.face_enrolled = true;
    emp2.face_enrolled_at = nowISO();
    emp2.face_template_ref = ref;
    emp2.biometric_consent = true;
    emp2.biometric_consent_at = nowISO();
    emp2.updated_at = nowISO();

    const prev = db.face_registry.find((r) => r.employee_id === req.employee_id && !r.revoked_at);
    if (prev) prev.revoked_at = nowISO();
    const reg: FaceRegistry = {
      registry_id: uid("FACEREG"),
      employee_id: req.employee_id,
      template_ref: ref,
      template_checksum: envelope.checksum,
      embedding_dim: req.embedding.length,
      algorithm: req.algorithm,
      model_version: req.model_version,
      quality_score: req.quality,
      threshold_used: req.threshold,
      enrolled_at: nowISO(),
      enrolled_by: u.user_id,
      consent_documented: true,
      revoked_at: null,
      last_rotated_at: nowISO(),
    };
    db.face_registry.push(reg);
    flush("face_registry");
    flush("employees");
    flush("biometric_vault");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "FACE_ENROLLED", entity: "FACE_REGISTRY", entity_id: req.employee_id, detail: `Template ${req.embedding.length}-d dienkripsi (checksum ${envelope.checksum.slice(0, 12)}…), ref=${ref}` });
    flush("audit_log");
    return { ok: true, reason: "Enrolment wajah berhasil." };
  }

  async revokeFace(employeeId: string): Promise<void> {
    const u = requireUser();
    assertPermission(u, "employee.write");
    const reg = db.face_registry.find((r) => r.employee_id === employeeId && !r.revoked_at);
    if (reg) reg.revoked_at = nowISO();
    const emp = db.employees.find((e) => e.employee_id === employeeId);
    if (emp) {
      emp.face_enrolled = false;
      emp.face_template_ref = null;
      emp.face_enrolled_at = null;
    }
    Object.keys(db.biometric_vault)
      .filter((k) => k.startsWith(`BIOMETRIC_VAULT/${employeeId}/`))
      .forEach((k) => delete db.biometric_vault[k]);
    flush("face_registry");
    flush("employees");
    flush("biometric_vault");
    audit({ actor_user_id: u.user_id!, actor_role: u!.role, action: "FACE_REVOKED", entity: "FACE_REGISTRY", entity_id: employeeId, detail: "Template biometrik dicabut dan dihapus dari vault", severity: "WARN" });
    flush("audit_log");
  }

  /* ---------------------------- attendance flow -------------------------- */

  async verifyAndSubmit(req: FaceVerifyRequest): Promise<FaceVerifyResult> {
    await bootstrap();
    const u = requireUser();
    const isSelf = u.employee_id === req.employee_id;
    if (!isSelf && !hasPermission(u.role, "employee.write")) {
      return { accepted: false, reason: "Akses ditolak.", code: "PERMISSION_DENIED" };
    }
    if (!navigator.onLine) {
      return { accepted: false, reason: "Absensi tidak dapat disahkan saat offline — timestamp server wajib.", code: "OFFLINE" };
    }
    if (!rateHit(`attendance:${req.employee_id}`, settingNumber("attendance.rate_limit_per_minute", 5))) {
      return { accepted: false, reason: "Rate limit tercapai. Tunggu satu menit.", code: "RATE_LIMITED" };
    }

    const employee = db.employees.find((e) => e.employee_id === req.employee_id);
    if (!employee || !employee.active) {
      return { accepted: false, reason: "Karyawan tidak aktif.", code: "ASSIGNMENT_NOT_FOUND" };
    }
    const project = db.projects.find((p) => p.project_id === req.project_id);
    if (!project || project.status !== "ACTIVE") {
      return { accepted: false, reason: "Proyek tidak aktif.", code: "PROJECT_INACTIVE" };
    }
    const location = db.project_locations.find((l) => l.location_id === req.location_id && l.project_id === req.project_id);
    if (!location || !location.active) {
      return { accepted: false, reason: "Lokasi kerja tidak valid untuk proyek ini.", code: "ASSIGNMENT_NOT_FOUND" };
    }

    // 1) assignment binding — a client-supplied project_id outside the active
    //    assignment is never accepted.
    const asg = validateAssignment(req);
    if (!asg.ok || !asg.assignment) {
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "ATTENDANCE_REJECTED", entity: "ATTENDANCE", entity_id: `${req.employee_id}/${req.project_id}`, detail: asg.reason, severity: "WARN" });
      flush("audit_log");
      return { accepted: false, reason: asg.reason, code: "ASSIGNMENT_NOT_FOUND" };
    }

    const date = jakartaDate();
    const lockKey = `att:${req.employee_id}:${req.project_id}:${date}:${req.type}`;
    if (!acquireLock(lockKey)) {
      return { accepted: false, reason: "Transaksi absensi lain sedang diproses. Coba lagi beberapa detik.", code: "DUPLICATE" };
    }
    try {
      // 2) geofence (server recomputes distance with Haversine)
      const ctx = deviceHistory(req.employee_id);
      const geoResult = validateGeofence(req.geo, location, ctx);
      saveGeoHistory(req.employee_id, req.geo);
      const riskBlock = settingNumber("gps.risk_block_score", 60);
      if (!geoResult.within) {
        const manual = await this.requestManualAttendance({
          employee_id: req.employee_id,
          project_id: req.project_id,
          location_id: req.location_id,
          attendance_date: date,
          requested_type: req.type,
          requested_at: nowISO(),
          distance_m: Math.round(geoResult.distance_m),
          reason: `Di luar geofence (${formatDistance(geoResult.distance_m)} dari ${location.name}). ${req.liveness.verified ? "Face+liveness OK" : "Face belum diverifikasi"}`,
        });
        audit({ actor_user_id: u.user_id, actor_role: u.role, action: "GEOFENCE_REJECTED", entity: "ATTENDANCE", entity_id: `${req.employee_id}/${req.project_id}`, detail: `${formatDistance(geoResult.distance_m)} > ${geoResult.radius_m}m`, severity: "WARN" });
        flush("audit_log");
        return { accepted: false, reason: geoResult.reason, code: "GEOFENCE_OUT", manual_request_id: manual.request_id };
      }
      if (!geoResult.accuracy_ok) {
        audit({ actor_user_id: u.user_id, actor_role: u.role, action: "GPS_ACCURACY_REJECTED", entity: "ATTENDANCE", entity_id: req.employee_id, detail: `Akurasi ${geoResult.accuracy_m.toFixed(0)}m > ${geoResult.accuracy_required_m}m`, severity: "WARN" });
        flush("audit_log");
        return { accepted: false, reason: geoResult.reason, code: "GPS_ACCURACY_LOW" };
      }
      if (geoResult.risk_score >= riskBlock) {
        await this.requestManualAttendance({
          employee_id: req.employee_id,
          project_id: req.project_id,
          location_id: req.location_id,
          attendance_date: date,
          requested_type: req.type,
          requested_at: nowISO(),
          distance_m: Math.round(geoResult.distance_m),
          reason: `Anomali lokasi: ${geoResult.risk_flags.join(", ")}`,
        });
        audit({ actor_user_id: u.user_id, actor_role: u.role, action: "GPS_ANOMALY_REJECTED", entity: "ATTENDANCE", entity_id: req.employee_id, detail: geoResult.risk_flags.join(","), severity: "CRITICAL" });
        flush("audit_log");
        return { accepted: false, reason: geoResult.reason, code: "GPS_ANOMALY" };
      }

      // 3) face + liveness (server performs the 1:1 match and owns the threshold)
      const faceResult = await verifyFaceServer(req, employee);
      if (faceResult.code !== "OK") {
        audit({ actor_user_id: u.user_id, actor_role: u.role, action: "FACE_VERIFY_FAILED", entity: "ATTENDANCE", entity_id: req.employee_id, detail: `${faceResult.code}: ${faceResult.reason} (score=${(faceResult.score ?? 0).toFixed(3)})`, severity: "WARN" });
        flush("audit_log");
        const marginal = (faceResult as { marginal?: boolean }).marginal;
        if (marginal && settingBool("face.allow_fallback_review", true)) {
          const rec = buildAttendance({
            employee_id: req.employee_id,
            project_id: req.project_id,
            location_id: req.location_id,
            assignment_id: asg.assignment.assignment_id,
            date,
            face_score: faceResult.score ?? req.client_hint_score ?? null,
            liveness: req.liveness.verified,
            geofence: true,
            geo: req.geo,
            distance: geoResult.distance_m,
            accuracy: req.geo.accuracy,
            server_nonce: req.liveness.nonce,
            client_nonce: req.client_nonce,
            device_id: req.device_id,
            verification_status: "REVIEW",
            status: "PENDING_REVIEW",
            failure_reason: faceResult.reason,
            source: "MOBILE",
          });
          db.attendance.push(rec);
          recomputeAttendance(rec);
          flush("attendance");
          flush("audit_log");
          return { accepted: false, reason: faceResult.reason, code: "FACE_LOW_SCORE" };
        }
        return { accepted: false, reason: faceResult.reason, code: faceResult.code as FaceVerifyResult["code"] };
      }

      // 4) duplicate / sequence protection
      const existing = db.attendance.find(
        (a) => a.employee_id === req.employee_id && a.project_id === req.project_id && a.attendance_date === date && a.verification_status !== "REJECTED"
      );
      if (req.type === "CHECK_IN" && existing && existing.check_in) {
        return { accepted: false, reason: `Check-in hari ini sudah ada pada ${jakartaTime(new Date(existing.check_in))}.`, code: "DUPLICATE" };
      }
      if (req.type === "CHECK_OUT") {
        if (!existing || !existing.check_in) {
          return { accepted: false, reason: "Tidak ada check-in pada proyek ini hari ini — check-out ditolak.", code: "NO_CHECK_IN" };
        }
        if (existing.check_out) {
          return { accepted: false, reason: `Check-out sudah dilakukan pada ${jakartaTime(new Date(existing.check_out))}.`, code: "DUPLICATE" };
        }
        existing.check_out = nowISO();
        existing.check_out_latitude = req.geo.latitude;
        existing.check_out_longitude = req.geo.longitude;
        existing.gps_accuracy = req.geo.accuracy;
        existing.distance_from_project = Math.round(geoResult.distance_m);
        existing.face_match_score = faceResult.score ?? null;
        existing.liveness_verified = true;
        existing.geofence_verified = true;
        existing.verification_status = "VERIFIED";
        existing.failure_reason = "";
        recomputeAttendance(existing);
        existing.updated_at = nowISO();
        flush("attendance");
        flush("audit_log");
        audit({ actor_user_id: u.user_id, actor_role: u.role, action: "CHECK_OUT", entity: "ATTENDANCE", entity_id: existing.attendance_id, detail: `${employee.full_name} @ ${location.name} — ${existing.effective_working_hours}j efektif (score=${(faceResult.score ?? 0).toFixed(3)})` });
        flush("audit_log");
        return { accepted: true, reason: "Check-out berhasil dicatat dengan timestamp server.", attendance: existing, code: "OK" };
      }

      // 5) create the check-in transaction
      const rec = buildAttendance({
        employee_id: req.employee_id,
        project_id: req.project_id,
        location_id: req.location_id,
        assignment_id: asg.assignment.assignment_id,
        date,
        face_score: faceResult.score ?? null,
        liveness: true,
        geofence: true,
        geo: req.geo,
        distance: geoResult.distance_m,
        accuracy: req.geo.accuracy,
        server_nonce: req.liveness.nonce,
        client_nonce: req.client_nonce,
        device_id: req.device_id,
        verification_status: "VERIFIED",
        status: "PENDING_REVIEW",
        failure_reason: "",
        source: "MOBILE",
      });
      db.attendance.push(rec);
      recomputeAttendance(rec);
      flush("attendance");
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "CHECK_IN", entity: "ATTENDANCE", entity_id: rec.attendance_id, detail: `${employee.full_name} @ ${location.name} — score=${(faceResult.score ?? 0).toFixed(3)}, dist=${formatDistance(geoResult.distance_m)}` });
      flush("audit_log");
      return { accepted: true, reason: "Check-in berhasil — timestamp server dicatat.", attendance: rec, code: "OK" };
    } finally {
      releaseLock(lockKey);
    }
  }

  async startBreak(attendanceId: string): Promise<WorkBreak> {
    const u = requireUser();
    const rec = db.attendance.find((a) => a.attendance_id === attendanceId);
    if (!rec) throw new Error("Absensi tidak ditemukan.");
    if (u.role === "EMPLOYEE" && rec.employee_id !== u.employee_id) throw new Error("Akses ditolak.");
    const open = db.work_breaks.find((b) => b.attendance_id === attendanceId && b.status === "ACTIVE");
    if (open) throw new Error("Masih ada istirahat yang berjalan.");
    const brk: WorkBreak = {
      break_id: uid("BRK"),
      attendance_id: attendanceId,
      employee_id: rec.employee_id,
      project_id: rec.project_id,
      start_at: nowISO(),
      end_at: null,
      minutes: 0,
      status: "ACTIVE",
      approved_by: null,
      note: "Istirahat diawali dari aplikasi",
      created_at: nowISO(),
    };
    db.work_breaks.push(brk);
    flush("work_breaks");
    recomputeAttendance(rec);
    flush("attendance");
    return brk;
  }

  async stopBreak(breakId: string): Promise<WorkBreak> {
    const u = requireUser();
    const brk = db.work_breaks.find((b) => b.break_id === breakId);
    if (!brk) throw new Error("Data istirahat tidak ditemukan.");
    if (u.role === "EMPLOYEE" && brk.employee_id !== u.employee_id) throw new Error("Akses ditolak.");
    brk.end_at = nowISO();
    brk.minutes = Math.max(0, Math.round((new Date(brk.end_at).getTime() - new Date(brk.start_at).getTime()) / 60000));
    brk.status = "COMPLETED";
    const rec = db.attendance.find((a) => a.attendance_id === brk.attendance_id);
    if (rec) recomputeAttendance(rec);
    flush("work_breaks");
    flush("attendance");
    return brk;
  }

  async listAttendance(filter?: AttendanceFilter): Promise<Attendance[]> {
    const u = requireUser();
    const scope = managerProjects(u);
    return db.attendance
      .filter((a) => {
        if (filter?.date && a.attendance_date !== filter.date) return false;
        if (filter?.from && a.attendance_date < filter.from) return false;
        if (filter?.to && a.attendance_date > filter.to) return false;
        if (filter?.project_id && a.project_id !== filter.project_id) return false;
        if (filter?.location_id && a.location_id !== filter.location_id) return false;
        if (filter?.employee_id && a.employee_id !== filter.employee_id) return false;
        if (filter?.status && a.attendance_status !== filter.status) return false;
        if (scope && !scope.includes(a.project_id)) return false;
        if (u.role === "EMPLOYEE" && a.employee_id !== u.employee_id) return false;
        return true;
      })
      .sort((a, b) => (a.attendance_date < b.attendance_date ? 1 : a.attendance_date > b.attendance_date ? -1 : b.created_at.localeCompare(a.created_at)))
      .slice(0, 2000);
  }

  async listLive(): Promise<LiveRow[]> {
    const u = requireUser();
    const date = jakartaDate();
    const scope = managerProjects(u);
    return db.attendance
      .filter((a) => a.attendance_date === date && (scope ? scope.includes(a.project_id) : true) && !isSelfScoped(u, a.employee_id))
      .map((a) => {
        const emp = db.employees.find((e) => e.employee_id === a.employee_id);
        const dep = db.departments.find((d) => d.department_id === emp?.department_id);
        const project = db.projects.find((p) => p.project_id === a.project_id);
        const loc = db.project_locations.find((l) => l.location_id === a.location_id);
        return {
          attendance_id: a.attendance_id,
          employee_id: a.employee_id,
          employee_name: emp?.full_name ?? a.employee_id,
          department: dep?.code ?? "-",
          project_name: project?.project_name ?? "-",
          location_name: loc?.name ?? "-",
          check_in: a.check_in,
          check_out: a.check_out,
          face_verified: a.face_verified,
          face_match_score: a.face_match_score,
          liveness_verified: a.liveness_verified,
          geofence_verified: a.geofence_verified,
          gps_accuracy: a.gps_accuracy,
          distance_m: a.distance_from_project,
          working_minutes: a.working_duration,
          effective_hours: a.effective_working_hours,
          status: a.attendance_status,
        } satisfies LiveRow;
      })
      .sort((a, b) => (b.check_in ?? "").localeCompare(a.check_in ?? ""));
  }

  async dashboardStats(filter?: { project_id?: string; date?: string }): Promise<DashboardStats> {
    const u = requireUser();
    const date = filter?.date ?? jakartaDate();
    const scope = managerProjects(u);
    const inScope = (projectId: string) => (scope ? scope.includes(projectId) : true) && (!filter?.project_id || filter.project_id === projectId);
    const todayRows = db.attendance.filter(
      (a) => a.attendance_date === date && inScope(a.project_id) && !isSelfScoped(u, a.employee_id)
    );
    const activeProjects = db.projects.filter((p) => p.status === "ACTIVE" && inScope(p.project_id));
    const employees = db.employees.filter((e) => e.active);
    const audits = db.audit_log.filter((l) => l.ts.slice(0, 10) === date);
    const present = todayRows.filter((a) => a.attendance_status === "PRESENT");
    return {
      total_employees: employees.length,
      active_projects: activeProjects.length,
      present_today: present.length,
      incomplete_today: todayRows.filter((a) => a.attendance_status === "INCOMPLETE").length,
      pending_review: todayRows.filter((a) => a.attendance_status === "PENDING_REVIEW").length,
      on_leave_today: todayRows.filter((a) => a.attendance_status === "LEAVE" || a.attendance_status === "SICK").length,
      face_failed: audits.filter((l) => l.action === "FACE_VERIFY_FAILED").length,
      geofence_rejected: audits.filter((l) => l.action === "GEOFENCE_REJECTED" || l.action === "GPS_ANOMALY_REJECTED" || l.action === "GPS_ACCURACY_REJECTED").length,
      absent_today: Math.max(0, employees.length - new Set(todayRows.map((a) => a.employee_id)).size),
      avg_working_hours: present.length ? Number((present.reduce((s, a) => s + a.effective_working_hours, 0) / present.length).toFixed(2)) : 0,
    };
  }

  async requestManualAttendance(r: Omit<ManualAttendanceRequest, "request_id" | "status" | "decided_by" | "decided_at" | "decision_note" | "created_at">): Promise<ManualAttendanceRequest> {
    await bootstrap();
    const u = currentUser();
    const rec: ManualAttendanceRequest = {
      ...r,
      request_id: uid("MAR"),
      status: "PENDING",
      decided_by: null,
      decided_at: null,
      decision_note: "",
      created_at: nowISO(),
    };
    db.manual_requests.push(rec);
    flush("manual_requests");
    if (u) {
      audit({ actor_user_id: u.user_id, actor_role: u.role, action: "MANUAL_ATTENDANCE_REQUESTED", entity: "MANUAL_REQUESTS", entity_id: rec.request_id, detail: r.reason });
      flush("audit_log");
    }
    return rec;
  }

  async listManualRequests(status?: RequestStatus): Promise<ManualAttendanceRequest[]> {
    const u = requireUser();
    const scope = managerProjects(u);
    return db.manual_requests
      .filter((r) => {
        if (status && r.status !== status) return false;
        if (scope && !scope.includes(r.project_id)) return false;
        if (u.role === "EMPLOYEE" && r.employee_id !== u.employee_id) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async decideManualRequest(id: string, status: RequestStatus, note: string): Promise<void> {
    const u = requireUser();
    const req = db.manual_requests.find((r) => r.request_id === id);
    if (!req) throw new Error("Pengajuan tidak ditemukan.");
    assertPermission(u, "manual.decide", req.project_id);
    req.status = status;
    req.decided_by = u.user_id;
    req.decided_at = nowISO();
    req.decision_note = note;
    if (status === "APPROVED") {
      const existing = db.attendance.find(
        (a) => a.employee_id === req.employee_id && a.project_id === req.project_id && a.attendance_date === req.attendance_date
      );
      const loc = db.project_locations.find((l) => l.location_id === req.location_id);
      const asg = db.employee_assignments.find((a) => a.employee_id === req.employee_id && a.project_id === req.project_id && a.status === "ACTIVE");
      if (existing) {
        if (req.requested_type === "CHECK_OUT") {
          existing.check_out = nowISO();
          existing.verification_status = "REVIEW";
          recomputeAttendance(existing);
        } else {
          existing.verification_status = "REVIEW";
          existing.attendance_status = "PENDING_REVIEW";
        }
        existing.updated_at = nowISO();
      } else {
        const rec = buildAttendance({
          employee_id: req.employee_id,
          project_id: req.project_id,
          location_id: req.location_id,
          assignment_id: asg?.assignment_id ?? "-",
          date: req.attendance_date,
          face_score: null,
          liveness: false,
          geofence: false,
          geo: null,
          distance: req.distance_m,
          accuracy: null,
          server_nonce: "MANUAL",
          client_nonce: "MANUAL",
          device_id: "manual",
          verification_status: "REVIEW",
          status: "PENDING_REVIEW",
          failure_reason: `Absensi manual disetujui: ${req.reason}`,
          source: "MANUAL",
        });
        if (req.requested_type === "CHECK_OUT") {
          rec.check_in = `${req.attendance_date}T${settingValue("policy.manual_default_in", "08:00:00")}.000Z`;
          rec.check_out = nowISO();
        }
        db.attendance.push(rec);
        recomputeAttendance(rec);
      }
      void loc;
    }
    flush("manual_requests");
    flush("attendance");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "MANUAL_REQUEST_DECIDED", entity: "MANUAL_REQUESTS", entity_id: id, detail: `${status}: ${note}`, severity: status === "APPROVED" ? "WARN" : "INFO" });
    flush("audit_log");
  }

  async listLeaveRequests(filter?: { employeeId?: string; status?: RequestStatus }): Promise<LeaveRequest[]> {
    const u = requireUser();
    const scope = managerProjects(u);
    return db.leave_requests
      .filter((r) => {
        if (filter?.employeeId && r.employee_id !== filter.employeeId) return false;
        if (filter?.status && r.status !== filter.status) return false;
        if (u.role === "EMPLOYEE" && r.employee_id !== u.employee_id) return false;
        if (scope && r.project_id && !scope.includes(r.project_id) && u.role !== "HR" && u.role !== "SUPER_ADMIN") return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async saveLeaveRequest(r: LeaveRequest): Promise<LeaveRequest> {
    const u = requireUser();
    if (u.role === "EMPLOYEE" && r.employee_id !== u.employee_id) throw new Error("Akses ditolak.");
    const days = Math.max(1, listDates(r.start_date, r.end_date).length);
    const idx = db.leave_requests.findIndex((x) => x.request_id === r.request_id);
    if (idx >= 0) {
      db.leave_requests[idx] = { ...r, days, updated_at: nowISO() };
      flush("leave_requests");
      return db.leave_requests[idx];
    }
    const created: LeaveRequest = { ...r, request_id: uid("LVR"), days, status: "PENDING", created_at: nowISO(), updated_at: nowISO() };
    db.leave_requests.push(created);
    flush("leave_requests");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "LEAVE_REQUESTED", entity: "LEAVE_REQUESTS", entity_id: created.request_id, detail: `${r.type} ${r.start_date}..${r.end_date} (${days} hari): ${r.reason}` });
    flush("audit_log");
    return created;
  }

  async decideLeaveRequest(id: string, status: RequestStatus, note: string): Promise<void> {
    const u = requireUser();
    const req = db.leave_requests.find((r) => r.request_id === id);
    if (!req) throw new Error("Pengajuan tidak ditemukan.");
    assertPermission(u, "leave.decide", req.project_id ?? undefined);
    req.status = status;
    req.decided_by = u.user_id;
    req.decided_at = nowISO();
    req.decision_note = note;
    req.updated_at = nowISO();
    if (status === "APPROVED") {
      for (const d of listDates(req.start_date, req.end_date)) {
        const asg = db.employee_assignments.find((a) => a.employee_id === req.employee_id && a.status === "ACTIVE");
        const existing = db.attendance.find((a) => a.employee_id === req.employee_id && a.attendance_date === d);
        if (existing) {
          existing.attendance_status = req.type === "SICK" ? "SICK" : "LEAVE";
          existing.failure_reason = `Izin disetujui: ${req.reason}`;
          existing.updated_at = nowISO();
        } else {
          const emp = db.employees.find((e) => e.employee_id === req.employee_id) ?? null;
          const project = db.projects.find((p) => p.project_id === (asg?.project_id ?? req.project_id ?? "")) ?? null;
          const policy = resolvePolicy(emp, project, departmentOf(emp), db.work_policies);
          db.attendance.push({
            attendance_id: uid("ATT"),
            employee_id: req.employee_id,
            project_id: asg?.project_id ?? req.project_id ?? "-",
            location_id: asg?.location_id ?? "-",
            assignment_id: asg?.assignment_id ?? "-",
            attendance_date: d,
            check_in: null,
            check_out: null,
            check_in_latitude: null,
            check_in_longitude: null,
            check_out_latitude: null,
            check_out_longitude: null,
            gps_accuracy: null,
            distance_from_project: null,
            face_verified: false,
            face_match_score: null,
            liveness_verified: false,
            geofence_verified: false,
            working_duration: 0,
            break_duration: 0,
            effective_working_hours: 0,
            overtime_hours: 0,
            attendance_status: req.type === "SICK" ? "SICK" : "LEAVE",
            verification_status: "VERIFIED",
            failure_reason: `Izin disetujui: ${req.reason} (kebijakan: ${policy.name})`,
            source: "MANUAL",
            device_id: "-",
            client_nonce: "-",
            server_nonce: "-",
            created_at: nowISO(),
            updated_at: nowISO(),
          });
        }
      }
      flush("attendance");
    }
    flush("leave_requests");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "LEAVE_DECIDED", entity: "LEAVE_REQUESTS", entity_id: id, detail: `${status}: ${note}` });
    flush("audit_log");
  }

  async listCorrections(filter?: { employeeId?: string; status?: RequestStatus }): Promise<Correction[]> {
    const u = requireUser();
    const scope = managerProjects(u);
    return db.attendance_corrections
      .filter((c) => {
        if (filter?.employeeId && c.employee_id !== filter.employeeId) return false;
        if (filter?.status && c.status !== filter.status) return false;
        if (u.role === "EMPLOYEE" && c.employee_id !== u.employee_id) return false;
        if (scope && !scope.includes(c.project_id)) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async saveCorrection(r: AttendanceCorrection): Promise<AttendanceCorrection> {
    const u = requireUser();
    if (u.role === "EMPLOYEE" && r.employee_id !== u.employee_id) throw new Error("Akses ditolak.");
    const idx = db.attendance_corrections.findIndex((x) => x.correction_id === r.correction_id);
    if (idx >= 0) {
      db.attendance_corrections[idx] = { ...r, updated_at: nowISO() };
      flush("attendance_corrections");
      return db.attendance_corrections[idx];
    }
    const created: Correction = { ...r, correction_id: uid("COR"), status: "PENDING", created_at: nowISO(), updated_at: nowISO() };
    db.attendance_corrections.push(created);
    flush("attendance_corrections");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "CORRECTION_REQUESTED", entity: "ATTENDANCE_CORRECTIONS", entity_id: created.correction_id, detail: `${r.attendance_date} → in ${r.requested_check_in ?? "-"} / out ${r.requested_check_out ?? "-"}: ${r.reason}` });
    flush("audit_log");
    return created;
  }

  async decideCorrection(id: string, status: RequestStatus, note: string): Promise<void> {
    const u = requireUser();
    const c = db.attendance_corrections.find((x) => x.correction_id === id);
    if (!c) throw new Error("Koreksi tidak ditemukan.");
    assertPermission(u, "correction.decide", c.project_id);
    c.status = status;
    c.decided_by = u.user_id;
    c.decided_at = nowISO();
    c.decision_note = note;
    c.updated_at = nowISO();
    if (status === "APPROVED") {
      let rec = c.attendance_id ? db.attendance.find((a) => a.attendance_id === c.attendance_id) : undefined;
      if (!rec) {
        rec = db.attendance.find((a) => a.employee_id === c.employee_id && a.attendance_date === c.attendance_date);
      }
      if (!rec) {
        const asg = db.employee_assignments.find((a) => a.employee_id === c.employee_id && a.project_id === c.project_id && a.status === "ACTIVE");
        rec = buildAttendance({
          employee_id: c.employee_id,
          project_id: c.project_id,
          location_id: asg?.location_id ?? "-",
          assignment_id: asg?.assignment_id ?? "-",
          date: c.attendance_date,
          face_score: null,
          liveness: false,
          geofence: false,
          geo: null,
          distance: null,
          accuracy: null,
          server_nonce: "CORRECTION",
          client_nonce: "CORRECTION",
          device_id: "correction",
          verification_status: "REVIEW",
          status: "PENDING_REVIEW",
          failure_reason: "",
          source: "CORRECTION",
        });
        db.attendance.push(rec);
      }
      if (c.requested_check_in) rec.check_in = `${c.attendance_date}T${c.requested_check_in}.000Z`;
      if (c.requested_check_out) rec.check_out = `${c.attendance_date}T${c.requested_check_out}.000Z`;
      rec.source = "CORRECTION";
      rec.verification_status = "REVIEW";
      rec.updated_at = nowISO();
      recomputeAttendance(rec);
      c.applied = true;
      flush("attendance");
    }
    flush("attendance_corrections");
    audit({ actor_user_id: u.user_id, actor_role: u.role, action: "CORRECTION_DECIDED", entity: "ATTENDANCE_CORRECTIONS", entity_id: id, detail: `${status}: ${note}`, severity: status === "APPROVED" ? "WARN" : "INFO" });
    flush("audit_log");
  }

  /* ------------------------------ config --------------------------------- */

  async savePolicy(p: WorkPolicy): Promise<WorkPolicy> {
    const u = requireUser();
    assertPermission(u, "policy.write");
    const idx = db.work_policies.findIndex((x) => x.policy_id === p.policy_id);
    if (idx >= 0) db.work_policies[idx] = { ...p, updated_at: nowISO() };
    else db.work_policies.push({ ...p, policy_id: p.policy_id || uid("POL"), created_at: nowISO(), updated_at: nowISO() });
    flush("work_policies");
    audit({ actor_user_id: u.user_id!, actor_role: u!.role, action: "POLICY_SAVED", entity: "WORK_POLICIES", entity_id: p.policy_id, detail: `${p.name} (${p.scope}) target=${p.target_daily_hours}h flex=${p.flexible_start_time}-${p.flexible_end_time}` });
    flush("audit_log");
    return p;
  }

  async listSettings(): Promise<Setting[]> {
    return db.settings;
  }

  async saveSetting(key: string, value: string): Promise<void> {
    const u = requireUser();
    assertPermission(u, "settings.read");
    const s = db.settings.find((x) => x.key === key);
    if (!s) throw new Error("Setting tidak dikenal.");
    s.value = value;
    s.updated_at = nowISO();
    flush("settings");
    audit({ actor_user_id: u.user_id!, actor_role: u!.role, action: "SETTING_UPDATED", entity: "SETTINGS", entity_id: key, detail: `${key} = ${key.includes("secret") ? "***" : value}` });
    flush("audit_log");
  }

  async listAuditLogs(limit = 300): Promise<AuditLog2[]> {
    const u = requireUser();
    if (!hasPermission(u.role, "audit.read")) throw new Error("Akses ditolak.");
    return db.audit_log.slice(0, limit) as unknown as AuditLog2[];
  }

  /* ------------------------------ reports -------------------------------- */

  async reports(query: ReportQuery): Promise<ReportResult> {
    const u = requireUser();
    if (!hasPermission(u.role, "report.read")) throw new Error("Akses ditolak.");
    const scope = managerProjects(u);
    const rows = db.attendance.filter((a) => {
      if (a.attendance_date < query.from || a.attendance_date > query.to) return false;
      if (query.project_id && a.project_id !== query.project_id) return false;
      if (scope && !scope.includes(a.project_id)) return false;
      if (query.department_id) {
        const emp = db.employees.find((e) => e.employee_id === a.employee_id);
        if (emp?.department_id !== query.department_id) return false;
      }
      return true;
    });
    const name = (id: string) => db.employees.find((e) => e.employee_id === id)?.full_name ?? id;
    const project = (id: string) => db.projects.find((p) => p.project_id === id)?.project_name ?? id;
    const dept = (id: string) => db.departments.find((d) => d.department_id === id)?.name ?? id;
    const deptOfEmp = (id: string) => db.employees.find((e) => e.employee_id === id)?.department_id ?? "-";

    const days = listDates(query.from, query.to);
    const workDays = days.filter((d) => {
      const w = weekdayOf(d);
      return w !== 0 && w !== 6 && !db.holidays.some((h) => h.date === d);
    });

    switch (query.kind) {
      case "attendance_by_employee": {
        const map = new Map<string, { present: number; incomplete: number; leave: number; absent: number; hours: number; overtime: number }>();
        rows.forEach((a) => {
          const m = map.get(a.employee_id) ?? { present: 0, incomplete: 0, leave: 0, absent: 0, hours: 0, overtime: 0 };
          if (a.attendance_status === "PRESENT") m.present++;
          else if (a.attendance_status === "INCOMPLETE") m.incomplete++;
          else if (a.attendance_status === "LEAVE" || a.attendance_status === "SICK") m.leave++;
          m.hours += a.effective_working_hours;
          m.overtime += a.overtime_hours;
          map.set(a.employee_id, m);
        });
        const data = Array.from(map.entries()).map(([emp, m]) => {
          const absent = Math.max(0, workDays.length - m.present - m.incomplete - m.leave);
          return [name(emp), m.present, m.incomplete, m.leave, absent, m.hours.toFixed(2), m.overtime.toFixed(2), workDays.length] as Array<string | number>;
        });
        return { kind: query.kind, title: "Attendance by Employee", columns: ["Karyawan", "Present", "Incomplete", "Leave/Sick", "Absent", "Total Jam Efektif", "Lembur (j)", "Hari Kerja"], rows: data, generated_at: nowISO(), summary: `${data.length} karyawan • ${rows.length} transaksi` };
      }
      case "attendance_by_project": {
        const map = new Map<string, { present: number; incomplete: number; review: number; hours: number }>();
        rows.forEach((a) => {
          const m = map.get(a.project_id) ?? { present: 0, incomplete: 0, review: 0, hours: 0 };
          if (a.attendance_status === "PRESENT") m.present++;
          if (a.attendance_status === "INCOMPLETE") m.incomplete++;
          if (a.attendance_status === "PENDING_REVIEW") m.review++;
          m.hours += a.effective_working_hours;
          map.set(a.project_id, m);
        });
        const data = Array.from(map.entries()).map(([pid, m]) => [project(pid), m.present, m.incomplete, m.review, m.hours.toFixed(2), (m.hours / Math.max(1, m.present)).toFixed(2)] as Array<string | number>);
        return { kind: query.kind, title: "Attendance by Project", columns: ["Proyek", "Present", "Incomplete", "Pending Review", "Total Jam", "Rata-rata Jam"], rows: data, generated_at: nowISO(), summary: `${data.length} proyek` };
      }
      case "attendance_by_department": {
        const map = new Map<string, { present: number; incomplete: number; leave: number; hours: number }>();
        rows.forEach((a) => {
          const d = deptOfEmp(a.employee_id);
          const m = map.get(d) ?? { present: 0, incomplete: 0, leave: 0, hours: 0 };
          if (a.attendance_status === "PRESENT") m.present++;
          if (a.attendance_status === "INCOMPLETE") m.incomplete++;
          if (a.attendance_status === "LEAVE" || a.attendance_status === "SICK") m.leave++;
          m.hours += a.effective_working_hours;
          map.set(d, m);
        });
        const data = Array.from(map.entries()).map(([d, m]) => [dept(d), m.present, m.incomplete, m.leave, m.hours.toFixed(2)] as Array<string | number>);
        return { kind: query.kind, title: "Attendance by Department", columns: ["Departemen", "Present", "Incomplete", "Leave/Sick", "Total Jam"], rows: data, generated_at: nowISO(), summary: `${data.length} departemen` };
      }
      case "monthly_attendance": {
        const data = days.map((d) => {
          const dayRows = rows.filter((a) => a.attendance_date === d);
          return [
            d,
            dayRows.filter((a) => a.attendance_status === "PRESENT").length,
            dayRows.filter((a) => a.attendance_status === "INCOMPLETE").length,
            dayRows.filter((a) => a.attendance_status === "PENDING_REVIEW").length,
            dayRows.filter((a) => a.attendance_status === "LEAVE" || a.attendance_status === "SICK").length,
            dayRows.reduce((s, a) => s + a.effective_working_hours, 0).toFixed(1),
          ] as Array<string | number>;
        });
        return { kind: query.kind, title: "Monthly Attendance", columns: ["Tanggal", "Present", "Incomplete", "Pending Review", "Leave/Sick", "Total Jam"], rows: data, generated_at: nowISO(), summary: `${days.length} hari` };
      }
      case "daily_working_hours": {
        const data = rows
          .slice()
          .sort((a, b) => b.attendance_date.localeCompare(a.attendance_date))
          .map((a) => [name(a.employee_id), project(a.project_id), a.attendance_date, jakartaTime(new Date(a.check_in ?? 0)), a.check_out ? jakartaTime(new Date(a.check_out)) : "-", a.working_duration, a.break_duration, a.effective_working_hours.toFixed(2), a.attendance_status] as Array<string | number>);
        return { kind: query.kind, title: "Daily Working Hours", columns: ["Karyawan", "Proyek", "Tanggal", "Check-in", "Check-out", "Elapsed (m)", "Break (m)", "Efektif (j)", "Status"], rows: data.slice(0, 500), generated_at: nowISO(), summary: `${rows.length} transaksi` };
      }
      case "overtime": {
        const data = rows.filter((a) => a.overtime_hours > 0).map((a) => [name(a.employee_id), project(a.project_id), a.attendance_date, a.effective_working_hours.toFixed(2), a.overtime_hours.toFixed(2)] as Array<string | number>);
        return { kind: query.kind, title: "Overtime", columns: ["Karyawan", "Proyek", "Tanggal", "Efektif (j)", "Lembur (j)"], rows: data, generated_at: nowISO(), summary: `${data.length} transaksi lembur` };
      }
      case "incomplete": {
        const data = rows.filter((a) => a.attendance_status === "INCOMPLETE" || a.attendance_status === "PENDING_REVIEW").map((a) => [name(a.employee_id), project(a.project_id), a.attendance_date, a.check_in ? jakartaTime(new Date(a.check_in)) : "-", a.check_out ? jakartaTime(new Date(a.check_out)) : "-", a.effective_working_hours.toFixed(2), a.attendance_status, a.failure_reason] as Array<string | number>);
        return { kind: query.kind, title: "Incomplete Attendance", columns: ["Karyawan", "Proyek", "Tanggal", "Check-in", "Check-out", "Efektif (j)", "Status", "Alasan"], rows: data, generated_at: nowISO(), summary: `${data.length} baris perlu tindak lanjut` };
      }
      case "geofence_failure": {
        const data = db.audit_log.filter((l) => (l.action === "GEOFENCE_REJECTED" || l.action === "GPS_ANOMALY_REJECTED" || l.action === "GPS_ACCURACY_REJECTED") && l.ts.slice(0, 10) >= query.from && l.ts.slice(0, 10) <= query.to).map((l) => [l.ts, userName(l.actor_user_id), l.action, l.entity_id, l.detail] as Array<string | number>);
        return { kind: query.kind, title: "Geofence Failure", columns: ["Waktu", "Karyawan", "Jenis", "Ref", "Detail"], rows: data, generated_at: nowISO(), summary: `${data.length} kejadian` };
      }
      case "face_failure": {
        const data = db.audit_log.filter((l) => l.action === "FACE_VERIFY_FAILED" && l.ts.slice(0, 10) >= query.from && l.ts.slice(0, 10) <= query.to).map((l) => [l.ts, userName(l.actor_user_id), l.entity_id, l.detail] as Array<string | number>);
        return { kind: query.kind, title: "Face Verification Failure", columns: ["Waktu", "Karyawan", "Ref", "Detail"], rows: data, generated_at: nowISO(), summary: `${data.length} kejadian` };
      }
      default: {
        const data = db.employee_assignments.filter((a) => !scope || scope.includes(a.project_id)).map((a) => [name(a.employee_id), project(a.project_id), a.location_id, a.role_in_project, a.start_date, a.end_date ?? "-", a.status] as Array<string | number>);
        return { kind: query.kind, title: "Employee Assignment History", columns: ["Karyawan", "Proyek", "Lokasi", "Peran", "Mulai", "Selesai", "Status"], rows: data, generated_at: nowISO(), summary: `${data.length} penugasan` };
      }
    }
  }
}

type AuditLog2 = import("./types").AuditLog;

export const engine = new LocalEngine();
export type { AttendanceStatus, DashboardStats, Session, Setting, User };

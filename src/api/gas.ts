/**
 * Google Apps Script backend adapter.
 *
 * Calls the deployed Web App (/exec) with an action-based RPC contract:
 *   POST { action, payload, token, apiKey }  ->  { ok, data, error }
 *
 * Content-Type is kept as text/plain so the browser does not issue a CORS
 * preflight that Apps Script would not answer.
 */
import type {
  ApiAdapter,
  AssignmentResolution,
  Attendance,
  AttendanceCorrection,
  AttendanceFilter,
  DashboardStats,
  Employee,
  EmployeeAssignment,
  FaceEnrollRequest,
  FaceVerifyRequest,
  LoginResult,
  ManualAttendanceRequest,
  Project,
  ProjectLocation,
  PublicUser,
  ReportQuery,
  ReportResult,
  RequestStatus,
  Setting,
  WorkBreak,
  WorkPolicy,
} from "@/lib/types";

const SESSION_KEY = "attendance_pro_session";
const CONFIG_KEY = "attendance_pro_config";

export interface GasConfig {
  webAppUrl: string;
  apiKey: string;
  spreadsheetId: string;
  driveFolderId: string;
}

const DEFAULT_GAS_CONFIG: GasConfig = {
  webAppUrl: "https://script.google.com/macros/s/AKfycbwbvByJcfSGEHB6cBDmdMPDPqNZS5BFuPcen9RdzisZF2uvVuek3Ay8L4ZBLUjYE2tf/exec",
  apiKey: "attpro-2026-sync-key",
  spreadsheetId: "1-pXRRxtwAkFeYtgIM7JRWxB6NApkkxvfUSKQH8_L3QU",
  driveFolderId: "1rWaeqnSyyWmmQr_cct5K2wZvjWgl94rl",
};

export function loadGasConfig(): GasConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GasConfig>;
      return { ...DEFAULT_GAS_CONFIG, ...parsed };
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_GAS_CONFIG };
}

export function saveGasConfig(cfg: GasConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
}

function token(): string | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as { token: string }).token : null;
  } catch {
    return null;
  }
}

export class GasApi implements ApiAdapter {
  readonly kind = "GAS" as const;

  constructor(private cfg: GasConfig) {}

  private inflight = new Map<string, Promise<unknown>>();

  private async call<T>(action: string, payload?: unknown): Promise<T> {
    if (!this.cfg.webAppUrl) throw new Error("URL Web App Google Apps Script belum dikonfigurasi.");
    const key = `${action}:${JSON.stringify(payload ?? {})}:${token() ?? ""}`;
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;

    const run = (async (): Promise<T> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const res = await fetch(this.cfg.webAppUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action,
            payload: payload ?? {},
            token: token(),
            apiKey: this.cfg.apiKey,
            spreadsheetId: this.cfg.spreadsheetId,
            driveFolderId: this.cfg.driveFolderId,
          }),
          redirect: "follow",
          signal: controller.signal,
        });
        const text = await res.text();
        let json: { ok?: boolean; data?: T; error?: string };
        try {
          json = JSON.parse(text) as { ok?: boolean; data?: T; error?: string };
        } catch {
          throw new Error(`Respons backend tidak valid: ${text.slice(0, 200)}`);
        }
        if (!json.ok) throw new Error(json.error ?? "Backend menolak permintaan.");
        return json.data as T;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") throw new Error("Permintaan ke backend timeout.");
        throw e;
      } finally {
        clearTimeout(timer);
      }
    })();

    this.inflight.set(key, run as Promise<unknown>);
    try {
      return await run;
    } finally {
      this.inflight.delete(key);
    }
  }

  async login(username: string, password: string): Promise<LoginResult> {
    const data = await this.call<LoginResult>("login", { username, password });
    localStorage.setItem(SESSION_KEY, JSON.stringify(data.session));
    return data;
  }

  async logout(): Promise<void> {
    try {
      await this.call<void>("logout");
    } finally {
      localStorage.removeItem(SESSION_KEY);
    }
  }

  bootstrap() {
    return this.call<{ settings: Setting[]; policies: WorkPolicy[]; departments: import("@/lib/types").Department[]; holidays: import("@/lib/types").Holiday[] }>("bootstrap");
  }
  me() {
    return this.call<{ user: PublicUser; employee: Employee }>("me");
  }
  changePassword(oldPassword: string, newPassword: string) {
    return this.call<void>("changePassword", { oldPassword, newPassword });
  }
  listProjects() {
    return this.call<Project[]>("listProjects");
  }
  saveProject(p: Project) {
    return this.call<Project>("saveProject", { project: p });
  }
  deleteProject(projectId: string) {
    return this.call<void>("deleteProject", { projectId });
  }
  listLocations(projectId?: string) {
    return this.call<ProjectLocation[]>("listLocations", { projectId });
  }
  saveLocation(l: ProjectLocation) {
    return this.call<ProjectLocation>("saveLocation", { location: l });
  }
  deleteLocation(locationId: string) {
    return this.call<void>("deleteLocation", { locationId });
  }
  listEmployees() {
    return this.call<Employee[]>("listEmployees");
  }
  saveEmployee(e: Employee, initialPassword?: string) {
    return this.call<Employee>("saveEmployee", { employee: e, initialPassword });
  }
  deleteEmployee(employeeId: string) {
    return this.call<void>("deleteEmployee", { employeeId });
  }
  listUsers() {
    return this.call<import("@/lib/types").User[]>("listUsers");
  }
  listAssignments(filter?: { employeeId?: string; projectId?: string }) {
    return this.call<EmployeeAssignment[]>("listAssignments", { filter });
  }
  saveAssignment(a: EmployeeAssignment) {
    return this.call<EmployeeAssignment>("saveAssignment", { assignment: a });
  }
  endAssignment(assignmentId: string, endDate: string) {
    return this.call<void>("endAssignment", { assignmentId, endDate });
  }
  resolveAssignments(employeeId: string) {
    return this.call<AssignmentResolution>("resolveAssignments", { employeeId });
  }
  issueFaceChallenge(employeeId: string, type: "CHECK_IN" | "CHECK_OUT") {
    return this.call<{ nonce: string; challenges: string[]; expires_in: number }>("issueFaceChallenge", { employeeId, type });
  }
  enrollFace(req: FaceEnrollRequest) {
    return this.call<{ ok: boolean; reason: string }>("enrollFace", req);
  }
  getFaceStatus(employeeId: string) {
    return this.call<{ enrolled: boolean; enrolled_at: string | null; threshold: number; consent: boolean }>("getFaceStatus", { employeeId });
  }
  revokeFace(employeeId: string) {
    return this.call<void>("revokeFace", { employeeId });
  }
  verifyAndSubmit(req: FaceVerifyRequest) {
    return this.call<import("@/lib/types").FaceVerifyResult>("verifyAndSubmit", req);
  }
  startBreak(attendanceId: string) {
    return this.call<WorkBreak>("startBreak", { attendanceId });
  }
  stopBreak(breakId: string) {
    return this.call<WorkBreak>("stopBreak", { breakId });
  }
  listAttendance(filter?: AttendanceFilter) {
    return this.call<Attendance[]>("listAttendance", { filter });
  }
  listLive() {
    return this.call<import("@/lib/types").LiveRow[]>("listLive");
  }
  dashboardStats(filter?: { project_id?: string; date?: string }) {
    return this.call<DashboardStats>("dashboardStats", { filter });
  }
  requestManualAttendance(r: Omit<ManualAttendanceRequest, "request_id" | "status" | "decided_by" | "decided_at" | "decision_note" | "created_at">) {
    return this.call<ManualAttendanceRequest>("requestManualAttendance", r);
  }
  listManualRequests(status?: RequestStatus) {
    return this.call<ManualAttendanceRequest[]>("listManualRequests", { status });
  }
  decideManualRequest(id: string, status: RequestStatus, note: string) {
    return this.call<void>("decideManualRequest", { id, status, note });
  }
  listLeaveRequests(filter?: { employeeId?: string; status?: RequestStatus }) {
    return this.call<import("@/lib/types").LeaveRequest[]>("listLeaveRequests", { filter });
  }
  saveLeaveRequest(r: import("@/lib/types").LeaveRequest) {
    return this.call<import("@/lib/types").LeaveRequest>("saveLeaveRequest", { request: r });
  }
  decideLeaveRequest(id: string, status: RequestStatus, note: string) {
    return this.call<void>("decideLeaveRequest", { id, status, note });
  }
  listCorrections(filter?: { employeeId?: string; status?: RequestStatus }) {
    return this.call<AttendanceCorrection[]>("listCorrections", { filter });
  }
  saveCorrection(r: AttendanceCorrection) {
    return this.call<AttendanceCorrection>("saveCorrection", { correction: r });
  }
  decideCorrection(id: string, status: RequestStatus, note: string) {
    return this.call<void>("decideCorrection", { id, status, note });
  }
  savePolicy(p: WorkPolicy) {
    return this.call<WorkPolicy>("savePolicy", { policy: p });
  }
  listSettings() {
    return this.call<Setting[]>("listSettings");
  }
  saveSetting(key: string, value: string) {
    return this.call<void>("saveSetting", { key, value });
  }
  listAuditLogs(limit?: number) {
    return this.call<import("@/lib/types").AuditLog[]>("listAuditLogs", { limit });
  }
  reports(payload: ReportQuery) {
    return this.call<ReportResult>("reports", payload);
  }
}

export { CONFIG_KEY as GAS_CONFIG_KEY };

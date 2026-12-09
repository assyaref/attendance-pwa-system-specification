import type {
  Attendance,
  AttendanceStatus,
  Department,
  Employee,
  Holiday,
  Project,
  WorkBreak,
  WorkPolicy,
} from "./types";

/* ------------------------------- time utils ------------------------------- */

export const TZ = "Asia/Jakarta";

export function nowISO(): string {
  return new Date().toISOString();
}

/** yyyy-mm-dd in Asia/Jakarta (UTC+7, no DST). */
export function jakartaDate(d: Date = new Date()): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** HH:mm:ss in Asia/Jakarta. */
export function jakartaTime(d: Date = new Date(), withSeconds = true): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  return shifted.toISOString().slice(11, withSeconds ? 19 : 16);
}

export function jakartaDateTime(d: Date = new Date()): string {
  return `${jakartaDate(d)} ${jakartaTime(d)}`;
}

export function dateAtJakarta(date: string, time: string): Date {
  // interpret "yyyy-mm-dd" + "HH:mm:ss" as Jakarta wall clock -> UTC Date
  const [h, m, s] = time.split(":").map((x) => parseInt(x || "0", 10));
  return new Date(Date.UTC(
    parseInt(date.slice(0, 4), 10),
    parseInt(date.slice(5, 7), 10) - 1,
    parseInt(date.slice(8, 10), 10),
    h || 0,
    m || 0,
    s || 0
  ) - 7 * 3600 * 1000);
}

export function diffMinutes(a: Date, b: Date): number {
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  return new Date(date + "T00:00:00Z").getUTCDay();
}

export function listDates(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 1000) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)}j ${m % 60}m`;
}

export function fmtHours(h: number): string {
  return `${h.toFixed(2)} j`;
}

/* ------------------------------ policy engine ----------------------------- */

/**
 * Policy resolution order (most specific wins):
 * EMPLOYEE override > PROJECT policy > DEPARTMENT policy > GLOBAL policy
 */
export function resolvePolicy(
  employee: Employee | null,
  project: Project | null,
  department: Department | null,
  policies: WorkPolicy[]
): WorkPolicy {
  const active = policies.filter((p) => p.active);
  const order: WorkPolicy["scope"][] = ["EMPLOYEE", "PROJECT", "DEPARTMENT", "GLOBAL"];
  for (const scope of order) {
    const found = active.find((p) => {
      if (p.scope !== scope) return false;
      switch (scope) {
        case "EMPLOYEE":
          return p.scope_ref === employee?.employee_id || p.scope_ref === employee?.policy_override_id;
        case "PROJECT":
          return !!project && p.scope_ref === project.project_id;
        case "DEPARTMENT":
          return !!department && p.scope_ref === department.department_id;
        default:
          return p.scope_ref === null || p.scope_ref === "";
      }
    });
    if (found) return found;
  }
  return (
    active.find((p) => p.scope === "GLOBAL") ?? {
      policy_id: "POL-FALLBACK",
      name: "Default Global Policy",
      scope: "GLOBAL",
      scope_ref: null,
      target_daily_hours: 8,
      target_weekly_hours: 40,
      min_working_hours: 6,
      max_working_hours: 12,
      break_duration: 60,
      flexible_start_time: "06:00",
      flexible_end_time: "10:00",
      overtime_threshold_minutes: 480,
      overtime_multiplier: 1.5,
      overtime_requires_approval: true,
      working_days: [1, 2, 3, 4, 5],
      auto_absent_after_minutes: null,
      grace_minutes: 15,
      active: true,
      created_at: nowISO(),
      updated_at: nowISO(),
    }
  );
}

export interface WorkingTimeResult {
  elapsed_minutes: number;
  break_minutes: number;
  effective_hours: number;
  target_hours: number;
  minimum_hours: number;
  overtime_hours: number;
  fulfilment: number; // 0..1+ vs target
  is_working_day: boolean;
  holiday: Holiday | null;
  flexible_window_ok: boolean;
  status: AttendanceStatus;
  notes: string[];
}

export function isWorkingDay(date: string, policy: WorkPolicy, holidays: Holiday[], projectId?: string | null): { day: boolean; holiday: Holiday | null } {
  const h = holidays.find(
    (x) => x.date === date && (!x.project_id || !projectId || x.project_id === projectId)
  );
  if (h) return { day: false, holiday: h };
  return { day: policy.working_days.includes(weekdayOf(date)), holiday: null };
}

/**
 * Flexible hours engine.
 * Effective Working Hours = (check-out - check-in) - approved break duration.
 * No automatic "late" status — the flexible window is informational and only
 * used to detect entries outside the agreed flex window (flag, not penalty).
 */
export function computeWorkingTime(params: {
  check_in: string | null;
  check_out: string | null;
  break_minutes: number;
  date: string;
  policy: WorkPolicy;
  holidays: Holiday[];
  project_id?: string | null;
  flagged?: boolean;
}): WorkingTimeResult {
  const { check_in, check_out, break_minutes, date, policy, holidays, project_id } = params;
  const notes: string[] = [];
  const { day, holiday } = isWorkingDay(date, policy, holidays, project_id);

  const target = day ? policy.target_daily_hours : 0;
  const minimum = day ? policy.min_working_hours : 0;

  let elapsed = 0;
  let effective = 0;
  if (check_in && check_out) {
    // tolerate cross-midnight shifts: if check-out is earlier than check-in, add a day
    const inDate = dateAtJakarta(date, timePart(check_in));
    let outDate = dateAtJakarta(date, timePart(check_out));
    if (outDate.getTime() < inDate.getTime()) outDate = new Date(outDate.getTime() + 24 * 3600 * 1000);
    elapsed = diffMinutes(inDate, outDate);
    const brk = Math.min(Math.max(0, break_minutes), elapsed);
    effective = Math.max(0, (elapsed - brk) / 60);
    if (brk < break_minutes) notes.push("Durasi istirahat melebihi total jam kerja, dipotong.");
  } else if (check_in) {
    elapsed = diffMinutes(dateAtJakarta(date, timePart(check_in)), new Date());
    effective = Math.max(0, (elapsed - Math.min(break_minutes, elapsed)) / 60);
  }

  let overtime = 0;
  if (effective * 60 > policy.overtime_threshold_minutes) {
    overtime = Math.round((effective * 60 - policy.overtime_threshold_minutes)) / 60;
    if (policy.overtime_requires_approval) notes.push("Lembur memerlukan persetujuan sebelum diakui.");
  }
  if (effective > policy.max_working_hours) {
    notes.push(`Melebihi batas maksimum ${policy.max_working_hours} jam — perlu review HR.`);
  }

  const inTime = check_in ? timePart(check_in) : null;
  const flexOk = !inTime || (inTime >= policy.flexible_start_time && inTime <= policy.flexible_end_time);
  if (inTime && !flexOk) notes.push(`Check-in ${inTime} di luar jendela fleksibel ${policy.flexible_start_time}-${policy.flexible_end_time} (flag, bukan keterlambatan).`);

  let status: AttendanceStatus = "PRESENT";
  if (holiday) {
    status = check_in ? "PRESENT" : "LEAVE";
    if (!check_in) notes.push(`Hari libur: ${holiday.name}.`);
  } else if (!day) {
    status = check_in ? "PRESENT" : "ABSENT";
    if (!check_in) notes.push("Bukan hari kerja menurut kebijakan yang berlaku.");
  } else if (!check_in) {
    status = "ABSENT";
  } else if (!check_out) {
    status = "PENDING_REVIEW";
    notes.push("Check-out belum ada — kehadiran belum lengkap.");
  } else if (effective < minimum) {
    status = "INCOMPLETE";
    notes.push(`Efektif ${effective.toFixed(2)} j < minimum ${minimum} j.`);
  } else if (params.flagged) {
    status = "PENDING_REVIEW";
    notes.push("Terdapat penanda integritas verifikasi yang perlu review.");
  }

  return {
    elapsed_minutes: elapsed,
    break_minutes,
    effective_hours: effective,
    target_hours: target,
    minimum_hours: minimum,
    overtime_hours: overtime,
    fulfilment: target > 0 ? effective / target : 0,
    is_working_day: day,
    holiday,
    flexible_window_ok: flexOk,
    status,
    notes,
  };
}

/**
 * Extracts the Asia/Jakarta wall-clock time from a stored timestamp.
 * Three storage variants exist:
 *  1. real UTC instant  ("2026-02-10T23:30:00.000Z") → convert with +07:00
 *  2. Sheets value from Apps Script ("2026-02-10 06:30:00" / T… without offset)
 *     → already Jakarta wall clock, used verbatim
 *  3. bare time ("06:30:00") → verbatim
 */
function timePart(iso: string): string {
  const value = (iso ?? "").trim().replace(" ", "T");
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(value)) return value.length === 5 ? `${value}:00` : value;
  const naive = value.match(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})/);
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(value);
  if (naive && !hasOffset) return naive[1]; // already Jakarta wall clock
  return jakartaTime(new Date(value));
}

export function attendanceStatusLabel(s: AttendanceStatus): string {
  switch (s) {
    case "PRESENT":
      return "Present";
    case "INCOMPLETE":
      return "Incomplete";
    case "PENDING_REVIEW":
      return "Pending Review";
    case "LEAVE":
      return "Leave";
    case "SICK":
      return "Sick";
    default:
      return "Absent";
  }
}

export function summariseBreaks(breaks: WorkBreak[], attendanceId: string): number {
  return breaks
    .filter((b) => b.attendance_id === attendanceId && (b.status === "COMPLETED" || b.status === "APPROVED"))
    .reduce((sum, b) => sum + b.minutes, 0);
}

export function weeklyHours(records: Attendance[]): number {
  const byDay = new Map<string, number>();
  for (const r of records) byDay.set(r.attendance_date, Math.max(byDay.get(r.attendance_date) ?? 0, r.effective_working_hours));
  return Array.from(byDay.values()).reduce((a, b) => a + b, 0);
}

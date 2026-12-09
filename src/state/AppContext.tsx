import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getApi } from "@/api";
import type {
  AssignmentResolution,
  Attendance,
  DashboardStats,
  Department,
  Employee,
  EmployeeAssignment,
  Holiday,
  LiveRow,
  Project,
  ProjectLocation,
  Setting,
  WorkPolicy,
} from "@/lib/types";

export interface Toast {
  id: string;
  kind: "success" | "error" | "info" | "warn";
  title: string;
  detail?: string;
}

interface AppState {
  settings: Setting[];
  policies: WorkPolicy[];
  departments: Department[];
  holidays: Holiday[];
  projects: Project[];
  locations: ProjectLocation[];
  employees: Employee[];
  assignments: EmployeeAssignment[];
  attendance: Attendance[];
  live: LiveRow[];
  stats: DashboardStats | null;
  toast: Toast[];
  pushToast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
  refreshCore: (opts?: { silent?: boolean }) => Promise<void>;
  refreshAttendance: (opts?: { silent?: boolean }) => Promise<void>;
  refreshLive: (opts?: { silent?: boolean }) => Promise<void>;
  resolveAssignments: (employeeId: string) => Promise<AssignmentResolution>;
  setting: (key: string, fallback?: string) => string;
  settingNum: (key: string, fallback: number) => number;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => getApi().adapter, []);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [policies, setPolicies] = useState<WorkPolicy[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [locations, setLocations] = useState<ProjectLocation[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [assignments, setAssignments] = useState<EmployeeAssignment[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [live, setLive] = useState<LiveRow[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [toast, setToast] = useState<Toast[]>([]);

  const pushToast = useCallback((t: Omit<Toast, "id">) => {
    const id = Math.random().toString(36).slice(2);
    setToast((prev) => [...prev, { ...t, id }]);
    setTimeout(() => setToast((prev) => prev.filter((x) => x.id !== id)), t.kind === "error" ? 7000 : 4200);
  }, []);
  const dismissToast = useCallback((id: string) => setToast((prev) => prev.filter((t) => t.id !== id)), []);

  const inFlight = useRef<Record<string, boolean>>({});
  const lastFailToast = useRef<Record<string, number>>({});
  const pushFail = useCallback(
    (key: string, t: Omit<Toast, "id">) => {
      const now = Date.now();
      if (now - (lastFailToast.current[key] || 0) < 8000) return;
      lastFailToast.current[key] = now;
      pushToast(t);
    },
    [pushToast]
  );

  const refreshCore = useCallback(async (opts?: { silent?: boolean }) => {
    if (inFlight.current.core) return;
    inFlight.current.core = true;
    try {
      const boot = await api.bootstrap();
      setSettings(boot.settings ?? []);
      setPolicies(boot.policies ?? []);
      setDepartments(boot.departments ?? []);
      setHolidays(boot.holidays ?? []);
      const [proj, loc, emp, asg] = await Promise.allSettled([
        api.listProjects(),
        api.listLocations(),
        api.listEmployees(),
        api.listAssignments(),
      ]);
      if (proj.status === "fulfilled") setProjects(proj.value);
      if (loc.status === "fulfilled") setLocations(loc.value);
      if (emp.status === "fulfilled") setEmployees(emp.value);
      if (asg.status === "fulfilled") setAssignments(asg.value);
    } catch (e) {
      if (!opts?.silent) pushFail("core", { kind: "error", title: "Gagal memuat data", detail: (e as Error).message });
    } finally {
      inFlight.current.core = false;
    }
  }, [api, pushFail]);

  const refreshAttendance = useCallback(async (opts?: { silent?: boolean }) => {
    if (inFlight.current.attendance) return;
    inFlight.current.attendance = true;
    try {
      const rows = await api.listAttendance({});
      setAttendance(rows);
    } catch (e) {
      if (!opts?.silent) pushFail("attendance", { kind: "error", title: "Gagal memuat absensi", detail: (e as Error).message });
    } finally {
      inFlight.current.attendance = false;
    }
  }, [api, pushFail]);

  const refreshLive = useCallback(async (opts?: { silent?: boolean }) => {
    if (inFlight.current.live) return;
    inFlight.current.live = true;
    try {
      const [rows, st] = await Promise.all([api.listLive(), api.dashboardStats({})]);
      setLive(rows);
      setStats(st);
    } catch (e) {
      if (!opts?.silent) pushFail("live", { kind: "error", title: "Gagal memuat monitoring", detail: (e as Error).message });
    } finally {
      inFlight.current.live = false;
    }
  }, [api, pushFail]);

  useEffect(() => {
    void refreshCore({ silent: true });
  }, [refreshCore]);

  const resolveAssignments = useCallback(
    async (employeeId: string) => api.resolveAssignments(employeeId),
    [api]
  );

  const setting = useCallback((key: string, fallback = "") => settings.find((s) => s.key === key)?.value ?? fallback, [settings]);
  const settingNum = useCallback((key: string, fallback: number) => {
    const v = Number(settings.find((s) => s.key === key)?.value ?? fallback);
    return Number.isFinite(v) ? v : fallback;
  }, [settings]);

  const value: AppState = useMemo(
    () => ({
      settings, policies, departments, holidays, projects, locations, employees, assignments,
      attendance, live, stats, toast, pushToast, dismissToast, refreshCore, refreshAttendance, refreshLive,
      resolveAssignments, setting, settingNum,
    }),
    [settings, policies, departments, holidays, projects, locations, employees, assignments, attendance, live, stats, toast, pushToast, dismissToast, refreshCore, refreshAttendance, refreshLive, resolveAssignments, setting, settingNum]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp harus dipakai di dalam AppProvider");
  return ctx;
}

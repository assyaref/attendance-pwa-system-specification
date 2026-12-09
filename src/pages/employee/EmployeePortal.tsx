import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AttendanceFlow } from "./AttendanceFlow";
import { Button, Card, CardBody, CardHeader, EmptyState, KeyValue, Progress, StatCard } from "@/components/ui";
import { AreaChart } from "@/components/charts";
import { jakartaDate, listDates, resolvePolicy } from "@/lib/policy";
import type { Attendance, CheckType } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";
import { cn } from "@/utils/cn";

export function EmployeePortal({ onNavigate }: { onNavigate: (route: string) => void }) {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { projects, departments, policies, pushToast, refreshCore, settingNum } = useApp();
  const [flow, setFlow] = useState<CheckType | null>(null);
  const [today, setToday] = useState<Attendance | null>(null);
  const [month, setMonth] = useState<Attendance[]>([]);

  const [breakId, setBreakId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!employee) return;
    const rowsRes = await api.listAttendance({ employee_id: employee.employee_id, from: jakartaDate().slice(0, 8) + "01", to: jakartaDate() });
    const rows = rowsRes;
    setMonth(rows);
    const t = rows.find((r) => r.attendance_date === jakartaDate());
    setToday(t ?? null);
    setBreakId(null);
  }, [api, employee, pushToast]);

  useEffect(() => { void load(); }, [load]);

  const activeAssignments = useMemo(() => projects.filter((p) => p.status === "ACTIVE"), [projects]);
  const assignedProject = useMemo(() => {
    if (today) return projects.find((p) => p.project_id === today.project_id) ?? null;
    return activeAssignments[0] ?? null;
  }, [activeAssignments, projects, today]);

  const department = departments.find((d) => d.department_id === employee?.department_id);
  const project = today ? projects.find((p) => p.project_id === today.project_id) : assignedProject;
  const policy = resolvePolicy(employee, project ?? null, department ?? null, policies);
  const targetHours = policy.target_daily_hours;
  const monthlyStats = useMemo(() => {
    const present = month.filter((m) => m.attendance_status === "PRESENT").length;
    const incomplete = month.filter((m) => m.attendance_status === "INCOMPLETE").length;
    const pending = month.filter((m) => m.attendance_status === "PENDING_REVIEW").length;
    const leave = month.filter((m) => m.attendance_status === "LEAVE" || m.attendance_status === "SICK").length;
    const hours = month.reduce((s, m) => s + m.effective_working_hours, 0);
    const overtime = month.reduce((s, m) => s + m.overtime_hours, 0);
    return { present, incomplete, pending, leave, hours, overtime };
  }, [month]);
  const trend = useMemo(() => {
    const days = listDates(jakartaDate().slice(0, 8) + "01", jakartaDate()).slice(-14);
    return days.map((d) => ({ label: d.slice(8), value: month.filter((m) => m.attendance_date === d).reduce((s, m) => s + m.effective_working_hours, 0) }));
  }, [month]);

  const startBreak = useCallback(async () => {
    if (!today) return;
    try { const b = await api.startBreak(today.attendance_id); setBreakId(b.break_id); pushToast({ kind: "info", title: "Istirahat dimulai", detail: "Durasi istirahat dihitung saat dihentikan." }); }
    catch (e) { pushToast({ kind: "error", title: "Gagal memulai istirahat", detail: (e as Error).message }); }
  }, [api, pushToast, today]);
  const stopBreak = useCallback(async () => {
    if (!breakId) return;
    try { const b = await api.stopBreak(breakId); pushToast({ kind: "success", title: `Istirahat ${b.minutes} menit dicatat`, detail: "Jam kerja efektif dihitung ulang." }); setBreakId(null); void load(); }
    catch (e) { pushToast({ kind: "error", title: "Gagal menghentikan istirahat", detail: (e as Error).message }); }
  }, [api, breakId, load, pushToast]);

  if (!employee || !user) return null;
  const canCheckIn = !today?.check_in;
  const canCheckOut = !!today?.check_in && !today?.check_out;

  const serviceCards = [
    { label: "Kehadiran", desc: "Absensi hari ini", to: "emp-home", tone: "blue" },
    { label: "Cuti", desc: "Pengajuan cuti", to: "emp-requests", tone: "green" },
    { label: "Izin", desc: "Pengajuan izin", to: "emp-requests", tone: "slate" },
    { label: "Riwayat", desc: "Laporan absensi", to: "emp-history", tone: "indigo" },
    { label: "Profil", desc: "Data karyawan", to: "emp-profile", tone: "slate" },
  ];

  return (
    <div className="space-y-3 pb-24">
      {/* Layanan Aplikasi */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[#111827]">Layanan</h2>
        <div className="grid grid-cols-4 gap-3">
          {serviceCards.map((s) => (
            <button
              key={s.label}
              onClick={() => onNavigate(s.to!)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white p-3 text-center transition-colors hover:border-[#2563EB]/50 hover:bg-[#F9FAFB]",
                "cursor-pointer"
              )}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#2563EB]">
                {s.label === "Kehadiran" && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/><path d="M7 2v4"/><path d="M16 2v4"/></svg>}
                {s.label === "Cuti" && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>}
                {s.label === "Izin" && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>}
                {s.label === "Riwayat" && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>}
                {s.label === "Profil" && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>}
              </span>
              <p className="text-[10px] font-semibold text-[#111827] leading-tight">{s.label}</p>
              {s.desc && <p className="text-[9px] text-[#6B7280]" style={{ lineClamp: 1, display: "-webkit-box", WebkitLineClamp: 1, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{s.desc}</p>}
            </button>
          ))}
        </div>
      </div>

      {/* Absensi Hari Ini */}
      <Card>
        <CardHeader title="Absensi Hari Ini" description={jakartaDate()} />
        <CardBody className="space-y-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-4">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium text-[#6B7280]">Jam kerja efektif</span>
              <span className="font-semibold tabular-nums text-[#111827]">{(today?.effective_working_hours ?? 0).toFixed(2)} / {targetHours} jam</span>
            </div>
            <Progress value={targetHours ? (today?.effective_working_hours ?? 0) / targetHours : 0} tone={(today?.effective_working_hours ?? 0) >= targetHours ? "green" : "indigo"} />
            <div className="mt-3 grid grid-cols-3 gap-3 text-[11px] text-[#6B7280]">
              <span>Elapsed: <span className="font-medium tabular-nums text-[#111827]">{Math.floor((today?.working_duration ?? 0) / 60)}j {Math.round((today?.working_duration ?? 0) % 60)}m</span></span>
              <span>Break: <span className="font-medium tabular-nums text-[#111827]">{today?.break_duration ?? 0}m</span></span>
              <span>Lembur: <span className="font-medium tabular-nums text-[#111827]">{today?.overtime_hours?.toFixed(2) ?? 0} j</span></span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Button className="h-14 text-base" disabled={!canCheckIn} onClick={() => setFlow("CHECK_IN")}>
              <span className="inline-flex items-center gap-2">Check In</span>
            </Button>
            <Button className="h-14 text-base" variant={canCheckOut ? "success" : "outline"} disabled={!canCheckOut} onClick={() => setFlow("CHECK_OUT")}>
              <span className="inline-flex items-center gap-2">Check Out</span>
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {breakId ? (
              <Button variant="subtle" onClick={stopBreak}>Akhiri istirahat</Button>
            ) : (
              <Button variant="outline" onClick={startBreak} disabled={!today?.check_in || !!today?.check_out}>Mulai istirahat</Button>
            )}
            <Button variant="ghost" onClick={() => onNavigate("emp-requests")}>Ajukan izin / koreksi</Button>
          </div>
          {!canCheckIn && !canCheckOut && today?.check_out && (
            <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-sm text-[#166534]">Kehadiran hari ini sudah lengkap. Terima kasih.</div>
          )}
        </CardBody>
      </Card>

      {/* Ringkasan Bulan Ini */}
      <Card>
        <CardHeader title="Ringkasan Bulan Ini" description={jakartaDate().slice(0, 7)} />
        <CardBody className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Present" value={monthlyStats.present} tone="green" />
            <StatCard label="Incomplete" value={monthlyStats.incomplete} tone="amber" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Pending" value={monthlyStats.pending} tone="blue" />
            <StatCard label="Leave/Sick" value={monthlyStats.leave} tone="slate" />
          </div>
          <KeyValue items={[
            { label: "Total jam efektif", value: `${monthlyStats.hours.toFixed(2)} j` },
            { label: "Lembur tercatat", value: `${monthlyStats.overtime.toFixed(2)} j` },
            { label: "Target mingguan", value: `${policy.target_weekly_hours} j` },
          ]} />
        </CardBody>
      </Card>

      {/* Tren Jam Kerja */}
      <Card>
        <CardHeader title="Tren Jam Kerja" description="14 hari terakhir (jam efektif)" />
        <CardBody>{trend.length > 0 ? <AreaChart data={trend} height={180} /> : <EmptyState title="Belum ada data jam kerja bulan ini" />}</CardBody>
      </Card>

      {flow && <AttendanceFlow type={flow} onClose={() => { setFlow(null); void load(); void refreshCore(); }} />}

      <p className="text-[11px] text-[#9CA3AF]">Batas akurasi GPS: {settingNum("gps.default_max_accuracy", 45)} m. Absensi offline tidak disahkan — timestamp diverifikasi server.</p>
    </div>
  );
}

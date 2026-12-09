import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AttendanceFlow } from "./AttendanceFlow";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, KeyValue, Progress, StatCard, statusTone } from "@/components/ui";
import { AreaChart } from "@/components/charts";
import { computeWorkingTime, jakartaDate, jakartaDateTime, jakartaTime, listDates, resolvePolicy } from "@/lib/policy";
import type { Attendance, CheckType } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

export function EmployeePortal({ onNavigate }: { onNavigate: (route: string) => void }) {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { projects, locations, departments, policies, holidays, pushToast, refreshCore, refreshAttendance, refreshLive, settingNum } = useApp();
  const [flow, setFlow] = useState<CheckType | null>(null);
  const [today, setToday] = useState<Attendance | null>(null);
  const [month, setMonth] = useState<Attendance[]>([]);
  const [clock, setClock] = useState(new Date());
  const [breakId, setBreakId] = useState<string | null>(null);
  const [faceStatus, setFaceStatus] = useState<{ enrolled: boolean; threshold: number; consent: boolean; enrolled_at: string | null } | null>(null);

  const load = useCallback(async () => {
    if (!employee) return;
    const [rowsRes, faceRes] = await Promise.allSettled([
      api.listAttendance({ employee_id: employee.employee_id, from: jakartaDate().slice(0, 8) + "01", to: jakartaDate() }),
      api.getFaceStatus(employee.employee_id),
    ]);
    if (rowsRes.status === "fulfilled") {
      const rows = rowsRes.value;
      setMonth(rows);
      const t = rows.find((r) => r.attendance_date === jakartaDate());
      setToday(t ?? null);
      setBreakId(null);
    } else {
      pushToast({ kind: "error", title: "Gagal memuat absensi", detail: (rowsRes.reason as Error)?.message ?? String(rowsRes.reason) });
    }
    if (faceRes.status === "fulfilled") setFaceStatus(faceRes.value);
  }, [api, employee, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const activeAssignments = useMemo(() => {
    return projects.filter((p) => p.status === "ACTIVE");
  }, [employee, projects]);

  const assignedProject = useMemo(() => {
    const t = today;
    if (!t) return activeAssignments[0] ?? null;
    return projects.find((p) => p.project_id === t.project_id) ?? null;
  }, [activeAssignments, projects, today]);

  const assignedLocation = useMemo(() => {
    if (!today) return null;
    return locations.find((l) => l.location_id === today.location_id) ?? null;
  }, [locations, today]);

  const department = departments.find((d) => d.department_id === employee?.department_id);
  const project = today ? projects.find((p) => p.project_id === today.project_id) : assignedProject;
  const policy = resolvePolicy(employee, project ?? null, department ?? null, policies);
  const computed = today
    ? computeWorkingTime({
        check_in: today.check_in,
        check_out: today.check_out,
        break_minutes: today.break_duration,
        date: today.attendance_date,
        policy,
        holidays,
        project_id: today.project_id,
        flagged: today.verification_status === "REVIEW",
      })
    : null;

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
    try {
      const b = await api.startBreak(today.attendance_id);
      setBreakId(b.break_id);
      pushToast({ kind: "info", title: "Istirahat dimulai", detail: "Durasi istirahat dihitung saat dihentikan." });
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal memulai istirahat", detail: (e as Error).message });
    }
  }, [api, pushToast, today]);

  const stopBreak = useCallback(async () => {
    if (!breakId) return;
    try {
      const b = await api.stopBreak(breakId);
      pushToast({ kind: "success", title: `Istirahat ${b.minutes} menit dicatat`, detail: "Jam kerja efektif dihitung ulang oleh engine kebijakan." });
      setBreakId(null);
      void load();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menghentikan istirahat", detail: (e as Error).message });
    }
  }, [api, breakId, load, pushToast]);

  if (!employee || !user) return null;
  const canCheckIn = !today?.check_in;
  const canCheckOut = !!today?.check_in && !today?.check_out;

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-700 px-4 py-4 text-white sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-indigo-100">Absensi hari ini · {jakartaDate()}</p>
              <h2 className="mt-0.5 text-xl font-semibold">{employee.full_name}</h2>
              <p className="text-xs text-indigo-100">
                {employee.employee_code} · {department?.name} · {employee.job_title}
              </p>
            </div>
            <div className="text-right">
              <p className="font-mono text-2xl font-semibold tabular-nums">{jakartaTime(clock, false)}</p>
              <p className="text-[11px] text-indigo-100">Asia/Jakarta</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-indigo-100">Proyek aktif</p>
              <p className="font-medium">{project?.project_name ?? "—"}</p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-indigo-100">Lokasi ditugaskan</p>
              <p className="font-medium">{assignedLocation?.name ?? (today ? "—" : "Pilih di check-in")}</p>
            </div>
          </div>
        </div>
        <CardBody className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <StatCard label="Status" value={<Badge tone={statusTone(today?.attendance_status ?? "ABSENT")}>{today?.attendance_status ?? "BELUM ABSEN"}</Badge>} />
            <StatCard label="Check-in" value={today?.check_in ? jakartaTime(new Date(today.check_in), false) : "—"} />
            <StatCard label="Check-out" value={today?.check_out ? jakartaTime(new Date(today.check_out), false) : "—"} />
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-1 flex items-baseline justify-between text-xs">
              <span className="text-slate-600">Jam kerja efektif</span>
              <span className="font-semibold tabular-nums text-slate-900">
                {(today?.effective_working_hours ?? 0).toFixed(2)} / {targetHours} j
              </span>
            </div>
            <Progress
              value={targetHours ? (today?.effective_working_hours ?? 0) / targetHours : 0}
              tone={(today?.effective_working_hours ?? 0) >= targetHours ? "green" : "indigo"}
            />
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] text-slate-500">
              <span>Elapsed: {Math.floor((today?.working_duration ?? 0) / 60)}j {Math.round((today?.working_duration ?? 0) % 60)}m</span>
              <span>Break: {today?.break_duration ?? 0}m</span>
              <span>Lembur: {(today?.overtime_hours ?? 0).toFixed(2)} j</span>
            </div>
            {computed && computed.notes.length > 0 && (
              <ul className="mt-2 list-inside list-disc space-y-0.5 text-[11px] text-slate-500">
                {computed.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <StepBadge label="Project Verified" ok={!!today} />
            <StepBadge label="GPS Verified" ok={!!today?.geofence_verified} />
            <StepBadge label="Face Verified" ok={!!today?.face_verified} />
            <StepBadge label="Liveness Verified" ok={!!today?.liveness_verified} />
            <StepBadge label="Attendance Submitted" ok={!!today?.check_in} />
          </div>

          <div className="flex gap-2">
            <Button className="h-14 flex-1 text-base" disabled={!canCheckIn} onClick={() => setFlow("CHECK_IN")}>
              CHECK IN
            </Button>
            <Button className="h-14 flex-1 text-base" variant={canCheckOut ? "success" : "outline"} disabled={!canCheckOut} onClick={() => setFlow("CHECK_OUT")}>
              CHECK OUT
            </Button>
          </div>
          {breakId ? (
            <Button variant="subtle" className="w-full" onClick={stopBreak}>Akhiri istirahat</Button>
          ) : (
            <Button variant="outline" className="w-full" onClick={startBreak} disabled={!today?.check_in || !!today?.check_out}>
              Mulai istirahat (break)
            </Button>
          )}
          {!canCheckIn && !canCheckOut && today?.check_out && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Kehadiran hari ini sudah lengkap. Terima kasih.</p>
          )}
        </CardBody>
      </Card>

      {flow && <AttendanceFlow type={flow} onClose={() => { setFlow(null); void load(); void refreshCore(); }} />}

      <Card>
        <CardHeader
          title="Verifikasi wajah"
          description={faceStatus?.enrolled ? `Template terdaftar · ambang ${faceStatus.threshold.toFixed(2)}` : "Belum terdaftar"}
          action={
            <Button size="sm" variant={faceStatus?.enrolled ? "outline" : "default"} onClick={() => onNavigate("emp-face")}>
              {faceStatus?.enrolled ? "Registrasi ulang" : "Daftarkan wajah"}
            </Button>
          }
        />
        <CardBody className="space-y-2 text-xs text-slate-600">
          <p>Persetujuan biometrik: <Badge tone={faceStatus?.consent ? "green" : "amber"}>{faceStatus?.consent ? "Disetujui" : "Belum"}</Badge></p>
          {faceStatus?.enrolled_at && <p>Terdaftar pada {jakartaDateTime(new Date(faceStatus.enrolled_at))}</p>}
          <p>Template disimpan terenkripsi (AES-256-GCM) di vault backend; spreadsheet hanya menyimpan referensi.</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Rekap bulanan" description={`${jakartaDate().slice(0, 7)} · kebijakan: ${policy.name}`} />
        <CardBody className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label="Present" value={monthlyStats.present} tone="green" />
            <StatCard label="Incomplete" value={monthlyStats.incomplete} tone="amber" />
            <StatCard label="Pending" value={monthlyStats.pending} tone="blue" />
            <StatCard label="Leave/Sick" value={monthlyStats.leave} tone="violet" />
          </div>
          <KeyValue
            items={[
              { label: "Total jam efektif", value: `${monthlyStats.hours.toFixed(2)} j` },
              { label: "Target mingguan", value: `${policy.target_weekly_hours} j` },
              { label: "Lembur tercatat", value: `${monthlyStats.overtime.toFixed(2)} j` },
              { label: "Jendela fleksibel", value: `${policy.flexible_start_time} – ${policy.flexible_end_time}` },
            ]}
          />
          {trend.length > 0 ? <AreaChart data={trend} height={160} /> : <EmptyState title="Belum ada data jam kerja bulan ini" />}
        </CardBody>
      </Card>

      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => onNavigate("emp-history")}>Riwayat absensi</Button>
        <Button variant="outline" onClick={() => onNavigate("emp-requests")}>Ajukan izin / koreksi</Button>
        <Button variant="outline" onClick={() => onNavigate("emp-profile")}>Profil & kebijakan</Button>
        <Button variant="outline" onClick={() => onNavigate("emp-history")}>Riwayat proyek</Button>
      </div>

      <p className="px-1 text-[10px] leading-relaxed text-slate-400">
        Batas akurasi GPS global {settingNum("gps.default_max_accuracy", 45)} m. Absensi offline tidak disahkan —
        timestamp diambil dari server backend.
      </p>
    </div>
  );
}

function StepBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${ok ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-400"}`}>
      {ok ? "✓" : "·"} {label}
    </span>
  );
}

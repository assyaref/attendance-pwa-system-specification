import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AttendanceFlow } from "./AttendanceFlow";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, KeyValue, Progress, StatCard, statusTone } from "@/components/ui";
import { AreaChart } from "@/components/charts";
import { computeWorkingTime, jakartaDate, jakartaDateTime, jakartaTime, listDates, resolvePolicy } from "@/lib/policy";
import type { Attendance, CheckType } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";
import { I } from "@/components/icons";

export function EmployeePortal({ onNavigate }: { onNavigate: (route: string) => void }) {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { projects, locations, departments, policies, holidays, pushToast, refreshCore, settingNum } = useApp();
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

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const id = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(id); }, []);

  const activeAssignments = useMemo(() => projects.filter((p) => p.status === "ACTIVE"), [projects]);
  const assignedProject = useMemo(() => {
    if (today) return projects.find((p) => p.project_id === today.project_id) ?? null;
    return activeAssignments[0] ?? null;
  }, [activeAssignments, projects, today]);
  const assignedLocation = useMemo(() => (today ? locations.find((l) => l.location_id === today.location_id) ?? null : null), [locations, today]);
  const department = departments.find((d) => d.department_id === employee?.department_id);
  const project = today ? projects.find((p) => p.project_id === today.project_id) : assignedProject;
  const policy = resolvePolicy(employee, project ?? null, department ?? null, policies);
  const computed = today ? computeWorkingTime({ check_in: today.check_in, check_out: today.check_out, break_minutes: today.break_duration, date: today.attendance_date, policy, holidays, project_id: today.project_id, flagged: today.verification_status === "REVIEW" }) : null;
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
  const hour = clock.getHours();
  const greet = hour < 11 ? "Selamat pagi" : hour < 15 ? "Selamat siang" : hour < 18 ? "Selamat sore" : "Selamat malam";

  return (
    <div className="space-y-5 pb-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#2563EB]">{greet}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-[#172033]">{employee.full_name}</h1>
          <p className="mt-1 text-sm text-[#64748B]">{employee.employee_code} · {department?.name ?? "—"} · {employee.job_title}</p>
        </div>
        <div className="rounded-xl border border-[#E5EAF1] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(20,43,74,0.04)]">
          <p className="text-[11px] font-medium text-[#64748B]">Waktu saat ini (WIB)</p>
          <p className="mt-0.5 font-mono text-2xl font-semibold tabular-nums tracking-tight text-[#142B4A]">{jakartaTime(clock, false)}</p>
          <p className="text-[11px] text-[#94A3B8]">{jakartaDate()}</p>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <Card className="overflow-hidden">
          <div className="bg-[#142B4A] px-5 py-5 text-white">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#93B9E1]">Status Kehadiran Hari Ini</p>
                <div className="mt-3 flex items-center gap-3">
                  <Badge tone={statusTone(today?.attendance_status ?? "ABSENT")} className="px-3 py-1 text-xs">{today?.attendance_status ?? "BELUM ABSEN"}</Badge>
                  {today?.verification_status === "REVIEW" && <Badge tone="amber">Perlu review</Badge>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-white/8 px-3 py-2 ring-1 ring-white/10">
                  <p className="text-[10px] uppercase tracking-wide text-[#9AB0C9]">Check-in</p>
                  <p className="mt-1 font-semibold tabular-nums">{today?.check_in ? jakartaTime(new Date(today.check_in), false) : "—"}</p>
                </div>
                <div className="rounded-lg bg-white/8 px-3 py-2 ring-1 ring-white/10">
                  <p className="text-[10px] uppercase tracking-wide text-[#9AB0C9]">Check-out</p>
                  <p className="mt-1 font-semibold tabular-nums">{today?.check_out ? jakartaTime(new Date(today.check_out), false) : "—"}</p>
                </div>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-white/6 px-3 py-2.5 ring-1 ring-white/10">
                <p className="text-[10px] uppercase tracking-wide text-[#9AB0C9]">Proyek aktif</p>
                <p className="mt-1 text-sm font-medium text-white">{project?.project_name ?? "Belum ada penugasan"}</p>
              </div>
              <div className="rounded-lg bg-white/6 px-3 py-2.5 ring-1 ring-white/10">
                <p className="text-[10px] uppercase tracking-wide text-[#9AB0C9]">Lokasi kerja</p>
                <p className="mt-1 text-sm font-medium text-white">{assignedLocation?.name ?? (today ? "—" : "Dipilih saat check-in")}</p>
              </div>
            </div>
          </div>
          <CardBody className="space-y-4">
            <div className="rounded-xl border border-[#E5EAF1] bg-[#FAFBFC] p-4">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium text-[#344256]">Jam kerja efektif</span>
                <span className="font-semibold tabular-nums text-[#172033]">{(today?.effective_working_hours ?? 0).toFixed(2)} / {targetHours} jam</span>
              </div>
              <Progress value={targetHours ? (today?.effective_working_hours ?? 0) / targetHours : 0} tone={(today?.effective_working_hours ?? 0) >= targetHours ? "green" : "indigo"} />
              <div className="mt-3 grid grid-cols-3 gap-3 text-[11px] text-[#64748B]">
                <span>Elapsed: <span className="font-medium tabular-nums text-[#344256]">{Math.floor((today?.working_duration ?? 0) / 60)}j {Math.round((today?.working_duration ?? 0) % 60)}m</span></span>
                <span>Break: <span className="font-medium tabular-nums text-[#344256]">{today?.break_duration ?? 0}m</span></span>
                <span>Lembur: <span className="font-medium tabular-nums text-[#344256]">{(today?.overtime_hours ?? 0).toFixed(2)} j</span></span>
              </div>
              {computed && computed.notes.length > 0 && (
                <ul className="mt-3 space-y-1 text-[11px] text-[#64748B]">
                  {computed.notes.map((n, i) => <li key={i} className="flex gap-2"><span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#94A3B8]"></span><span>{n}</span></li>)}
                </ul>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StepBadge label="Project Verified" ok={!!today} />
              <StepBadge label="GPS Verified" ok={!!today?.geofence_verified} />
              <StepBadge label="Face Verified" ok={!!today?.face_verified} />
              <StepBadge label="Liveness Verified" ok={!!today?.liveness_verified} />
              <StepBadge label="Submitted" ok={!!today?.check_in} />
              <StepBadge label="Checked Out" ok={!!today?.check_out} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Button className="h-14 text-base" disabled={!canCheckIn} onClick={() => setFlow("CHECK_IN")}>
                <span className="inline-flex items-center gap-2"><I.clock width={18} height={18}/>Check In</span>
              </Button>
              <Button className="h-14 text-base" variant={canCheckOut ? "success" : "outline"} disabled={!canCheckOut} onClick={() => setFlow("CHECK_OUT")}>
                <span className="inline-flex items-center gap-2"><I.check width={18} height={18}/>Check Out</span>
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

        <div className="space-y-4">
          <Card>
            <CardHeader title="Verifikasi Wajah" description={faceStatus?.enrolled ? "Template biometrik aktif" : "Belum terdaftar"} icon={<I.scanFace width={18} height={18}/>}
              action={<Button size="sm" variant={faceStatus?.enrolled ? "outline" : "default"} onClick={() => onNavigate("emp-face")}>{faceStatus?.enrolled ? "Perbarui" : "Daftarkan"}</Button>} />
            <CardBody className="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Status enrolment</span><Badge tone={faceStatus?.enrolled ? "green" : "amber"}>{faceStatus?.enrolled ? "Terdaftar" : "Belum"}</Badge></div>
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Persetujuan biometrik</span><Badge tone={faceStatus?.consent ? "green" : "amber"}>{faceStatus?.consent ? "Disetujui" : "Belum"}</Badge></div>
              {faceStatus?.enrolled_at && <div className="flex items-center justify-between"><span className="text-[#64748B]">Terdaftar pada</span><span className="text-xs text-[#344256]">{jakartaDateTime(new Date(faceStatus.enrolled_at))}</span></div>}
              <p className="text-[11px] leading-relaxed text-[#94A3B8]">Template disimpan terenkripsi di vault backend. Spreadsheet hanya menyimpan referensi.</p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Ringkasan Bulan Ini" description={jakartaDate().slice(0, 7)} />
            <CardBody className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <MiniStat label="Present" value={monthlyStats.present} tone="green" />
                <MiniStat label="Incomplete" value={monthlyStats.incomplete} tone="amber" />
                <MiniStat label="Pending" value={monthlyStats.pending} tone="blue" />
                <MiniStat label="Leave/Sick" value={monthlyStats.leave} tone="slate" />
              </div>
              <KeyValue items={[
                { label: "Total jam efektif", value: `${monthlyStats.hours.toFixed(2)} j` },
                { label: "Lembur tercatat", value: `${monthlyStats.overtime.toFixed(2)} j` },
                { label: "Target mingguan", value: `${policy.target_weekly_hours} j` },
              ]} />
            </CardBody>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title="Tren Jam Kerja" description="14 hari terakhir (jam efektif)" />
        <CardBody>{trend.length > 0 ? <AreaChart data={trend} height={180} /> : <EmptyState title="Belum ada data jam kerja bulan ini" />}</CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Riwayat Absensi", desc: "Lihat log kehadiran", to: "emp-history", icon: I.history },
          { label: "Pengajuan", desc: "Izin, sakit, koreksi", to: "emp-requests", icon: I.send },
          { label: "Profil & Kebijakan", desc: "Data diri dan aturan kerja", to: "emp-profile", icon: I.user },
          { label: "Verifikasi Wajah", desc: "Kelola enrolment", to: "emp-face", icon: I.scanFace },
        ].map((q) => { const Icon = q.icon; return (
          <button key={q.to} onClick={() => onNavigate(q.to)} className="flex items-start gap-3 rounded-xl border border-[#E5EAF1] bg-white p-4 text-left shadow-[0_1px_2px_rgba(20,43,74,0.04)] transition-all hover:border-[#BFDBFE] hover:shadow-sm">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#142B4A]"><Icon width={18} height={18}/></span>
            <div><p className="text-sm font-semibold text-[#172033]">{q.label}</p><p className="mt-0.5 text-xs text-[#64748B]">{q.desc}</p></div>
          </button>
        ); })}
      </div>

      {flow && <AttendanceFlow type={flow} onClose={() => { setFlow(null); void load(); void refreshCore(); }} />}

      <p className="text-[11px] text-[#94A3B8]">Batas akurasi GPS: {settingNum("gps.default_max_accuracy", 45)} m. Absensi offline tidak disahkan — timestamp diverifikasi server.</p>
    </div>
  );
}

function StepBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] font-medium ${ok ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]" : "border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]"}`}>
      <span className={`flex h-4 w-4 items-center justify-center rounded-full ${ok ? "bg-[#16A36A] text-white" : "bg-[#CBD5E1] text-white"}`}>
        {ok ? <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M20 6 9 17l-5-5"/></svg> : <span className="h-1.5 w-1.5 rounded-full bg-white"></span>}
      </span>
      {label}
    </div>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: number; tone: "green" | "amber" | "blue" | "slate" }) {
  const tones = { green: "text-[#16A36A]", amber: "text-[#D97706]", blue: "text-[#2563EB]", slate: "text-[#475569]" };
  return (
    <div className="rounded-lg border border-[#EDF2F7] bg-[#FAFBFC] px-3 py-2.5">
      <p className="text-[11px] text-[#64748B]">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${tones[tone]}`}>{value}</p>
    </div>
  );
}

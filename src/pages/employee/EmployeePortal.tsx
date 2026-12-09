import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AttendanceFlow } from "./AttendanceFlow";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, KeyValue, Progress, StatCard } from "@/components/ui";
import { AreaChart } from "@/components/charts";
import { computeWorkingTime, jakartaDate, listDates, resolvePolicy } from "@/lib/policy";
import type { Attendance, CheckType } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";
import { I } from "@/components/icons";
import { cn } from "@/utils/cn";

export function EmployeePortal({ onNavigate }: { onNavigate: (route: string) => void }) {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { projects, departments, policies, holidays, pushToast, refreshCore, settingNum } = useApp();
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


  const serviceCards = [
    { label: "Kehadiran", desc: "Absensi hari ini", to: "emp-home", icon: I.calendar, tone: "blue" },
    { label: "Lembur", desc: "Pengajuan lembur", to: null, icon: I.cup, tone: "amber" },
    { label: "Slip Gaji", desc: "Slip gaji bulanan", to: null, icon: I.fileCheck, tone: "indigo" },
    { label: "Cuti", desc: "Pengajuan cuti", to: "emp-requests", icon: I.bus, tone: "green" },
    { label: "Izin", desc: "Pengajuan izin", to: "emp-requests", icon: I.fileText, tone: "slate" },
    { label: "Aktivitas Kerja", desc: "Riwayat aktivitas", to: "emp-history", icon: I.id, tone: "indigo" },
    { label: "E-PKWT", desc: "Kontrak kerja digital", to: null, icon: I.fileCheck, tone: "slate" },
    { label: "Lainnya", desc: "Menu lainnya", to: "emp-profile", icon: I.grid, tone: "slate" },
  ];

  return (
    <div className="space-y-3 pb-24">
      {/* Map Card */}
      <Card className="overflow-hidden">
        <div className="relative h-48 overflow-hidden">
          <img
            src={`https://tile.openstreetmap.org/16/35259/22628.png`}
            alt="Lokasi kerja"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-black/20" />
          <div className="absolute bottom-0 left-0 right-0 p-4">
            <div className="flex items-center gap-2 text-xs text-white/90 font-medium mb-1">
              <I.locationPin width={12} height={12} className="text-[#38BDF8]" />
              <span>Pekanbaru</span>
            </div>
            <p className="text-xs text-white">Perusahaan, HS Provinsi Riau, Jl. Semangka</p>
            <div className="mt-1 flex items-center gap-1 text-[10px] text-white/80">
              <span>Lat: -0.51538, Lng: 101.4447</span>
            </div>
            <div className="mt-2 rounded bg-[#DC2626]/90 px-2 py-0.5 text-[10px] text-white font-medium inline-block">
              90481m dari Jl. Desa Harapan, baru, Kec. Mandau, Kab...
            </div>
          </div>
        </div>
        <CardBody className="px-4 py-3 space-y-1">
          <p className="text-xs text-[#64748B]">Jarak Anda dari lokasi kerja terlalu jauh untuk absensi.</p>
          <div className="flex items-center gap-2 text-xs">
            <Badge tone="blue">GPS Verifikasi</Badge>
            <span className="text-[#344256]">Aktifkan lokasi untuk absensi</span>
          </div>
        </CardBody>
      </Card>

      {/* Layanan Aplikasi */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[#172033]">Layanan Aplikasi</h2>
        <div className="grid grid-cols-4 gap-3">
          {serviceCards.map((s) => {
            const Icon = s.icon;

            return (
              <button
                key={s.label}
                onClick={s.to ? () => onNavigate(s.to) : undefined}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-xl border border-[#E5EAF1] bg-white p-3 text-center transition-all hover:border-[#BFDBFE] hover:shadow-sm",
                  s.to ? "cursor-pointer" : "cursor-default opacity-70"
                )}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-[#64748B]">
                  <Icon width={16} height={16} />
                </span>
                <p className="text-[10px] font-semibold text-[#172033] leading-tight">{s.label}</p>
                {s.desc && <p className="text-[9px] text-[#64748B]" line-clamp={1}>{s.desc}</p>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Aktivitas Kerja Hari Ini */}
      <Card>
        <CardBody className="px-5 py-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EFF6FF] text-[#2563EB]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#172033]">Aktivitas Kerja Hari Ini</h3>
            <p className="mt-0.5 text-xs text-[#64748B]">Belum ada aktivitas hari ini</p>
          </div>
          <button className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-[#142B4A] text-white text-xs" aria-label="Tambah aktivitas">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
          </button>
        </CardBody>
      </Card>

      {/* Absensi Hari Ini (prominent check-in/out) */}
      <Card>
        <CardHeader title="Absensi Hari Ini" description={jakartaDate()} />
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

      {/* Quick actions grid */}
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

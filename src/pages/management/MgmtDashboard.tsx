import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AreaChart, BarChart, DonutChart, HBar } from "@/components/charts";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, PageHeader, Select, StatCard, TableWrap, Td, Th, statusTone, useInterval } from "@/components/ui";
import { I } from "@/components/icons";
import { jakartaDate, jakartaTime, listDates, monthOf } from "@/lib/policy";
import type { AttendanceFilter, AttendanceStatus } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

export function MgmtDashboard({ onNavigate }: { onNavigate: (route: string) => void }) {
  const api = getApi().adapter;
  const { user } = useAuth();
  const { stats, live, refreshLive, projects, employees, departments, policies, pushToast } = useApp();
  const [filter, setFilter] = useState<AttendanceFilter>({ date: jakartaDate() });
  const [rows, setRows] = useState<import("@/lib/types").Attendance[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await api.listAttendance({ ...filter, from: filter.date, to: filter.date });
      setRows(data);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal memuat data dashboard", detail: (e as Error).message });
    } finally {
      setRefreshing(false);
    }
  }, [api, filter, pushToast]);

  useEffect(() => { void load(); }, [load]);
  useInterval(() => void refreshLive({ silent: true }), 30000);
  useEffect(() => { void refreshLive({ silent: true }); }, [refreshLive]);

  const history = useCallback(async () => {
    const from = jakartaDate().slice(0, 8) + "01";
    try { return await api.listAttendance({ from, to: jakartaDate() }); } catch { return []; }
  }, [api]);

  const [monthRows, setMonthRows] = useState<import("@/lib/types").Attendance[]>([]);
  useEffect(() => { void history().then(setMonthRows); }, [history]);

  const daily = useMemo(() => {
    const from = jakartaDate().slice(0, 8) + "01";
    return listDates(from, jakartaDate()).map((d) => ({ label: d.slice(8), value: monthRows.filter((r) => r.attendance_date === d && r.attendance_status === "PRESENT").length }));
  }, [monthRows]);
  const weekly = useMemo(() => {
    const buckets = new Map<string, number>();
    monthRows.filter((r) => r.attendance_status === "PRESENT").forEach((r) => { const d = new Date(r.attendance_date + "T00:00:00Z"); const key = `W${Math.ceil((d.getUTCDate() + 6 - d.getUTCDay()) / 7)}`; buckets.set(key, (buckets.get(key) ?? 0) + 1); });
    return Array.from(buckets.entries()).sort().map(([label, value]) => ({ label, value }));
  }, [monthRows]);
  const monthly = useMemo(() => {
    const buckets = new Map<string, number>();
    monthRows.forEach((r) => { const m = monthOf(r.attendance_date); buckets.set(m, (buckets.get(m) ?? 0) + (r.attendance_status === "PRESENT" ? 1 : 0)); });
    return Array.from(buckets.entries()).sort().map(([label, value]) => ({ label, value }));
  }, [monthRows]);
  const perProject = useMemo(() => projects.map((p) => ({ label: p.project_code, value: rows.filter((r) => r.project_id === p.project_id && r.attendance_status === "PRESENT").length })), [projects, rows]);
  const hoursAnalysis = useMemo(() => {
    const groups = new Map<string, { total: number; count: number }>();
    rows.forEach((r) => { const key = projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id; const g = groups.get(key) ?? { total: 0, count: 0 }; g.total += r.effective_working_hours; g.count += 1; groups.set(key, g); });
    return Array.from(groups.entries()).map(([label, g]) => ({ label, value: g.count ? Math.round((g.total / g.count) * 10) / 10 : 0 }));
  }, [projects, rows]);
  const statusDonut = useMemo(() => {
    const counts: Record<string, number> = {};
    rows.forEach((r) => (counts[r.attendance_status] = (counts[r.attendance_status] ?? 0) + 1));
    return Object.entries(counts).map(([label, value]) => ({ label: label.replace("_", " "), value }));
  }, [rows]);

  if (!user) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={["Management", "Dashboard"]}
        title="Dashboard"
        description={`Ringkasan operasional kehadiran. Scope: ${user.role === "PROJECT_MANAGER" ? "proyek yang Anda kelola" : "seluruh proyek"}.`}
        action={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Tanggal"><input type="date" className="h-10 rounded-lg border border-[#D7DFEA] bg-white px-3 text-sm text-[#172033] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/10" value={filter.date ?? ""} onChange={(e) => setFilter((f) => ({ ...f, date: e.target.value }))} /></Field>
            <Field label="Proyek">
              <Select className="min-w-[180px]" value={filter.project_id ?? ""} onChange={(e) => setFilter((f) => ({ ...f, project_id: e.target.value || undefined }))}>
                <option value="">Semua proyek</option>
                {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.project_code} — {p.project_name}</option>)}
              </Select>
            </Field>
            <Button variant="outline" onClick={() => { void load(); void refreshLive(); }}>{refreshing ? "Memuat..." : "Refresh"}</Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Total Employees" value={stats?.total_employees ?? employees.length} hint="Karyawan aktif" icon={<I.users width={18} height={18}/>} />
        <StatCard label="Active Projects" value={stats?.active_projects ?? 0} tone="blue" hint="Status aktif" icon={<I.building width={18} height={18}/>} />
        <StatCard label="Present Today" value={stats?.present_today ?? 0} tone="green" hint="Hadir hari ini" icon={<I.clipboard width={18} height={18}/>} />
        <StatCard label="Incomplete" value={stats?.incomplete_today ?? 0} tone="amber" hint="Perlu perhatian" icon={<I.clock width={18} height={18}/>} />
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Pending Review" value={stats?.pending_review ?? 0} tone="blue" hint="Menunggu review" icon={<I.fileText width={18} height={18}/>} />
        <StatCard label="On Leave" value={stats?.on_leave_today ?? 0} tone="violet" hint="Cuti / sakit" icon={<I.calendar width={18} height={18}/>} />
        <StatCard label="Face Failed" value={stats?.face_failed ?? 0} tone="red" hint="Verifikasi gagal" icon={<I.scanFace width={18} height={18}/>} />
        <StatCard label="Geofence Rejected" value={stats?.geofence_rejected ?? 0} tone="red" hint="Di luar / anomali GPS" icon={<I.mapPin width={18} height={18}/>} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Daily Attendance" description="Jumlah hadir per hari (bulan berjalan)" />
          <CardBody><BarChart data={daily} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Attendance by Project" description="Hadir pada tanggal terpilih" />
          <CardBody>{perProject.length ? <HBar items={perProject} /> : <EmptyState title="Belum ada data proyek" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Monthly Trend" description="Tren kehadiran bulanan" />
          <CardBody><AreaChart data={monthly} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Working Hours Analysis" description="Rata-rata jam efektif per proyek" />
          <CardBody>{hoursAnalysis.length ? <BarChart data={hoursAnalysis} tone="#38BDF8" suffix=" j" /> : <EmptyState title="Belum ada data jam kerja" />}</CardBody>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Status Composition" description="Distribusi status hari terpilih" />
          <CardBody>{statusDonut.length ? <DonutChart data={statusDonut} /> : <EmptyState title="Belum ada transaksi" description="Status akan muncul setelah ada absensi." />}</CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Live Attendance Monitoring"
            description="Pembaruan otomatis setiap 30 detik (polling)."
            action={<div className="flex items-center gap-2"><span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#15803D]"><span className="h-1.5 w-1.5 rounded-full bg-[#16A36A]"></span>Live</span><Button size="sm" variant="outline" onClick={() => void refreshLive()}>Sinkron</Button></div>}
          />
          <CardBody className="p-0">
            {live.length === 0 ? (
              <div className="p-5"><EmptyState title="Belum ada absensi hari ini" description="Data akan muncul setelah karyawan melakukan check-in." /></div>
            ) : (
              <TableWrap className="border-0 rounded-none">
                <thead>
                  <tr>
                    <Th>Karyawan</Th><Th>Proyek</Th><Th>Lokasi</Th><Th>Check-in</Th><Th>Check-out</Th><Th>Face</Th><Th>GPS</Th><Th>Durasi</Th><Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {live.slice(0, 60).map((r) => (
                    <tr key={r.attendance_id} className="hover:bg-[#FAFBFC]">
                      <Td><div className="min-w-0"><p className="truncate font-medium text-[#172033]">{r.employee_name}</p><p className="text-[11px] text-[#64748B]">{r.department}</p></div></Td>
                      <Td className="text-xs">{r.project_name}</Td>
                      <Td className="text-xs">{r.location_name}</Td>
                      <Td className="whitespace-nowrap tabular-nums text-xs">{r.check_in ? jakartaTime(new Date(r.check_in), false) : "—"}</Td>
                      <Td className="whitespace-nowrap tabular-nums text-xs">{r.check_out ? jakartaTime(new Date(r.check_out), false) : "—"}</Td>
                      <Td><Badge tone={r.face_verified ? "green" : "red"}>{r.face_verified ? `OK ${(r.face_match_score ?? 0).toFixed(2)}` : "FAIL"}</Badge></Td>
                      <Td><div className="flex items-center gap-1.5"><Badge tone={r.geofence_verified ? "green" : "red"}>{r.geofence_verified ? "IN" : "OUT"}</Badge><span className="text-[11px] text-[#64748B] tabular-nums">{r.distance_m ?? "-"}m</span></div></Td>
                      <Td className="tabular-nums text-xs whitespace-nowrap">{Math.floor(r.working_minutes / 60)}j {r.working_minutes % 60}m</Td>
                      <Td><Badge tone={statusTone(r.status as AttendanceStatus)}>{r.status}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader title="Akses cepat" description="Navigasi ke modul manajemen utama." />
        <CardBody>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "Kelola Karyawan", desc: "Data, penugasan, dan status", to: "mgmt-people", icon: I.users },
              { label: "Proyek & Lokasi", desc: "Geofence dan lokasi kerja", to: "mgmt-projects", icon: I.building },
              { label: "Absensi & Approval", desc: "Log, koreksi, dan persetujuan", to: "mgmt-log", icon: I.clipboard },
              { label: "Laporan", desc: "Rekap dan ekspor data", to: "mgmt-reports", icon: I.chart },
            ].map((q) => { const Icon = q.icon; return (
              <button key={q.to} onClick={() => onNavigate(q.to)} className="flex items-start gap-3 rounded-xl border border-[#E5EAF1] bg-[#FAFBFC] p-4 text-left transition-all hover:border-[#BFDBFE] hover:bg-white hover:shadow-sm">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EEF4FB] text-[#142B4A]"><Icon width={18} height={18}/></span>
                <div><p className="text-sm font-semibold text-[#172033]">{q.label}</p><p className="mt-0.5 text-xs text-[#64748B]">{q.desc}</p></div>
              </button>
            ); })}
          </div>
        </CardBody>
      </Card>

      <p className="text-[11px] text-[#94A3B8]">Departemen: {departments.map((d) => d.code).join(", ") || "—"} · Kebijakan aktif: {policies.length} · Perhitungan jam kerja oleh engine fleksibel (tanpa jam check-in/check-out tetap).</p>
    </div>
  );
}

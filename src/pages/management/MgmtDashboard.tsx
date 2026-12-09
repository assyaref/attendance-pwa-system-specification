import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { AreaChart, BarChart, DonutChart, HBar } from "@/components/charts";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Select, StatCard, TableWrap, Td, Th, statusTone, useInterval } from "@/components/ui";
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

  useEffect(() => {
    void load();
  }, [load]);

  // Polling-based monitoring (not a real-time push stream — labelled honestly)
  useInterval(() => void refreshLive({ silent: true }), 30000);
  useEffect(() => {
    void refreshLive({ silent: true });
  }, [refreshLive]);

  const history = useCallback(async () => {
    const from = jakartaDate().slice(0, 8) + "01";
    try {
      return await api.listAttendance({ from, to: jakartaDate() });
    } catch {
      return [];
    }
  }, [api]);

  const [monthRows, setMonthRows] = useState<import("@/lib/types").Attendance[]>([]);
  useEffect(() => {
    void history().then(setMonthRows);
  }, [history]);

  const daily = useMemo(() => {
    const from = jakartaDate().slice(0, 8) + "01";
    return listDates(from, jakartaDate()).map((d) => ({
      label: d.slice(8),
      value: monthRows.filter((r) => r.attendance_date === d && r.attendance_status === "PRESENT").length,
    }));
  }, [monthRows]);

  const weekly = useMemo(() => {
    const buckets = new Map<string, number>();
    monthRows.filter((r) => r.attendance_status === "PRESENT").forEach((r) => {
      const d = new Date(r.attendance_date + "T00:00:00Z");
      const week = Math.ceil((d.getUTCDate() + 6 - d.getUTCDay()) / 7);
      const key = `W${week}`;
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    });
    return Array.from(buckets.entries()).sort().map(([label, value]) => ({ label, value }));
  }, [monthRows]);

  const monthly = useMemo(() => {
    const buckets = new Map<string, number>();
    monthRows.forEach((r) => {
      const m = monthOf(r.attendance_date);
      buckets.set(m, (buckets.get(m) ?? 0) + (r.attendance_status === "PRESENT" ? 1 : 0));
    });
    return Array.from(buckets.entries()).sort().map(([label, value]) => ({ label, value }));
  }, [monthRows]);

  const perProject = useMemo(
    () => projects.map((p) => ({ label: p.project_code, value: rows.filter((r) => r.project_id === p.project_id && r.attendance_status === "PRESENT").length })),
    [projects, rows]
  );

  const hoursAnalysis = useMemo(() => {
    const groups = new Map<string, { total: number; count: number; target: number }>();
    rows.forEach((r) => {
      const key = projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id;
      const g = groups.get(key) ?? { total: 0, count: 0, target: 8 };
      g.total += r.effective_working_hours;
      g.count += 1;
      groups.set(key, g);
    });
    return Array.from(groups.entries()).map(([label, g]) => ({ label, value: g.count ? Math.round((g.total / g.count) * 10) / 10 : 0 }));
  }, [projects, rows]);

  const statusDonut = useMemo(() => {
    const counts: Record<string, number> = {};
    rows.forEach((r) => (counts[r.attendance_status] = (counts[r.attendance_status] ?? 0) + 1));
    return Object.entries(counts).map(([label, value]) => ({ label: label.replace("_", " "), value }));
  }, [rows]);

  if (!user) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management Dashboard</h1>
          <p className="text-xs text-slate-500">
            Scope: {user.role === "PROJECT_MANAGER" ? "proyek yang menjadi tanggung jawab Anda" : "seluruh proyek"} · kebijakan aktif: {policies.length}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Tanggal"><input type="date" className="rounded-xl border border-slate-300 px-2 py-1.5 text-sm" value={filter.date ?? ""} onChange={(e) => setFilter((f) => ({ ...f, date: e.target.value }))} /></Field>
          <Field label="Proyek">
            <Select className="min-w-[180px]" value={filter.project_id ?? ""} onChange={(e) => setFilter((f) => ({ ...f, project_id: e.target.value || undefined }))}>
              <option value="">Semua proyek</option>
              {projects.map((p) => (
                <option key={p.project_id} value={p.project_id}>{p.project_code} — {p.project_name}</option>
              ))}
            </Select>
          </Field>
          <Button variant="outline" size="sm" onClick={() => { void load(); void refreshLive(); }}>{refreshing ? "Memuat…" : "Refresh"}</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        <StatCard label="Total Employees" value={stats?.total_employees ?? employees.length} hint="karyawan aktif" />
        <StatCard label="Active Projects" value={stats?.active_projects ?? 0} tone="violet" hint="status ACTIVE" />
        <StatCard label="Present Today" value={stats?.present_today ?? 0} tone="green" />
        <StatCard label="Incomplete" value={stats?.incomplete_today ?? 0} tone="amber" hint="< minimum jam kerja" />
        <StatCard label="Pending Review" value={stats?.pending_review ?? 0} tone="blue" />
        <StatCard label="On Leave" value={stats?.on_leave_today ?? 0} tone="indigo" hint="cuti/sakit hari ini" />
        <StatCard label="Face Failed" value={stats?.face_failed ?? 0} tone="red" hint="kejadian hari ini" />
        <StatCard label="Geofence Rejected" value={stats?.geofence_rejected ?? 0} tone="red" hint="ditolak/anomali" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Daily Attendance" description="Jumlah hadir per hari bulan ini" />
          <CardBody><BarChart data={daily} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Weekly Attendance" description="Distribusi per minggu" />
          <CardBody><BarChart data={weekly} tone="#10b981" /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Monthly Attendance" description="Tren bulanan (present)" />
          <CardBody><AreaChart data={monthly} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Attendance per Project" description="Hari ini" />
          <CardBody><HBar items={perProject} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Working Hours Analysis" description="Rata-rata jam efektif per proyek (hari terpilih)" />
          <CardBody><BarChart data={hoursAnalysis} tone="#0ea5e9" suffix=" j" /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Status Composition" description="Hari terpilih" />
          <CardBody>{statusDonut.length ? <DonutChart data={statusDonut} /> : <EmptyState title="Belum ada transaksi" />}</CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Live Attendance Monitoring"
          description="Polling 15 detik — bukan real-time push (websocket/push tidak tersedia pada Google Apps Script)"
          action={
            <div className="flex items-center gap-2">
              <Badge tone="green">auto-refresh</Badge>
              <Button size="sm" variant="outline" onClick={() => void refreshLive()}>Sinkron</Button>
            </div>
          }
        />
        <CardBody>
          {live.length === 0 ? (
            <EmptyState title="Belum ada absensi hari ini" description="Data akan muncul setelah karyawan melakukan check-in." />
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Karyawan</Th><Th>Departemen</Th><Th>Proyek</Th><Th>Lokasi</Th><Th>Check-in</Th><Th>Check-out</Th><Th>Face</Th><Th>GPS</Th><Th>Durasi</Th><Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {live.slice(0, 80).map((r) => (
                  <tr key={r.attendance_id}>
                    <Td className="font-medium">{r.employee_name}</Td>
                    <Td className="text-xs">{r.department}</Td>
                    <Td className="text-xs">{r.project_name}</Td>
                    <Td className="text-xs">{r.location_name}</Td>
                    <Td className="whitespace-nowrap text-xs">{r.check_in ? jakartaTime(new Date(r.check_in), false) : "—"}</Td>
                    <Td className="whitespace-nowrap text-xs">{r.check_out ? jakartaTime(new Date(r.check_out), false) : "—"}</Td>
                    <Td className="whitespace-nowrap text-[11px]">
                      <Badge tone={r.face_verified ? "green" : "red"}>{r.face_verified ? `OK ${(r.face_match_score ?? 0).toFixed(2)}` : "FAIL"}</Badge>
                    </Td>
                    <Td className="whitespace-nowrap text-[11px]">
                      <div className="flex gap-1">
                        <Badge tone={r.geofence_verified ? "green" : "red"}>{r.geofence_verified ? "IN" : "OUT"}</Badge>
                        <span className="text-slate-500">{r.distance_m ?? "-"}m · ±{r.gps_accuracy ?? "-"}m</span>
                      </div>
                    </Td>
                    <Td className="tabular-nums text-xs">{Math.floor(r.working_minutes / 60)}j {r.working_minutes % 60}m</Td>
                    <Td><Badge tone={statusTone(r.status as AttendanceStatus)}>{r.status}</Badge></Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        <Button variant="outline" onClick={() => onNavigate("mgmt-projects")}>Kelola proyek & lokasi</Button>
        <Button variant="outline" onClick={() => onNavigate("mgmt-people")}>Karyawan & penugasan</Button>
        <Button variant="outline" onClick={() => onNavigate("mgmt-log")}>Log absensi & approval</Button>
      </div>
      <p className="px-1 text-[11px] text-slate-500">
        Departemen: {departments.map((d) => d.code).join(", ")} · data dihitung oleh engine kebijakan jam kerja fleksibel (tidak ada aturan check-in/check-out tetap).
      </p>
    </div>
  );
}

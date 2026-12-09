import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, TableWrap, Td, Tabs, Textarea, Th, statusTone } from "@/components/ui";
import { exportCSV, exportExcel, exportPDF } from "@/lib/export";
import { jakartaDate, jakartaDateTime } from "@/lib/policy";
import type { Attendance, AttendanceCorrection, LeaveRequest, ManualAttendanceRequest, RequestStatus } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

export function AttendanceOps() {
  const api = getApi().adapter;
  const { employees, departments, projects, locations, refreshAttendance, pushToast } = useApp();
  const { can } = useAuth();
  const [tab, setTab] = useState("log");
  const [rows, setRows] = useState<Attendance[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [manuals, setManuals] = useState<ManualAttendanceRequest[]>([]);
  const [filter, setFilter] = useState({
    from: jakartaDate().slice(0, 8) + "01",
    to: jakartaDate(),
    project_id: "",
    location_id: "",
    department_id: "",
    employee_id: "",
    status: "",
  });
  const [edit, setEdit] = useState<{ rec: Attendance; inTime: string; outTime: string; reason: string } | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, l, c, m] = await Promise.all([
        api.listAttendance({
          from: filter.from,
          to: filter.to,
          project_id: filter.project_id || undefined,
          location_id: filter.location_id || undefined,
          department_id: filter.department_id || undefined,
          employee_id: filter.employee_id || undefined,
          status: (filter.status || undefined) as never,
        }),
        api.listLeaveRequests({}),
        api.listCorrections({}),
        api.listManualRequests(),
      ]);
      setRows(a);
      setLeaves(l);
      setCorrections(c);
      setManuals(m);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal memuat data", detail: (e as Error).message });
    }
  }, [api, filter, pushToast]);

  useEffect(() => {
    void load();
    void refreshAttendance();
  }, [load, refreshAttendance]);

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        const emp = employees.find((e) => e.employee_id === r.employee_id);
        if (filter.department_id && emp?.department_id !== filter.department_id) return false;
        if (filter.employee_id && r.employee_id !== filter.employee_id) return false;
        if (filter.status && r.attendance_status !== filter.status) return false;
        return true;
      }),
    [employees, filter, rows]
  );

  const applyCorrection = useCallback(async () => {
    if (!edit) return;
    setBusy(true);
    try {
      const created = await api.saveCorrection({
        correction_id: "",
        employee_id: edit.rec.employee_id,
        attendance_id: edit.rec.attendance_id,
        project_id: edit.rec.project_id,
        attendance_date: edit.rec.attendance_date,
        requested_check_in: edit.inTime || null,
        requested_check_out: edit.outTime || null,
        reason: edit.reason,
        evidence_ref: null,
        status: "PENDING",
        decided_by: null,
        decided_at: null,
        decision_note: "",
        applied: false,
        created_at: "",
        updated_at: "",
      });
      await api.decideCorrection(created.correction_id, "APPROVED", edit.reason || "Koreksi disetujui oleh management");
      pushToast({ kind: "success", title: "Koreksi diterapkan", detail: `${edit.rec.attendance_date} → ${edit.inTime} / ${edit.outTime}` });
      setEdit(null);
      void load();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menerapkan koreksi", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, edit, load, pushToast]);

  const decide = useCallback(
    async (kind: "leave" | "correction" | "manual", id: string, status: RequestStatus) => {
      try {
        if (kind === "leave") await api.decideLeaveRequest(id, status, note[id] ?? "");
        if (kind === "correction") await api.decideCorrection(id, status, note[id] ?? "");
        if (kind === "manual") await api.decideManualRequest(id, status, note[id] ?? "");
        pushToast({ kind: "success", title: `Keputusan tersimpan: ${status}`, detail: "Perubahan tercatat pada audit log." });
        void load();
      } catch (e) {
        pushToast({ kind: "error", title: "Keputusan gagal", detail: (e as Error).message });
      }
    },
    [api, load, note, pushToast]
  );

  const exportColumns = ["Tanggal", "Karyawan", "Departemen", "Proyek", "Lokasi", "Check-in", "Check-out", "Status", "Efektif (j)", "Lembur (j)", "Face", "GPS (m)", "Jarak (m)", "Alasan"];
  const exportRows = (data: Attendance[]) =>
    data.map((r) => [
      r.attendance_date,
      employees.find((e) => e.employee_id === r.employee_id)?.full_name ?? r.employee_id,
      departments.find((d) => d.department_id === employees.find((e) => e.employee_id === r.employee_id)?.department_id)?.name ?? "-",
      projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id,
      locations.find((l) => l.location_id === r.location_id)?.name ?? r.location_id,
      r.check_in ? jakartaDateTime(new Date(r.check_in)).slice(11) : "-",
      r.check_out ? jakartaDateTime(new Date(r.check_out)).slice(11) : "-",
      r.attendance_status,
      r.effective_working_hours.toFixed(2),
      r.overtime_hours.toFixed(2),
      r.face_verified ? `OK ${(r.face_match_score ?? 0).toFixed(2)}` : "FAIL",
      r.gps_accuracy ?? "-",
      r.distance_from_project ?? "-",
      r.failure_reason,
    ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management › Absensi & Approval</h1>
          <p className="text-xs text-slate-500">{filtered.length} transaksi pada rentang terpilih</p>
        </div>
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "log", label: "Log Absensi" },
            { id: "approvals", label: "Persetujuan", badge: leaves.filter((l) => l.status === "PENDING").length + corrections.filter((c) => c.status === "PENDING").length + manuals.filter((m) => m.status === "PENDING").length },
          ]}
        />
      </div>

      <Card>
        <CardBody className="flex flex-wrap items-end gap-2">
          <Field label="Dari"><Input type="date" value={filter.from} onChange={(e) => setFilter((f) => ({ ...f, from: e.target.value }))} /></Field>
          <Field label="Sampai"><Input type="date" value={filter.to} onChange={(e) => setFilter((f) => ({ ...f, to: e.target.value }))} /></Field>
          <Field label="Proyek">
            <Select value={filter.project_id} onChange={(e) => setFilter((f) => ({ ...f, project_id: e.target.value, location_id: "" }))}>
              <option value="">Semua</option>
              {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.project_code}</option>)}
            </Select>
          </Field>
          <Field label="Lokasi">
            <Select value={filter.location_id} onChange={(e) => setFilter((f) => ({ ...f, location_id: e.target.value }))}>
              <option value="">Semua</option>
              {locations.filter((l) => !filter.project_id || l.project_id === filter.project_id).map((l) => <option key={l.location_id} value={l.location_id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Departemen">
            <Select value={filter.department_id} onChange={(e) => setFilter((f) => ({ ...f, department_id: e.target.value }))}>
              <option value="">Semua</option>
              {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Karyawan">
            <Select value={filter.employee_id} onChange={(e) => setFilter((f) => ({ ...f, employee_id: e.target.value }))}>
              <option value="">Semua</option>
              {employees.map((e) => <option key={e.employee_id} value={e.employee_id}>{e.full_name}</option>)}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}>
              <option value="">Semua</option>
              {["PRESENT", "INCOMPLETE", "PENDING_REVIEW", "LEAVE", "SICK", "ABSENT"].map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <div className="ml-auto flex gap-1">
            <Button size="sm" variant="outline" onClick={() => exportCSV("attendance-log", exportColumns, exportRows(filtered))}>CSV</Button>
            <Button size="sm" variant="outline" onClick={() => exportExcel("attendance-log", "Attendance", exportColumns, exportRows(filtered))}>Excel</Button>
            <Button size="sm" variant="outline" onClick={() => exportPDF("Attendance Log", `${filter.from} → ${filter.to}`, exportColumns, exportRows(filtered))}>PDF</Button>
          </div>
        </CardBody>
      </Card>

      {tab === "log" && (
        <Card>
          <CardBody>
            {filtered.length === 0 ? (
              <EmptyState title="Tidak ada transaksi untuk filter ini" />
            ) : (
              <TableWrap className="min-w-full">
                <thead>
                  <tr>
                    <Th>Tanggal</Th><Th>Karyawan</Th><Th>Proyek / Lokasi</Th><Th>In / Out</Th><Th>Efektif</Th><Th>Status</Th><Th>Verifikasi</Th><Th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, 200).map((r) => {
                    const emp = employees.find((e) => e.employee_id === r.employee_id);
                    return (
                      <tr key={r.attendance_id}>
                        <Td className="whitespace-nowrap text-xs">{r.attendance_date}<br /><span className="font-mono text-[10px] text-slate-400">{r.attendance_id.slice(-8)}</span></Td>
                        <Td className="text-xs font-medium">{emp?.full_name ?? r.employee_id}<br /><span className="text-slate-500">{emp?.employee_code}</span></Td>
                        <Td className="text-xs">{projects.find((p) => p.project_id === r.project_id)?.project_code}<br /><span className="text-slate-500">{locations.find((l) => l.location_id === r.location_id)?.name}</span></Td>
                        <Td className="whitespace-nowrap text-xs">
                          {r.check_in ? jakartaDateTime(new Date(r.check_in)).slice(11, 16) : "—"} / {r.check_out ? jakartaDateTime(new Date(r.check_out)).slice(11, 16) : "—"}
                        </Td>
                        <Td className="tabular-nums text-xs">{r.effective_working_hours.toFixed(2)} j<br /><span className="text-slate-500">+{r.overtime_hours.toFixed(2)} OT</span></Td>
                        <Td><Badge tone={statusTone(r.attendance_status)}>{r.attendance_status}</Badge></Td>
                        <Td className="text-[11px]">
                          <div className="flex flex-wrap gap-1">
                            <Badge tone={r.face_verified ? "green" : r.verification_status === "REVIEW" ? "amber" : "red"}>face {(r.face_match_score ?? 0).toFixed(2)}</Badge>
                            <Badge tone={r.geofence_verified ? "green" : "red"}>geo {r.distance_from_project ?? "-"}m</Badge>
                            <Badge tone={r.liveness_verified ? "green" : "amber"}>live</Badge>
                            <Badge tone="slate">{r.source}</Badge>
                          </div>
                          {r.failure_reason && <p className="mt-1 max-w-[220px] text-[10px] text-slate-500">{r.failure_reason}</p>}
                        </Td>
                        <Td>
                          {can("attendance.correct") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setEdit({
                                  rec: r,
                                  inTime: r.check_in ? jakartaDateTime(new Date(r.check_in)).slice(11, 19) : "08:00:00",
                                  outTime: r.check_out ? jakartaDateTime(new Date(r.check_out)).slice(11, 19) : "",
                                  reason: "Koreksi oleh management",
                                })
                              }
                            >
                              Koreksi
                            </Button>
                          )}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableWrap>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "approvals" && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Pengajuan izin / cuti" description={`${leaves.filter((l) => l.status === "PENDING").length} menunggu keputusan`} />
            <CardBody>
              {leaves.length === 0 ? <EmptyState title="Tidak ada pengajuan izin" /> : (
                <TableWrap>
                  <thead><tr><Th>Karyawan</Th><Th>Jenis</Th><Th>Periode</Th><Th>Alasan</Th><Th>Status</Th><Th>Keputusan</Th></tr></thead>
                  <tbody>
                    {leaves.slice(0, 60).map((l) => (
                      <tr key={l.request_id}>
                        <Td className="text-xs font-medium">{employees.find((e) => e.employee_id === l.employee_id)?.full_name ?? l.employee_id}</Td>
                        <Td className="text-xs">{l.type}</Td>
                        <Td className="whitespace-nowrap text-xs">{l.start_date} → {l.end_date} ({l.days}h)</Td>
                        <Td className="max-w-[200px] text-[11px] text-slate-600">{l.reason}</Td>
                        <Td><Badge tone={statusTone(l.status)}>{l.status}</Badge></Td>
                        <Td>
                          {l.status === "PENDING" && can("leave.decide") ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <Input className="w-32" placeholder="catatan" value={note[l.request_id] ?? ""} onChange={(e) => setNote((n) => ({ ...n, [l.request_id]: e.target.value }))} />
                              <Button size="sm" variant="success" onClick={() => void decide("leave", l.request_id, "APPROVED")}>Setujui</Button>
                              <Button size="sm" variant="destructive" onClick={() => void decide("leave", l.request_id, "REJECTED")}>Tolak</Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">{l.decision_note || "-"}</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Koreksi absensi" description={`${corrections.filter((c) => c.status === "PENDING").length} menunggu keputusan`} />
            <CardBody>
              {corrections.length === 0 ? <EmptyState title="Tidak ada pengajuan koreksi" /> : (
                <TableWrap>
                  <thead><tr><Th>Karyawan</Th><Th>Tanggal</Th><Th>Diminta</Th><Th>Alasan</Th><Th>Status</Th><Th>Keputusan</Th></tr></thead>
                  <tbody>
                    {corrections.slice(0, 60).map((c) => (
                      <tr key={c.correction_id}>
                        <Td className="text-xs font-medium">{employees.find((e) => e.employee_id === c.employee_id)?.full_name ?? c.employee_id}</Td>
                        <Td className="whitespace-nowrap text-xs">{c.attendance_date}</Td>
                        <Td className="whitespace-nowrap text-xs">{c.requested_check_in ?? "-"} → {c.requested_check_out ?? "-"}</Td>
                        <Td className="max-w-[220px] text-[11px] text-slate-600">{c.reason}</Td>
                        <Td><Badge tone={statusTone(c.status)}>{c.status}</Badge></Td>
                        <Td>
                          {c.status === "PENDING" && can("correction.decide") ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <Input className="w-32" placeholder="catatan" value={note[c.correction_id] ?? ""} onChange={(e) => setNote((n) => ({ ...n, [c.correction_id]: e.target.value }))} />
                              <Button size="sm" variant="success" onClick={() => void decide("correction", c.correction_id, "APPROVED")}>Setujui</Button>
                              <Button size="sm" variant="destructive" onClick={() => void decide("correction", c.correction_id, "REJECTED")}>Tolak</Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">{c.decision_note || "-"} {c.applied ? "(diterapkan)" : ""}</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Absensi manual (fallback geofence/face)" description={`${manuals.filter((m) => m.status === "PENDING").length} menunggu keputusan`} />
            <CardBody>
              {manuals.length === 0 ? <EmptyState title="Tidak ada pengajuan absensi manual" /> : (
                <TableWrap>
                  <thead><tr><Th>Karyawan</Th><Th>Jenis</Th><Th>Proyek / Lokasi</Th><Th>Jarak</Th><Th>Alasan</Th><Th>Status</Th><Th>Keputusan</Th></tr></thead>
                  <tbody>
                    {manuals.slice(0, 60).map((m) => (
                      <tr key={m.request_id}>
                        <Td className="text-xs font-medium">{employees.find((e) => e.employee_id === m.employee_id)?.full_name ?? m.employee_id}</Td>
                        <Td className="text-xs">{m.requested_type}</Td>
                        <Td className="text-xs">{projects.find((p) => p.project_id === m.project_id)?.project_code}<br /><span className="text-slate-500">{locations.find((l) => l.location_id === m.location_id)?.name}</span></Td>
                        <Td className="text-xs">{m.distance_m ?? "-"} m</Td>
                        <Td className="max-w-[220px] text-[11px] text-slate-600">{m.reason}</Td>
                        <Td><Badge tone={statusTone(m.status)}>{m.status}</Badge></Td>
                        <Td>
                          {m.status === "PENDING" && can("manual.decide") ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <Input className="w-32" placeholder="catatan" value={note[m.request_id] ?? ""} onChange={(e) => setNote((n) => ({ ...n, [m.request_id]: e.target.value }))} />
                              <Button size="sm" variant="success" onClick={() => void decide("manual", m.request_id, "APPROVED")}>Setujui</Button>
                              <Button size="sm" variant="destructive" onClick={() => void decide("manual", m.request_id, "REJECTED")}>Tolak</Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">{m.decision_note || "-"}</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title="Koreksi absensi (audit logged)"
        description="Koreksi disimpan sebagai ATTENDANCE_CORRECTIONS lalu diterapkan dengan status REVIEW"
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>Batal</Button>
            <Button onClick={applyCorrection} disabled={busy}>{busy ? "Menyimpan…" : "Terapkan koreksi"}</Button>
          </>
        }
      >
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Karyawan"><Input readOnly value={employees.find((e) => e.employee_id === edit.rec.employee_id)?.full_name ?? ""} /></Field>
            <Field label="Tanggal"><Input readOnly value={edit.rec.attendance_date} /></Field>
            <Field label="Check-in (HH:MM:SS)"><Input value={edit.inTime} onChange={(e) => setEdit({ ...edit, inTime: e.target.value })} /></Field>
            <Field label="Check-out (HH:MM:SS)"><Input value={edit.outTime} onChange={(e) => setEdit({ ...edit, outTime: e.target.value })} /></Field>
            <Field label="Alasan / catatan audit" className="sm:col-span-2"><Textarea value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

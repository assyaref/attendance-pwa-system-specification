import { useCallback, useMemo, useState } from "react";
import { getApi } from "@/api";
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, Switch, TableWrap, Td, Tabs, Th, statusTone } from "@/components/ui";
import { jakartaDate, nowISO } from "@/lib/policy";
import type { AssignmentStatus, Employee, EmployeeAssignment } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

const emptyEmployee = (): Employee => ({
  employee_id: "",
  employee_code: "",
  full_name: "",
  email: "",
  phone: "",
  department_id: "",
  job_title: "",
  join_date: jakartaDate(),
  employment_status: "PERMANENT",
  active: true,
  face_enrolled: false,
  face_enrolled_at: null,
  face_template_ref: null,
  biometric_consent: false,
  biometric_consent_at: null,
  face_threshold_override: null,
  policy_override_id: null,
  profile_photo_ref: null,
  created_at: nowISO(),
  updated_at: nowISO(),
});

const emptyAssignment = (): EmployeeAssignment => ({
  assignment_id: "",
  employee_id: "",
  project_id: "",
  location_id: "",
  role_in_project: "",
  start_date: jakartaDate(),
  end_date: null,
  status: "ACTIVE",
  granted_by: "",
  created_at: nowISO(),
  updated_at: nowISO(),
});

export function PeoplePage() {
  const api = getApi().adapter;
  const { employees, departments, projects, locations, assignments, policies, refreshCore, pushToast } = useApp();
  const { can } = useAuth();
  const [tab, setTab] = useState("employees");
  const [emp, setEmp] = useState<Employee | null>(null);
  const [initPwd, setInitPwd] = useState("");
  const [asg, setAsg] = useState<EmployeeAssignment | null>(null);
  const [filter, setFilter] = useState({ projectId: "", deptId: "", q: "" });
  const [busy, setBusy] = useState(false);

  const filteredEmployees = useMemo(
    () =>
      employees.filter((e) => {
        if (filter.deptId && e.department_id !== filter.deptId) return false;
        if (filter.q && !(`${e.full_name} ${e.employee_code}`.toLowerCase().includes(filter.q.toLowerCase()))) return false;
        return true;
      }),
    [employees, filter]
  );

  const filteredAssignments = useMemo(
    () =>
      assignments.filter((a) => {
        if (filter.projectId && a.project_id !== filter.projectId) return false;
        const e = employees.find((x) => x.employee_id === a.employee_id);
        if (filter.deptId && e?.department_id !== filter.deptId) return false;
        if (filter.q && !e?.full_name.toLowerCase().includes(filter.q.toLowerCase())) return false;
        return true;
      }),
    [assignments, employees, filter]
  );

  const saveEmp = useCallback(async () => {
    if (!emp) return;
    setBusy(true);
    try {
      if (!emp.employee_code.trim() || !emp.full_name.trim()) throw new Error("Employee code dan nama wajib diisi.");
      if (!emp.department_id) throw new Error("Pilih departemen.");
      await api.saveEmployee(emp, initPwd || undefined);
      await refreshCore();
      pushToast({ kind: "success", title: "Data karyawan disimpan", detail: `${emp.employee_code} · ${emp.full_name}` });
      setEmp(null);
      setInitPwd("");
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menyimpan karyawan", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, emp, initPwd, pushToast, refreshCore]);

  const saveAsg = useCallback(async () => {
    if (!asg) return;
    setBusy(true);
    try {
      if (!asg.employee_id || !asg.project_id || !asg.location_id) throw new Error("Karyawan, proyek, dan lokasi wajib dipilih.");
      await api.saveAssignment(asg);
      await refreshCore();
      pushToast({ kind: "success", title: "Penugasan disimpan", detail: `${asg.employee_id} → ${asg.project_id}/${asg.location_id}` });
      setAsg(null);
    } catch (e) {
      pushToast({ kind: "error", title: "Penugasan ditolak", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, asg, pushToast, refreshCore]);

  const revokeFace = useCallback(
    async (employeeId: string) => {
      try {
        await api.revokeFace(employeeId);
        await refreshCore();
        pushToast({ kind: "warn", title: "Template biometrik dicabut", detail: "Karyawan harus melakukan enrolment ulang." });
      } catch (e) {
        pushToast({ kind: "error", title: "Gagal mencabut template", detail: (e as Error).message });
      }
    },
    [api, pushToast, refreshCore]
  );

  const endAsg = useCallback(
    async (id: string) => {
      try {
        await api.endAssignment(id, jakartaDate());
        await refreshCore();
        pushToast({ kind: "success", title: "Penugasan diakhiri", detail: `Berakhir ${jakartaDate()}` });
      } catch (e) {
        pushToast({ kind: "error", title: "Gagal mengakhiri penugasan", detail: (e as Error).message });
      }
    },
    [api, pushToast, refreshCore]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management › Karyawan & Penugasan</h1>
          <p className="text-xs text-slate-500">{employees.length} karyawan · {assignments.length} penugasan · {projects.length} proyek</p>
        </div>
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "employees", label: "Karyawan" },
            { id: "assignments", label: "Employee Assignment" },
          ]}
        />
      </div>

      <Card>
        <CardBody className="flex flex-wrap items-end gap-2">
          <Field label="Cari"><Input placeholder="nama / kode" value={filter.q} onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))} /></Field>
          <Field label="Departemen">
            <Select value={filter.deptId} onChange={(e) => setFilter((f) => ({ ...f, deptId: e.target.value }))}>
              <option value="">Semua</option>
              {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}
            </Select>
          </Field>
          {tab === "assignments" && (
            <Field label="Proyek">
              <Select value={filter.projectId} onChange={(e) => setFilter((f) => ({ ...f, projectId: e.target.value }))}>
                <option value="">Semua</option>
                {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.project_code}</option>)}
              </Select>
            </Field>
          )}
          <div className="ml-auto flex gap-2">
            {tab === "employees" && can("employee.write") && <Button onClick={() => setEmp(emptyEmployee())}>+ Karyawan</Button>}
            {tab === "assignments" && can("assignment.write") && <Button onClick={() => setAsg(emptyAssignment())}>+ Penugasan</Button>}
          </div>
        </CardBody>
      </Card>

      {tab === "employees" && (
        <Card>
          <CardHeader title="Data karyawan" description="Sheet EMPLOYEES & USERS (password PBKDF2, template wajah hanya referensi)" />
          <CardBody>
            {filteredEmployees.length === 0 ? (
              <EmptyState title="Tidak ada karyawan yang cocok" />
            ) : (
              <TableWrap>
                <thead>
                  <tr><Th>Kode</Th><Th>Nama</Th><Th>Departemen</Th><Th>Jabatan</Th><Th>Status</Th><Th>Face</Th><Th>Kebijakan</Th><Th /></tr>
                </thead>
                <tbody>
                  {filteredEmployees.map((e) => (
                    <tr key={e.employee_id}>
                      <Td className="font-mono text-xs">{e.employee_code}</Td>
                      <Td className="font-medium">{e.full_name}<br /><span className="text-[11px] font-normal text-slate-500">{e.email}</span></Td>
                      <Td className="text-xs">{departments.find((d) => d.department_id === e.department_id)?.name ?? "-"}</Td>
                      <Td className="text-xs">{e.job_title}</Td>
                      <Td>
                        <Badge tone={e.active ? statusTone("ACTIVE") : "red"}>{e.active ? e.employment_status : "INACTIVE"}</Badge>
                      </Td>
                      <Td>
                        <Badge tone={e.face_enrolled ? "green" : "slate"}>{e.face_enrolled ? "TERDAFTAR" : "BELUM"}</Badge>
                        {e.face_enrolled && <span className="ml-1 text-[10px] text-slate-400">{jakartaDate(new Date(e.face_enrolled_at ?? 0))}</span>}
                      </Td>
                      <Td className="text-[11px]">{policies.find((p) => p.policy_id === e.policy_override_id)?.name ?? "global/proyek"}</Td>
                      <Td>
                        {can("employee.write") && (
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => setEmp(e)}>Edit</Button>
                            {e.face_enrolled && <Button size="sm" variant="ghost" onClick={() => void revokeFace(e.employee_id)}>Revoke face</Button>}
                          </div>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "assignments" && (
        <Card>
          <CardHeader title="Employee Assignment" description="Satu karyawan dapat memiliki beberapa penugasan aktif bila proyek mengizinkan" />
          <CardBody>
            {filteredAssignments.length === 0 ? (
              <EmptyState title="Belum ada penugasan" />
            ) : (
              <TableWrap>
                <thead>
                  <tr><Th>Karyawan</Th><Th>Proyek</Th><Th>Lokasi kerja</Th><Th>Peran</Th><Th>Mulai</Th><Th>Selesai</Th><Th>Status</Th><Th /></tr>
                </thead>
                <tbody>
                  {filteredAssignments.map((a) => {
                    const e = employees.find((x) => x.employee_id === a.employee_id);
                    const p = projects.find((x) => x.project_id === a.project_id);
                    const l = locations.find((x) => x.location_id === a.location_id);
                    return (
                      <tr key={a.assignment_id}>
                        <Td className="text-xs font-medium">{e?.full_name ?? a.employee_id}<br /><span className="text-slate-500">{e?.employee_code}</span></Td>
                        <Td className="text-xs">{p?.project_code ?? a.project_id}<br /><span className="text-slate-500">{p?.project_name}</span></Td>
                        <Td className="text-xs">{l?.name ?? a.location_id}</Td>
                        <Td className="text-xs">{a.role_in_project}</Td>
                        <Td className="whitespace-nowrap text-xs">{a.start_date}</Td>
                        <Td className="whitespace-nowrap text-xs">{a.end_date ?? "—"}</Td>
                        <Td><Badge tone={statusTone(a.status)}>{a.status}</Badge></Td>
                        <Td>
                          {can("assignment.write") && a.status === "ACTIVE" && (
                            <div className="flex gap-1">
                              <Button size="sm" variant="outline" onClick={() => setAsg(a)}>Edit</Button>
                              <Button size="sm" variant="ghost" onClick={() => void endAsg(a.assignment_id)}>Akhiri</Button>
                            </div>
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

      <Dialog
        open={!!emp}
        onClose={() => setEmp(null)}
        title={emp?.employee_id ? "Edit karyawan" : "Karyawan baru"}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEmp(null)}>Batal</Button>
            <Button onClick={saveEmp} disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</Button>
          </>
        }
      >
        {emp && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Employee Code"><Input value={emp.employee_code} onChange={(e) => setEmp({ ...emp, employee_code: e.target.value.toUpperCase() })} /></Field>
            <Field label="Nama lengkap"><Input value={emp.full_name} onChange={(e) => setEmp({ ...emp, full_name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={emp.email} onChange={(e) => setEmp({ ...emp, email: e.target.value })} /></Field>
            <Field label="Telepon"><Input value={emp.phone} onChange={(e) => setEmp({ ...emp, phone: e.target.value })} /></Field>
            <Field label="Departemen">
              <Select value={emp.department_id} onChange={(e) => setEmp({ ...emp, department_id: e.target.value })}>
                <option value="">Pilih…</option>
                {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Jabatan"><Input value={emp.job_title} onChange={(e) => setEmp({ ...emp, job_title: e.target.value })} /></Field>
            <Field label="Tanggal bergabung"><Input type="date" value={emp.join_date} onChange={(e) => setEmp({ ...emp, join_date: e.target.value })} /></Field>
            <Field label="Status kepegawaian">
              <Select value={emp.employment_status} onChange={(e) => setEmp({ ...emp, employment_status: e.target.value as Employee["employment_status"] })}>
                <option value="PERMANENT">PERMANENT</option>
                <option value="CONTRACT">CONTRACT</option>
                <option value="PROBATION">PROBATION</option>
                <option value="DAILY">DAILY</option>
              </Select>
            </Field>
            <Field label="Face threshold override" hint="kosong = pakai global">
              <Input type="number" step="0.01" min="0.5" max="0.95" value={emp.face_threshold_override ?? ""} onChange={(e) => setEmp({ ...emp, face_threshold_override: e.target.value === "" ? null : Number(e.target.value) })} />
            </Field>
            <Field label="Kebijakan individual">
              <Select value={emp.policy_override_id ?? ""} onChange={(e) => setEmp({ ...emp, policy_override_id: e.target.value || null })}>
                <option value="">Tidak ada</option>
                {policies.map((p) => <option key={p.policy_id} value={p.policy_id}>{p.name}</option>)}
              </Select>
            </Field>
            {!emp.employee_id && (
              <Field label="Password awal" hint="kosong = Pro@2026, wajib diganti user"><Input value={initPwd} onChange={(e) => setInitPwd(e.target.value)} /></Field>
            )}
            <div className="sm:col-span-2"><Switch checked={emp.active} onChange={(v) => setEmp({ ...emp, active: v })} label="Karyawan aktif" /></div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!asg}
        onClose={() => setAsg(null)}
        title={asg?.assignment_id ? "Edit penugasan" : "Penugasan baru"}
        footer={
          <>
            <Button variant="outline" onClick={() => setAsg(null)}>Batal</Button>
            <Button onClick={saveAsg} disabled={busy}>{busy ? "Menyimpan…" : "Simpan penugasan"}</Button>
          </>
        }
      >
        {asg && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Karyawan">
              <Select value={asg.employee_id} onChange={(e) => setAsg({ ...asg, employee_id: e.target.value })}>
                <option value="">Pilih…</option>
                {employees.filter((e) => e.active).map((e) => <option key={e.employee_id} value={e.employee_id}>{e.full_name} ({e.employee_code})</option>)}
              </Select>
            </Field>
            <Field label="Proyek">
              <Select value={asg.project_id} onChange={(e) => setAsg({ ...asg, project_id: e.target.value, location_id: "" })}>
                <option value="">Pilih…</option>
                {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.project_code} — {p.project_name}</option>)}
              </Select>
            </Field>
            <Field label="Lokasi kerja">
              <Select value={asg.location_id} onChange={(e) => setAsg({ ...asg, location_id: e.target.value })}>
                <option value="">Pilih…</option>
                {locations.filter((l) => l.project_id === asg.project_id).map((l) => <option key={l.location_id} value={l.location_id}>{l.name} (r={l.geofence_radius_m}m)</option>)}
              </Select>
            </Field>
            <Field label="Peran di proyek"><Input value={asg.role_in_project} onChange={(e) => setAsg({ ...asg, role_in_project: e.target.value })} /></Field>
            <Field label="Tanggal mulai"><Input type="date" value={asg.start_date} onChange={(e) => setAsg({ ...asg, start_date: e.target.value })} /></Field>
            <Field label="Tanggal berakhir"><Input type="date" value={asg.end_date ?? ""} onChange={(e) => setAsg({ ...asg, end_date: e.target.value || null })} /></Field>
            <Field label="Status">
              <Select value={asg.status} onChange={(e) => setAsg({ ...asg, status: e.target.value as AssignmentStatus })}>
                <option value="ACTIVE">ACTIVE</option>
                <option value="PLANNED">PLANNED</option>
                <option value="SUSPENDED">SUSPENDED</option>
                <option value="ENDED">ENDED</option>
              </Select>
            </Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

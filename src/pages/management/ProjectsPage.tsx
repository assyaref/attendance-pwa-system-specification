import { useCallback, useMemo, useState } from "react";
import { getApi } from "@/api";
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, Switch, TableWrap, Td, Textarea, Th, statusTone } from "@/components/ui";
import { getCurrentPosition } from "@/lib/geo";
import { jakartaDate, nowISO } from "@/lib/policy";
import type { Project, ProjectLocation, ProjectStatus } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

const emptyProject = (): Project => ({
  project_id: "",
  project_code: "",
  project_name: "",
  client: "",
  manager_employee_id: "",
  address: "",
  latitude: -6.2,
  longitude: 106.8,
  geofence_radius_m: 150,
  max_gps_accuracy_m: 45,
  start_date: jakartaDate(),
  end_date: null,
  status: "ACTIVE",
  description: "",
  work_policy_id: null,
  allow_multiple_active_assignments: false,
  created_at: nowISO(),
  updated_at: nowISO(),
});

const emptyLocation = (projectId: string): ProjectLocation => ({
  location_id: "",
  project_id: projectId,
  code: "",
  name: "",
  address: "",
  latitude: -6.2,
  longitude: 106.8,
  geofence_radius_m: 150,
  max_gps_accuracy_m: 45,
  active: true,
  created_at: nowISO(),
  updated_at: nowISO(),
});

export function ProjectsPage() {
  const api = getApi().adapter;
  const { projects, locations, employees, policies, refreshCore, pushToast } = useApp();
  const { can } = useAuth();
  const [editing, setEditing] = useState<Project | null>(null);
  const [editingLoc, setEditingLoc] = useState<ProjectLocation | null>(null);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const managerName = useCallback((id: string) => employees.find((e) => e.employee_id === id)?.full_name ?? id, [employees]);

  const save = useCallback(async () => {
    if (!editing) return;
    setBusy(true);
    try {
      if (!editing.project_code.trim() || !editing.project_name.trim()) throw new Error("Project code dan nama wajib diisi.");
      if (!editing.manager_employee_id) throw new Error("Pilih Project Manager.");
      if (editing.geofence_radius_m < 20) throw new Error("Radius geofence minimum 20 meter.");
      await api.saveProject(editing);
      await refreshCore();
      pushToast({ kind: "success", title: "Proyek disimpan", detail: `${editing.project_code} · ${editing.project_name}` });
      setEditing(null);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menyimpan proyek", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, editing, pushToast, refreshCore]);

  const saveLoc = useCallback(async () => {
    if (!editingLoc) return;
    setBusy(true);
    try {
      if (!editingLoc.name.trim()) throw new Error("Nama lokasi wajib diisi.");
      await api.saveLocation(editingLoc);
      await refreshCore();
      pushToast({ kind: "success", title: "Lokasi kerja disimpan", detail: `${editingLoc.name} @ ${editingLoc.latitude.toFixed(5)},${editingLoc.longitude.toFixed(5)}` });
      setEditingLoc(null);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menyimpan lokasi", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, editingLoc, pushToast, refreshCore]);

  const remove = useCallback(async (id: string) => {
    try {
      await api.deleteProject(id);
      await refreshCore();
      pushToast({ kind: "success", title: "Proyek dihapus" });
    } catch (e) {
      pushToast({ kind: "warn", title: "Proyek tidak dihapus", detail: (e as Error).message });
    }
  }, [api, pushToast, refreshCore]);

  const removeLoc = useCallback(async (id: string) => {
    try {
      await api.deleteLocation(id);
      await refreshCore();
      pushToast({ kind: "success", title: "Lokasi dihapus" });
    } catch (e) {
      pushToast({ kind: "warn", title: "Lokasi dinonaktifkan", detail: (e as Error).message });
    }
  }, [api, pushToast, refreshCore]);

  const useMyGps = useCallback(async () => {
    try {
      const p = await getCurrentPosition({ timeout: 15000 });
      setEditingLoc((l) => (l ? { ...l, latitude: Number(p.latitude.toFixed(6)), longitude: Number(p.longitude.toFixed(6)) } : l));
      setEditing((pr) => (pr ? { ...pr, latitude: Number(p.latitude.toFixed(6)), longitude: Number(p.longitude.toFixed(6)) } : pr));
      pushToast({ kind: "info", title: "Koordinat dari perangkat", detail: `±${p.accuracy.toFixed(0)} m — sesuaikan titik pusat geofence secara manual jika perlu.` });
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mengambil GPS", detail: (e as Error).message });
    }
  }, [pushToast]);

  const grouped = useMemo(() => projects.map((p) => ({ project: p, locs: locations.filter((l) => l.project_id === p.project_id) })), [projects, locations]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management › Project Management</h1>
          <p className="text-xs text-slate-500">Multi-project, multi-location, geofence radius & batas akurasi GPS per lokasi.</p>
        </div>
        {can("project.write") && (
          <Button onClick={() => setEditing(emptyProject())}>+ Proyek baru</Button>
        )}
      </div>

      {grouped.length === 0 && <EmptyState title="Belum ada proyek" description="Tambahkan proyek pertama beserta lokasi kerjanya." />}

      {grouped.map(({ project, locs }) => (
        <Card key={project.project_id}>
          <CardHeader
            title={`${project.project_code} — ${project.project_name}`}
            description={`${project.client} · PM ${managerName(project.manager_employee_id)} · ${project.start_date} → ${project.end_date ?? "open"}`}
            action={
              <div className="flex flex-wrap items-center gap-1">
                <Badge tone={statusTone(project.status)}>{project.status}</Badge>
                {can("project.write") && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setEditingLoc(emptyLocation(project.project_id))}>+ Lokasi</Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing(project)}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => setOpenProject(openProject === project.project_id ? null : project.project_id)}>
                      {openProject === project.project_id ? "Tutup lokasi" : `Lokasi (${locs.length})`}
                    </Button>
                  </>
                )}
              </div>
            }
          />
          <CardBody className="space-y-3">
            <p className="text-xs text-slate-600">{project.description}</p>
            <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
              <Badge tone="slate">pusat {project.latitude.toFixed(5)}, {project.longitude.toFixed(5)}</Badge>
              <Badge tone="slate">radius {project.geofence_radius_m} m</Badge>
              <Badge tone="slate">akurasi maks {project.max_gps_accuracy_m} m</Badge>
              <Badge tone="slate">multi-penugasan: {project.allow_multiple_active_assignments ? "diizinkan" : "tidak"}</Badge>
              <Badge tone="slate">kebijakan: {policies.find((p) => p.policy_id === project.work_policy_id)?.name ?? "global"}</Badge>
              <a className="underline" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${project.latitude},${project.longitude}`}>buka peta</a>
            </div>
            {openProject === project.project_id && (
              <TableWrap>
                <thead><tr><Th>Kode</Th><Th>Nama lokasi</Th><Th>Koordinat</Th><Th>Radius</Th><Th>Akurasi maks</Th><Th>Status</Th><Th /></tr></thead>
                <tbody>
                  {locs.map((l) => (
                    <tr key={l.location_id}>
                      <Td className="font-mono text-xs">{l.code}</Td>
                      <Td className="text-xs">{l.name}<br /><span className="text-slate-500">{l.address}</span></Td>
                      <Td className="whitespace-nowrap font-mono text-[11px]">{l.latitude.toFixed(5)}, {l.longitude.toFixed(5)}</Td>
                      <Td className="text-xs">{l.geofence_radius_m} m</Td>
                      <Td className="text-xs">{l.max_gps_accuracy_m} m</Td>
                      <Td><Badge tone={l.active ? "green" : "slate"}>{l.active ? "AKTIF" : "NONAKTIF"}</Badge></Td>
                      <Td>
                        {can("project.write") && (
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => setEditingLoc(l)}>Edit</Button>
                            <Button size="sm" variant="ghost" onClick={() => removeLoc(l.location_id)}>Hapus</Button>
                            <Button size="sm" variant="ghost" onClick={() => void remove(project.project_id)}>Hapus proyek</Button>
                          </div>
                        )}
                      </Td>
                    </tr>
                  ))}
                  {locs.length === 0 && (
                    <tr><Td className="text-xs text-slate-500" >Belum ada lokasi kerja. Tambahkan minimal satu titik lokasi untuk geofence.</Td></tr>
                  )}
                </tbody>
              </TableWrap>
            )}
          </CardBody>
        </Card>
      ))}

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.project_id ? "Edit proyek" : "Proyek baru"}
        description="Semua field tersimpan di sheet PROJECTS"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)}>Batal</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Menyimpan…" : "Simpan proyek"}</Button>
          </>
        }
      >
        {editing && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Project Code"><Input value={editing.project_code} onChange={(e) => setEditing({ ...editing, project_code: e.target.value.toUpperCase() })} placeholder="JKT-TWR-B" /></Field>
            <Field label="Project Name"><Input value={editing.project_name} onChange={(e) => setEditing({ ...editing, project_name: e.target.value })} /></Field>
            <Field label="Client / Customer"><Input value={editing.client} onChange={(e) => setEditing({ ...editing, client: e.target.value })} /></Field>
            <Field label="Project Manager">
              <Select value={editing.manager_employee_id} onChange={(e) => setEditing({ ...editing, manager_employee_id: e.target.value })}>
                <option value="">Pilih karyawan…</option>
                {employees.map((e) => <option key={e.employee_id} value={e.employee_id}>{e.full_name}</option>)}
              </Select>
            </Field>
            <Field label="Address" className="sm:col-span-2"><Textarea value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} /></Field>
            <Field label="Latitude" hint="-6.2253"><Input type="number" step="0.000001" value={editing.latitude} onChange={(e) => setEditing({ ...editing, latitude: Number(e.target.value) })} /></Field>
            <Field label="Longitude"><Input type="number" step="0.000001" value={editing.longitude} onChange={(e) => setEditing({ ...editing, longitude: Number(e.target.value) })} /></Field>
            <Field label="Geofence Radius (m)"><Input type="number" value={editing.geofence_radius_m} onChange={(e) => setEditing({ ...editing, geofence_radius_m: Number(e.target.value) })} /></Field>
            <Field label="Maximum GPS Accuracy (m)"><Input type="number" value={editing.max_gps_accuracy_m} onChange={(e) => setEditing({ ...editing, max_gps_accuracy_m: Number(e.target.value) })} /></Field>
            <Field label="Start Date"><Input type="date" value={editing.start_date} onChange={(e) => setEditing({ ...editing, start_date: e.target.value })} /></Field>
            <Field label="End Date"><Input type="date" value={editing.end_date ?? ""} onChange={(e) => setEditing({ ...editing, end_date: e.target.value || null })} /></Field>
            <Field label="Status">
              <Select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as ProjectStatus })}>
                <option value="ACTIVE">ACTIVE</option>
                <option value="PLANNED">PLANNED</option>
                <option value="ON_HOLD">ON_HOLD</option>
                <option value="COMPLETED">COMPLETED</option>
              </Select>
            </Field>
            <Field label="Work Policy (opsional)">
              <Select value={editing.work_policy_id ?? ""} onChange={(e) => setEditing({ ...editing, work_policy_id: e.target.value || null })}>
                <option value="">Mengikuti kebijakan global</option>
                {policies.map((p) => <option key={p.policy_id} value={p.policy_id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="Description" className="sm:col-span-2"><Textarea value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-4">
              <Switch checked={editing.allow_multiple_active_assignments} onChange={(v) => setEditing({ ...editing, allow_multiple_active_assignments: v })} label="Izinkan penugasan ganda aktif" />
              <Button variant="outline" size="sm" onClick={useMyGps}>Pakai GPS perangkat saya</Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!editingLoc}
        onClose={() => setEditingLoc(null)}
        title={editingLoc?.location_id ? "Edit lokasi kerja" : "Lokasi kerja baru"}
        description="Tersimpan di sheet PROJECT_LOCATIONS"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditingLoc(null)}>Batal</Button>
            <Button onClick={saveLoc} disabled={busy}>{busy ? "Menyimpan…" : "Simpan lokasi"}</Button>
          </>
        }
      >
        {editingLoc && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kode lokasi"><Input value={editingLoc.code} onChange={(e) => setEditingLoc({ ...editingLoc, code: e.target.value.toUpperCase() })} placeholder="TWR-B-GATE" /></Field>
            <Field label="Nama lokasi"><Input value={editingLoc.name} onChange={(e) => setEditingLoc({ ...editingLoc, name: e.target.value })} /></Field>
            <Field label="Address" className="sm:col-span-2"><Textarea value={editingLoc.address} onChange={(e) => setEditingLoc({ ...editingLoc, address: e.target.value })} /></Field>
            <Field label="Latitude"><Input type="number" step="0.000001" value={editingLoc.latitude} onChange={(e) => setEditingLoc({ ...editingLoc, latitude: Number(e.target.value) })} /></Field>
            <Field label="Longitude"><Input type="number" step="0.000001" value={editingLoc.longitude} onChange={(e) => setEditingLoc({ ...editingLoc, longitude: Number(e.target.value) })} /></Field>
            <Field label="Geofence Radius (m)"><Input type="number" value={editingLoc.geofence_radius_m} onChange={(e) => setEditingLoc({ ...editingLoc, geofence_radius_m: Number(e.target.value) })} /></Field>
            <Field label="Maximum GPS Accuracy (m)"><Input type="number" value={editingLoc.max_gps_accuracy_m} onChange={(e) => setEditingLoc({ ...editingLoc, max_gps_accuracy_m: Number(e.target.value) })} /></Field>
            <div className="sm:col-span-2 flex items-center gap-4">
              <Switch checked={editingLoc.active} onChange={(v) => setEditingLoc({ ...editingLoc, active: v })} label="Lokasi aktif" />
              <Button variant="outline" size="sm" onClick={useMyGps}>Pakai GPS perangkat</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

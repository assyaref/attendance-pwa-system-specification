import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { FaceCapture, FaceWarning, type CaptureResult } from "@/components/FaceCapture";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, KeyValue, Select, Switch, TableWrap, Td, Textarea, Th, statusTone } from "@/components/ui";
import { exportCSV, exportExcel, exportPDF } from "@/lib/export";
import { jakartaDate, jakartaDateTime } from "@/lib/policy";
import type { Attendance, AttendanceCorrection, LeaveRequest, LeaveType } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

/* ------------------------------ face enrolment ----------------------------- */

export function FaceEnrollment({ onDone }: { onDone?: () => void }) {
  const api = getApi().adapter;
  const { employee, refresh } = useAuth();
  const { settingNum, pushToast } = useApp();
  const [consent, setConsent] = useState(false);
  const [ready, setReady] = useState(false);
  const [nonce, setNonce] = useState("");
  const [busy, setBusy] = useState(false);

  const begin = useCallback(async () => {
    if (!employee) return;
    setBusy(true);
    try {
      const ch = await api.issueFaceChallenge(employee.employee_id, "CHECK_IN");
      setNonce(ch.nonce);
      setReady(true);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menyiapkan sesi enrolment", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, employee, pushToast]);

  const finish = useCallback(
    async (cap: CaptureResult) => {
      if (!employee) return;
      setBusy(true);
      try {
        const res = await api.enrollFace({
          employee_id: employee.employee_id,
          embedding: cap.embedding,
          quality: cap.quality,
          threshold: settingNum("face.similarity_threshold", 0.7),
          algorithm: "FACE_RECOGNITION_RESNET_128D",
          model_version: "face-api@1.7.15",
          consent_accepted: consent,
          samples: [cap.evidence],
        });
        pushToast({
          kind: res.ok ? "success" : "error",
          title: res.ok ? "Enrolment berhasil" : "Enrolment ditolak",
          detail: res.reason,
        });
        if (res.ok) {
          await refresh();
          onDone?.();
        }
        setReady(false);
      } catch (e) {
        pushToast({ kind: "error", title: "Gagal enrolment", detail: (e as Error).message });
      } finally {
        setBusy(false);
      }
    },
    [api, consent, employee, onDone, pushToast, refresh, settingNum]
  );

  if (!employee) return null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Registrasi wajah (face template enrollment)" description="Kamera depan · embedding 128-dimensi · template dienkripsi sebelum disimpan" />
        <CardBody className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
            <p className="mb-2 font-semibold text-slate-900">Persetujuan pemrosesan data biometrik (UU No. 27 Tahun 2022)</p>
            <ul className="list-inside list-disc space-y-1">
              <li>Data yang diproses: embedding wajah 128-dimensi (bukan foto mentah sebagai identitas).</li>
              <li>Tujuan: verifikasi identitas untuk pencatatan kehadiran pada lokasi kerja.</li>
              <li>Penyimpanan: vault backend terenkripsi AES-256-GCM; spreadsheet hanya menyimpan referensi & checksum.</li>
              <li>Retensi: template dihapus saat karyawan berhenti atau menarik persetujuan (workflow penghapusan data).</li>
              <li>Hak: Anda dapat meminta penghapusan/pencabutan melalui HR; absensi manual tetap tersedia tanpa biometrik.</li>
            </ul>
          </div>
          <Switch checked={consent} onChange={setConsent} label="Saya setuju pemrosesan data biometrik saya untuk keperluan absensi" />
          <div className="flex gap-2">
            <Button disabled={!consent || busy} onClick={begin}>Mulai enrolment</Button>
            <Button variant="outline" disabled={busy} onClick={() => setReady(false)}>Batal</Button>
          </div>
        </CardBody>
      </Card>

      {ready && (
        <Card>
          <CardHeader title="Pengambilan sampel wajah" description={`Nonce sesi ${nonce.slice(0, 10)}…`} />
          <CardBody>
            <FaceCapture
              mode="enroll"
              challenges={[]}
              samplesRequired={settingNum("face.enrollment_samples", 5)}
              nonce={nonce}
              onDone={finish}
              onCancel={() => setReady(false)}
            />
            <FaceWarning className="mt-3" />
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------ attendance history ------------------------- */

export function MyAttendance() {
  const api = getApi().adapter;
  const { employee } = useAuth();
  const { projects, locations } = useApp();
  const [rows, setRows] = useState<Attendance[]>([]);
  const [range, setRange] = useState({ from: jakartaDate().slice(0, 8) + "01", to: jakartaDate() });

  const load = useCallback(async () => {
    if (!employee) return;
    try {
      setRows(await api.listAttendance({ employee_id: employee.employee_id, from: range.from, to: range.to }));
    } catch (e) {
      setRows([]);
      console.error(e);
    }
  }, [api, employee, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () => ({
      hours: rows.reduce((s, r) => s + r.effective_working_hours, 0),
      overtime: rows.reduce((s, r) => s + r.overtime_hours, 0),
      present: rows.filter((r) => r.attendance_status === "PRESENT").length,
    }),
    [rows]
  );

  if (!employee) return null;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Riwayat absensi saya"
          description={`${rows.length} transaksi · ${totals.present} present · ${totals.hours.toFixed(2)} jam efektif · ${totals.overtime.toFixed(2)} jam lembur`}
          action={
            <div className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => exportCSV("riwayat-absensi", ["Tanggal", "Proyek", "Lokasi", "Check-in", "Check-out", "Status", "Efektif (j)"], rows.map((r) => [r.attendance_date, projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id, locations.find((l) => l.location_id === r.location_id)?.name ?? r.location_id, r.check_in ?? "-", r.check_out ?? "-", r.attendance_status, r.effective_working_hours]))}>CSV</Button>
              <Button size="sm" variant="outline" onClick={() => exportExcel("riwayat-absensi", "Riwayat", ["Tanggal", "Proyek", "Lokasi", "Check-in", "Check-out", "Status", "Efektif (j)"], rows.map((r) => [r.attendance_date, projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id, locations.find((l) => l.location_id === r.location_id)?.name ?? r.location_id, r.check_in ?? "-", r.check_out ?? "-", r.attendance_status, r.effective_working_hours]))}>Excel</Button>
              <Button size="sm" variant="outline" onClick={() => exportPDF("Riwayat Absensi", `${employee.full_name} · ${range.from} s/d ${range.to}`, ["Tanggal", "Proyek", "Lokasi", "Check-in", "Check-out", "Status", "Efektif (j)"], rows.map((r) => [r.attendance_date, projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id, locations.find((l) => l.location_id === r.location_id)?.name ?? r.location_id, r.check_in ?? "-", r.check_out ?? "-", r.attendance_status, r.effective_working_hours]))}>PDF</Button>
            </div>
          }
        />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Dari"><Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></Field>
            <Field label="Sampai"><Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></Field>
          </div>
          {rows.length === 0 ? (
            <EmptyState title="Belum ada absensi pada rentang ini" />
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Tanggal</Th><Th>Proyek / Lokasi</Th><Th>Check-in</Th><Th>Check-out</Th><Th>Status</Th><Th>Efektif</Th><Th>Verifikasi</Th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 120).map((r) => (
                  <tr key={r.attendance_id}>
                    <Td className="whitespace-nowrap font-medium">{r.attendance_date}</Td>
                    <Td className="text-xs">{projects.find((p) => p.project_id === r.project_id)?.project_code ?? r.project_id}<br /><span className="text-slate-500">{locations.find((l) => l.location_id === r.location_id)?.name ?? r.location_id}</span></Td>
                    <Td className="whitespace-nowrap text-xs">{r.check_in ? jakartaDateTime(new Date(r.check_in)).slice(11) : "—"}</Td>
                    <Td className="whitespace-nowrap text-xs">{r.check_out ? jakartaDateTime(new Date(r.check_out)).slice(11) : "—"}</Td>
                    <Td><Badge tone={statusTone(r.attendance_status)}>{r.attendance_status}</Badge></Td>
                    <Td className="tabular-nums">{r.effective_working_hours.toFixed(2)}</Td>
                    <Td className="text-[11px]">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={r.face_verified ? "green" : "red"}>face {(r.face_match_score ?? 0).toFixed(2)}</Badge>
                        <Badge tone={r.geofence_verified ? "green" : "red"}>geo {r.distance_from_project ?? "-"}m</Badge>
                        <Badge tone={r.liveness_verified ? "green" : "amber"}>live</Badge>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/* --------------------------------- requests -------------------------------- */

export function MyRequests() {
  const api = getApi().adapter;
  const { employee } = useAuth();
  const { projects, pushToast } = useApp();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);

  const [leaveForm, setLeaveForm] = useState({ type: "LEAVE" as LeaveType, start_date: jakartaDate(), end_date: jakartaDate(), reason: "" });
  const [corrForm, setCorrForm] = useState({ attendance_id: "", requested_check_in: "08:00:00", requested_check_out: "17:00:00", reason: "" });

  const load = useCallback(async () => {
    if (!employee) return;
    try {
      const [l, c, a] = await Promise.all([
        api.listLeaveRequests({ employeeId: employee.employee_id }),
        api.listCorrections({ employeeId: employee.employee_id }),
        api.listAttendance({ employee_id: employee.employee_id }),
      ]);
      setLeaves(l);
      setCorrections(c);
      setAttendance(a.filter((x) => x.check_in || x.check_out));
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal memuat pengajuan", detail: (e as Error).message });
    }
  }, [api, employee, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitLeave = useCallback(async () => {
    if (!employee) return;
    try {
      await api.saveLeaveRequest({
        request_id: "",
        employee_id: employee.employee_id,
        project_id: attendance.find((a) => a.attendance_date >= leaveForm.start_date)?.project_id ?? projects[0]?.project_id ?? null,
        type: leaveForm.type,
        start_date: leaveForm.start_date,
        end_date: leaveForm.end_date,
        days: 0,
        reason: leaveForm.reason,
        status: "PENDING",
        decided_by: null,
        decided_at: null,
        decision_note: "",
        document_ref: null,
        created_at: "",
        updated_at: "",
      });
      pushToast({ kind: "success", title: "Pengajuan izin terkirim", detail: "Menunggu keputusan HR / Project Manager." });
      setLeaveForm((f) => ({ ...f, reason: "" }));
      void load();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mengirim izin", detail: (e as Error).message });
    }
  }, [api, attendance, employee, leaveForm, load, projects, pushToast]);

  const submitCorrection = useCallback(async () => {
    if (!employee) return;
    const rec = attendance.find((a) => a.attendance_id === corrForm.attendance_id);
    try {
      await api.saveCorrection({
        correction_id: "",
        employee_id: employee.employee_id,
        attendance_id: rec?.attendance_id ?? null,
        project_id: rec?.project_id ?? projects[0]?.project_id ?? "",
        attendance_date: rec?.attendance_date ?? jakartaDate(),
        requested_check_in: corrForm.requested_check_in || null,
        requested_check_out: corrForm.requested_check_out || null,
        reason: corrForm.reason,
        evidence_ref: null,
        status: "PENDING",
        decided_by: null,
        decided_at: null,
        decision_note: "",
        applied: false,
        created_at: "",
        updated_at: "",
      });
      pushToast({ kind: "success", title: "Koreksi terkirim", detail: "Koreksi diterapkan setelah disetujui dengan audit log." });
      setCorrForm((f) => ({ ...f, reason: "" }));
      void load();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mengirim koreksi", detail: (e as Error).message });
    }
  }, [api, attendance, corrForm, employee, load, projects, pushToast]);

  if (!employee) return null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Pengajuan izin" description="Cuti, sakit, izin, atau kerja remote" />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Jenis">
              <Select value={leaveForm.type} onChange={(e) => setLeaveForm((f) => ({ ...f, type: e.target.value as LeaveType }))}>
                <option value="LEAVE">Cuti</option>
                <option value="SICK">Sakit</option>
                <option value="PERMISSION">Izin</option>
                <option value="REMOTE">Remote</option>
              </Select>
            </Field>
            <Field label="Mulai"><Input type="date" value={leaveForm.start_date} onChange={(e) => setLeaveForm((f) => ({ ...f, start_date: e.target.value }))} /></Field>
            <Field label="Selesai"><Input type="date" value={leaveForm.end_date} onChange={(e) => setLeaveForm((f) => ({ ...f, end_date: e.target.value }))} /></Field>
            <Field label="Alasan" className="sm:col-span-4">
              <Textarea value={leaveForm.reason} onChange={(e) => setLeaveForm((f) => ({ ...f, reason: e.target.value }))} placeholder="Jelaskan alasan pengajuan" />
            </Field>
          </div>
          <Button onClick={submitLeave} disabled={leaveForm.reason.trim().length < 4}>Kirim pengajuan izin</Button>
          {leaves.length > 0 && (
            <TableWrap>
              <thead><tr><Th>ID</Th><Th>Jenis</Th><Th>Periode</Th><Th>Status</Th><Th>Catatan</Th></tr></thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.request_id}>
                    <Td className="font-mono text-xs">{l.request_id}</Td>
                    <Td>{l.type}</Td>
                    <Td className="whitespace-nowrap text-xs">{l.start_date} → {l.end_date} ({l.days}h)</Td>
                    <Td><Badge tone={statusTone(l.status)}>{l.status}</Badge></Td>
                    <Td className="text-xs text-slate-500">{l.decision_note || "-"}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Pengajuan koreksi absensi" description="Perbaikan jam check-in/out dengan persetujuan berjenjang" />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Transaksi absensi">
              <Select value={corrForm.attendance_id} onChange={(e) => setCorrForm((f) => ({ ...f, attendance_id: e.target.value }))}>
                <option value="">Pilih transaksi…</option>
                {attendance.slice(0, 60).map((a) => (
                  <option key={a.attendance_id} value={a.attendance_id}>
                    {a.attendance_date} · in {a.check_in ? jakartaDateTime(new Date(a.check_in)).slice(11, 16) : "-"} · out {a.check_out ? jakartaDateTime(new Date(a.check_out)).slice(11, 16) : "-"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Check-in terkoreksi"><Input type="time" step="1" value={corrForm.requested_check_in} onChange={(e) => setCorrForm((f) => ({ ...f, requested_check_in: e.target.value }))} /></Field>
            <Field label="Check-out terkoreksi"><Input type="time" step="1" value={corrForm.requested_check_out} onChange={(e) => setCorrForm((f) => ({ ...f, requested_check_out: e.target.value }))} /></Field>
            <Field label="Alasan"><Textarea value={corrForm.reason} onChange={(e) => setCorrForm((f) => ({ ...f, reason: e.target.value }))} /></Field>
          </div>
          <Button onClick={submitCorrection} disabled={!corrForm.attendance_id || corrForm.reason.trim().length < 4}>Kirim koreksi</Button>
          {corrections.length > 0 && (
            <TableWrap>
              <thead><tr><Th>ID</Th><Th>Tanggal</Th><Th>Diminta</Th><Th>Status</Th><Th>Catatan</Th></tr></thead>
              <tbody>
                {corrections.map((c) => (
                  <tr key={c.correction_id}>
                    <Td className="font-mono text-xs">{c.correction_id}</Td>
                    <Td className="whitespace-nowrap">{c.attendance_date}</Td>
                    <Td className="text-xs">{c.requested_check_in ?? "-"} → {c.requested_check_out ?? "-"}</Td>
                    <Td><Badge tone={statusTone(c.status)}>{c.status}</Badge></Td>
                    <Td className="text-xs text-slate-500">{c.decision_note || "-"}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </CardBody>
      </Card>
      <p className="px-1 text-[11px] text-slate-500">Status menunggu keputusan: {(leaves.filter((l) => l.status === "PENDING").length + corrections.filter((c) => c.status === "PENDING").length)}</p>
    </div>
  );
}

/* ---------------------------------- profile -------------------------------- */

export function MyProfile() {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { projects, locations, departments, assignments, policies, pushToast, refreshCore } = useApp();
  const [pwd, setPwd] = useState({ old: "", next: "", confirm: "" });
  const [consent, setConsent] = useState(true);

  const myAssignments = useMemo(() => assignments.filter((a) => a.employee_id === employee?.employee_id), [assignments, employee]);

  const changePassword = useCallback(async () => {
    try {
      if (pwd.next !== pwd.confirm) throw new Error("Konfirmasi password tidak sama.");
      await api.changePassword(pwd.old, pwd.next);
      pushToast({ kind: "success", title: "Password diperbarui", detail: "Gunakan password baru pada login berikutnya." });
      setPwd({ old: "", next: "", confirm: "" });
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mengubah password", detail: (e as Error).message });
    }
  }, [api, pwd, pushToast]);

  const withdrawConsent = useCallback(async () => {
    try {
      if (!employee) return;
      await api.revokeFace(employee.employee_id);
      pushToast({ kind: "warn", title: "Template biometrik dicabut", detail: "Template dihapus dari vault. Absensi manual digunakan sampai enrolment baru." });
      setConsent(false);
      void refreshCore();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mencabut persetujuan", detail: (e as Error).message });
    }
  }, [api, employee, pushToast, refreshCore]);

  if (!employee || !user) return null;
  const department = departments.find((d) => d.department_id === employee.department_id);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Profil karyawan" description={employee.employee_code} />
        <CardBody>
          <KeyValue
            items={[
              { label: "Nama", value: employee.full_name },
              { label: "Employee ID", value: employee.employee_id },
              { label: "Departemen", value: department?.name ?? "-" },
              { label: "Jabatan", value: employee.job_title },
              { label: "Email", value: employee.email },
              { label: "Telepon", value: employee.phone },
              { label: "Status kerja", value: employee.employment_status },
              { label: "Bergabung", value: employee.join_date },
              { label: "Peran sistem", value: <Badge tone="indigo">{user.role}</Badge> },
              { label: "Kebijakan kerja", value: policies.find((p) => p.policy_id === employee.policy_override_id)?.name ?? "Mengikuti kebijakan proyek/global" },
            ]}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Riwayat penugasan proyek" description={`${myAssignments.length} penugasan`} />
        <CardBody className="space-y-2">
          {myAssignments.length === 0 ? (
            <EmptyState title="Belum ada penugasan proyek" />
          ) : (
            <TableWrap>
              <thead><tr><Th>Proyek</Th><Th>Lokasi</Th><Th>Peran</Th><Th>Periode</Th><Th>Status</Th></tr></thead>
              <tbody>
                {myAssignments.map((a) => (
                  <tr key={a.assignment_id}>
                    <Td className="text-xs">{projects.find((p) => p.project_id === a.project_id)?.project_name ?? a.project_id}</Td>
                    <Td className="text-xs">{locations.find((l) => l.location_id === a.location_id)?.name ?? a.location_id}</Td>
                    <Td className="text-xs">{a.role_in_project}</Td>
                    <Td className="whitespace-nowrap text-xs">{a.start_date} → {a.end_date ?? "aktif"}</Td>
                    <Td><Badge tone={statusTone(a.status)}>{a.status}</Badge></Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Keamanan akun" description="Password di-hash PBKDF2-SHA256 dengan salt unik" />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Password lama"><Input type="password" value={pwd.old} onChange={(e) => setPwd((p) => ({ ...p, old: e.target.value }))} /></Field>
            <Field label="Password baru" hint="min 8, huruf besar + angka"><Input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} /></Field>
            <Field label="Konfirmasi"><Input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} /></Field>
          </div>
          <Button onClick={changePassword} disabled={pwd.old.length < 4 || pwd.next.length < 8}>Ubah password</Button>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Data biometrik & privasi" description="UU No. 27 Tahun 2022 — Pelindungan Data Pribadi" />
        <CardBody className="space-y-3 text-xs text-slate-600">
          <Switch checked={consent && employee.biometric_consent} onChange={(v) => setConsent(v)} label="Persetujuan pemrosesan data biometrik aktif" />
          <p>Retensi template: sesuai kebijakan perusahaan (default 365 hari). Bukti absensi disimpan terpisah dengan akses terbatas HR & project manager terkait.</p>
          <Button variant="destructive" size="sm" onClick={withdrawConsent}>Cabut persetujuan & hapus template</Button>
        </CardBody>
      </Card>
    </div>
  );
}

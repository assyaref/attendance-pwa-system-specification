import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi, loadGasConfig, saveGasConfig } from "@/api";
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Select, Switch, TableWrap, Td, Th, statusTone } from "@/components/ui";
import { DRIVE_STRUCTURE, SHEET_SCHEMA } from "@/lib/store";
import { nowISO } from "@/lib/policy";
import type { AuditLog, Setting, WorkPolicy } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

/* ------------------------------- working policy ---------------------------- */

const DAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

const emptyPolicy = (): WorkPolicy => ({
  policy_id: "",
  name: "Kebijakan baru",
  scope: "GLOBAL",
  scope_ref: null,
  target_daily_hours: 8,
  target_weekly_hours: 40,
  min_working_hours: 6,
  max_working_hours: 12,
  break_duration: 60,
  flexible_start_time: "06:00",
  flexible_end_time: "10:00",
  overtime_threshold_minutes: 480,
  overtime_multiplier: 1.5,
  overtime_requires_approval: true,
  working_days: [1, 2, 3, 4, 5],
  auto_absent_after_minutes: null,
  grace_minutes: 15,
  active: true,
  created_at: nowISO(),
  updated_at: nowISO(),
});

export function WorkingPolicyPage() {
  const api = getApi().adapter;
  const { policies, projects, departments, employees, refreshCore, pushToast } = useApp();
  const { can } = useAuth();
  const [edit, setEdit] = useState<WorkPolicy | null>(null);

  const save = useCallback(async () => {
    if (!edit) return;
    try {
      await api.savePolicy(edit);
      await refreshCore();
      pushToast({ kind: "success", title: "Kebijakan disimpan", detail: `${edit.name} (${edit.scope})` });
      setEdit(null);
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menyimpan kebijakan", detail: (e as Error).message });
    }
  }, [api, edit, pushToast, refreshCore]);

  const scopeOptions = useMemo(() => {
    if (!edit) return [];
    if (edit.scope === "PROJECT") return projects.map((p) => ({ id: p.project_id, label: `${p.project_code} — ${p.project_name}` }));
    if (edit.scope === "DEPARTMENT") return departments.map((d) => ({ id: d.department_id, label: d.name }));
    if (edit.scope === "EMPLOYEE") return employees.map((e) => ({ id: e.employee_id, label: `${e.full_name} (${e.employee_code})` }));
    return [];
  }, [departments, edit, employees, projects]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management › Working Policy</h1>
          <p className="text-xs text-slate-500">
            Jam kerja fleksibel: tidak ada aturan check-in/check-out tetap. Efektif = check-out − check-in − istirahat disetujui.
          </p>
        </div>
        {can("policy.write") && <Button onClick={() => setEdit(emptyPolicy())}>+ Kebijakan</Button>}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {policies.map((p) => (
          <Card key={p.policy_id}>
            <CardHeader
              title={p.name}
              description={`Prioritas: ${p.scope}`}
              action={
                <div className="flex items-center gap-1">
                  <Badge tone={p.active ? statusTone("ACTIVE") : "slate"}>{p.active ? "AKTIF" : "NONAKTIF"}</Badge>
                  {can("policy.write") && <Button size="sm" variant="outline" onClick={() => setEdit(p)}>Edit</Button>}
                </div>
              }
            />
            <CardBody className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>Target harian: <strong>{p.target_daily_hours} j</strong></span>
              <span>Target mingguan: <strong>{p.target_weekly_hours} j</strong></span>
              <span>Minimum: <strong>{p.min_working_hours} j</strong></span>
              <span>Maksimum: <strong>{p.max_working_hours} j</strong></span>
              <span>Istirahat: <strong>{p.break_duration} m</strong></span>
              <span>Grace: <strong>{p.grace_minutes} m</strong></span>
              <span>Jendela fleksibel: <strong>{p.flexible_start_time}–{p.flexible_end_time}</strong></span>
              <span> hari kerja: <strong>{p.working_days.map((d) => DAYS[d]).join(",")}</strong></span>
              <span>Threshold lembur: <strong>{p.overtime_threshold_minutes} m</strong></span>
              <span>Multiplikator: <strong>×{p.overtime_multiplier}</strong></span>
              <span>Lembur per persetujuan: <strong>{p.overtime_requires_approval ? "ya" : "tidak"}</strong></span>
              <span>Scope ref: <strong>{p.scope_ref ?? "—"}</strong></span>
            </CardBody>
          </Card>
        ))}
      </div>

      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.policy_id ? "Edit kebijakan" : "Kebijakan baru"}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>Batal</Button>
            <Button onClick={save}>Simpan</Button>
          </>
        }
      >
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nama kebijakan"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Scope">
              <Select value={edit.scope} onChange={(e) => setEdit({ ...edit, scope: e.target.value as WorkPolicy["scope"], scope_ref: null })}>
                <option value="GLOBAL">GLOBAL</option>
                <option value="PROJECT">PROJECT</option>
                <option value="DEPARTMENT">DEPARTMENT</option>
                <option value="EMPLOYEE">EMPLOYEE</option>
              </Select>
            </Field>
            {edit.scope !== "GLOBAL" && (
              <Field label="Scope reference" className="sm:col-span-2">
                <Select value={edit.scope_ref ?? ""} onChange={(e) => setEdit({ ...edit, scope_ref: e.target.value || null })}>
                  <option value="">Pilih…</option>
                  {scopeOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Target jam harian"><Input type="number" step="0.5" value={edit.target_daily_hours} onChange={(e) => setEdit({ ...edit, target_daily_hours: Number(e.target.value) })} /></Field>
            <Field label="Target jam mingguan"><Input type="number" step="0.5" value={edit.target_weekly_hours} onChange={(e) => setEdit({ ...edit, target_weekly_hours: Number(e.target.value) })} /></Field>
            <Field label="Minimum jam kerja"><Input type="number" step="0.5" value={edit.min_working_hours} onChange={(e) => setEdit({ ...edit, min_working_hours: Number(e.target.value) })} /></Field>
            <Field label="Maksimum jam kerja"><Input type="number" step="0.5" value={edit.max_working_hours} onChange={(e) => setEdit({ ...edit, max_working_hours: Number(e.target.value) })} /></Field>
            <Field label="Durasi istirahat (menit)"><Input type="number" value={edit.break_duration} onChange={(e) => setEdit({ ...edit, break_duration: Number(e.target.value) })} /></Field>
            <Field label="Grace period (menit)"><Input type="number" value={edit.grace_minutes} onChange={(e) => setEdit({ ...edit, grace_minutes: Number(e.target.value) })} /></Field>
            <Field label="Flexible start time"><Input type="time" value={edit.flexible_start_time} onChange={(e) => setEdit({ ...edit, flexible_start_time: e.target.value })} /></Field>
            <Field label="Flexible end time"><Input type="time" value={edit.flexible_end_time} onChange={(e) => setEdit({ ...edit, flexible_end_time: e.target.value })} /></Field>
            <Field label="Threshold lembur (menit)"><Input type="number" value={edit.overtime_threshold_minutes} onChange={(e) => setEdit({ ...edit, overtime_threshold_minutes: Number(e.target.value) })} /></Field>
            <Field label="Multiplikator lembur"><Input type="number" step="0.1" value={edit.overtime_multiplier} onChange={(e) => setEdit({ ...edit, overtime_multiplier: Number(e.target.value) })} /></Field>
            <Field label="Auto absent setelah (menit)" hint="kosong = nonaktif"><Input type="number" value={edit.auto_absent_after_minutes ?? ""} onChange={(e) => setEdit({ ...edit, auto_absent_after_minutes: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
            <Field label="Hari kerja" className="sm:col-span-2">
              <div className="flex flex-wrap gap-1">
                {DAYS.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setEdit({ ...edit, working_days: edit.working_days.includes(i) ? edit.working_days.filter((x) => x !== i) : [...edit.working_days, i].sort() })}
                    className={`rounded-lg px-2.5 py-1 text-xs ${edit.working_days.includes(i) ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </Field>
            <div className="sm:col-span-2 flex gap-6">
              <Switch checked={edit.overtime_requires_approval} onChange={(v) => setEdit({ ...edit, overtime_requires_approval: v })} label="Lembur wajib persetujuan" />
              <Switch checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Kebijakan aktif" />
            </div>
            <p className="sm:col-span-2 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500">
              Urutan resolusi kebijakan: EMPLOYEE → PROJECT → DEPARTMENT → GLOBAL. Status kehadiran (Present / Incomplete /
              Pending Review / Leave / Sick / Absent) dihitung menggunakan kebijakan yang berlaku pada tanggal absensi.
            </p>
          </div>
        )}
      </Dialog>
    </div>
  );
}

/* ------------------------------ system settings ---------------------------- */

export function SystemSettingsPage() {
  const api = getApi().adapter;
  const { settings, refreshCore, pushToast } = useApp();
  const { backendMode, backendReason } = useAuth();
  const [cfg, setCfg] = useState(loadGasConfig());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const grouped = useMemo(() => {
    const map = new Map<string, Setting[]>();
    settings.filter((s) => s.key !== "biometric.master_secret").forEach((s) => {
      const list = map.get(s.category) ?? [];
      list.push(s);
      map.set(s.category, list);
    });
    return Array.from(map.entries());
  }, [settings]);

  const saveSetting = useCallback(
    async (key: string, value: string) => {
      try {
        await api.saveSetting(key, value);
        await refreshCore();
        pushToast({ kind: "success", title: "Setting disimpan", detail: `${key} = ${key.includes("secret") ? "***" : value}` });
      } catch (e) {
        pushToast({ kind: "error", title: "Gagal menyimpan setting", detail: (e as Error).message });
      }
    },
    [api, pushToast, refreshCore]
  );

  const testBackend = useCallback(async () => {
    setBusy(true);
    try {
      await api.me();
      pushToast({ kind: "success", title: "Koneksi backend OK", detail: `Mode: ${backendMode}` });
    } catch (e) {
      pushToast({ kind: "error", title: "Koneksi gagal", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, backendMode, pushToast]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Management › System Configuration</h1>
        <p className="text-xs text-slate-500">
          Mode backend: <Badge tone={backendMode === "GAS" ? "green" : "amber"}>{backendMode}</Badge> — {backendReason}
        </p>
      </div>

      <Card>
        <CardHeader title="Konfigurasi Google Apps Script" description="Spreadsheet ID, Drive folder ID, URL Web App, dan API key" />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Web App URL (/exec)"><Input value={cfg.webAppUrl} onChange={(e) => setCfg({ ...cfg, webAppUrl: e.target.value })} placeholder="https://script.google.com/macros/s/…/exec" /></Field>
            <Field label="API Key"><Input value={cfg.apiKey} onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })} /></Field>
            <Field label="Spreadsheet ID"><Input value={cfg.spreadsheetId} onChange={(e) => setCfg({ ...cfg, spreadsheetId: e.target.value })} /></Field>
            <Field label="Drive Folder ID (ATTENDANCE_PRO)"><Input value={cfg.driveFolderId} onChange={(e) => setCfg({ ...cfg, driveFolderId: e.target.value })} /></Field>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => { saveGasConfig(cfg); pushToast({ kind: "success", title: "Konfigurasi backend disimpan", detail: "Aplikasi akan mengarahkan semua request ke Web App." }); window.location.reload(); }}>
              Simpan & aktifkan backend
            </Button>
            <Button variant="outline" onClick={() => void testBackend()} disabled={busy}>Test koneksi</Button>
          </div>
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            Saat Web App belum diisi, aplikasi berjalan dengan engine transaksional lokal (logika bisnis identik dengan
            Code.gs) sehingga seluruh fitur tetap dapat diuji end-to-end. Tidak ada respons sukses palsu untuk fitur yang
            belum diimplementasikan.
          </p>
        </CardBody>
      </Card>

      {grouped.map(([category, list]) => (
        <Card key={category}>
          <CardHeader title={category.toUpperCase()} description="Perubahan langsung dipakai oleh engine verifikasi" />
          <CardBody className="space-y-2">
            {list.map((s) => (
              <div key={s.key} className="flex flex-wrap items-center gap-2 border-b border-dashed border-slate-100 pb-2">
                <div className="min-w-[220px]">
                  <p className="font-mono text-xs text-slate-700">{s.key}</p>
                  <p className="text-[11px] text-slate-500">{s.description}</p>
                </div>
                <div className="w-full max-w-xs">
                  {s.type === "boolean" ? (
                    <Switch
                      checked={s.value === "true"}
                      onChange={(v) => void saveSetting(s.key, String(v))}
                      label={s.value === "true" ? "aktif" : "nonaktif"}
                    />
                  ) : (
                    <div className="flex gap-1">
                      <Input
                        value={drafts[s.key] ?? s.value}
                        onChange={(e) => setDrafts((d) => ({ ...d, [s.key]: e.target.value }))}
                      />
                      <Button size="sm" variant="outline" onClick={() => void saveSetting(s.key, drafts[s.key] ?? s.value)}>Set</Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </CardBody>
        </Card>
      ))}
    </div>
  );
}

/* --------------------------------- audit log ------------------------------- */

export function AuditLogPage() {
  const api = getApi().adapter;
  const { pushToast } = useApp();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [q, setQ] = useState("");

  useEffect(() => {
    api
      .listAuditLogs(400)
      .then(setLogs)
      .catch((e) => pushToast({ kind: "error", title: "Gagal memuat audit log", detail: (e as Error).message }));
  }, [api, pushToast]);

  const filtered = logs.filter((l) => !q || `${l.action} ${l.actor_name} ${l.entity} ${l.detail}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Management › Audit Trail</h1>
          <p className="text-xs text-slate-500">{filtered.length} entri · menyimpan keputusan, koreksi, verifikasi gagal, dan perubahan konfigurasi</p>
        </div>
        <Input className="max-w-xs" placeholder="cari action / nama / entitas" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Card>
        <CardBody>
          {filtered.length === 0 ? <EmptyState title="Belum ada entri audit" /> : (
            <TableWrap>
              <thead><tr><Th>Waktu</Th><Th>Aktor</Th><Th>Role</Th><Th>Action</Th><Th>Entitas</Th><Th>Detail</Th><Th>Severity</Th></tr></thead>
              <tbody>
                {filtered.slice(0, 200).map((l) => (
                  <tr key={l.audit_id}>
                    <Td className="whitespace-nowrap font-mono text-[11px]">{l.ts.slice(0, 19).replace("T", " ")}</Td>
                    <Td className="text-xs">{l.actor_name}</Td>
                    <Td className="text-[11px]">{l.actor_role}</Td>
                    <Td className="font-mono text-[11px]">{l.action}</Td>
                    <Td className="text-[11px]">{l.entity}/{l.entity_id}</Td>
                    <Td className="max-w-[320px] text-[11px] text-slate-600">{l.detail}</Td>
                    <Td><Badge tone={l.severity === "CRITICAL" ? "red" : l.severity === "WARN" ? "amber" : "slate"}>{l.severity}</Badge></Td>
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

/* ------------------------------- deployment docs --------------------------- */

export function DeploymentDocsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Deployment & Configuration Guide</h1>
        <p className="text-xs text-slate-500">Google Apps Script + Spreadsheet + Drive backend, kontrak API, dan catatan keamanan.</p>
      </div>

      <Card>
        <CardHeader title="1 · Spreadsheet tabs (skema database)" />
        <CardBody className="space-y-3">
          {Object.entries(SHEET_SCHEMA).map(([sheet, cols]) => (
            <div key={sheet}>
              <p className="mb-1 font-mono text-xs font-semibold text-indigo-700">{sheet}</p>
              <p className="text-[11px] leading-relaxed text-slate-600">{cols.join(" · ")}</p>
            </div>
          ))}
          <p className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500">
            Primary reference selalu ID unik (employee_id, project_id, location_id, assignment_id, attendance_id).
            Template biometrik TIDAK disimpan di spreadsheet — hanya template_ref, checksum, dan status registrasi.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="2 · Struktur folder Google Drive" />
        <CardBody>
          <ul className="space-y-1 font-mono text-[11px] text-slate-600">
            {DRIVE_STRUCTURE.map((d) => <li key={d}>{d}</li>)}
          </ul>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="3 · Langkah deployment backend" />
        <CardBody className="space-y-2 text-xs leading-relaxed text-slate-700">
          <ol className="list-inside list-decimal space-y-1.5">
            <li>Buat Spreadsheet baru → salin <strong>Spreadsheet ID</strong> (dari URL) → isi header tiap tab sesuai skema di atas.</li>
            <li>Buat folder Drive <code>ATTENDANCE_PRO</code> beserta subfolder → salin <strong>Folder ID</strong>.</li>
            <li>Di Spreadsheet: <em>Extensions → Apps Script</em> → salin isi <code>backend/Code.gs</code> (plus <code>backend/Security.gs</code> bila ada) ke proyek.</li>
            <li><em>Project Settings → Script Properties</em>: <code>SPREADSHEET_ID</code>, <code>DRIVE_FOLDER_ID</code>, <code>API_KEY</code>, <code>BIOMETRIC_SECRET</code> (32 byte acak), <code>SESSION_TTL_HOURS</code>.</li>
            <li>Run <code>setup()</code> satu kali untuk membuat semua tab + header otomatis (idempotent).</li>
            <li><em>Deploy → New deployment → Web app</em>: Execute as <strong>Me</strong>, Who has access <strong>Anyone</strong> (dilindungi API key di dalam handler), salin URL <code>/exec</code>.</li>
            <li>Buka <strong>Management › System Configuration</strong> di aplikasi ini → isi Web App URL, API Key, Spreadsheet ID, Folder ID → <em>Simpan & aktifkan backend</em> → <em>Test koneksi</em>.</li>
            <li>Deploy frontend (PWA) ke hosting HTTPS (Firebase Hosting / Cloudflare Pages) dan daftarkan domain ke Web App URL bila perlu.</li>
          </ol>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="4 · Kontrak API (RPC)" />
        <CardBody className="space-y-2 text-[11px] leading-relaxed text-slate-600">
          <p className="font-mono">POST &lt;web-app-url&gt; · Content-Type: text/plain · body: {"{ action, payload, token, apiKey }"} → {"{ ok, data, error }"}</p>
          <p className="font-mono">login · logout · me · bootstrap · changePassword · listProjects · saveProject · deleteProject · listLocations · saveLocation · deleteLocation · listEmployees · saveEmployee · deleteEmployee · listAssignments · saveAssignment · endAssignment · resolveAssignments · issueFaceChallenge · enrollFace · getFaceStatus · revokeFace · verifyAndSubmit · startBreak · stopBreak · listAttendance · listLive · dashboardStats · requestManualAttendance · listManualRequests · decideManualRequest · listLeaveRequests · saveLeaveRequest · decideLeaveRequest · listCorrections · saveCorrection · decideCorrection · savePolicy · listSettings · saveSetting · listAuditLogs · reports</p>
          <p>
            Semua action melakukan: validasi session token, RBAC per peran + scope proyek, rate limiting, LockService
            untuk transaksi absensi, timestamp server, dan penulisan AUDIT_LOG. Frontend tidak pernah dipercaya untuk
            menentukan skor wajah — pencocokan 1:1 dijalankan di backend setelah mendekripsi template.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="5 · Catatan keamanan & batasan (jujur, tidak berlebihan)" />
        <CardBody className="space-y-2 text-[11px] leading-relaxed text-slate-600">
          <ul className="list-inside list-disc space-y-1">
            <li>GPS browser <strong>tidak dapat menjamin</strong> deteksi fake-GPS sempurna. Sistem menghitung risk score (akurasi, fix beku, kecepatan mustahil, koordinat ter-snap) dan menolak/meneruskan ke review manual; untuk assurance lebih tinggi, gunakan MDM/enterprise device policy.</li>
            <li>Liveness aktif diikat nonce server (anti-replay). Anti-spoofing pasif bersifat heuristik; model anti-spoofing khusus di sisi server direkomendasikan untuk tier tertinggi.</li>
            <li>Absensi <strong>dilarang offline</strong> — timestamp server wajib, sehingga tidak ada pengesahan absensi tanpa koneksi.</li>
            <li>Monitoring bersifat <strong>polling</strong> (default 15 detik), bukan real-time push; Apps Script tidak menyediakan websocket.</li>
            <li>Kuota Apps Script/Sheets perlu diperhatikan untuk 50 karyawan (± 100 transaksi/hari) — aman, namun aktifkan backup harian ke folder BACKUP dan arsipkan baris &gt; 90 hari.</li>
            <li>Kepatuhan UU No. 27/2022: consent eksplisit, tujuan terbatas, enkripsi at-rest, akses terbatas, retensi & workflow penghapusan data, absensi manual sebagai alternatif non-biometrik.</li>
          </ul>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="6 · Status fase implementasi" />
        <CardBody className="space-y-1 text-[11px] text-slate-600">
          {[
            "PHASE 1 — Arsitektur, skema database, struktur proyek: selesai",
            "PHASE 2 — Backend Apps Script + API (Code.gs + adapter frontend): selesai",
            "PHASE 3 — Authentication, hashing, RBAC 4 peran, rate limit: selesai",
            "PHASE 4 — Management Portal + Project/Location Management: selesai",
            "PHASE 5 — Employee Portal + Project Assignment: selesai",
            "PHASE 6 — Face verification 1:1 + liveness aktif + vault terenkripsi: selesai",
            "PHASE 7 — GPS geofencing (Haversine), validasi akurasi, anomali lokasi: selesai",
            "PHASE 8 — Flexible Working Hours Engine + kebijakan berlapis: selesai",
            "PHASE 9 — Monitoring (polling), dashboard, 10 laporan + export: selesai",
            "PHASE 10 — PWA installable, offline shell, audit & checklist deployment: selesai",
          ].map((l) => <p key={l}>✅ {l}</p>)}
        </CardBody>
      </Card>
    </div>
  );
}

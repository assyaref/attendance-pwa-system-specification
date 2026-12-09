import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { FaceCapture, FaceWarning, type CaptureResult } from "@/components/FaceCapture";
import { Badge, Button, Card, CardBody, CardHeader, Field, KeyValue, Progress, Textarea } from "@/components/ui";
import { formatDistance, getCurrentPosition, validateGeofence, type GeoHistoryEntry } from "@/lib/geo";
import { jakartaDateTime } from "@/lib/policy";
import type { AssignmentResolution, Attendance, CheckType, FaceVerifyResult, GeoPoint } from "@/lib/types";
import { useApp } from "@/state/AppContext";
import { useAuth } from "@/state/AuthContext";

type Stage = "assignment" | "gps" | "face" | "submitting" | "result" | "result2";

const STAGES: Array<{ id: Stage; label: string }> = [
  { id: "assignment", label: "Proyek" },
  { id: "gps", label: "GPS" },
  { id: "face", label: "Wajah" },
  { id: "result", label: "Liveness" },
  { id: "result2", label: "Terkirim" },
  { id: "result", label: "Terkirim" },
];

export function AttendanceFlow({ type, onClose }: { type: CheckType; onClose: () => void }) {
  const api = getApi().adapter;
  const { employee, user } = useAuth();
  const { pushToast, refreshAttendance, refreshLive, refreshCore, settingNum } = useApp();

  const [stage, setStage] = useState<Stage>("assignment");
  const [resolution, setResolution] = useState<AssignmentResolution | null>(null);
  const [selected, setSelected] = useState<AssignmentResolution["options"][number] | null>(null);
  const [today, setToday] = useState<Attendance | null>(null);
  const [geo, setGeo] = useState<GeoPoint | null>(null);
  const [geoResult, setGeoResult] = useState<ReturnType<typeof validateGeofence> | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fixLog, setFixLog] = useState<string[]>([]);
  const [history, setHistory] = useState<GeoHistoryEntry[]>([]);
  const [nonce, setNonce] = useState("");
  const [challenges, setChallenges] = useState<string[]>([]);
  const [result, setResult] = useState<FaceVerifyResult | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadToday = useCallback(async () => {
    try {
      const rows = await api.listAttendance({ employee_id: employee?.employee_id });
      const date = jakartaDateTime().slice(0, 10);
      const rec = rows.find((r) => r.attendance_date === date && r.project_id === selected?.project_id);
      setToday(rec ?? null);
    } catch {
      setToday(null);
    }
  }, [api, employee?.employee_id, selected?.project_id]);

  useEffect(() => {
    (async () => {
      if (!employee) return;
      try {
        const res = await api.resolveAssignments(employee.employee_id);
        setResolution(res);
        if (res.options.length === 1) setSelected(res.options[0]);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [api, employee]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  const stageIndex = useMemo(() => {
    switch (stage) {
      case "assignment":
        return 0;
      case "gps":
        return 1;
      case "face":
        return 2;
      case "submitting":
        return 4;
      default:
        return 4;
    }
  }, [stage]);

  const acquireFix = useCallback(async () => {
    if (!selected) return;
    setFixing(true);
    setFixLog([]);
    setError("");
    try {
      const target = Math.min(selected.max_accuracy_m, settingNum("gps.default_max_accuracy", 45));
      const point = await getCurrentPosition({ timeout: 20000 });
      const log: GeoHistoryEntry[] = [...history, { latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, timestamp: point.timestamp ?? Date.now() }];
      setHistory(log.slice(-8));
      setGeo(point);
      const ctx = { history: log.slice(-8), lastFixAgeMs: Date.now() - (point.timestamp ?? Date.now()) };
      const res = validateGeofence(point, {
        latitude: selected.latitude,
        longitude: selected.longitude,
        geofence_radius_m: selected.radius_m,
        max_gps_accuracy_m: selected.max_accuracy_m,
        name: selected.location_name,
      }, ctx);
      setGeoResult(res);
      if (!res.accuracy_ok && res.within) {
        setFixLog((l) => [...l, `Akurasi ${point.accuracy.toFixed(0)} m masih di atas batas ${target} m. Mencoba fix berikutnya…`]);
        await new Promise((r) => setTimeout(r, 1500));
        const second = await getCurrentPosition({ timeout: 20000 });
        const log2 = [...log, { latitude: second.latitude, longitude: second.longitude, accuracy: second.accuracy, timestamp: second.timestamp ?? Date.now() }];
        setHistory(log2.slice(-8));
        setGeo(second);
        const res2 = validateGeofence(second, {
          latitude: selected.latitude,
          longitude: selected.longitude,
          geofence_radius_m: selected.radius_m,
          max_gps_accuracy_m: selected.max_accuracy_m,
          name: selected.location_name,
        }, { history: log2.slice(-8), lastFixAgeMs: Date.now() - (second.timestamp ?? Date.now()) });
        setGeoResult(res2);
        setGeo(second);
        if (!res2.ok) {
          setFixLog((l) => [...l, res2.reason]);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFixing(false);
    }
  }, [history, selected, settingNum]);

  const beginFace = useCallback(async () => {
    if (!employee || !selected) return;
    setBusy(true);
    try {
      const ch = await api.issueFaceChallenge(employee.employee_id, type);
      setNonce(ch.nonce);
      setChallenges(ch.challenges);
      setStage("face");
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menerbitkan tantangan liveness", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, employee, pushToast, type, selected]);

  const submit = useCallback(
    async (cap: CaptureResult) => {
      if (!employee || !selected || !geo) return;
      setStage("submitting");
      try {
        const res = await api.verifyAndSubmit({
          employee_id: employee.employee_id,
          project_id: selected.project_id,
          location_id: selected.location_id,
          type,
          embedding: cap.embedding,
          client_hint_score: cap.quality,
          liveness: {
            verified: cap.liveness.verified,
            score: cap.liveness.score,
            challenges: cap.liveness.challenges,
            nonce,
            frames: cap.liveness.frames,
            duration_ms: cap.liveness.duration_ms,
          },
          geo,
          evidence_frame: cap.evidence,
          client_nonce: crypto.randomUUID(),
          device_id: await crypto.subtle
            .digest("SHA-256", new TextEncoder().encode(navigator.userAgent))
            .then((b) => Array.from(new Uint8Array(b)).slice(0, 6).map((x) => x.toString(16).padStart(2, "0")).join(""))
            .catch(() => "unknown"),
        });
        setResult(res);
        setStage("result");
        if (res.accepted) {
          pushToast({ kind: "success", title: type === "CHECK_IN" ? "Check-in berhasil" : "Check-out berhasil", detail: res.reason });
          void refreshAttendance();
          void refreshLive();
          void refreshCore();
          void loadToday();
        } else {
          pushToast({ kind: "error", title: "Absensi tidak disahkan", detail: res.reason });
        }
      } catch (e) {
        pushToast({ kind: "error", title: "Gagal mengirim absensi", detail: (e as Error).message });
        setResult({ accepted: false, reason: (e as Error).message, code: "PERMISSION_DENIED" });
        setStage("result");
      }
    },
    [employee, geo, loadToday, nonce, pushToast, refreshAttendance, refreshCore, refreshLive, selected, type]
  );

  const submitManual = useCallback(async () => {
    if (!employee || !selected) return;
    setBusy(true);
    try {
      const rec = await api.requestManualAttendance({
        employee_id: employee.employee_id,
        project_id: selected.project_id,
        location_id: selected.location_id,
        attendance_date: jakartaDateTime().slice(0, 10),
        requested_type: type,
        requested_at: new Date().toISOString(),
        distance_m: geoResult ? Math.round(geoResult.distance_m) : null,
        reason: reason || (geoResult ? geoResult.reason : "Permintaan manual oleh karyawan"),
      });
      pushToast({ kind: "success", title: "Pengajuan manual terkirim", detail: `ID ${rec.request_id} menunggu persetujuan HR/Project Manager.` });
      setReason("");
      onClose();
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal mengirim pengajuan", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, employee, geoResult, onClose, pushToast, reason, selected, type]);

  if (!employee || !user) return null;
  const checkedIn = !!today?.check_in;
  const checkedOut = !!today?.check_out;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{type === "CHECK_IN" ? "Check-in" : "Check-out"} Absensi</h2>
          <p className="text-xs text-slate-500">{jakartaDateTime()} · {user.role}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>Tutup</Button>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-1">
          {STAGES.map((s, i) => (
            <div key={s.id} className="flex flex-1 flex-col items-center gap-1">
              <div className="flex w-full items-center">
                <span className={`h-1.5 flex-1 rounded-full ${i <= stageIndex ? "bg-indigo-600" : "bg-slate-200"}`} />
              </div>
              <span className={`text-[10px] ${i <= stageIndex ? "font-semibold text-indigo-700" : "text-slate-400"}`}>{s.label}</span>
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-5">
          <StagePill label="Project Verified" ok={!!selected} />
          <StagePill label="GPS Verified" ok={!!geoResult?.ok} warn={!!geoResult && !geoResult.accuracy_ok} />
          <StagePill label="Face Verified" ok={result?.accepted === true} warn={result?.code === "FACE_LOW_SCORE"} />
          <StagePill label="Liveness Verified" ok={stage === "result" && result?.accepted === true} />
          <StagePill label="Attendance Submitted" ok={result?.accepted === true} />
        </div>
      </div>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

      {stage === "assignment" && (
        <Card>
          <CardHeader title="1 · Verifikasi penugasan" description="Karyawan hanya dapat absensi pada lokasi penugasan aktif. project_id dari luar penugasan akan ditolak backend." />
          <CardBody className="space-y-3">
            {resolution === null && <p className="text-sm text-slate-500">Memuat penugasan…</p>}
            {resolution && !resolution.ok && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{resolution.reason}</div>
            )}
            {resolution?.options.map((o) => (
              <button
                key={o.assignment_id}
                onClick={() => setSelected(o)}
                className={`w-full rounded-xl border px-3 py-2 text-left transition-colors ${selected?.assignment_id === o.assignment_id ? "border-indigo-500 bg-indigo-50" : "border-slate-200 hover:bg-slate-50"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{o.project_name}</p>
                  <Badge tone={selected?.assignment_id === o.assignment_id ? "indigo" : "slate"}>{o.project_code}</Badge>
                </div>
                <p className="text-xs text-slate-500">{o.location_name} · radius {formatDistance(o.radius_m)} · akurasi maks {o.max_accuracy_m} m</p>
              </button>
            ))}
            {resolution?.options.length === 1 && <p className="text-[11px] text-slate-500">Satu penugasan aktif dipilih otomatis.</p>}
            <Button className="w-full" disabled={!selected} onClick={() => setStage("gps")}>
              Lanjut ke verifikasi lokasi
            </Button>
          </CardBody>
        </Card>
      )}

      {stage === "gps" && selected && (
        <Card>
          <CardHeader
            title="2 · Verifikasi GPS & geofence"
            description={`Lokasi kerja: ${selected.location_name} · radius ${formatDistance(selected.radius_m)}`}
          />
          <CardBody className="space-y-3">
            {!geo && (
              <Button className="w-full" onClick={acquireFix} disabled={fixing}>
                {fixing ? "Mengambil lokasi…" : "Izinkan & ambil lokasi GPS"}
              </Button>
            )}
            {fixLog.map((l, i) => (
              <p key={i} className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-800">{l}</p>
            ))}
            {geo && geoResult && (
              <>
                <KeyValue
                  items={[
                    { label: "Latitude", value: geo.latitude.toFixed(6) },
                    { label: "Longitude", value: geo.longitude.toFixed(6) },
                    { label: "Akurasi GPS", value: `${geoResult.accuracy_m.toFixed(0)} m (maks ${geoResult.accuracy_required_m} m)` },
                    { label: "Jarak ke lokasi", value: `${formatDistance(geoResult.distance_m)} / radius ${formatDistance(geoResult.radius_m)}` },
                    { label: "Dalam geofence", value: <Badge tone={geoResult.within ? "green" : "red"}>{geoResult.within ? "YA" : "TIDAK"}</Badge> },
                    { label: "Risiko lokasi", value: <Badge tone={geoResult.risk_score >= 60 ? "red" : geoResult.risk_flags.length ? "amber" : "green"}>{geoResult.risk_score} / 100</Badge> },
                  ]}
                />
                {geoResult.risk_flags.length > 0 && (
                  <p className="text-[11px] text-slate-500">Penanda: {geoResult.risk_flags.join(", ")}</p>
                )}
                <p className={`rounded-xl px-3 py-2 text-xs ${geoResult.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>{geoResult.reason}</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button className="flex-1" disabled={!geoResult.ok} onClick={beginFace}>
                    Lanjut ke verifikasi wajah
                  </Button>
                  <Button variant="outline" onClick={acquireFix} disabled={fixing}>Ambil ulang lokasi</Button>
                </div>
                {!geoResult.ok && settingNum("gps.allow_manual_fallback", 1) === 1 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-semibold text-slate-700">Pengajuan absensi manual</p>
                    <Field label="Alasan (wajib untuk audit)">
                      <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: berada di area basement, sinyal GPS terhalang…" />
                    </Field>
                    <Button variant="subtle" className="w-full" onClick={submitManual} disabled={busy || reason.trim().length < 5}>
                      Kirim pengajuan ke management
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardBody>
        </Card>
      )}

      {stage === "face" && selected && (
        <Card>
          <CardHeader
            title="3 · Face verification 1:1 + liveness aktif"
            description={type === "CHECK_IN" ? (checkedIn ? "Check-in sudah tercatat hari ini." : "Ambil wajah menghadap kamera depan") : (!checkedIn ? "Belum ada check-in — check-out akan ditolak." : checkedOut ? "Check-out sudah dilakukan." : "Ambil wajah untuk check-out")}
          />
          <CardBody>
            <FaceCapture
              mode="verify"
              challenges={challenges}
              nonce={nonce}
              onDone={submit}
              onCancel={() => setStage("gps")}
            />
            <FaceWarning className="mt-3" />
          </CardBody>
        </Card>
      )}

      {stage === "submitting" && (
        <Card>
          <CardBody className="space-y-3 text-center">
            <p className="text-sm font-medium text-slate-700">Mengirim embedding & data lokasi ke backend…</p>
            <Progress value={0.6} />
            <p className="text-[11px] text-slate-500">
              Server mendekripsi template biometrik, melakukan pencocokan 1:1, memvalidasi geofence & penugasan, lalu mencatat timestamp server.
            </p>
          </CardBody>
        </Card>
      )}

      {stage === "result" && result && (
        <Card>
          <CardHeader title="4 · Hasil absensi" description={result.code} />
          <CardBody className="space-y-3">
            <p className={`rounded-xl px-3 py-2 text-sm ${result.accepted ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>
              {result.reason}
            </p>
            {result.attendance && (
              <KeyValue
                items={[
                  { label: "Attendance ID", value: <span className="font-mono text-xs">{result.attendance.attendance_id}</span> },
                  { label: "Check-in", value: result.attendance.check_in ? jakartaDateTime(new Date(result.attendance.check_in)) : "-" },
                  { label: "Status", value: <Badge tone={result.attendance.attendance_status === "PRESENT" ? "green" : "amber"}>{result.attendance.attendance_status}</Badge> },
                  { label: "Face match", value: result.attendance.face_match_score?.toFixed(3) ?? "-" },
                  { label: "Geofence", value: <Badge tone={result.attendance.geofence_verified ? "green" : "red"}>{result.attendance.geofence_verified ? "OK" : "FAIL"}</Badge> },
                  { label: "Jam efektif", value: `${result.attendance.effective_working_hours} j` },
                ]}
              />
            )}
            {!result.accepted && result.manual_request_id && (
              <p className="text-[11px] text-slate-600">Pengajuan manual <strong>{result.manual_request_id}</strong> telah dibuat otomatis dan menunggu persetujuan.</p>
            )}
            <div className="flex gap-2">
              <Button className="flex-1" onClick={onClose}>Selesai</Button>
              {!result.accepted && result.code === "FACE_LOW_SCORE" && (
                <Button variant="outline" onClick={() => setStage("face")}>Ulangi verifikasi wajah</Button>
              )}
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function StagePill({ label, ok, warn }: { label: string; ok: boolean; warn?: boolean }) {
  return (
    <span className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-center text-[10px] font-medium ${ok ? "bg-emerald-50 text-emerald-700" : warn ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500"}`}>
      {ok ? "✓" : warn ? "!" : "·"} {label}
    </span>
  );
}

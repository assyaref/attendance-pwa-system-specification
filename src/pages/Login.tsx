import { useState } from "react";
import { DEMO_ACCOUNTS } from "@/lib/store";
import { Badge, Button, Card, CardBody, Field, Input, Select } from "@/components/ui";
import { useAuth } from "@/state/AuthContext";
import { getApi } from "@/api";

export function Login() {
  const { login, backendMode } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-4">
      <div className="grid w-full max-w-4xl gap-4 lg:grid-cols-[1.1fr_1fr]">
        <div className="hidden flex-col justify-between rounded-3xl bg-white/5 p-6 text-white lg:flex">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-indigo-200">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500 text-white">AP</span>
              Attendance Pro
            </div>
            <h1 className="mt-6 text-3xl font-semibold leading-tight">
              Multi-Project Face Verification &amp; GPS Geofencing Attendance
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Absensi 50 karyawan pada beberapa lokasi proyek dengan verifikasi wajah 1:1, geofence Haversine,
              jam kerja fleksibel, dan audit trail lengkap.
            </p>
          </div>
          <ul className="space-y-2 text-xs text-slate-300">
            <li>• Face template terenkripsi AES-256-GCM di vault backend</li>
            <li>• Liveness aktif diikat nonce server (anti-replay)</li>
            <li>• Geofence + batas akurasi GPS per lokasi kerja</li>
            <li>• Timestamp server, LockService, RBAC 4 peran</li>
            <li>• Kepatuhan UU No. 27 Tahun 2022 (data pribadi)</li>
          </ul>
        </div>

        <Card className="border-white/10">
          <CardBody className="space-y-4 p-5 sm:p-6">
            <div className="lg:hidden">
              <h1 className="text-lg font-semibold text-slate-900">Attendance Pro</h1>
              <p className="text-xs text-slate-500">Face verification & GPS geofencing attendance</p>
            </div>
            <form onSubmit={submit} className="space-y-3">
              <Field label="Username / email">
                <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" autoComplete="username" />
              </Field>
              <Field label="Password">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" />
              </Field>
              {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
              <Button type="submit" className="w-full" size="lg" disabled={busy || !username || !password}>
                {busy ? "Memverifikasi…" : "Masuk"}
              </Button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Akun demo (klik untuk mengisi)</p>
              <div className="space-y-1.5">
                {DEMO_ACCOUNTS.map((a) => (
                  <button
                    key={a.username}
                    onClick={() => {
                      setUsername(a.username);
                      setPassword(a.password);
                    }}
                    className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left text-xs hover:bg-indigo-50"
                  >
                    <span className="font-mono">{a.username}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-slate-400">{a.password}</span>
                      <Badge tone={a.role === "SUPER_ADMIN" ? "red" : a.role === "HR" ? "violet" : a.role === "PROJECT_MANAGER" ? "blue" : "green"}>
                        {a.role}
                      </Badge>
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Karyawan lain login dengan <code>emp.emp0001</code> … password awal <code>Pro@2026</code> (wajib diganti saat login pertama).
              </p>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                Backend: <Badge tone={backendMode === "GAS" ? "green" : "amber"}>{backendMode}</Badge>
              </span>
              <Select
                className="h-8 max-w-[140px] py-0 text-[11px]"
                value=""
                onChange={() => undefined}
                aria-label="timezone"
              >
                <option value="">Asia/Jakarta (UTC+7)</option>
              </Select>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-400">
              Absensi offline tidak disahkan. Password di-hash PBKDF2-SHA256 (60k iterasi) dengan salt unik per pengguna.
              Percobaan login gagal dibatasi dan akun terkunci sementara.
            </p>
            <p className="text-[10px] text-slate-400">
              Backend aktif: {getApi().reason}
            </p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

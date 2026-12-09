import { useState } from "react";
import { DEMO_ACCOUNTS } from "@/lib/store";
import { Badge, Button, Field, Input } from "@/components/ui";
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
    <div className="flex min-h-screen bg-[#F5F7FB]">
      <div className="hidden w-[48%] flex-col justify-between bg-[#142B4A] p-10 text-white lg:flex xl:p-14">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-lg shadow-blue-900/30">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>
            </div>
            <div>
              <p className="text-base font-bold tracking-[-0.01em]">Attendance Pro</p>
              <p className="text-[11px] text-[#8FA6C2]">Enterprise Attendance Management</p>
            </div>
          </div>
          <div className="mt-16 max-w-lg">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#7DD3FC]">Secure workforce attendance</p>
            <h1 className="mt-4 text-4xl font-bold leading-[1.15] tracking-[-0.03em] text-white xl:text-[44px]">
              Kehadiran tim, terverifikasi & terpercaya.
            </h1>
            <p className="mt-5 max-w-md text-sm leading-7 text-[#B7C9DD]">
              Kelola absensi multi-proyek dengan verifikasi wajah 1:1, GPS geofencing per lokasi kerja, jam kerja fleksibel, dan audit trail lengkap dalam satu platform.
            </p>
          </div>
          <div className="mt-10 grid max-w-md grid-cols-2 gap-3">
            {[
              { t: "Face Verification", d: "Pencocokan 1:1 + liveness" },
              { t: "GPS Geofencing", d: "Radius per lokasi proyek" },
              { t: "Flexible Hours", d: "Kebijakan jam kerja adaptif" },
              { t: "Audit Trail", d: "Jejak aksi lengkap & aman" },
            ].map((f) => (
              <div key={f.t} className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                <p className="text-sm font-semibold text-white">{f.t}</p>
                <p className="mt-1 text-[11px] text-[#9AB0C9]">{f.d}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-[#7F97B3]">© 2026 Attendance Pro. Data pribadi diproses sesuai UU No. 27 Tahun 2022.</p>
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-[440px]">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#142B4A] text-white">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>
              </div>
              <div>
                <p className="text-base font-bold text-[#172033]">Attendance Pro</p>
                <p className="text-[11px] text-[#64748B]">Enterprise Attendance</p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5EAF1] bg-white p-6 shadow-[0_1px_2px_rgba(20,43,74,0.04),0_12px_32px_rgba(20,43,74,0.04)] sm:p-8">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#2563EB]">Selamat datang</p>
              <h2 className="mt-2 text-2xl font-bold tracking-[-0.02em] text-[#172033]">Masuk ke akun Anda</h2>
              <p className="mt-2 text-sm text-[#64748B]">Gunakan kredensial yang diberikan administrator.</p>
            </div>

            <form onSubmit={submit} className="mt-6 space-y-4">
              <Field label="Username / email">
                <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="nama pengguna" autoComplete="username" className="h-11" />
              </Field>
              <Field label="Password">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Masukkan password" autoComplete="current-password" className="h-11" />
              </Field>
              {error && <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C]">{error}</div>}
              <Button type="submit" className="h-11 w-full" disabled={busy || !username || !password}>
                {busy ? "Memverifikasi..." : "Masuk"}
              </Button>
            </form>

            <div className="mt-6 border-t border-[#EEF2F6] pt-5">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">Akun demo</p>
                <span className="text-[11px] text-[#94A3B8]">Klik untuk mengisi</span>
              </div>
              <div className="space-y-1.5">
                {DEMO_ACCOUNTS.map((a) => (
                  <button key={a.username} type="button"
                    onClick={() => { setUsername(a.username); setPassword(a.password); }}
                    className="flex w-full items-center justify-between rounded-lg border border-[#EDF2F7] bg-[#FAFBFC] px-3 py-2 text-left text-xs transition-colors hover:border-[#BFDBFE] hover:bg-[#F8FAFF]">
                    <span className="font-medium text-[#172033]">{a.username}</span>
                    <span className="flex items-center gap-2">
                      <span className="hidden font-mono text-[10px] text-[#94A3B8] sm:inline">{a.password}</span>
                      <Badge tone={a.role === "SUPER_ADMIN" ? "red" : a.role === "HR" ? "violet" : a.role === "PROJECT_MANAGER" ? "blue" : "green"}>{a.role}</Badge>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between rounded-lg bg-[#F8FAFC] px-3 py-2.5 text-[11px] text-[#64748B]">
              <span>Backend</span>
              <Badge tone={backendMode === "GAS" ? "green" : "amber"}>{backendMode === "GAS" ? "Google Apps Script" : "Local Engine"}</Badge>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#94A3B8]">{getApi().reason}</p>
          </div>

          <p className="mt-5 text-center text-[11px] text-[#94A3B8]">Absensi offline tidak disahkan. Timestamp diverifikasi server.</p>
        </div>
      </div>
    </div>
  );
}

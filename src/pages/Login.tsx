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
  const [showDemo, setShowDemo] = useState(false);
  const [forgot, setForgot] = useState(false);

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
    <div className="min-h-screen bg-[#F3F6FB] px-4 py-6 text-[#172033]">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-[430px] items-center justify-center">
        <div className="w-full">
          <div className="mb-8 px-1 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#142B4A] text-white shadow-sm">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>
            </div>
            <p className="text-[12px] font-semibold tracking-[0.12em] text-[#2563EB] uppercase">Attendance Pro</p>
            <h1 className="mt-3 text-[32px] font-bold leading-tight tracking-[-0.02em] text-[#142B4A]">Masuk Aplikasi</h1>
            <p className="mt-3 text-sm leading-6 text-[#64748B]">Silahkan isi formulir dibawah sesuai akun anda</p>
          </div>

          <div className="rounded-[24px] border border-[#E5EAF1] bg-white p-6 shadow-[0_8px_24px_rgba(20,43,74,0.06)]">
            <form onSubmit={submit} className="space-y-5">
              <Field label="Nama pengguna">
                <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Masukkan nama pengguna" autoComplete="username" className="h-12 rounded-xl border-[#D7E1EE] bg-[#FBFCFE] px-4 text-[15px]" />
              </Field>
              <Field label="Kata sandi">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Masukkan kata sandi" autoComplete="current-password" className="h-12 rounded-xl border-[#D7E1EE] bg-[#FBFCFE] px-4 text-[15px]" />
              </Field>

              <div className="flex items-center justify-end">
                <button type="button" onClick={() => setForgot((v) => !v)} className="text-sm font-medium text-[#2563EB] hover:text-[#1D4FD7]">
                  Lupa Kata Sandi
                </button>
              </div>

              {forgot && (
                <div className="rounded-xl border border-[#DCEAFE] bg-[#F3F8FF] px-4 py-3 text-xs leading-5 text-[#35557A]">
                  Hubungi administrator / HR untuk reset kata sandi akun Anda.
                </div>
              )}

              {error && <p className="rounded-xl border border-[#F3D2D2] bg-[#FBF1F1] px-4 py-3 text-sm text-[#B83A3A]">{error}</p>}

              <Button type="submit" className="h-12 w-full rounded-xl bg-[#1F5EFF] text-[15px] font-semibold text-white hover:bg-[#1A52E0]" disabled={busy || !username || !password}>
                {busy ? "Memproses..." : "Masuk"}
              </Button>
            </form>

            <div className="mt-6 flex items-center justify-between gap-3 border-t border-[#EDF1F6] pt-4 text-[11px] text-[#64748B]">
              <span>Status koneksi</span>
              <Badge tone={backendMode === "GAS" ? "green" : "amber"}>{backendMode === "GAS" ? "Online (Sheets)" : "Mode lokal"}</Badge>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-[#E5EAF1] bg-white/80 p-4">
            <button type="button" onClick={() => setShowDemo((v) => !v)} className="flex w-full items-center justify-between text-left">
              <span className="text-xs font-semibold text-[#172033]">Akun demo</span>
              <span className="text-[11px] text-[#2563EB]">{showDemo ? "Sembunyikan" : "Tampilkan"}</span>
            </button>
            {showDemo && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((a) => (
                  <button key={a.username} type="button" onClick={() => { setUsername(a.username); setPassword(a.password); setError(""); }}
                    className="rounded-xl border border-[#E5EAF1] bg-[#F8FAFC] px-3 py-2.5 text-left hover:border-[#B9D2F7] hover:bg-[#F3F8FF]">
                    <p className="text-xs font-semibold text-[#172033]">{a.username}</p>
                    <p className="mt-0.5 text-[10px] text-[#64748B]">{a.role.replace("_", " ")}</p>
                  </button>
                ))}
              </div>
            )}
            <p className="mt-3 text-[11px] leading-5 text-[#7B8A9D]">Backend: {getApi().reason}.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

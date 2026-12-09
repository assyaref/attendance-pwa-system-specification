import { useCallback, useEffect, useMemo, useState } from "react";
import { getApi } from "@/api";
import { Login } from "@/pages/Login";
import { EmployeePortal } from "@/pages/employee/EmployeePortal";
import { FaceEnrollment, MyAttendance, MyProfile, MyRequests } from "@/pages/employee/EmployeePages";
import { MgmtDashboard } from "@/pages/management/MgmtDashboard";
import { ProjectsPage } from "@/pages/management/ProjectsPage";
import { PeoplePage } from "@/pages/management/PeoplePage";
import { AttendanceOps } from "@/pages/management/AttendanceOps";
import { ReportsPage } from "@/pages/management/ReportsPage";
import { AuditLogPage, DeploymentDocsPage, SystemSettingsPage, WorkingPolicyPage } from "@/pages/management/SettingsPages";
import { Badge, Button, Card, CardBody, Dialog, Field, Input, Skeleton, Toaster } from "@/components/ui";
import { jakartaDate, jakartaDateTime } from "@/lib/policy";
import { AppProvider, useApp } from "@/state/AppContext";
import { AuthProvider, useAuth } from "@/state/AuthContext";

const EMPLOYEE_ROUTES = [
  { id: "emp-home", label: "Absensi", glyph: "🏠" },
  { id: "emp-face", label: "Wajah", glyph: "🧑" },
  { id: "emp-history", label: "Riwayat", glyph: "📅" },
  { id: "emp-requests", label: "Pengajuan", glyph: "📝" },
  { id: "emp-profile", label: "Profil", glyph: "⚙️" },
];

const MGMT_ROUTES = [
  { id: "mgmt-dashboard", label: "Dashboard", glyph: "📊" },
  { id: "mgmt-projects", label: "Proyek", glyph: "🏗️" },
  { id: "mgmt-people", label: "Karyawan", glyph: "👥" },
  { id: "mgmt-log", label: "Absensi & Approval", glyph: "🗂️" },
  { id: "mgmt-reports", label: "Laporan", glyph: "📈" },
  { id: "mgmt-policy", label: "Working Policy", glyph: "⏱️" },
  { id: "mgmt-audit", label: "Audit Trail", glyph: "🔍" },
  { id: "mgmt-system", label: "Sistem", glyph: "🛠️" },
  { id: "mgmt-docs", label: "Deployment", glyph: "📘" },
];

function useHashRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, "") || "emp-home";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = useCallback((r: string) => {
    window.location.hash = `#/${r}`;
    setRoute(r);
  }, []);
  return { route, navigate };
}

function Shell() {
  const { user, employee, logout, can } = useAuth();
  const { toast } = useApp();
  const { route, navigate } = useHashRoute();
  const [portal, setPortal] = useState<"employee" | "management">("employee");
  const [installEvent, setInstallEvent] = useState<{ prompt: () => Promise<void> } | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ old: "", next: "", confirm: "" });
  const api = useMemo(() => getApi().adapter, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", handler);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const isManager = user?.role === "SUPER_ADMIN" || user?.role === "HR" || user?.role === "PROJECT_MANAGER";
  const routes = portal === "management" ? MGMT_ROUTES : EMPLOYEE_ROUTES;
  const active = routes.some((r) => r.id === route) ? route : routes[0].id;

  const changePassword = async () => {
    try {
      if (pwd.next !== pwd.confirm) throw new Error("Konfirmasi password tidak sama.");
      await api.changePassword(pwd.old, pwd.next);
      setPwdOpen(false);
      setPwd({ old: "", next: "", confirm: "" });
    } catch (e) {
      alert((e as Error).message);
    }
  };

  if (!user || !employee) return null;

  const page = (() => {
    if (portal === "management") {
      switch (active) {
        case "mgmt-dashboard":
          return <MgmtDashboard onNavigate={navigate} />;
        case "mgmt-projects":
          return <ProjectsPage />;
        case "mgmt-people":
          return <PeoplePage />;
        case "mgmt-log":
          return <AttendanceOps />;
        case "mgmt-reports":
          return <ReportsPage />;
        case "mgmt-policy":
          return <WorkingPolicyPage />;
        case "mgmt-audit":
          return can("audit.read") ? <AuditLogPage /> : <Card><CardBody>Akses ditolak.</CardBody></Card>;
        case "mgmt-system":
          return <SystemSettingsPage />;
        case "mgmt-docs":
          return <DeploymentDocsPage />;
        default:
          return <MgmtDashboard onNavigate={navigate} />;
      }
    }
    switch (active) {
      case "emp-face":
        return <FaceEnrollment />;
      case "emp-history":
        return <MyAttendance />;
      case "emp-requests":
        return <MyRequests />;
      case "emp-profile":
        return <MyProfile />;
      default:
        return <EmployeePortal onNavigate={navigate} />;
    }
  })();

  return (
    <div className="min-h-screen bg-slate-100">
      {!online && (
        <div className="sticky top-0 z-40 bg-amber-500 px-3 py-1.5 text-center text-xs font-medium text-white">
          Mode offline — absensi tidak dapat disahkan karena timestamp server wajib. Halaman terakhir tetap dapat dilihat dari cache.
        </div>
      )}

      <div className="mx-auto flex w-full max-w-7xl">
        {/* desktop sidebar */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="border-b border-slate-100 px-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Attendance Pro</p>
            <p className="mt-1 text-xs text-slate-500">{jakartaDate()} · Asia/Jakarta</p>
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto p-3">
            {isManager && (
              <div className="mb-2 flex gap-1 rounded-xl bg-slate-100 p-1">
                {(["employee", "management"] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setPortal(p);
                      navigate(p === "management" ? "mgmt-dashboard" : "emp-home");
                    }}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium ${portal === p ? "bg-white shadow-sm" : "text-slate-500"}`}
                  >
                    {p === "employee" ? "Portal Karyawan" : "Portal Management"}
                  </button>
                ))}
              </div>
            )}
            {routes.map((r) => (
              <button
                key={r.id}
                onClick={() => navigate(r.id)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors ${
                  active === r.id ? "bg-indigo-50 font-semibold text-indigo-700" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span>{r.glyph}</span>
                {r.label}
              </button>
            ))}
          </nav>
          <div className="border-t border-slate-100 p-3 text-xs">
            <p className="font-medium text-slate-800">{employee.full_name}</p>
            <p className="text-slate-500">{user.role}</p>
            <div className="mt-2 flex flex-col gap-1">
              {installEvent && (
                <Button size="sm" variant="outline" onClick={() => void installEvent.prompt()}>Install aplikasi</Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setPwdOpen(true)}>Ganti password</Button>
              <Button size="sm" variant="ghost" onClick={() => void logout()}>Keluar</Button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 pb-24 lg:pb-8">
          {/* mobile header */}
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 px-4 py-2.5 backdrop-blur lg:hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">{employee.full_name}</p>
                <p className="text-[11px] text-slate-500">{user.role} · {jakartaDateTime().slice(11, 16)}</p>
              </div>
              <div className="flex items-center gap-1">
                {isManager && (
                  <Button
                    size="sm"
                    variant={portal === "management" ? "default" : "outline"}
                    onClick={() => {
                      const next = portal === "management" ? "employee" : "management";
                      setPortal(next);
                      navigate(next === "management" ? "mgmt-dashboard" : "emp-home");
                    }}
                  >
                    {portal === "management" ? "Karyawan" : "Management"}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => void logout()}>Keluar</Button>
              </div>
            </div>
          </header>

          <div className="px-3 py-4 sm:px-5 sm:py-6">{page}</div>
        </main>
      </div>

      {/* mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-lg">
          {routes.map((r) => (
            <button
              key={r.id}
              onClick={() => navigate(r.id)}
              className={`flex flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[10px] ${active === r.id ? "font-semibold text-indigo-700" : "text-slate-500"}`}
            >
              <span className="text-base leading-none">{r.glyph}</span>
              {r.label}
            </button>
          ))}
        </div>
      </nav>

      <Dialog
        open={pwdOpen || user.must_change_password}
        onClose={() => setPwdOpen(false)}
        title={user.must_change_password ? "Wajib ganti password" : "Ganti password"}
        description="Password minimal 8 karakter dengan huruf besar dan angka."
        footer={
          <>
            <Button variant="outline" onClick={() => setPwdOpen(false)}>Nanti</Button>
            <Button onClick={() => void changePassword()} disabled={pwd.old.length < 4 || pwd.next.length < 8}>Simpan</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Password lama"><Input type="password" value={pwd.old} onChange={(e) => setPwd((p) => ({ ...p, old: e.target.value }))} /></Field>
          <Field label="Password baru"><Input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} /></Field>
          <Field label="Konfirmasi"><Input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} /></Field>
        </div>
      </Dialog>

      <Toaster />
      {toast.length === 0 && null}
      <div className="hidden">
        <Badge>cache</Badge>
        <Skeleton />
      </div>
    </div>
  );
}

function Gate() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
          <p className="text-xs text-slate-500">Menyiapkan Attendance Pro…</p>
        </div>
      </div>
    );
  }
  return user ? <Shell /> : <Login />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppProvider>
        <Gate />
        <Toaster />
      </AppProvider>
    </AuthProvider>
  );
}

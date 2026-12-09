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
import { Button, Card, CardBody, Dialog, Field, Input, Toaster } from "@/components/ui";
import { I } from "@/components/icons";
import { jakartaDate, jakartaDateTime } from "@/lib/policy";
import { AppProvider, useApp } from "@/state/AppContext";
import { AuthProvider, useAuth } from "@/state/AuthContext";
import { cn } from "@/utils/cn";

type RouteDef = { id: string; label: string; icon: (p: any) => any; section?: string };

const EMPLOYEE_ROUTES: RouteDef[] = [
  { id: "emp-home", label: "Beranda", icon: I.home },
  { id: "emp-history", label: "Laporan", icon: I.history },
  { id: "emp-requests", label: "Notifikasi", icon: I.bell },
  { id: "emp-profile", label: "Informasi", icon: I.fileText },
  { id: "emp-face", label: "Wajah", icon: I.scanFace },
];

const MGMT_ROUTES: RouteDef[] = [
  { id: "mgmt-dashboard", label: "Dashboard", icon: I.dashboard, section: "Utama" },
  { id: "mgmt-people", label: "Employees", icon: I.users, section: "Utama" },
  { id: "mgmt-projects", label: "Projects & Locations", icon: I.building, section: "Utama" },
  { id: "mgmt-log", label: "Attendance & Approvals", icon: I.clipboard, section: "Operasional" },
  { id: "mgmt-policy", label: "Working Policy", icon: I.clock, section: "Operasional" },
  { id: "mgmt-reports", label: "Reports", icon: I.chart, section: "Operasional" },
  { id: "mgmt-audit", label: "Audit Logs", icon: I.shield, section: "Sistem" },
  { id: "mgmt-system", label: "Settings", icon: I.settings, section: "Sistem" },
  { id: "mgmt-docs", label: "Deployment Guide", icon: I.doc, section: "Sistem" },
];

function useHashRoute(fallback: string) {
  const read = () => window.location.hash.replace(/^#\/?/, "") || fallback;
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [fallback]);
  const navigate = useCallback((r: string) => { window.location.hash = `#/${r}`; setRoute(r); }, []);
  return { route, navigate };
}

function Brand({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3", compact && "gap-2")}> 
      <div className={cn("flex shrink-0 items-center justify-center rounded-xl text-white shadow-sm", compact ? "h-9 w-9 bg-[#2563EB]" : "h-10 w-10 bg-[#2563EB]") }>
        <svg width={compact ? 18 : 20} height={compact ? 18 : 20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>
      </div>
      <div className="min-w-0">
        <p className={cn("truncate font-bold tracking-[-0.01em]", compact ? "text-sm" : "text-base", dark ? "text-white" : "text-[#142B4A]")}>Attendance Pro</p>
        <p className={cn("truncate text-[10px] font-medium tracking-wide", dark ? "text-[#8FA6C2]" : "text-[#64748B]")}>Enterprise Attendance</p>
      </div>
    </div>
  );
}

function PasswordDialog({ open, mustChange, onClose, api }: { open: boolean; mustChange: boolean; onClose: () => void; api: any }) {
  const [pwd, setPwd] = useState({ old: "", next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    setErr("");
    if (pwd.next !== pwd.confirm) { setErr("Konfirmasi password tidak sama."); return; }
    setBusy(true);
    try { await api.changePassword(pwd.old, pwd.next); setPwd({ old: "", next: "", confirm: "" }); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={() => { if (!mustChange) onClose(); }} title={mustChange ? "Wajib ganti password" : "Ganti password"} description="Password minimal 8 karakter, mengandung huruf besar dan angka."
      footer={<>{!mustChange && <Button variant="outline" onClick={onClose}>Batal</Button>}<Button onClick={() => void submit()} disabled={busy || pwd.old.length < 4 || pwd.next.length < 8}>{busy ? "Menyimpan..." : "Simpan password"}</Button></>}>
      <div className="space-y-4">
        <Field label="Password lama"><Input type="password" value={pwd.old} onChange={(e) => setPwd((p) => ({ ...p, old: e.target.value }))} /></Field>
        <Field label="Password baru"><Input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} /></Field>
        <Field label="Konfirmasi password baru"><Input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} /></Field>
        {err && <p className="rounded-lg border border-[#F3D2D2] bg-[#FBF1F1] px-3 py-2 text-xs text-[#B83A3A]">{err}</p>}
      </div>
    </Dialog>
  );
}

function EmployeeShell({ canSwitchToMgmt = false }: { canSwitchToMgmt?: boolean }) {
  const { user, employee, logout } = useAuth();
  useApp();
  const { route, navigate } = useHashRoute("emp-home");
  const api = useMemo(() => getApi().adapter, []);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const hour = new Date().getHours();
  const greet = hour < 11 ? "Selamat pagi" : hour < 15 ? "Selamat siang" : hour < 18 ? "Selamat sore" : "Selamat malam";
  const active = EMPLOYEE_ROUTES.some((r) => r.id === route) ? route : "emp-home";

  useEffect(() => { if (route.startsWith("mgmt-") && !canSwitchToMgmt) navigate("emp-home"); }, [route, navigate, canSwitchToMgmt]);
  if (!user || !employee) return null;

  const page = (() => {
    switch (active) {
      case "emp-face": return <FaceEnrollment />;
      case "emp-history": return <MyAttendance />;
      case "emp-requests": return <MyRequests />;
      case "emp-profile": return <MyProfile />;
      default: return <EmployeePortal onNavigate={navigate} />;
    }
  })();

  return (
    <div className="min-h-screen bg-[#EEF3F9] text-[#172033]">
      <div className="mx-auto min-h-screen w-full max-w-[430px] bg-[#F7F9FC] shadow-[0_0_0_1px_rgba(20,43,74,0.04),0_10px_30px_rgba(20,43,74,0.08)]">
        <header className="sticky top-0 z-40 bg-gradient-to-b from-[#1D4FD7] to-[#142B4A] text-white shadow-lg">
          <div className="px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[#BFDBFE]">{greet}, {employee.full_name.split(" ")[0]}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-[#93B9E1]">{user.role.replace("_", " ")}</p>
              </div>
              <div className="flex items-center gap-2">
                <button className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-[10px] font-semibold text-white hover:bg-white/20 transition-colors">
                  ID
                </button>
                <button onClick={() => setMenuOpen((v) => !v)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/10 overflow-hidden">
                  <img src={employee.profile_photo_ref ?? `https://ui-avatars.com/api/?name=${encodeURIComponent(employee.full_name)}&background=2563eb&color=fff`} alt={employee.full_name} className="block h-full w-full rounded-full" />
                </button>
              </div>
            </div>
          </div>
          <div className="border-t border-white/10 bg-gradient-to-t from-transparent to-[#142B4A]/30 px-4 py-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-[#BFDBFE]">
              <span className="flex h-3 w-3 items-center justify-center rounded bg-white/20"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><path d="M3 9h18"/></svg></span>
              {jakartaDate(new Date())}
            </p>
          </div>
        </header>
        {menuOpen && (
          <div className="border-t border-[#EDF1F6] bg-white px-4 py-3">
            <p className="text-sm font-semibold text-[#172033]">{employee.full_name}</p>
            <p className="mt-0.5 text-[11px] text-[#64748B]">{user.role.replace("_", " ")} • {jakartaDate(new Date())}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {canSwitchToMgmt && <Button variant="outline" size="sm" onClick={() => { window.location.hash = "#/mgmt-dashboard"; }}>Portal management</Button>}
              <Button variant="outline" size="sm" onClick={() => { setPwdOpen(true); setMenuOpen(false); }}>Ganti password</Button>
              <Button variant="ghost" size="sm" onClick={() => void logout()}>Keluar</Button>
            </div>
          </div>
        )}

        <main className="px-4 pb-24 pt-4">
          <div className="anim-fade-up" key={active}>{page}</div>
        </main>

        <nav className="fixed bottom-0 left-1/2 z-40 w-full max-w-[430px] -translate-x-1/2 border-t border-[#E5EAF1] bg-white/96 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="grid grid-cols-5 px-2 py-2">
            {EMPLOYEE_ROUTES.filter((r) => r.id !== "emp-face").map((r) => {
              const Icon = r.icon; const on = active === r.id;
              return (
                <button key={r.id} onClick={() => navigate(r.id)} className={cn("flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-medium transition-colors", on ? "text-[#2563EB]" : "text-[#7A8AA0]")}>
                  <div className={cn("flex h-8 w-8 items-center justify-center rounded-lg", on ? "bg-[#E8F1FF]" : "")}>
                    <Icon width={18} height={18} />
                  </div>
                  <span>{r.label}</span>
                  {r.id === "emp-requests" && <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#DC4545] text-[10px] font-bold text-white">5</span>}
                  {r.id === "emp-profile" && <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#DC4545] text-[10px] font-bold text-white">3</span>}
                </button>
              );
            })}
          </div>
        </nav>
        <button className="fixed bottom-[90px] left-1/2 -translate-x-1/2 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-[#142B4A] text-white shadow-lg ring-4 ring-[#142B4A]/20" aria-label="Tombol aksi">
          <I.smiley width={26} height={26} />
        </button>
      </div>

      <PasswordDialog open={pwdOpen || !!user.must_change_password} mustChange={!!user.must_change_password} onClose={() => setPwdOpen(false)} api={api} />
    </div>
  );
}

function MgmtNavBtn({ r, active, collapsed, onClick }: { r: RouteDef; active: boolean; collapsed: boolean; onClick: () => void }) {
  const Icon = r.icon;
  return (
    <button onClick={onClick} title={collapsed ? r.label : undefined}
      className={cn("group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition-colors", active ? "bg-white/10 text-white shadow-[inset_2px_0_0_#38BDF8]" : "text-[#A9BDD4] hover:bg-white/5 hover:text-white", collapsed && "justify-center px-0")}>
      <Icon width={18} height={18} className={cn("shrink-0", active ? "text-[#7DD3FC]" : "text-[#7F97B3] group-hover:text-[#C7D7EA]")} />
      {!collapsed && <span className="truncate">{r.label}</span>}
    </button>
  );
}

function ManagementShell({ allowEmployeePortal = false }: { allowEmployeePortal?: boolean }) {
  const { user, employee, logout, can } = useAuth();
  useApp();
  const { route, navigate } = useHashRoute("mgmt-dashboard");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const api = useMemo(() => getApi().adapter, []);
  const active = MGMT_ROUTES.some((r) => r.id === route) ? route : "mgmt-dashboard";
  const activeRoute = MGMT_ROUTES.find((r) => r.id === active) ?? MGMT_ROUTES[0];
  const sections = Array.from(new Set(MGMT_ROUTES.map((r) => r.section).filter(Boolean))) as string[];

  useEffect(() => { if (route.startsWith("emp-")) navigate("mgmt-dashboard"); }, [route, navigate]);
  if (!user || !employee) return null;

  const page = (() => {
    switch (active) {
      case "mgmt-dashboard": return <MgmtDashboard onNavigate={navigate} />;
      case "mgmt-projects": return <ProjectsPage />;
      case "mgmt-people": return <PeoplePage />;
      case "mgmt-log": return <AttendanceOps />;
      case "mgmt-reports": return <ReportsPage />;
      case "mgmt-policy": return <WorkingPolicyPage />;
      case "mgmt-audit": return can("audit.read") ? <AuditLogPage /> : <Card><CardBody>Akses ditolak.</CardBody></Card>;
      case "mgmt-system": return <SystemSettingsPage />;
      case "mgmt-docs": return <DeploymentDocsPage />;
      default: return <MgmtDashboard onNavigate={navigate} />;
    }
  })();

  const NavItems = ({ onPick }: { onPick?: () => void }) => (
    <div className="space-y-4">
      {allowEmployeePortal && (
        <div className={cn("px-3", collapsed && "px-2")}>
          <button onClick={() => { window.location.hash = "#/emp-home"; onPick?.(); }} className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[11px] font-semibold text-[#CFE3FF] hover:bg-white/10">
            {collapsed ? "EMP" : "Buka Portal Karyawan"}
          </button>
        </div>
      )}
      {sections.map((sec) => (
        <div key={sec}>
          {!collapsed && <p className="px-5 pb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6F86A3]">{sec}</p>}
          <div className="space-y-0.5 px-2">
            {MGMT_ROUTES.filter((r) => r.section === sec).map((r) => <MgmtNavBtn key={r.id} r={r} active={active === r.id} collapsed={collapsed} onClick={() => { navigate(r.id); onPick?.(); }} />)}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB]">
      <div className="flex min-h-screen">
        <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[#0D1D33] bg-[#142B4A] lg:flex transition-[width] duration-200", collapsed ? "w-[76px]" : "w-[260px]")}>
          <div className="border-b border-white/10 px-2 py-1"><Brand dark compact={collapsed} /></div>
          <nav className="flex-1 overflow-y-auto py-4"><NavItems /></nav>
          <div className="border-t border-white/10 p-3">
            <button onClick={() => setProfileOpen((v) => !v)} className={cn("flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/5", collapsed && "justify-center")}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/20 text-sm font-bold text-[#93B9E1]">{(employee.full_name || "U").slice(0, 1).toUpperCase()}</div>
              {!collapsed && <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-white">{employee.full_name}</p><p className="truncate text-[11px] text-[#8FA6C2]">{user.role.replace("_", " ")}</p></div>}
            </button>
            {profileOpen && !collapsed && (
              <div className="mt-2 space-y-1 rounded-lg bg-[#0D1D33] p-1.5">
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#C7D7EA] hover:bg-white/5" onClick={() => { setPwdOpen(true); setProfileOpen(false); }}><I.key width={14} height={14}/>Ganti password</button>
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#FCA5A5] hover:bg-white/5" onClick={() => void logout()}><I.logout width={14} height={14}/>Keluar</button>
              </div>
            )}
            <button onClick={() => setCollapsed((v) => !v)} className={cn("mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[11px] font-medium text-[#8FA6C2] hover:bg-white/5 hover:text-white", collapsed && "justify-center px-0")}>
              {collapsed ? <I.chevronRight width={16} height={16}/> : <><I.chevronLeft width={16} height={16}/><span>Collapse</span></>}
            </button>
          </div>
        </aside>

        {mobileNav && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-[#0F172A]/45" onClick={() => setMobileNav(false)} />
            <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col bg-[#142B4A] shadow-2xl">
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-2"><Brand dark compact /><button onClick={() => setMobileNav(false)} className="rounded-md p-2 text-[#8FA6C2] hover:bg-white/5"><I.x width={18} height={18}/></button></div>
              <nav className="flex-1 overflow-y-auto py-4"><NavItems onPick={() => setMobileNav(false)} /></nav>
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-[#E5EAF1] bg-white/90 backdrop-blur">
            <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <button className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5EAF1] bg-white text-[#475569] hover:bg-[#F8FAFC] lg:hidden" onClick={() => setMobileNav(true)}><I.menu width={18} height={18} /></button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-[#64748B]"><span>Workspace</span><span className="text-[#CBD5E1]">/</span><span className="truncate font-medium text-[#475569]">{activeRoute.label}</span></div>
                  <p className="truncate text-sm font-semibold text-[#172033] sm:text-base">{activeRoute.label}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="hidden text-right md:block"><p className="text-xs font-medium text-[#172033]">{jakartaDate(new Date())}</p><p className="text-[11px] text-[#64748B]">{jakartaDateTime(new Date())}</p></div>
                <button onClick={() => { setPwdOpen(true); }} className="hidden h-9 items-center gap-2 rounded-lg border border-[#E5EAF1] px-3 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] sm:inline-flex"><I.key width={14} height={14}/>Password</button>
                <button onClick={() => void logout()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#F3D2D2] bg-[#FBF1F1] px-3 text-xs font-medium text-[#B83A3A] hover:bg-[#F8EAEA]"><I.logout width={14} height={14}/><span className="hidden sm:inline">Keluar</span></button>
              </div>
            </div>
          </header>
          <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6">
            <div className="mx-auto w-full max-w-[1600px] anim-fade-up" key={active}>{page}</div>
          </main>
        </div>
      </div>
      <PasswordDialog open={pwdOpen || !!user.must_change_password} mustChange={!!user.must_change_password} onClose={() => setPwdOpen(false)} api={api} />
    </div>
  );
}

function useHash() {
  const read = () => window.location.hash.replace(/^#\/?/, "");
  const [h, setH] = useState(read);
  useEffect(() => { const on = () => setH(read()); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on); }, []);
  return h;
}

function Gate() {
  const { user, ready } = useAuth();
  const hash = useHash();
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F3F6FB]">
        <div className="w-full max-w-[430px] px-6 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#142B4A] text-white">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>
          </div>
          <div className="mx-auto h-1.5 w-28 overflow-hidden rounded-full bg-[#E5EAF1]"><div className="h-full w-1/2 animate-pulse rounded-full bg-[#2563EB]"></div></div>
          <p className="mt-4 text-sm font-medium text-[#64748B]">Menyiapkan Attendance Pro...</p>
        </div>
      </div>
    );
  }
  if (!user) return <Login />;
  if (user.role === "EMPLOYEE") return <EmployeeShell />;
  if (user.role === "SUPER_ADMIN") return <ManagementShell allowEmployeePortal={false} />;
  // HR / PM can switch between separated shells
  return hash.startsWith("emp-") ? <EmployeeShell canSwitchToMgmt /> : <ManagementShell allowEmployeePortal />;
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

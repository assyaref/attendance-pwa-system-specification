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
  { id: "emp-face", label: "Wajah", icon: I.scanFace },
  { id: "emp-history", label: "Riwayat", icon: I.history },
  { id: "emp-requests", label: "Pengajuan", icon: I.send },
  { id: "emp-profile", label: "Profil", icon: I.user },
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

function useHashRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, "") || "emp-home";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = useCallback((r: string) => { window.location.hash = `#/${r}`; setRoute(r); }, []);
  return { route, navigate };
}

function Brand({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3 px-4 py-4", collapsed && "justify-center px-2")}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-sm shadow-blue-600/20">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v4"/><path d="m6.3 6.3 2.8 2.8"/><path d="M2 12h4"/><path d="m6.3 17.7 2.8-2.8"/><path d="M12 22v-4"/><path d="m17.7 17.7-2.8-2.8"/><path d="M22 12h-4"/><path d="m17.7 6.3-2.8 2.8"/><circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none"/></svg>
      </div>
      {!collapsed && (
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-[-0.01em] text-white">Attendance Pro</p>
          <p className="truncate text-[10px] font-medium tracking-wide text-[#8FA6C2]">Enterprise Attendance</p>
        </div>
      )}
    </div>
  );
}

function Shell() {
  const { user, employee, logout, can } = useAuth();
  useApp();
  const { route, navigate } = useHashRoute();
  const [portal, setPortal] = useState<"employee" | "management">("employee");
  const [installEvent, setInstallEvent] = useState<{ prompt: () => Promise<void> } | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ old: "", next: "", confirm: "" });
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const api = useMemo(() => getApi().adapter, []);

  useEffect(() => {
    const handler = (e: Event) => { e.preventDefault(); setInstallEvent(e as unknown as { prompt: () => Promise<void> }); };
    window.addEventListener("beforeinstallprompt", handler);
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("beforeinstallprompt", handler); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  const isManager = user?.role === "SUPER_ADMIN" || user?.role === "HR" || user?.role === "PROJECT_MANAGER";
  const canEmployeePortal = user?.role !== "SUPER_ADMIN";
  const canManagementPortal = isManager;
  useEffect(() => {
    if (!user) return;
    if (user.role === "SUPER_ADMIN") { setPortal("management"); if (route.startsWith("emp-")) navigate("mgmt-dashboard"); }
  }, [user, route, navigate]);
  const routes = portal === "management" ? MGMT_ROUTES : EMPLOYEE_ROUTES;
  const active = routes.some((r) => r.id === route) ? route : routes[0].id;
  const activeRoute = routes.find((r) => r.id === active) ?? routes[0];

  const changePassword = async () => {
    try {
      if (pwd.next !== pwd.confirm) throw new Error("Konfirmasi password tidak sama.");
      await api.changePassword(pwd.old, pwd.next);
      setPwdOpen(false); setPwd({ old: "", next: "", confirm: "" });
    } catch (e) { alert((e as Error).message); }
  };

  if (!user || !employee) return null;

  const page = (() => {
    if (portal === "management") {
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
    }
    switch (active) {
      case "emp-face": return <FaceEnrollment />;
      case "emp-history": return <MyAttendance />;
      case "emp-requests": return <MyRequests />;
      case "emp-profile": return <MyProfile />;
      default: return <EmployeePortal onNavigate={navigate} />;
    }
  })();

  const sections = Array.from(new Set(routes.map((r) => r.section).filter(Boolean))) as string[];

  const NavItems = ({ onPick }: { onPick?: () => void }) => (
    <div className="space-y-4">
      {canEmployeePortal && canManagementPortal && (
        <div className={cn("px-3", collapsed && "px-2")}> 
          <div className="flex gap-1 rounded-lg bg-[#0D1D33] p-1 ring-1 ring-white/5">
            {(["employee", "management"] as const).map((p) => (
              <button key={p} onClick={() => { setPortal(p); navigate(p === "management" ? "mgmt-dashboard" : "emp-home"); onPick?.(); }}
                className={cn("flex-1 rounded-md px-2 py-2 text-[11px] font-semibold transition-colors", portal === p ? "bg-[#2563EB] text-white shadow-sm" : "text-[#8FA6C2] hover:text-white")}
                title={p === "employee" ? "Portal Karyawan" : "Portal Management"}>
                {collapsed ? (p === "employee" ? "K" : "M") : (p === "employee" ? "Karyawan" : "Management")}
              </button>
            ))}
          </div>
        </div>
      )}
      {sections.length > 0 ? sections.map((sec) => (
        <div key={sec}>
          {!collapsed && <p className="px-5 pb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6F86A3]">{sec}</p>}
          <div className="space-y-0.5 px-2">
            {routes.filter((r) => r.section === sec).map((r) => <NavBtn key={r.id} r={r} active={active === r.id} collapsed={collapsed} onClick={() => { navigate(r.id); onPick?.(); }} />)}
          </div>
        </div>
      )) : (
        <div className="space-y-0.5 px-2">{routes.map((r) => <NavBtn key={r.id} r={r} active={active === r.id} collapsed={collapsed} onClick={() => { navigate(r.id); onPick?.(); }} />)}</div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB]">
      {!online && (
        <div className="sticky top-0 z-[60] bg-[#E9A23B] px-3 py-2 text-center text-xs font-medium text-[#5C3A00]">
          Mode offline — koneksi terputus. Absensi tidak dapat disahkan sampai koneksi pulih.
        </div>
      )}

      <div className="flex min-h-screen">
        {/* desktop sidebar */}
        <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[#0D1D33] bg-[#142B4A] lg:flex transition-[width] duration-200", collapsed ? "w-[76px]" : "w-[260px]")}>
          <div className="border-b border-white/10">
            <Brand collapsed={collapsed} />
          </div>
          <nav className="flex-1 overflow-y-auto py-4">
            <NavItems />
          </nav>
          <div className="border-t border-white/10 p-3">
            <button onClick={() => setProfileOpen((v) => !v)} className={cn("flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/5", collapsed && "justify-center")}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/20 text-sm font-bold text-[#93B9E1]">
                {(employee.full_name || "U").slice(0, 1).toUpperCase()}
              </div>
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">{employee.full_name}</p>
                  <p className="truncate text-[11px] text-[#8FA6C2]">{user.role.replace("_", " ")}</p>
                </div>
              )}
            </button>
            {profileOpen && !collapsed && (
              <div className="mt-2 space-y-1 rounded-lg bg-[#0D1D33] p-1.5 anim-fade-up">
                {installEvent && <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#C7D7EA] hover:bg-white/5" onClick={() => void installEvent.prompt()}><I.download width={14} height={14}/>Install aplikasi</button>}
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#C7D7EA] hover:bg-white/5" onClick={() => { setPwdOpen(true); setProfileOpen(false); }}><I.key width={14} height={14}/>Ganti password</button>
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#FCA5A5] hover:bg-white/5" onClick={() => void logout()}><I.logout width={14} height={14}/>Keluar</button>
              </div>
            )}
            <button onClick={() => setCollapsed((v) => !v)} className={cn("mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[11px] font-medium text-[#8FA6C2] hover:bg-white/5 hover:text-white", collapsed && "justify-center px-0")}>
              {collapsed ? <I.chevronRight width={16} height={16}/> : <><I.chevronLeft width={16} height={16}/><span>Collapse</span></>}
            </button>
          </div>
        </aside>

        {/* mobile drawer */}
        {mobileNav && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-[#0F172A]/45" onClick={() => setMobileNav(false)} />
            <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col bg-[#142B4A] shadow-2xl anim-slide-right">
              <div className="flex items-center justify-between border-b border-white/10 pr-2">
                <Brand />
                <button onClick={() => setMobileNav(false)} className="rounded-md p-2 text-[#8FA6C2] hover:bg-white/5"><I.x width={18} height={18}/></button>
              </div>
              <nav className="flex-1 overflow-y-auto py-4"><NavItems onPick={() => setMobileNav(false)} /></nav>
              <div className="border-t border-white/10 p-3 space-y-1">
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#C7D7EA] hover:bg-white/5" onClick={() => { setPwdOpen(true); setMobileNav(false); }}><I.key width={14} height={14}/>Ganti password</button>
                <button className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-[#FCA5A5] hover:bg-white/5" onClick={() => void logout()}><I.logout width={14} height={14}/>Keluar</button>
              </div>
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* topbar */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E5EAF1] bg-white/90 px-4 backdrop-blur sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button className="rounded-lg p-2 text-[#475569] hover:bg-[#F1F5F9] lg:hidden" onClick={() => setMobileNav(true)} aria-label="Menu"><I.menu width={20} height={20}/></button>
              <div className="min-w-0">
                <div className="hidden items-center gap-1.5 text-[11px] font-medium text-[#64748B] sm:flex">
                  <span>{portal === "management" ? "Management" : "Employee Portal"}</span>
                  <span className="text-[#CBD5E1]">/</span>
                  <span className="text-[#344256]">{activeRoute.label}</span>
                </div>
                <p className="truncate text-sm font-semibold text-[#172033] sm:hidden">{activeRoute.label}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="hidden items-center gap-2 rounded-lg border border-[#E5EAF1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#64748B] md:flex">
                <I.calendar width={14} height={14} />
                <span className="tabular-nums">{jakartaDateTime().slice(0, 16).replace("T", " ")}</span>
                <span className="text-[#CBD5E1]">•</span>
                <span>WIB</span>
              </div>
              <button className="relative rounded-lg p-2 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#172033]" aria-label="Notifikasi">
                <I.bell width={18} height={18} />
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#DC4545] ring-2 ring-white"></span>
              </button>
              <div className="hidden h-8 w-px bg-[#E5EAF1] sm:block"></div>
              <button onClick={() => setProfileOpen((v) => !v)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-[#F8FAFC]">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#142B4A] text-xs font-bold text-white">
                  {(employee.full_name || "U").slice(0, 1).toUpperCase()}
                </div>
                <div className="hidden text-left sm:block">
                  <p className="max-w-[140px] truncate text-xs font-semibold text-[#172033]">{employee.full_name}</p>
                  <p className="text-[10px] text-[#64748B]">{user.role.replace("_", " ")}</p>
                </div>
              </button>
            </div>
          </header>

          <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6">
            <div className={cn("mx-auto w-full anim-fade-up", portal === "employee" && canEmployeePortal ? "max-w-[480px]" : "max-w-[1600px]")} key={active}>
              {page}
            </div>
          </main>
        </div>
      </div>

      {/* mobile bottom nav (employee) */}
      {portal === "employee" && canEmployeePortal && (
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E5EAF1] bg-white/95 backdrop-blur lg:hidden">
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {EMPLOYEE_ROUTES.map((r) => {
              const Icon = r.icon;
              const on = active === r.id;
              return (
                <button key={r.id} onClick={() => navigate(r.id)} className={cn("flex flex-col items-center gap-1 px-1 py-2.5 text-[10px] font-medium", on ? "text-[#2563EB]" : "text-[#64748B]")}>
                  <Icon width={20} height={20} />
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
      {portal === "employee" && canEmployeePortal && <div className="h-16 lg:hidden" />}

      <Dialog open={pwdOpen || user.must_change_password} onClose={() => { if (!user.must_change_password) setPwdOpen(false); }}
        title={user.must_change_password ? "Wajib ganti password" : "Ganti password"}
        description="Password minimal 8 karakter, mengandung huruf besar dan angka."
        footer={<>
          {!user.must_change_password && <Button variant="outline" onClick={() => setPwdOpen(false)}>Batal</Button>}
          <Button onClick={() => void changePassword()} disabled={pwd.old.length < 4 || pwd.next.length < 8}>Simpan password</Button>
        </>}>
        <div className="space-y-4">
          <Field label="Password lama"><Input type="password" value={pwd.old} onChange={(e) => setPwd((p) => ({ ...p, old: e.target.value }))} /></Field>
          <Field label="Password baru"><Input type="password" value={pwd.next} onChange={(e) => setPwd((p) => ({ ...p, next: e.target.value }))} /></Field>
          <Field label="Konfirmasi password baru"><Input type="password" value={pwd.confirm} onChange={(e) => setPwd((p) => ({ ...p, confirm: e.target.value }))} /></Field>
        </div>
      </Dialog>
    </div>
  );
}

function NavBtn({ r, active, collapsed, onClick }: { r: RouteDef; active: boolean; collapsed: boolean; onClick: () => void }) {
  const Icon = r.icon;
  return (
    <button onClick={onClick} title={collapsed ? r.label : undefined}
      className={cn(
        "group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition-colors",
        active ? "bg-white/10 text-white shadow-[inset_2px_0_0_#38BDF8]" : "text-[#A9BDD4] hover:bg-white/5 hover:text-white",
        collapsed && "justify-center px-0"
      )}>
      <Icon width={18} height={18} className={cn("shrink-0", active ? "text-[#7DD3FC]" : "text-[#7F97B3] group-hover:text-[#C7D7EA]")} />
      {!collapsed && <span className="truncate">{r.label}</span>}
    </button>
  );
}

function Gate() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB]">
        <div className="space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#142B4A] text-white">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>
          </div>
          <div className="mx-auto h-1.5 w-28 overflow-hidden rounded-full bg-[#E5EAF1]"><div className="h-full w-1/2 animate-pulse rounded-full bg-[#2563EB]"></div></div>
          <p className="text-xs font-medium text-[#64748B]">Menyiapkan Attendance Pro…</p>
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

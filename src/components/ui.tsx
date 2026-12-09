import { useEffect, useRef, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/utils/cn";
import { useApp } from "@/state/AppContext";

/* --------------------------------- button --------------------------------- */

type Variant = "default" | "outline" | "ghost" | "destructive" | "success" | "subtle";
type Size = "sm" | "md" | "lg" | "icon";

const variants: Record<Variant, string> = {
  default: "bg-[#142B4A] text-white hover:bg-[#1a3a63] shadow-sm shadow-[#142B4A]/10",
  outline: "border border-[#D7DFEA] bg-white text-[#172033] hover:bg-[#F8FAFC] hover:border-[#C8D5E6]",
  ghost: "text-[#475569] hover:bg-[#F1F5F9] hover:text-[#172033]",
  destructive: "bg-[#DC4545] text-white hover:bg-[#c93a3a]",
  success: "bg-[#16A36A] text-white hover:bg-[#128a59]",
  subtle: "bg-[#EEF2F7] text-[#344256] hover:bg-[#E5EAF1]",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5 text-sm",
  icon: "h-9 w-9",
};

export function Button({
  variant = "default",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold tracking-[-0.01em] transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/25 focus-visible:ring-offset-1 active:translate-y-px",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    />
  );
}

/* ---------------------------------- card ---------------------------------- */

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-xl border border-[#E5EAF1] bg-white shadow-[0_1px_2px_rgba(20,43,74,0.04)]", className)}>{children}</div>;
}

export function CardHeader({ title, description, action, icon }: { title: ReactNode; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#EEF2F6] px-5 py-4">
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#142B4A]">{icon}</div>}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[#172033]">{title}</h3>
          {description && <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{description}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("px-5 py-4", className)}>{children}</div>;
}

/* --------------------------------- badges --------------------------------- */

const badgeTones = {
  slate: "bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]",
  green: "bg-[#ECFDF5] text-[#15803D] border-[#BBF7D0]",
  amber: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  red: "bg-[#FEF2F2] text-[#DC4545] border-[#FECACA]",
  blue: "bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]",
  indigo: "bg-[#EEF4FB] text-[#1A469F] border-[#D6E4F5]",
  violet: "bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]",
};
export type BadgeTone = keyof typeof badgeTones;

export function Badge({ tone = "slate", children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", badgeTones[tone], className)}>
      {children}
    </span>
  );
}

export function statusTone(status: string): BadgeTone {
  switch (status) {
    case "PRESENT":
    case "APPROVED":
    case "VERIFIED":
    case "ACTIVE":
    case "COMPLETED":
      return "green";
    case "INCOMPLETE":
    case "PENDING":
    case "REVIEW":
    case "PENDING_REVIEW":
    case "PLANNED":
      return "amber";
    case "REJECTED":
    case "ABSENT":
    case "SUSPENDED":
      return "red";
    case "LEAVE":
    case "SICK":
      return "blue";
    default:
      return "slate";
  }
}

/* --------------------------------- inputs --------------------------------- */

const fieldBase =
  "w-full rounded-lg border border-[#D7DFEA] bg-white px-3 py-2.5 text-sm text-[#172033] placeholder:text-[#94A3B8] transition-colors focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/10 disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldBase, className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(fieldBase, "min-h-[96px] resize-y", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(fieldBase, "appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2364748B%22 stroke-width=%222%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-10", className)} {...props}>
      {children}
    </select>
  );
}

export function Label({ children, className, hint }: { children: ReactNode; className?: string; hint?: string }) {
  return (
    <label className={cn("mb-1.5 block text-[13px] font-medium text-[#344256]", className)}>
      {children}
      {hint && <span className="ml-1 font-normal text-[#94A3B8]">({hint})</span>}
    </label>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label hint={hint}>{label}</Label>
      {children}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2.5 text-sm text-[#344256]"
    >
      <span className={cn("relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-150", checked ? "bg-[#2563EB]" : "bg-[#CBD5E1]")}>
        <span className={cn("inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-150", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
      </span>
      {label && <span className="text-[13px] font-medium">{label}</span>}
    </button>
  );
}

/* --------------------------------- dialog --------------------------------- */

export function Dialog({ open, onClose, title, description, children, footer, size = "md" }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-6 anim-fade" onClick={onClose}>
      <div className={cn("max-h-[92vh] w-full overflow-hidden rounded-t-2xl bg-white shadow-xl border border-[#E5EAF1] sm:rounded-xl anim-fade-up", w)} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-[#EEF2F6] px-5 py-4">
          <div>
            <h3 className="text-base font-semibold tracking-[-0.01em] text-[#172033]">{title}</h3>
            {description && <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#475569]" aria-label="Tutup">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <div className="max-h-[62vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-[#EEF2F6] bg-[#FAFBFC] px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------------------------- tabs ---------------------------------- */

export function Tabs({ tabs, active, onChange }: { tabs: Array<{ id: string; label: string; badge?: number }>; active: string; onChange: (id: string) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-lg bg-[#F1F5F9] p-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-[13px] font-medium transition-all",
            active === t.id ? "bg-white text-[#142B4A] shadow-sm" : "text-[#64748B] hover:text-[#172033]"
          )}
        >
          {t.label}
          {t.badge !== undefined && t.badge > 0 && (
            <span className="rounded-full bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">{t.badge}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/* --------------------------------- table ---------------------------------- */

export function TableWrap({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("overflow-x-auto rounded-xl border border-[#E5EAF1] bg-white", className)}>
      <table className="w-full min-w-[640px] border-collapse text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cn("whitespace-nowrap border-b border-[#E5EAF1] bg-[#F8FAFC] px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]", className)}>{children}</th>;
}

export function Td({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return (
    <td colSpan={colSpan} className={cn("border-b border-[#F1F5F9] px-4 py-3 text-[13px] text-[#344256] align-middle", className)}>
      {children}
    </td>
  );
}

/* -------------------------------- feedback -------------------------------- */

export function StatCard({ label, value, hint, tone = "indigo", icon }: { label: string; value: ReactNode; hint?: string; tone?: BadgeTone; icon?: ReactNode }) {
  const iconTone: Record<BadgeTone, string> = {
    slate: "bg-[#F1F5F9] text-[#475569]",
    green: "bg-[#ECFDF5] text-[#16A36A]",
    amber: "bg-[#FFFBEB] text-[#D97706]",
    red: "bg-[#FEF2F2] text-[#DC4545]",
    blue: "bg-[#EFF6FF] text-[#2563EB]",
    indigo: "bg-[#EEF4FB] text-[#142B4A]",
    violet: "bg-[#F5F3FF] text-[#7C3AED]",
  };
  return (
    <div className="rounded-xl border border-[#E5EAF1] bg-white p-4 shadow-[0_1px_2px_rgba(20,43,74,0.04)]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] font-medium text-[#64748B]">{label}</p>
        {icon && <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", iconTone[tone])}>{icon}</span>}
      </div>
      <div className="mt-3 text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#172033]">{value}</div>
      {hint && <p className="mt-1.5 text-[11px] leading-relaxed text-[#64748B]">{hint}</p>}
    </div>
  );
}

export function Progress({ value, tone = "indigo" }: { value: number; tone?: "indigo" | "green" | "amber" | "red" }) {
  const colors = { indigo: "bg-[#2563EB]", green: "bg-[#16A36A]", amber: "bg-[#E9A23B]", red: "bg-[#DC4545]" };
  const pct = Math.min(100, Math.max(0, value * 100));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#E9EEF5]">
      <div className={cn("h-full rounded-full transition-all duration-300", colors[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-[#E9EEF5]", className)} />;
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D7DFEA] bg-[#FAFBFC] px-6 py-12 text-center">
      <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-[#F1F5F9] text-[#94A3B8]">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M13 2v7h7"/></svg>
      </div>
      <p className="text-sm font-semibold text-[#172033]">{title}</p>
      {description && <p className="max-w-sm text-xs leading-relaxed text-[#64748B]">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Toaster() {
  const { toast, dismissToast } = useApp();
  const tones: Record<string, { box: string; icon: string }> = {
    success: { box: "border-[#BBF7D0] bg-white text-[#166534]", icon: "text-[#16A36A]" },
    error: { box: "border-[#FECACA] bg-white text-[#991B1B]", icon: "text-[#DC4545]" },
    info: { box: "border-[#BFDBFE] bg-white text-[#1E40AF]", icon: "text-[#2563EB]" },
    warn: { box: "border-[#FDE68A] bg-white text-[#92400E]", icon: "text-[#D97706]" },
  };
  const icons: Record<string, ReactNode> = {
    success: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>,
    error: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>,
    info: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>,
    warn: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>,
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-3 sm:top-4">
      {toast.map((t) => (
        <div
          key={t.id}
          className={cn("pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border px-4 py-3 shadow-[0_8px_24px_rgba(15,23,42,0.08)] anim-fade-up", tones[t.kind]?.box)}
          onClick={() => dismissToast(t.id)}
          role="status"
        >
          <span className={cn("mt-0.5 shrink-0", tones[t.kind]?.icon)}>{icons[t.kind]}</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#172033]">{t.title}</p>
            {t.detail && <p className="mt-0.5 text-xs leading-relaxed text-[#64748B]">{t.detail}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- misc ------------------------------------ */

export function KeyValue({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.label} className="flex items-baseline justify-between gap-4 border-b border-dashed border-[#EDF2F7] py-2">
          <dt className="text-xs text-[#64748B]">{i.label}</dt>
          <dd className="text-right text-sm font-medium tabular-nums text-[#172033]">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function useInterval(cb: () => void, ms: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/* ------------------------------ page primitives --------------------------- */

export function PageHeader({ title, description, action, breadcrumb }: { title: string; description?: string; action?: ReactNode; breadcrumb?: string[] }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        {breadcrumb && breadcrumb.length > 0 && (
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#64748B]">
            {breadcrumb.map((b, i) => (
              <span key={b + i} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-[#CBD5E1]">/</span>}
                <span className={i === breadcrumb.length - 1 ? "text-[#344256]" : ""}>{b}</span>
              </span>
            ))}
          </div>
        )}
        <h1 className="text-xl font-bold tracking-[-0.02em] text-[#172033] sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-[#64748B]">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { getApi } from "@/api";
import { Button, Card, CardBody, CardHeader, EmptyState, Field, Select, TableWrap, Td, Th } from "@/components/ui";
import { exportCSV, exportExcel, exportPDF } from "@/lib/export";
import { jakartaDate } from "@/lib/policy";
import type { ReportQuery, ReportResult } from "@/lib/types";
import { useApp } from "@/state/AppContext";

const KINDS: Array<{ id: ReportQuery["kind"]; label: string }> = [
  { id: "attendance_by_employee", label: "Attendance by Employee" },
  { id: "attendance_by_project", label: "Attendance by Project" },
  { id: "attendance_by_department", label: "Attendance by Department" },
  { id: "monthly_attendance", label: "Monthly Attendance" },
  { id: "daily_working_hours", label: "Daily Working Hours" },
  { id: "overtime", label: "Overtime" },
  { id: "incomplete", label: "Incomplete Attendance" },
  { id: "geofence_failure", label: "Geofence Failure" },
  { id: "face_failure", label: "Face Verification Failure" },
  { id: "assignment_history", label: "Employee Assignment History" },
];

export function ReportsPage() {
  const api = getApi().adapter;
  const { projects, departments, pushToast } = useApp();
  const [query, setQuery] = useState<ReportQuery>({ kind: "attendance_by_employee", from: jakartaDate().slice(0, 8) + "01", to: jakartaDate() });
  const [result, setResult] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      setResult(await api.reports(query));
    } catch (e) {
      pushToast({ kind: "error", title: "Gagal menjalankan laporan", detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [api, pushToast, query]);

  useEffect(() => {
    void run();
  }, [run]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Management › Laporan</h1>
        <p className="text-xs text-slate-500">Semua laporan dihitung backend dari sheet ATTENDANCE / AUDIT_LOG dan dapat diekspor.</p>
      </div>

      <Card>
        <CardHeader title="Parameter laporan" description="Sumber data: Google Spreadsheet (atau engine lokal bila backend belum dikonfigurasi)" />
        <CardBody className="flex flex-wrap items-end gap-2">
          <Field label="Jenis laporan">
            <Select className="min-w-[240px]" value={query.kind} onChange={(e) => setQuery((q) => ({ ...q, kind: e.target.value as ReportQuery["kind"] }))}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </Select>
          </Field>
          <Field label="Dari"><Input type="date" value={query.from} onChange={(e) => setQuery((q) => ({ ...q, from: e.target.value }))} /></Field>
          <Field label="Sampai"><Input type="date" value={query.to} onChange={(e) => setQuery((q) => ({ ...q, to: e.target.value }))} /></Field>
          <Field label="Proyek">
            <Select value={query.project_id ?? ""} onChange={(e) => setQuery((q) => ({ ...q, project_id: e.target.value || undefined }))}>
              <option value="">Semua</option>
              {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.project_code}</option>)}
            </Select>
          </Field>
          <Field label="Departemen">
            <Select value={query.department_id ?? ""} onChange={(e) => setQuery((q) => ({ ...q, department_id: e.target.value || undefined }))}>
              <option value="">Semua</option>
              {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}
            </Select>
          </Field>
          <Button onClick={() => void run()} disabled={busy}>{busy ? "Memproses…" : "Jalankan"}</Button>
        </CardBody>
      </Card>

      {result && (
        <Card>
          <CardHeader
            title={result.title}
            description={`${result.summary} · dihasilkan ${result.generated_at.slice(0, 19).replace("T", " ")}`}
            action={
              <div className="flex gap-1">
                <Button size="sm" variant="outline" onClick={() => exportCSV(result.title.replace(/\s+/g, "-").toLowerCase(), result.columns, result.rows)}>CSV</Button>
                <Button size="sm" variant="outline" onClick={() => exportExcel(result.title.replace(/\s+/g, "-").toLowerCase(), result.title, result.columns, result.rows)}>Excel</Button>
                <Button size="sm" variant="outline" onClick={() => void exportPDF(result.title, result.summary, result.columns, result.rows)}>PDF</Button>
              </div>
            }
          />
          <CardBody>
            {result.rows.length === 0 ? (
              <EmptyState title="Tidak ada data untuk parameter ini" />
            ) : (
              <TableWrap>
                <thead><tr>{result.columns.map((c) => <Th key={c}>{c}</Th>)}</tr></thead>
                <tbody>
                  {result.rows.slice(0, 300).map((r, i) => (
                    <tr key={i}>
                      {r.map((c, j) => (
                        <Td key={j} className={typeof c === "number" ? "tabular-nums" : "text-xs"}>{typeof c === "number" ? c : c}</Td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
            {result.rows.length > 300 && <p className="mt-2 text-[11px] text-slate-500">Menampilkan 300 dari {result.rows.length} baris — unduh CSV/Excel untuk data lengkap.</p>}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`w-full rounded-xl border border-slate-300 px-3 py-2 text-sm ${className ?? ""}`} {...props} />;
}

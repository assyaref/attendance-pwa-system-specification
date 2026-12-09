/** Export helpers: CSV, Excel-compatible table, and print-to-PDF. */

export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function esc(v: string | number): string {
  const s = String(v ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCSV(columns: string[], rows: Array<Array<string | number>>): string {
  return [columns.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n");
}

export function exportCSV(filename: string, columns: string[], rows: Array<Array<string | number>>) {
  downloadFile(`${filename}.csv`, "\uFEFF" + toCSV(columns, rows), "text/csv;charset=utf-8");
}

/** Excel-compatible workbook (SpreadsheetML 2003) — opens natively in Excel/LibreOffice. */
export function exportExcel(filename: string, sheetName: string, columns: string[], rows: Array<Array<string | number>>) {
  const cell = (v: string | number) =>
    typeof v === "number"
      ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>`
      : `<Cell><Data ss:Type="String">${String(v ?? "").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] as string))}</Data></Cell>`;
  const xml = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${sheetName.slice(0, 28)}">
  <Table>
   <Row>${columns.map((c) => cell(c)).join("")}</Row>
   ${rows.map((r) => `<Row>${r.map(cell).join("")}</Row>`).join("\n   ")}
  </Table>
 </Worksheet>
</Workbook>`;
  downloadFile(`${filename}.xls`, xml, "application/vnd.ms-excel");
}

export function exportPDF(title: string, subtitle: string, columns: string[], rows: Array<Array<string | number>>) {
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><title>${title}</title>
<style>
 body{font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:28px;color:#0f172a}
 h1{font-size:18px;margin:0}
 p{font-size:11px;color:#475569;margin:4px 0 18px}
 table{width:100%;border-collapse:collapse;font-size:11px}
 th{text-align:left;background:#f1f5f9;border-bottom:1px solid #cbd5e1;padding:6px}
 td{border-bottom:1px solid #e2e8f0;padding:5px 6px}
 tr:nth-child(even) td{background:#f8fafc}
 @page{margin:14mm}
</style></head><body>
<h1>${title}</h1><p>${subtitle}</p>
<table><thead><tr>${columns.map((c) => `<th>${c}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${String(c ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>
<script>window.onload=()=>window.print()</script>
</body></html>`);
  win.document.close();
  return true;
}

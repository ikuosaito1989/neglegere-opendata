type Layout = { keys: string[]; firstRecord: number; headers: number[] };

export function uniqueFieldNames(columns: string[], reserved: string[] = []) {
  const used = new Set(reserved);
  const original = new Set(columns);
  return columns.map((label, index) => {
    if (label && !used.has(label)) {
      used.add(label);
      return label;
    }
    let key = `${label || "原本列"}〔列${index + 1}〕`;
    while (used.has(key) || original.has(key)) key += "・";
    used.add(key);
    return key;
  });
}

const label = (value = "") => value.trim().replace(/\s+/g, " ");
const rowFields = ["rowNumber", "rowType", "観測年", "海面水温偏差", "観測日"];
const yearPeriod = /^(?:平成|令和).*年/;

export function tableLayout(kind: string, rows: string[][]): Layout {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const at = (row: number, column: number) => label(rows[row]?.[column]);
  let headers: number[];
  let firstRecord: number;
  let names: (column: number) => string;
  const compose = (...pieces: string[]) => [...new Set(pieces.filter(Boolean))].join("／");
  if (kind.endsWith("-by-commodity")) {
    const start = rows.findIndex(row => label(row[0]) === "報道発表品目名");
    if (start < 0) throw new Error(`${kind}: missing commodity header`);
    headers = [start, start + 1, start + 2, start + 3, start + 4];
    firstRecord = start + 5;
    names = column => {
      const period = at(start + 4, column);
      if (period === "Years" || period === "Years/Months") return kind.startsWith("monthly-") ? "年月" : "年";
      if (period === "Months") return "月";
      const itemColumn = at(start + 3, column) === "金額" && at(start + 3, column - 1) === "数量" ? column - 1 : column;
      return compose(at(start + 1, itemColumn) || at(start, itemColumn) || at(start + 2, itemColumn), at(start + 3, column), period);
    };
  } else if (kind === "global-sea-surface-temperature-anomalies") {
    const header = rows.findIndex(row => /^YEAR\s+ANOMALY$/.test(label(row[0])));
    headers = [header];
    firstRecord = header + 1;
    names = () => "原本行";
  } else if (kind.includes("liquor-") || kind.startsWith("special-designation-sake-")) {
    const special = kind.startsWith("special-designation-sake-");
    headers = special ? [2, 3, 4] : [3, 4, 5];
    firstRecord = special ? 5 : 6;
    names = column => {
      if (special && column === (at(2, 0).includes("タイプ") ? 1 : 2)) return "特定名称酒のタイプ";
      if (!special && column === 0) return "品目";
      const unit = at(firstRecord - 1, column);
      const period = at(headers[0], column) || (special && unit === "％" ? at(headers[0], column - 1) : "");
      return compose(period && `年度 ${period}`, at(headers[1], column), unit);
    };
  } else if (/balance-of|financial-account|income-balance|direct-investment/.test(kind)) {
    firstRecord = rows.findIndex(row => yearPeriod.test(label(row[0])));
    const from = kind.includes("by-region") ? 4 : /^(annual|fiscal-year).*direct-investment/.test(kind) ? 2 : 4;
    headers = Array.from({ length: Math.max(0, firstRecord) }, (_, i) => i)
      .filter(i => rows[i].slice(from).some(value => value.trim()));
    const subperiod = from === 4;
    const fields = subperiod ? ["年・年度（和暦）", "月・四半期（日本語）", "年・年度（西暦）", "月・四半期（英語）"]
      : ["年・年度（和暦）", "年・年度（西暦）"];
    names = column => {
      if (column < from) return fields[column];
      if (kind.includes("by-region")) {
        const metricRow = headers.find(row => at(row, from) === "実行");
        if (metricRow !== undefined) {
          // Each region has the same three measures. Read the label from their first column.
          const groupColumn = from + Math.floor((column - from) / 3) * 3;
          const region = headers.filter(row => row < metricRow).map(row => at(row, groupColumn))
            .find(text => /[ぁ-んァ-ン一-龯]/.test(text));
          return compose(region ?? "", at(metricRow, column));
        }
      }
      const texts = headers.map(row => at(row, column)).filter(Boolean);
      const japanese = texts.filter(text => /[ぁ-んァ-ン一-龯]/.test(text));
      return compose(...(japanese.length ? japanese : texts));
    };
  } else {
    const header = kind.endsWith("-business-cycle-series") ? 1
      : kind === "foreign-exchange-interventions" ? rows.findIndex(row => label(row[0]) === "年" && label(row[3]) === "Year")
      : kind === "environmental-radiation-daily-summary" ? rows.findIndex(row => label(row[0]) === "測定地点")
      : kind.endsWith("-trade") ? rows.findIndex(row => label(row[0]).startsWith("Years"))
      : kind.endsWith("-currency-share") ? rows.findIndex(row => label(row[0]) === "Year & Month")
      : kind === "japan-sea-level-anomalies" ? rows.findIndex(row => label(row[0]) === "年")
      : -1;
    headers = [header];
    firstRecord = kind.endsWith("-business-cycle-series") ? 5 : kind.endsWith("-trade") ? header + 2 : header + 1;
    names = column => compose(at(header, column), kind.endsWith("-trade") ? at(header + 1, column) : "");
  }
  if (!width || !headers.length || headers.some(index => index < 0 || !rows[index]) ||
      firstRecord >= rows.length) throw new Error(`${kind}: unable to identify the original table layout`);
  return { keys: uniqueFieldNames(Array.from({ length: width }, (_, column) => names(column)), rowFields), firstRecord, headers };
}

export function tableRecord(kind: string, layout: Layout, cells: string[], index: number, date?: string) {
  const row = Object.fromEntries(cells.map((value, column) => [layout.keys[column], value]));
  const header = layout.headers.includes(index);
  const dateLine = kind === "environmental-radiation-daily-summary" && /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(cells[0] ?? "");
  const repeatedHeader = kind === "environmental-radiation-daily-summary" && cells[0] === "測定地点";
  const rowType = !cells.some(cell => cell.trim()) ? "blank"
    : header || repeatedHeader ? "header"
    : index < layout.firstRecord || dateLine || /^(?:（?注[）釈]?|出典|\(?NOTES?\)?)/i.test(label(cells[0] || cells.find(Boolean))) ? "note" : "data";
  const extra: Record<string, string> = {};
  if (date && rowType === "data") extra["観測日"] = date;
  if (kind === "global-sea-surface-temperature-anomalies" && rowType === "data") {
    const match = /^(\d{4})\s+([+-]?\d+(?:\.\d+)?)$/.exec(label(cells[0]));
    if (match) {
      extra["観測年"] = match[1];
      extra["海面水温偏差"] = match[2];
    }
  }
  return { rowNumber: index + 1, rowType, ...row, ...extra };
}

export function namedTableRows(kind: string, cells: string[][]) {
  const layout = tableLayout(kind, cells);
  let date: string | undefined;
  const rows = cells.map((row, index) => {
    if (kind === "environmental-radiation-daily-summary" && /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(row[0] ?? "")) date = row[0];
    return tableRecord(kind, layout, row, index, date);
  });
  return { rows, fieldNames: layout.keys, headerRows: layout.headers.map(index => index + 1) };
}

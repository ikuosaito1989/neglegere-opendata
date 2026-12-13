import assert from "node:assert/strict";
import test from "node:test";
import { namedTableRows, uniqueFieldNames } from "../src/table-records.ts";

test("financial-account records use source field names while preserving original cells", () => {
  const source = [
    ["（単位　億円）", "", "", "", "", ""],
    ["", "", "", "", "金融収支", "直接投資"],
    ["", "", "", "", "Financial account", "Direct investment"],
    [],
    ["平成8年", "1～3月", "1996", "1st quarter", "12,437", "7,838"],
    ["", "4～6月", "", "2nd quarter", "16,049"],
  ];
  const { rows, fieldNames } = namedTableRows("quarterly-financial-account", source);
  assert.equal(rows[4].金融収支, "12,437");
  assert.equal(rows[4].直接投資, "7,838");
  assert.equal(rows[0].rowType, "note");
  assert.equal(rows[1].rowType, "header");
  assert.equal(rows[3].rowType, "blank");
  assert.deepEqual(rows.map(row => fieldNames.filter(key => Object.hasOwn(row, key)).map(key => row[key])), source);
});

test("commodity pairs use the same item for quantity and monetary value", () => {
  const source = [
    ["表題"], ["Trade"],
    ["報道発表品目名", "総額", "食料品", ""],
    ["概況品名", "", "", ""],
    ["概況品コード", "'0'～'9'", "'0'", ""],
    ["", "金額", "数量", "金額"],
    ["Years/Months", "(千円)", "(単位)", "(千円)"],
    ["1988/01", "738613800 ", "-", "2591713 "],
  ];
  const sourceRow = namedTableRows("monthly-us-exports-by-commodity", source).rows[7];
  assert.equal(sourceRow["年月"], "1988/01");
  assert.equal(sourceRow["食料品／数量／(単位)"], "-");
  assert.equal(sourceRow["食料品／金額／(千円)"], "2591713 ");
});

test("unnamed or duplicate columns retain unique keys even when source names include the suffix", () => {
  assert.deepEqual(uniqueFieldNames(["事業所番号", "名称", "名称", "", "名称〔列3〕"]),
    ["事業所番号", "名称", "名称〔列3〕・", "原本列〔列4〕", "名称〔列3〕"]);
});

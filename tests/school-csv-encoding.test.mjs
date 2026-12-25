import assert from "node:assert/strict";
import test from "node:test";
import { detectSchoolCsvEncoding } from "../src/school-csv-encoding.ts";

test("school-code source accepts strict UTF-8 with or without BOM and CP932", () => {
  const utf8 = Buffer.from("文部科学省　学校コード一覧\r\n学校コード\r\nA101110000012\r\n");
  assert.equal(detectSchoolCsvEncoding(utf8), "utf-8");
  assert.equal(detectSchoolCsvEncoding(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8])), "utf-8");
  const cp932 = Buffer.from("95b6959489c88a778fc881408a778d5a8352815b836888ea97970d0a", "hex");
  assert.equal(detectSchoolCsvEncoding(cp932), "cp932");
  assert.throws(() => detectSchoolCsvEncoding(Buffer.from([0x81])), TypeError);
});

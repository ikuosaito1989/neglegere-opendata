// MEXT's school-code CSV releases have used both UTF-8 and Windows-31J/CP932.
// Decode the complete source strictly before selecting the encoding; do not
// replace invalid bytes or silently coerce a malformed header.
export type SchoolCsvEncoding = "utf-8" | "cp932";

export function detectSchoolCsvEncoding(bytes: Uint8Array): SchoolCsvEncoding {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "utf-8";
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
  return "cp932";
}

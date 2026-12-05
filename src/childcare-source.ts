import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execute = promisify(execFile);

export const childcareCatalog = "https://www.wam.go.jp/kokodesearch/ANN010100E00.do";

export async function downloadChildcare(work: string) {
  let page = await fetch(childcareCatalog, { signal: AbortSignal.timeout(60_000) });
  const cookies = new Map<string, string>();
  for (const action of ["ANN010104E00", "ANN010104E06"]) {
    if (!page.ok) throw new Error(`Childcare download form returned ${page.status}`);
    for (const cookie of page.headers.getSetCookie()) {
      const pair = cookie.split(";", 1)[0];
      cookies.set(pair.slice(0, pair.indexOf("=")), pair);
    }
    const html = await page.text();
    if (!html.includes(`doTransaction('${action}'`)) throw new Error("Could not locate the official childcare download button");
    const form = new URLSearchParams();
    for (const [, key, value] of html.matchAll(/<input type="hidden" name="(_[A-Z]+)" value="([^"]*)"/g)) {
      form.set(key, value);
    }
    if (!form.get("_TOKEN") || !form.get("_FORMID")) throw new Error("Could not read the public childcare download form");
    form.set("_SUBINDEX", "");
    page = await fetch(new URL(action + ".do", childcareCatalog), {
      method: "POST",
      headers: { cookie: [...cookies.values()].join("; "), referer: page.url },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });
  }
  if (!page.ok || !page.body || !/attachment/i.test(page.headers.get("content-disposition") ?? "")) {
    throw new Error(`Childcare download did not return the official archive (HTTP ${page.status})`);
  }
  const archive = join(work, "childcare.zip");
  await pipeline(Readable.fromWeb(page.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(archive));
  const { stdout } = await execute("python3", ["src/verify-catalog.py", "extract-childcare", archive, work]);
  const files = JSON.parse(stdout) as { filename: string; path: string; lastModified: string }[];
  return files.map(file => ({ ...file, url: childcareCatalog }));
}

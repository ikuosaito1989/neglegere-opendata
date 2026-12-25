import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

test("MusicBrainz independent verifier preserves literal CR in COPY records", () => {
  const root=mkdtempSync(join(tmpdir(),"jan-mb-copy-"));
  try {
    const raw=join(root,"raw"), rows=join(root,"rows"), dump=join(root,"mbdump");
    for(const d of [raw,rows,dump]) mkdirSync(d);
    const fields=["id","gid","name","artist_credit","release_group","status","packaging","language","script","barcode","comment","edits_pending","quality","last_updated"];
    const cells=["1","uuid","日本語\r商品","2","3","1","1","1","1","4901234567894","escaped\\rCR","0","-1","2026-12-16"];
    const input=cells.join("\t")+"\n";
    writeFileSync(join(dump,"release"),input);
    const archive=join(raw,"mbdump.tar.bz2");
    execFileSync("tar",["-cjf",archive,"-C",root,"mbdump"]);
    const row=Object.fromEntries(fields.map((field,i)=>[field,i===10?"escaped\rCR":cells[i]]));
    const selected=join(rows,"musicbrainz-release-jan.jsonl");
    writeFileSync(selected,JSON.stringify(row)+"\n");
    const sha=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
    writeFileSync(join(rows,"summary.json"),JSON.stringify([{slug:"musicbrainz-release-jan",sourceFile:"mbdump.tar.bz2",sourceKey:"barcode",sourceSha256:sha(archive),selectedRowsSha256:sha(selected),rowCount:1}]));
    const out=execFileSync("node",["scripts/verify-supplemental-jan.mjs",raw,rows],{encoding:"utf8"});
    assert.match(out,/independent original comparison matched 1 rows/);
  } finally {rmSync(root,{recursive:true,force:true});}
});

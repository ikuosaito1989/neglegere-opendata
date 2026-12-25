import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { publicDataOrigin } from "./static-data.ts";

export const supplementalDirectory = "dist-supplemental-jan";
const raw = ".supplemental-jan-build";
export const supplementalSlugs = [
  "madb-game-jan","madb-anime-jan","gamepres-jan","datakick-jan",
  "wikidata-jan","usda-branded-jan","musicbrainz-release-jan",
] as const;

export type SupplementalMetadata = {
  slug: string; title: string; publisher: string; sourceUrl: string; terms: string; license: string; notice: string;
  rowCount: number; distinctJanCount: number; fields: string[]; buildHash: string;
  files: { url: string; filename: string; sha256: string; columns: string[]; count: number }[];
  jsonFiles: { url: string; rowCount: number; sha256: string }[];
  allRowsUrl?: string;
  detail: { key: string; urlTemplate: string; example: string; description?: string };
  normalizedJanLookup: { byKeyAliases: string[]; dedicatedAliases: string[]; note: string };
};
export type SupplementalProof = {
  slug: string; sourceUrl: string; sourceFiles: { url: string; sha256: string; filename: string }[];
  publicationCommit: string; publicationRunUrl: string; rowCount: number; httpPageRequests: number;
  verifiedAt: string; buildHash: string;
};
export type SupplementalSnapshot = { metadata: SupplementalMetadata; proof?: SupplementalProof };

function run(command: string, args: string[]) {
  return new Promise<void>((accept,reject)=>{
    const child=spawn(command,args,{stdio:"inherit"});
    child.on("error",reject);
    child.on("close",code=>code===0?accept():reject(new Error(command+" exited "+code)));
  });
}
export async function buildSupplementalJan(selfHosted = process.env.BUILD_PROFILE === "self-hosted") {
  await rm(raw,{recursive:true,force:true});
  await rm(supplementalDirectory,{recursive:true,force:true});
  const groups=["light","musicbrainz"];
  const jobs=groups.map(async group=>{
    const orig=join(raw,group,"original");
    const selected=join(raw,group,"selected");
    await run("python3",["scripts/prepare-supplemental-jan.py","--group",group,"--raw",orig,"--out",selected,"--keep-raw"]);
    await run("node",["scripts/verify-supplemental-jan.mjs",orig,selected]);
    await rm(orig,{recursive:true,force:true});
    return selected;
  });
  const results = await Promise.allSettled(jobs);
  const failed = results.find(result=>result.status==="rejected");
  if(failed?.status==="rejected") throw failed.reason;
  const inputs = results.map(result=>(result as PromiseFulfilledResult<string>).value);
  await run("python3",["scripts/emit-supplemental-jan.py","--input",...inputs,"--output",supplementalDirectory,"--origin",publicDataOrigin(),...(selfHosted?["--self-hosted"]:[])]);
  const metadata=JSON.parse(await readFile(join(supplementalDirectory,"datasets.json"),"utf8")) as SupplementalMetadata[];
  await rm(raw,{recursive:true,force:true});
  return metadata.map(m=>({metadata:m})) as SupplementalSnapshot[];
}
export async function readLocalSupplemental(): Promise<SupplementalSnapshot[]> {
  const data=JSON.parse(await readFile(join(supplementalDirectory,"datasets.json"),"utf8")) as SupplementalMetadata[];
  if(data.length!==supplementalSlugs.length || !supplementalSlugs.every(s=>data.some(m=>m.slug===s && m.rowCount>0 && m.buildHash))) throw new Error("Invalid local supplemental build");
  return data.map(metadata=>({metadata}));
}
export function supplementalSpec(metadata: SupplementalMetadata, origin: string) {
  const base="/v1/"+metadata.slug;
  const key=metadata.detail.key;
  const response=(description:string,schema:object)=>({description,content:{"application/json":{schema}}});
  const array={type:"array",items:{type:"object",additionalProperties:true}};
  const lookup=(name:string,example:string)=>({get:{summary:"原本キーに一致するレコード",parameters:[{name,in:"path",required:true,schema:{type:"string",default:example}}],responses:{"200":response("一致行",array),"404":{description:"該当なし"}}}});
  return {openapi:"3.0.3",info:{title:metadata.title,version:"1.0.0"},servers:[{url:origin||"/"}],externalDocs:{url:metadata.sourceUrl},paths:{
    ...(metadata.allRowsUrl?{[base+"/all"]:{get:{summary:"原本順の全件JSON",responses:{"200":response("全件",array)}}}}:{[base+"/files/{file}"]:{get:{summary:"分割全件JSON",parameters:[{name:"file",in:"path",required:true,schema:{type:"integer",minimum:1,default:1}}],responses:{"200":response("分割データ",array)}}}}),
    [base+"/metadata"]:{get:{summary:"出典・更新情報・全件JSON",responses:{"200":response("メタデータ",{type:"object"})}}},
    [base+"/by-key/{"+key+"}"]:lookup(key,metadata.detail.example),
    ...(metadata.normalizedJanLookup.dedicatedAliases.length?{[base+"/by-jan/{jan}"]:lookup("jan",metadata.normalizedJanLookup.dedicatedAliases[0])}:{})
  }};
}
export async function readPublishedSupplemental() {
  const origin="https://opendata.neglegere.com";
  const get=async (path:string)=>{
    const response = await fetch(origin+path+"?verify="+Date.now(),{signal:AbortSignal.timeout(60_000)});
    if(!response.ok) throw new Error(path+": HTTP "+response.status);
    return response.json();
  };
  return Promise.all(supplementalSlugs.map(async slug=>{
    const base="/v1/"+slug;
    const metadata=await get(base+"/metadata") as SupplementalMetadata;
    const proof=await get(base+"/verification") as SupplementalProof;
    if(metadata.slug!==slug || proof.slug!==slug || metadata.rowCount!==proof.rowCount ||
      metadata.buildHash!==proof.buildHash || !Array.isArray(metadata.files) ||
      !Array.isArray(proof.sourceFiles) || metadata.files.length!==proof.sourceFiles.length ||
      !metadata.files.every((file,i)=>file.url===proof.sourceFiles[i].url && file.sha256===proof.sourceFiles[i].sha256 && file.filename===proof.sourceFiles[i].filename)) {
      throw new Error(slug+": published source proof mismatch");
    }
    return {metadata,proof};
  }));
}
export function asPortalDataset({metadata}: SupplementalSnapshot) {
  return {
    slug:metadata.slug,title:metadata.title,description:"日本GS1 JANに一致する商品情報。原本の項目と値を保持して静的配信します。",
    binding:"SUPPLEMENTAL_JAN",
    source:{name:metadata.title.replace(/ API$/,""),publisher:metadata.publisher,url:metadata.sourceUrl,
      terms:metadata.terms,license:metadata.license,notice:metadata.notice},
  };
}
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildSupplementalJan();


import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { assertStaticAssetsConfig } from "./check-static-assets.ts";

const root=resolve(process.argv[2]??"dist-supplemental-jan");
// Resolve the lockfile-pinned local CLI directly, including when invoked by node
// rather than npm run (which alone adds node_modules/.bin to PATH).
const wrangler=fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js",import.meta.url));
if(!(await stat(wrangler)).isFile()) throw new Error("Pinned Wrangler CLI not installed");
type Plan={ name:string;config:string;assetCount:number;routes:string[] };
const plan=(JSON.parse(await readFile(join(root,"plan.json"),"utf8")) as {workers:Plan[]}).workers;
const token=process.env.CLOUDFLARE_API_TOKEN;
if(!token || !process.env.CLOUDFLARE_ACCOUNT_ID) throw new Error("Cloudflare deployment authorization required");
const routeResponse=await fetch("https://api.cloudflare.com/client/v4/zones/3617304c5ec3861a863671098eaa84ec/workers/routes",{
 headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(30_000)});
const routeBody=await routeResponse.json() as {success:boolean;result:{pattern:string;script?:string}[]};
if(!routeResponse.ok||!routeBody.success||!Array.isArray(routeBody.result)) throw new Error("Cannot verify zone routes");
const existing=new Map(routeBody.result.map(r=>[r.pattern.replace(/^https:\/\//,""),r.script]));
const seen=new Set<string>();
let additional=0;
async function count(dir:string):Promise<number>{
 let n=0;
 for(const entry of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,entry.name);
  if(entry.isDirectory()) n+=await count(path);
  else if(entry.isFile()){
    if((await stat(path)).size>25*1024*1024) throw new Error("Oversized asset "+path);
    n++;
  } else throw new Error("Unexpected asset entry "+path);
 }
 return n;
}
for(const item of plan){
 if(!/^neglegere-opendata-supplemental-jan(?:-[1-9]\d*)?$/.test(item.name)) throw new Error("Unrelated Worker rejected");
 const configPath=join(root,item.config);
 const config=JSON.parse(await readFile(configPath,"utf8"));
 assertStaticAssetsConfig(config,configPath);
 if(config.name!==item.name || JSON.stringify(config.routes.map((r:{pattern:string})=>r.pattern))!==JSON.stringify(item.routes))
   throw new Error("Plan differs from config");
 const assetCount=await count(join(root,"workers",item.name,"assets"));
 if(assetCount>100_000) throw new Error("Static Assets limit exceeded: "+item.name);
 for(const route of item.routes){
   if(seen.has(route)) throw new Error("Duplicate route "+route);
   seen.add(route);
   if(existing.has(route)&&existing.get(route)!==item.name) throw new Error("Route ownership conflict: "+route);
   if(!existing.has(route)) additional++;
 }
}
if(existing.size+additional>1000) throw new Error("Zone route capacity exceeded");
console.log("Scoped static route capacity and assets verified: "+plan.length+" Worker(s).");
if(process.argv.includes("--preflight-only")) process.exit(0);
function upload(item:Plan){
 return new Promise<void>((accept,reject)=>{
   const child=spawn(process.execPath,[wrangler,"deploy","--config",join(root,item.config)],{stdio:"inherit"});
   child.on("error",reject);
   child.on("close",code=>code===0?accept():reject(new Error(item.name+" deployment failed "+code)));
 });
}
let next=0;let failure:unknown;
async function work(){
 while(!failure){
   const item=plan[next++];
   if(!item)break;
   try{await upload(item);}catch(e){failure=e;}
 }
}
await Promise.all(Array.from({length:Math.min(2,plan.length)},work));
if(failure)throw failure;


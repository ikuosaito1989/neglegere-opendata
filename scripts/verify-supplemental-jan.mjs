import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { parse } from "csv-parse";
import assert from "node:assert/strict";

const [rawDir,preparedDir] = process.argv.slice(2);
if (!rawDir || !preparedDir) throw new Error("Usage: verify-supplemental-jan.mjs RAW PREPARED");

function eligible(value) {
  if (typeof value !== "string") return false;
  let code=value;
  if (code.length===14 && code[0]==="0") code=code.substring(1);
  if (code.length===13 && code.startsWith("00000")) code=code.substring(5);
  if (!/^(45|49)([0-9]{6}|[0-9]{11})$/.test(code)) return false;
  let sum=0;
  for(let i=0;i<code.length;i++) sum += Number(code[i]) * (((code.length-1-i)%2) ? 3:1);
  return sum%10===0;
}
function selected(record,key) {
  const v=record[key];
  return (Array.isArray(v)?v:[v]).some(eligible);
}
async function fingerprint(file) {
  const hash=createHash("sha256");
  for await(const b of createReadStream(file)) hash.update(b);
  return hash.digest("hex");
}
function listed(zip) {
  return execFileSync("unzip",["-Z1",zip],{encoding:"utf8"}).trim().split("\n");
}
function member(zip,name) {
  const n=listed(zip).filter(s=>s===name || s.endsWith("/"+name));
  assert.equal(n.length,1, "Expected single ZIP member "+name);
  return n[0];
}
function processOutput(command,args) {
  const child=spawn(command,args,{stdio:["ignore","pipe","inherit"]});
  const complete=new Promise((resolve,reject)=>{
    child.on("error",reject);
    child.on("close",code=>code===0?resolve():reject(new Error(command+" exited "+code)));
  });
  return {stream:child.stdout,complete};
}
async function* csvRows(file,columns,archiveMember) {
  const child=archiveMember ? processOutput("unzip",["-p",file,archiveMember]) : null;
  const stream=child ? child.stream : createReadStream(file);
  const parser=parse({columns,bom:true,skip_empty_lines:false});
  stream.on("error",error=>parser.destroy(error));
  stream.pipe(parser);
  for await(const row of parser) yield row;
  if(child) await child.complete;
}
async function* jsonld(entry,file) {
  const zip=file.endsWith(".zip");
  const names=zip?listed(file).filter(s=>s.endsWith(".json")):[file];
  const contexts=[];
  for(const name of names) {
    const raw=zip?execFileSync("unzip",["-p",file,name],{maxBuffer:512*1024*1024}):await readFile(file);
    const parsed=JSON.parse(raw);
    assert.ok(Array.isArray(parsed["@graph"]));
    contexts.push(parsed["@context"]);
    for(const row of parsed["@graph"]) if(selected(row,entry.sourceKey)) yield row;
  }
  if(entry.sourceContext!==undefined) assert.deepStrictEqual(zip?contexts:contexts[0],entry.sourceContext);
}
const datakickColumns=Array.from({length:29},(_,i)=>({2:"gtin14",3:"brand_name",4:"name",5:"size"}[i] ?? "source_column_"+String(i+1).padStart(2,"0")));
const mbColumns=["id","gid","name","artist_credit","release_group","status","packaging","language","script","barcode","comment","edits_pending","quality","last_updated"];
function copyValue(text) {
  if (text==="\\N") return null;
  return text.replace(/\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/g,(_,v)=>{
    if (/^[0-7]/.test(v)) return String.fromCharCode(parseInt(v,8));
    if (/^x[0-9a-fA-F]/.test(v)) return String.fromCharCode(parseInt(v.slice(1),16));
    return ({b:"\b",f:"\f",n:"\n",r:"\r",t:"\t",v:"\v","\\":"\\"})[v] ?? v;
  });
}
// PostgreSQL COPY text records are delimited by LF, not by every character
// readline considers a line break: a literal CR may occur inside a source value.
// A streaming fatal UTF-8 decoder preserves CRs and split multibyte characters.
async function* copyLines(stream) {
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let pending="";
  for await(const chunk of stream) {
    pending+=decoder.decode(chunk,{stream:true});
    let start=0, end;
    while((end=pending.indexOf("\n",start))!==-1) {
      yield pending.slice(start,end);
      start=end+1;
    }
    pending=pending.slice(start);
  }
  pending+=decoder.decode();
  if(pending.length) yield pending;
}
async function* originals(entry,path) {
  switch(entry.slug) {
    case "madb-game-jan": case "madb-anime-jan": case "gamepres-jan":
      yield* jsonld(entry,path);
      break;
    case "datakick-jan":
      for await(const row of csvRows(path,datakickColumns)) if(selected(row,entry.sourceKey)) yield row;
      break;
    case "wikidata-jan": {
      const child=processOutput("python3",["scripts/read-wikidata-sax.py",path]);
      for await(const line of createInterface({input:child.stream,crlfDelay:Infinity})) {
        const row=JSON.parse(line);
        if(selected(row,entry.sourceKey)) yield row;
      }
      await child.complete;
      break;
    }
    case "usda-branded-jan": {
      const branded=[];
      for await(const row of csvRows(path,true,member(path,"branded_food.csv"))) if(selected(row,entry.sourceKey)) branded.push(row);
      const ids=new Set(branded.map(r=>r.fdc_id)), foods=new Map();
      for await(const row of csvRows(path,true,member(path,"food.csv"))) {
        if(ids.has(row.fdc_id)) {
          const list=foods.get(row.fdc_id)??[];
          list.push(row); foods.set(row.fdc_id,list);
        }
      }
      for(const row of branded) {
        assert.ok(foods.has(row.fdc_id),"Missing USDA food row");
        yield {...row,food:foods.get(row.fdc_id)};
      }
      break;
    }
    case "musicbrainz-release-jan": {
      const child=processOutput("tar",["--wildcards","--occurrence=1","-xOf",path,"*/release"]);
      for await(const line of copyLines(child.stream)) {
        const cells=line.split("\t");
        assert.equal(cells.length,mbColumns.length,"release schema");
        if(eligible(cells[9])) yield Object.fromEntries(mbColumns.map((key,i)=>[key,copyValue(cells[i])]));
      }
      await child.complete;
      break;
    }
    default: throw new Error("Unknown source "+entry.slug);
  }
}
const summary=JSON.parse(await readFile(join(preparedDir,"summary.json"),"utf8"));
for(const entry of summary) {
  const original=join(rawDir,entry.sourceFile);
  const prepared=join(preparedDir,entry.slug+".jsonl");
  assert.equal(await fingerprint(original),entry.sourceSha256);
  assert.equal(await fingerprint(prepared),entry.selectedRowsSha256);
  const stream=createReadStream(prepared);
  const preparedRows=createInterface({input:stream,crlfDelay:Infinity})[Symbol.asyncIterator]();
  let count=0;
  for await(const expected of originals(entry,original)) {
    const actual=await preparedRows.next();
    if(actual.done) throw new Error(entry.slug+": generated rows ended before source");
    assert.deepStrictEqual(JSON.parse(actual.value),expected,entry.slug+" source row "+count);
    count++;
  }
  assert.ok((await preparedRows.next()).done,entry.slug+": extra generated source rows");
  assert.equal(count,entry.rowCount,entry.slug+": source row count");
  console.log(entry.slug+": independent original comparison matched "+count+" rows");
}
console.log("Independent original-source verification succeeded.");

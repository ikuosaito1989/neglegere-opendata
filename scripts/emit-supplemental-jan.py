"""Emit supplemental JAN source-specific Static Assets and a scoped deployment plan.

This is a build-stage transform. It must be fed records whose source extraction
was independently verified. It does not publish anything or act on Cloudflare.
"""
import argparse
import collections
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import shutil

spec = importlib.util.spec_from_file_location("prepare_supplemental_jan", pathlib.Path(__file__).with_name("prepare-supplemental-jan.py"))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)
LIMIT_BYTES = 25 * 1024 * 1024
LIMIT_FILES = 100_000
# Every independent worker has its own _headers file.
MAX_DETAIL_ASSETS = LIMIT_FILES - 16  # _headers and later publication proof(s)
HOST = "opendata.neglegere.com"
SOURCE_INFO = {
    "madb-game-jan": ("ゲームパッケージ 日本JAN商品情報 API","国立美術館 国立アートリサーチセンター","https://github.com/mediaarts-db/dataset","https://github.com/mediaarts-db/dataset#12-データセットの権利"),
    "madb-anime-jan": ("アニメビデオパッケージ 日本JAN商品情報 API","国立美術館 国立アートリサーチセンター","https://github.com/mediaarts-db/dataset","https://github.com/mediaarts-db/dataset#12-データセットの権利"),
    "gamepres-jan": ("ゲーム保存協会 日本JAN商品情報 API","ゲーム保存協会","https://www.gamepres.org/data/","https://www.gamepres.org/data/"),
    "datakick-jan": ("Datakick 日本JAN商品情報 API","Datakick","https://gtinsearch.org/download","https://gtinsearch.org/download"),
    "wikidata-jan": ("Wikidata 日本JAN商品情報 API","Wikidata","https://www.wikidata.org/wiki/Property:P3962","https://www.wikidata.org/wiki/Wikidata:Data_access"),
    "usda-branded-jan": ("USDA Branded Foods 日本JAN商品情報 API","USDA","https://fdc.nal.usda.gov/download-datasets/","https://fdc.nal.usda.gov/api-guide/"),
    "musicbrainz-release-jan": ("MusicBrainz 日本JAN音楽ソフト商品情報 API","MetaBrainz Foundation","https://musicbrainz.org/doc/MusicBrainz_Database/Download","https://musicbrainz.org/doc/About/Data_License"),
}
def encode(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode("utf-8")
def sha(raw): return hashlib.sha256(raw).hexdigest()
def write(root, relative, data):
    dest = root / relative
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.exists():
        raise ValueError(f"Duplicate output path {dest}")
    raw = encode(data)
    if len(raw) > LIMIT_BYTES:
        raise ValueError(f"Static file too large: {relative}")
    dest.write_bytes(raw)
    return sha(raw)
def split_rows(rows):
    batch=[]
    used=2
    for row in rows:
        length=len(encode(row))
        if length+2>LIMIT_BYTES: raise ValueError("Source record exceeds static limit")
        if batch and used+length+1>LIMIT_BYTES:
            yield batch
            batch=[]
            used=2
        used += length + bool(batch)
        batch.append(row)
    if batch: yield batch
def make_spec(metadata, origin):
    base="/v1/"+metadata["slug"]
    key=metadata["detail"]["key"]
    response=lambda text,schema: {"description":text,"content":{"application/json":{"schema":schema}}}
    row={"type":"object","additionalProperties":True}
    array={"type":"array","items":row}
    paths={}
    if len(metadata["jsonFiles"])==1:
        paths[base+"/all"]={"get":{"summary":"原本順の全件JSON","responses":{"200":response("全件",array)}}}
    else:
        paths[base+"/files/{file}"]={"get":{"summary":"分割全件JSON","parameters":[{"name":"file","in":"path","required":True,"schema":{"type":"integer","minimum":1,"default":1}}],"responses":{"200":response("分割データ",array)}}}
    paths[base+"/metadata"]={"get":{"summary":"出典・更新情報・全件JSONのURL","responses":{"200":response("メタデータ",{"type":"object"})}}}
    paths[base+"/by-key/{"+key+"}"]={"get":{"summary":"原本キーに一致するレコード","parameters":[{"name":key,"in":"path","required":True,"schema":{"type":"string","default":metadata["detail"]["example"]}}],"responses":{"200":response("一致レコード",array),"404":{"description":"該当なし"}}}}
    if metadata["normalizedJanLookup"]["dedicatedAliases"]:
        paths[base+"/by-jan/{jan}"]={"get":{"summary":"原本GTINの異なる表記が同じJANとなる場合の追加照合","parameters":[{"name":"jan","in":"path","required":True,"schema":{"type":"string","default":metadata["normalizedJanLookup"]["dedicatedAliases"][0]}}],"responses":{"200":response("一致レコード",array),"404":{"description":"該当なし"}}}}
    return {"openapi":"3.0.3","info":{"title":metadata["title"],"version":"1.0.0"},"servers":[{"url":origin or "/"}],"externalDocs":{"url":metadata["sourceUrl"]},"paths":paths}
def emit_dataset(entry, rows_file, root, origin):
    slug=entry["slug"]
    if slug not in SOURCE_INFO: raise ValueError(f"Unknown source {slug}")
    if prepare.digest(rows_file)!=entry["selectedRowsSha256"]: raise ValueError("Prepared file hash mismatch")
    with rows_file.open(encoding="utf-8") as f:
        rows=[json.loads(line) for line in f]
    if len(rows)!=entry["rowCount"] or not rows: raise ValueError("Prepared row count mismatch")
    key=entry["sourceKey"]
    originals=collections.defaultdict(list)
    normalized=collections.defaultdict(list)
    for index,row in enumerate(rows):
        raw_keys=prepare.keys(row,key)
        if not raw_keys: raise ValueError(f"Nonmatching source record {slug}:{index}")
        for raw in raw_keys: originals[raw].append(row)
        for code in dict.fromkeys(prepare.jan(raw) for raw in raw_keys): normalized[code].append(row)
    if len(originals)!=entry["distinctOriginalKeys"] or len(normalized)!=entry["distinctJanCount"]:
        raise ValueError("Distinct-key count mismatch")
    title,publisher,source_url,terms=SOURCE_INFO[slug]
    base=f"v1/{slug}"
    prefix=origin.rstrip("/")+"/"+base
    groups=list(split_rows(rows))
    jsonfiles=[]
    for i,part in enumerate(groups,1):
        relative="all" if len(groups)==1 else f"files/{i}"
        jsonfiles.append({"url":prefix+"/"+relative,"rowCount":len(part),"sha256":write(root,base+"/"+relative,part)})
    for raw,matching in originals.items(): write(root,base+"/by-key/"+raw,matching)
    dedicated_alias=[]
    normalized_by_key=[]
    for code,matching in normalized.items():
        if originals.get(code)==matching: continue
        if code in originals:
            write(root,base+"/by-jan/"+code,matching)
            dedicated_alias.append(code)
        else:
            write(root,base+"/by-key/"+code,matching)
            normalized_by_key.append(code)
    if len(dedicated_alias)+len(normalized_by_key)!=entry["normalizedAliasFiles"]:
        raise ValueError("Normalized alias count mismatch")
    # Keep each dataset separate; every source field/value, including nested
    # objects and empty/null values, appears as captured from its original record.
    source_fields=list(dict.fromkeys(field for row in rows for field in row))
    meta={"slug":slug,"title":title,"publisher":publisher,"sourceUrl":source_url,"terms":terms,"license":entry["license"],
          "notice":"45/49で始まる有効な日本GS1 JANを抽出。原本の商品名・値・重複・順序を保持。日本での販売や製造を保証しない。画像・音声ファイルそのものは配布しない。",
          "rowCount":len(rows),"distinctJanCount":len(normalized),"fields":source_fields,
          "columnSchemas":[{"columns":source_fields,"files":[entry["url"]]}],
          "files":[{"url":entry["url"],"filename":entry["sourceFile"],"sha256":entry["sourceSha256"],"columns":source_fields,"count":len(rows)}],
          "detail":{"key":key,"urlTemplate":prefix+"/by-key/{"+key+"}","example":next(iter(originals))},
          "normalizedJanLookup":{"byKeyAliases":normalized_by_key,"dedicatedAliases":dedicated_alias,
                                 "note":"原本キーを変更しない。正規化JANが原本キーと一致しない場合は追加ファイルを配置。dedicatedAliasesのみ /by-jan/{jan} を使用する。"},
          "jsonFiles":jsonfiles,"buildHash":sha(encode(jsonfiles)),"sourceRowsSha256":entry["selectedRowsSha256"]}
    if len(groups)==1: meta["allRowsUrl"]=jsonfiles[0]["url"]
    if "sourceContext" in entry: meta["sourceContext"]=entry["sourceContext"]
    if slug.endswith("wikidata-jan"): meta["sourceQuery"]=prepare.WIKI_QUERY
    else:
        if slug=="datakick-jan": meta["originalColumnOrder"]=prepare.DATAKICK_FIELDS
        if slug=="musicbrainz-release-jan": meta["originalTable"]="mbdump/release"
        if slug=="usda-branded-jan": meta["originalTables"]=["branded_food.csv","food.csv"]
    write(root,base+"/metadata",meta)
    write(root,f"apis/{slug}/openapi",make_spec(meta,origin))
    # Validate the entire emitted dataset against the source-order selection before
    # any deployment plan may be produced. Independent raw-source parsing is a
    # separate mandatory check and must not be replaced by this comparison.
    assembled=[]
    for f in jsonfiles:
        relative=f["url"].removeprefix(origin.rstrip("/")+"/")
        raw_file=(root/relative).read_bytes()
        if sha(raw_file)!=f["sha256"]: raise ValueError("Emitted asset hash mismatch")
        assembled.extend(json.loads(raw_file))
    if assembled!=rows: raise ValueError("Full output differs from source selection")
    for raw,matching in originals.items():
        if json.loads((root/base/"by-key"/raw).read_bytes())!=matching:
            raise ValueError("Original detail file differs from source selection")
    dedicated_alias_set=set(dedicated_alias)
    for code,matching in normalized.items():
        path="by-jan" if code in dedicated_alias_set else "by-key"
        if json.loads((root/base/path/code).read_bytes())!=matching:
            raise ValueError("Normalized detail file differs from source selection")
    return meta
def route(slug):
    return f"{HOST}/v1/{slug}/*"
def pack_route_groups(groups):
    """Pack complete route groups deterministically without splitting a route.

    Keep reserve space for each Worker's _headers and up to seven publication
    proofs. Sorting by descending file count and then exact route makes the
    plan reproducible even if input directories arrive in a different order.
    """
    bins=[]
    for group in sorted(groups,key=lambda g:(-len(g["assets"]),g["routes"])):
        size=len(group["assets"])
        if not 0 < size <= MAX_DETAIL_ASSETS:
            raise ValueError("Invalid route group size")
        for bin in bins:
            if len(bin["assets"])+size <= MAX_DETAIL_ASSETS:
                bin["assets"].extend(group["assets"])
                bin["routes"].extend(group["routes"])
                break
        else:
            bins.append({"assets":list(group["assets"]),"routes":list(group["routes"])})
    return bins

def plan_workers(dataset_dirs):
    """Partition by dataset or disjoint key prefixes, then pack route groups.

    Each worker receives independent asset paths and scoped route patterns.
    Existing Open Facts and all unrelated datasets are deliberately not in the plan.
    """
    groups=[]
    for slug,directory in dataset_dirs:
        assets=sorted(p.relative_to(directory).as_posix() for p in directory.rglob("*") if p.is_file())
        # The /apis/... openapi file is for the portal; keep it outside the data worker.
        assets=[p for p in assets if p.startswith("v1/")]
        if len(assets)<=MAX_DETAIL_ASSETS:
            groups.append({"assets":[(slug,p) for p in assets],"routes":[route(slug)]})
            continue
        # Oversized source: a parent route with metadata/full parts and
        # disjoint more-specific key prefix routes. Routes keep their original
        # precedence even when packed together; no runtime routing is added.
        prefix=f"v1/{slug}/"
        regular=[p for p in assets if not (p.startswith(prefix+"by-key/") or p.startswith(prefix+"by-jan/"))]
        if len(regular)>MAX_DETAIL_ASSETS: raise ValueError("Metadata/full files exceed Worker limit")
        groups.append({"assets":[(slug,p) for p in regular],"routes":[route(slug)]})
        for kind in ("by-key","by-jan"):
            key_prefix=prefix+kind+"/"
            paths=[p for p in assets if p.startswith(key_prefix)]
            def split(prefix_key, entries):
                if len(entries)<=MAX_DETAIL_ASSETS:
                    yield prefix_key,entries
                    return
                split_groups=collections.defaultdict(list)
                for entry in entries:
                    code=entry.removeprefix(key_prefix)
                    if len(code)<=len(prefix_key): raise ValueError("Overlapping exact GTIN prefix")
                    split_groups[code[len(prefix_key)]].append(entry)
                for digit,items in sorted(split_groups.items()):
                    yield from split(prefix_key+digit,items)
            for pfx,items in split("",paths):
                if items:
                    groups.append({"assets":[(slug,p) for p in items],
                                   "routes":[f"{HOST}/{key_prefix}{pfx}*"]})
    return pack_route_groups(groups)

def build(inputs, output, origin, plan_cloudflare=True):
    global LIMIT_BYTES
    if not plan_cloudflare: LIMIT_BYTES=2**63-1
    output=pathlib.Path(output)
    if output.exists(): raise ValueError("Use a fresh output directory")
    output.mkdir(parents=True)
    dataset_dirs=[]
    metas=[]
    for inp in inputs:
        inp=pathlib.Path(inp)
        for entry in json.loads((inp/"summary.json").read_text()):
            slug=entry["slug"]
            if slug in {x[0] for x in dataset_dirs}: raise ValueError("Duplicate dataset")
            root=output/"sources"/slug
            meta=emit_dataset(entry,inp/(slug+".jsonl"),root,origin)
            dataset_dirs.append((slug,root))
            metas.append(meta)
    if set(x[0] for x in dataset_dirs)!=set(SOURCE_INFO): raise ValueError("Missing one or more of the seven source datasets")
    source_map=dict(dataset_dirs)
    for slug,directory in dataset_dirs:
        target=output/"portal-apis"/"apis"/slug/"openapi"
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(directory/"apis"/slug/"openapi",target)
    if plan_cloudflare:
        plans=plan_workers(dataset_dirs)
        configs=[]
        for i,bin in enumerate(plans):
            name="neglegere-opendata-supplemental-jan"+(f"-{i+1}" if i else "")
            worker=output/"workers"/name
            root=worker/"assets"
            root.mkdir(parents=True,exist_ok=True)
            shutil.copyfile("site/_headers",root/"_headers")
            for slug,relative in bin["assets"]:
                to=root/relative
                to.parent.mkdir(parents=True,exist_ok=True)
                if to.exists(): raise ValueError("Duplicate planned file")
                # Link files when the source and generated asset directories share a filesystem.
                os.link(source_map[slug]/relative,to)
            count=sum(p.is_file() for p in root.rglob("*"))
            if count>LIMIT_FILES: raise ValueError(f"Worker exceeds Static Assets limit: {name}")
            config={"name":name,"compatibility_date":"2026-12-25","workers_dev":False,
                    "routes":[{"pattern":r,"zone_name":"neglegere.com"} for r in bin["routes"]],
                    "assets":{"directory":"./assets","html_handling":"none"}}
            write(worker,"wrangler.jsonc",config)
            configs.append({"name":name,"config":f"workers/{name}/wrangler.jsonc","assetCount":count,"routes":bin["routes"]})
        write(output,"plan.json",{"workers":configs,"datasets":[m["slug"] for m in metas]})
        print(json.dumps(configs,ensure_ascii=False),flush=True)
    else:
        dest=output/"self-hosted"
        for slug,directory in dataset_dirs:
            shutil.copytree(directory/"v1"/slug,dest/"v1"/slug)
    write(output,"datasets.json",metas)
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--input",nargs="+",required=True)
    p.add_argument("--output",required=True)
    p.add_argument("--origin",default="https://opendata.neglegere.com")
    p.add_argument("--self-hosted",action="store_true")
    a=p.parse_args()
    build(a.input,a.output,a.origin,not a.self_hosted)


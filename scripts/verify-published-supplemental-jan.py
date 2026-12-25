"""Verify published source-order JSON against the independently verified static build."""
import hashlib
import json
import os
import sys
import time
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import urlsplit,quote
from urllib.request import Request,urlopen

root=Path(sys.argv[1])
final="--check-record" in sys.argv
origin="https://opendata.neglegere.com"
plan=json.loads((root/"plan.json").read_text())["workers"]
metas=json.loads((root/"datasets.json").read_text())
for metadata in metas:
    slug=metadata["slug"]
    source=root/"sources"/slug
    base=f"/v1/{slug}/"
    requests=0
    def compare(path):
        global requests
        if not path.startswith(base): raise ValueError("Unexpected published path")
        raw=(source/path.lstrip("/")).read_bytes()
        for attempt in range(4):
            try:
                url=origin+path+"?verification="+metadata["buildHash"]+("-final" if final else "-data")
                with urlopen(Request(url,headers={"User-Agent":"Neglegere-OpenData-Static-Check/1.0","Cache-Control":"no-cache"}),timeout=120) as r:
                    requests+=1
                    if r.headers.get_content_type()!="application/json" or r.headers.get("Access-Control-Allow-Origin")!="*":
                        raise ValueError("Unexpected public headers")
                    actual=r.read()
                if hashlib.sha256(raw).digest()!=hashlib.sha256(actual).digest():
                    raise ValueError("Published file differs: "+path)
                return json.loads(actual)
            except Exception:
                if attempt==3:raise
                time.sleep(15)
    live=compare(base+"metadata")
    if live!=metadata:raise ValueError(slug+" metadata differs")
    rows=0
    for part in live["jsonFiles"]:
        url=urlsplit(part["url"])
        if f"{url.scheme}://{url.netloc}"!=origin:raise ValueError("Unexpected origin")
        payload=compare(url.path)
        if not isinstance(payload,list) or len(payload)!=part["rowCount"]:raise ValueError("Row count mismatch")
        rows+=len(payload)
    if rows!=live["rowCount"]:raise ValueError("Total row count mismatch")
    path=urlsplit(live["detail"]["urlTemplate"]).path
    compare(path.replace("{"+live["detail"]["key"]+"}",quote(live["detail"]["example"],safe="")))
    # Compare every configured padded/ambiguous alias (small subset); all ordinary
    # detail assets are validated against full source rows before deployment.
    for code in live["normalizedJanLookup"]["byKeyAliases"]:
        compare(base+"by-key/"+code)
    for code in live["normalizedJanLookup"]["dedicatedAliases"]:
        compare(base+"by-jan/"+code)
    proof_path=source/base[1:]/"verification"
    owning=[worker for worker in plan if "opendata.neglegere.com"+base+"*" in worker["routes"]]
    if len(owning)!=1:raise ValueError("Metadata route ownership is ambiguous")
    asset=root/"workers"/owning[0]["name"]/"assets"/base[1:]/"verification"
    if final:
        proof=compare(base+"verification")
        if proof!=json.loads(proof_path.read_bytes()) or proof["rowCount"]!=rows or proof["buildHash"]!=live["buildHash"]:
            raise ValueError(slug+" publication proof mismatch")
    else:
        proof={"slug":slug,"sourceUrl":metadata["sourceUrl"],"sourceFiles":[{k:f[k] for k in ("url","filename","sha256")} for f in live["files"]],
               "publicationCommit":os.environ["GITHUB_SHA"],"publicationRunUrl":f'https://github.com/{os.environ["GITHUB_REPOSITORY"]}/actions/runs/{os.environ["GITHUB_RUN_ID"]}',
               "rowCount":rows,"httpPageRequests":requests,"verifiedAt":datetime.now(timezone.utc).isoformat(),"buildHash":live["buildHash"]}
        raw=json.dumps(proof,ensure_ascii=False,separators=(",",":"))
        proof_path.write_text(raw,encoding="utf-8")
        asset.write_text(raw,encoding="utf-8")
    print(slug+f": {rows:,} published full rows verified.",flush=True)


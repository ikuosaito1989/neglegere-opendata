"""Daily lightweight check for updated official game-catalog source versions.

No assets are published by this check. Changed source versions must be prepared
and independently compared before deployment. It is safe to run on the free
standard GitHub-hosted runner.
"""
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import urllib.request

spec=importlib.util.spec_from_file_location("supplemental_sources",pathlib.Path(__file__).with_name("prepare-supplemental-jan.py"))
sources=importlib.util.module_from_spec(spec)
spec.loader.exec_module(sources)

def get(url):
    req=urllib.request.Request(url,headers={"Accept":"application/vnd.github+json",
        "User-Agent":"Neglegere OpenData supplemental game version check"})
    with urllib.request.urlopen(req,timeout=45) as f:
        return json.load(f)

mad_latest=get("https://api.github.com/repos/mediaarts-db/dataset/releases/latest")["tag_name"]
gps_latest=get("https://api.github.com/repos/gamepres/gacn/commits/main")["sha"]
gps_url=next(x[2] for x in sources.SOURCES if x[0]=="gamepres-jan")
match=re.search(r"/gamepres/gacn/([a-f0-9]{40})/",gps_url)
if not match or not re.fullmatch(r"[a-f0-9]{40}",gps_latest):
    raise ValueError("Unexpected Game Preservation Society commit format")
gps_current=match[1]
changes=[]
if mad_latest!=sources.MAD_VERSION:
    changes.append(f"- MADB ゲーム・アニメ: {sources.MAD_VERSION} → {mad_latest} ([公式リリース](https://github.com/mediaarts-db/dataset/releases))")
if gps_latest!=gps_current:
    changes.append(f"- Game Preservation Society: {gps_current} → {gps_latest} ([公式コミット](https://github.com/gamepres/gacn/commit/{gps_latest}))")
if changes:
    title="ゲーム系日本JAN原本の更新を確認"
    body="公式配布元の版が公開済みの原本指定と異なります。\n\n"+"\n".join(changes)+"\n\n原本取得・全件照合・配信容量確認後に、対象の専用Static Assets Workerのみ更新してください。更新チェック自身はデプロイしません。"
    print(body)
    if os.environ.get("GH_TOKEN") and os.environ.get("GITHUB_REPOSITORY"):
        repo=os.environ["GITHUB_REPOSITORY"]
        # Avoid creating the same open issue each day. The version check succeeds
        # independently of whether an issue already exists.
        result=subprocess.check_output(["gh","issue","list","--repo",repo,"--state","open","--search",f"\"{title}\" in:title","--json","number,title"],text=True)
        matches=[x for x in json.loads(result) if x["title"]==title]
        if not matches:
            subprocess.run(["gh","issue","create","--repo",repo,"--title",title,"--body",body],check=True)
        else:
            print(f"Open update issue #{matches[0]['number']} already exists.")
else:
    print("Game-related source versions unchanged. No deployment.")

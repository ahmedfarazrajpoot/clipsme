"""Run FA-001 through FA-100 in sequence, stopping at the first failed assertion."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

os.chdir(Path(__file__).resolve().parents[1])
start=int(sys.argv[1]) if len(sys.argv)>1 else 1
end=int(sys.argv[2]) if len(sys.argv)>2 else 100
if not 1<=start<=end<=100 or not __debug__:
    raise SystemExit("Expected 1 <= start <= end <= 100, with assertions enabled")
log=Path(tempfile.mkdtemp(prefix="clipsme-audit-"))/"checks.jsonl"
os.environ.update(AUDIT_LOG=str(log),PYTHONUTF8="1",PYTHONDONTWRITEBYTECODE="1")
os.environ.pop("PYTHONOPTIMIZE",None)
print(log,flush=True)
python=sys.executable
venv=Path("extractor-server/.venv/Scripts/python.exe")
local=str(venv) if venv.exists() else python
server="clipsme-extractor-clean"
def run(*args):
    subprocess.run(args,check=True)
def check(n):
    if n<=65:
        run("node","tests/audit-media.cjs",str(n))
    elif n==66:
        run(python,"tests/audit-export.py")
    elif n in (67,68,71,72):
        run("node","tests/audit-player.cjs",str(n))
    elif n in (69,70,79,83):
        if n!=79:
            run("node","--test","tests/highlights.test.cjs")
        if n!=69:
            run(python,"extractor-server/test_local_app.py")
        if n==83:
            run(python,"-m","unittest","discover","-s",server)
    elif n in (73,74,75,76,77,78,80,82,87,88):
        if n==82:
            run(python,"-m","unittest","discover","-s",server,"-k","prune")
        run(python,server+"/test_audit.py",f"Audit.test_{n:03}")
    elif n==81:
        run(local,"-c","import yt_dlp,yt_dlp_ejs,shutil; assert all(shutil.which(s) for s in ('node','ffmpeg','ffprobe'))")
        for folder in ('extractor-server',server):
            docker=Path(folder,'Dockerfile').read_text()
            assert all(x in docker for x in ('ffmpeg','/bin/node','server.py','EXPOSE'))
        assert 'local_app.py' in Path('Start-ClipsMe.cmd').read_text()
    elif n in (85,89,100):
        run(local if n==89 else python,"tests/audit-files.py",str(n))
    else:
        run("node","tests/audit-final.cjs",str(n))

if start<=59:
    run("node","tests/audit-ui.cjs",str(start),str(min(59,end)))
for n in range(max(60,start),end+1):
    for attempt in (1,2):
        os.environ["AUDIT_PASS"]=str(attempt)
        print(f"FA-{n:03} pass {attempt}",flush=True)
        check(n)
        with log.open("a",encoding="utf8") as f:
            print(json.dumps({"id":n,"pass":attempt}),file=f)
actual=[(row["id"],row["pass"]) for row in map(json.loads,log.read_text().splitlines())]
assert actual==[(n,p) for n in range(start,end+1) for p in (1,2)]
print(len(actual),"successful checks.",log)

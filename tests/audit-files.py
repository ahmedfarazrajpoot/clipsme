"""Local repository checks. Report paths only, never matched credentials."""
import hashlib, re, sys, subprocess
from pathlib import Path

number=int(sys.argv[1])
def git(root,*args):
    return subprocess.check_output(['git','-C',str(root),*args])
for root in (Path('.'), Path('clipsme-extractor-clean')):
    paths=[root/x.decode() for x in git(root,'ls-files','--cached','--others','--exclude-standard','-z').split(b'\0') if x]
    if number==85:
        shapes=rb'(?:AKIA[A-Z0-9]{16}|gh[pousr]_[a-zA-Z0-9]{36}|sk-(?:proj-)?[a-zA-Z0-9_-]{32,}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|AIza[\w-]{35})'
        for p in paths:
            if p.is_file() and p.suffix.lower() in ('.html','.js','.json','.md','.cmd','.py','.env','.cjs','.ps1','.yml','.txt'):
                for value in re.findall(shapes,p.read_bytes()):
                    # Only the two existing YouTube client constants in the extractor.
                    assert p==Path("clipsme-extractor-clean/server.py") and hashlib.sha256(value).hexdigest() in ['01b6940ca3815a06cd99492526ba251b12939e64bcc02c10c0cf0d2d000e3673', '31043aae8be22df7c8159c11f0b029a8a0da56817f00ea996a37cc48db57482c'],p
        print(root,len(paths))
if number==89:
    from yt_dlp.utils import match_filter_func
    for path in ('extractor-server/server.py','clipsme-extractor-clean/server.py'):
        filters=re.findall(r'"--match-filters", "(availability=\w+)"',Path(path).read_text('utf8'))
        allow=match_filter_func(filters)
        for availability in ['public','unlisted','private','premium_only','subscriber_only']:
            assert (allow(dict(availability=availability)) is None)==(availability in ('public','unlisted'))
if number==100:
    for root in (Path('.'),Path('clipsme-extractor-clean')):
        for path in ('.env','cookies.txt','example.mp4','__pycache__/app.pyc','node_modules/example' ):
            git(root,'check-ignore',path)
        for filename in git(root,'ls-files','-z').split(b'\0'):
            assert not filename.endswith((b'.zip',b'.pyc',b'.mp4',b'.webm',b'cookies.txt',b'.env')),filename
        git(root,'diff','--check')
        git(root,'diff','--cached','--check')

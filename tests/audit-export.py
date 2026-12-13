"""Exercise the sibling extractor on local fixtures only."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
sys.path.insert(0, str(Path('clipsme-extractor-clean').resolve()))
import server
p = int(os.environ['AUDIT_PASS'])
with tempfile.TemporaryDirectory() as tmp:
    server.CACHE_DIR = tmp
    source = Path(tmp, 'source.mp4')
    size = '640x360' if p == 1 else '360x640'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i',f'testsrc2=size={size}:rate=5:duration=65','-f','lavfi','-i','sine=frequency=880:duration=65','-c:v','libx264','-preset','ultrafast','-c:a','aac',str(source)],check=True)
    clip,err = server.trim_and_crop_clip(str(source),p,p+60,'9:16',0.3 if p==1 else 0.6)
    assert clip and not err,err
    streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',clip]))['streams']
    video,audio=streams
    assert (video['width'],video['height'],video['codec_name'],video['pix_fmt'],audio['codec_name'])==(1080,1920,'h264','yuv420p','aac')
    for stream in streams:
        assert abs(float(stream['duration'])-60)<0.06 and abs(float(stream['start_time']))<0.06
    print(size,video['duration'],audio['duration'],Path(clip).stat().st_size)

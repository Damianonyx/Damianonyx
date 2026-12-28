"""assemble.py <frames_dir> <mix.wav> <out_dir> [--last n] [--web-mb 92]
Checks every rendered frame, encodes the film twice (master, and a smaller file for the web) and then tests both
files against the originals: length, size, frame rate, frame count, picture order and sound offset."""
import sys, os, glob, json, subprocess, hashlib, argparse, numpy as np, cv2, soundfile as sf
from concurrent.futures import ThreadPoolExecutor
FPS, N, SIZE = 60, 10800, (1920, 1080)
def run(*a, **k): return subprocess.run([str(x) for x in a], check=True, **k)
def frames(d, n):
    f = {int(os.path.basename(p)[:5]): p for p in glob.glob(f'{d}/S??/?????.jpg')}; gone = [i for i in range(n) if i not in f]
    if gone: sys.exit(f'{len(gone)} of {n} frames are missing, first: {gone[:8]}. Run farm.py again; it resumes.')
    return [f[i] for i in range(n)]
def look(p): b = open(p, 'rb').read(); im = cv2.imdecode(np.frombuffer(b, 'u1'), cv2.IMREAD_COLOR); return (hashlib.md5(b).hexdigest(), None if im is None else im.shape[:2], 0 if im is None else float(im.mean()), None if im is None else cv2.resize(im, (96, 54), interpolation=cv2.INTER_AREA).astype('i2'))
def check(F):
    with ThreadPoolExecutor(4) as ex: L = list(ex.map(look, F, chunksize=32))
    bad = [F[i] for i, l in enumerate(L) if l[1] != SIZE[::-1]]; assert not bad, f'unreadable or wrong size: {bad[:5]}'
    same = [i for i in range(1, len(L)) if L[i][0] == L[i-1][0]]; lit = [i for i in same if L[i][2] > 1.]; d = [float(np.abs(L[i][3]-L[i-1][3]).mean()) for i in range(1, len(L))]
    print(f'{len(F)} frames, all {SIZE[0]}x{SIZE[1]}; repeats: {len(same)} ({len(lit)} outside black); mean change per frame {np.mean(d):.2f}, black frames {sum(l[2] < 1 for l in L)}'); return dict(frames=len(F), repeats=len(same), lit_repeats=lit, black=sum(l[2] < 1 for l in L))
def encode(F, wav, out, last, *v):
    """frames are fed as one JPEG stream, so nothing is copied or renumbered"""
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', str(FPS), '-i', '-', *([] if wav is None else ['-i', wav, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '320k' if 'master' in out else '192k', '-ar', '48000']), '-t', f'{last/FPS:.6f}', '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=lanczos+accurate_rnd,format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-g', '120', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', *map(str, v), out], stdin=subprocess.PIPE)
    for f in F: p.stdin.write(open(f, 'rb').read())
    p.stdin.close(); assert p.wait() == 0, 'ffmpeg failed'
def test(mp4, F, wav, last):
    j = json.loads(run('ffprobe', '-v', 'error', '-count_packets', '-show_streams', '-show_format', '-of', 'json', mp4, capture_output=True).stdout); v = next(s for s in j['streams'] if s['codec_type'] == 'video'); a = next(s for s in j['streams'] if s['codec_type'] == 'audio')
    R = dict(file=os.path.basename(mp4), MB=round(int(j['format']['size'])/1e6, 1), seconds=float(j['format']['duration']), video=f"{v['codec_name']} {v['profile']} {v['pix_fmt']}", size=f"{v['width']}x{v['height']}", aspect=v.get('display_aspect_ratio'), fps=v['avg_frame_rate'], frames=int(v['nb_read_packets']), audio=f"{a['codec_name']} {a['sample_rate']} Hz {a['channels']} ch", video_s=float(v['duration']), audio_s=float(a['duration']))
    e = run('ffmpeg', '-v', 'error', '-xerror', '-i', mp4, '-map', '0:v', '-f', 'framemd5', '-', capture_output=True, text=True); h = [l.split(',')[-1].strip() for l in e.stdout.splitlines() if l and l[0] != '#']; R['decode_errors'] = len(e.stderr.splitlines()); R['repeated_pictures'] = sum(a == b for a, b in zip(h, h[1:]))
    ps = []                                        # is picture n really rendered frame n? compare with its neighbours too
    for i in sorted({*np.linspace(5, last-6, 24).astype(int)}):
        raw = run('ffmpeg', '-v', 'error', '-ss', f'{(i-.5)/FPS:.6f}', '-i', mp4, '-frames:v', 1, '-vf', 'scale=480:270:flags=area', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-', capture_output=True).stdout; x = np.frombuffer(raw, 'u1').reshape(270, 480, 3).astype('f4'); er = [float(((cv2.resize(cv2.imread(F[k]), (480, 270), interpolation=cv2.INTER_AREA).astype('f4')-x)**2).mean()) for k in range(i-2, i+3)]; ps.append((int(np.argmin(er))-2, 10*np.log10(65025/max(er[2], 1e-3))))
    R['picture_offset_frames'] = sorted({p[0] for p in ps}); R['picture_match_dB'] = [round(min(p[1] for p in ps), 1), round(float(np.median([p[1] for p in ps])), 1)]
    raw = run('ffmpeg', '-v', 'error', '-i', mp4, '-map', '0:a', '-f', 'f32le', '-ac', '1', '-ar', '48000', '-', capture_output=True).stdout; x = np.frombuffer(raw, 'f4'); m = sf.read(wav)[0].mean(1).astype('f4'); offs = []
    for s in np.linspace(1, last/FPS-3, 8): k = int(s*48000); n = 65536; A = np.fft.rfft(x[k:k+n], 2*n); B = np.fft.rfft(m[k:k+n], 2*n); c = np.fft.irfft(A*np.conj(B)); q = int(np.argmax(c)); offs.append(q if q < n else q-2*n)
    R['sound_offset_ms'] = [round(o/48, 2) for o in offs]; return R
if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('frames'); p.add_argument('wav'); p.add_argument('out'); p.add_argument('--last', type=int, default=N); p.add_argument('--web-mb', type=float, default=92.); p.add_argument('--crf', default='18'); p.add_argument('--preset', default='medium'); a = p.parse_args(); os.makedirs(a.out, exist_ok=True); F = frames(a.frames, a.last); rep = dict(check=check(F)); T = a.last/FPS
    m, w = f'{a.out}/bug-life-master.mp4', f'{a.out}/bug-life.mp4'; encode(F, a.wav, m, a.last, '-crf', a.crf, '-preset', a.preset, '-tune', 'film'); print('master done', flush=True); kb = int((a.web_mb*8000*T/180)/T-200); log = f'{a.out}/pass'
    encode(F, None, '/dev/null', a.last, '-b:v', f'{kb}k', '-preset', 'slow', '-pass', 1, '-passlogfile', log, '-f', 'mp4', '-movflags', 'frag_keyframe'); encode(F, a.wav, w, a.last, '-b:v', f'{kb}k', '-maxrate', '14M', '-bufsize', '28M', '-preset', 'slow', '-pass', 2, '-passlogfile', log); print('web done', flush=True)
    rep['files'] = [test(x, F, a.wav, a.last) for x in (m, w)]; json.dump(rep, open(f'{a.out}/verification.json', 'w'), indent=1); print(json.dumps(rep, indent=1))

"""Render farm for one machine: N workers pull unfinished shots in story order until the film is complete.
Safe to stop and start at any time: finished frames are never rendered again.

usage: python farm.py <frames_dir> [workers=2] [first_shot]
"""
import sys, os, subprocess, threading, time, glob
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
out = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 2; os.makedirs(out, exist_ok=True)
SHOTS = [l.split() for l in subprocess.run([sys.executable, f'{HERE}/render.py', 'list'], capture_output=True, text=True, check=True).stdout.splitlines() if l.startswith('S')]
if len(sys.argv) > 3: k = [s[0] for s in SHOTS].index(sys.argv[3]); SHOTS = SHOTS[k:]+SHOTS[:k]
have = lambda sid: len(glob.glob(f'{out}/{sid}/[0-9][0-9][0-9][0-9][0-9].jpg'))
lock = threading.Lock(); busy = set(); fails = {}; t0 = time.time(); log = open(f'{out}/farm.log', 'a', buffering=1)
def say(m): log.write(f'{time.strftime("%H:%M:%S")} {m}\n')
def work(i):
    while True:
        with lock:
            todo = [(s, int(n)) for s, a, n in SHOTS if s not in busy and fails.get(s, 0) < 3 and have(s) < int(n)]
            if not todo: return
            sid, n = todo[0]; busy.add(sid)
        t = time.time(); b = have(sid)
        with open(f'{out}/{sid}.log', 'a') as f: rc = subprocess.run([sys.executable, f'{HERE}/render.py', sid, '--out', out], stdout=f, stderr=subprocess.STDOUT).returncode
        d = have(sid)-b; say(f'{sid} rc={rc} +{d} frames in {time.time()-t:.0f}s ({(time.time()-t)/max(d, 1):.2f}s/frame), {have(sid)}/{n}')
        with lock:
            busy.discard(sid)
            if rc or have(sid) < n: fails[sid] = fails.get(sid, 0)+1
W = [threading.Thread(target=work, args=(i,)) for i in range(N)]
for w in W: w.start(); time.sleep(8)
for w in W: w.join()
say(f'farm finished: {sum(have(s[0]) for s in SHOTS)} frames, {time.time()-t0:.0f}s, failed: {sorted(fails)}')

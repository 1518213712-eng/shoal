"""录真 App 的两屏：3 派出去的活，4 看电脑画面。一屏一段录像，拆成 30 帧。1 桌面小组件、2 锁屏提醒是系统画的，app-take.sh 直接用 ios/ 那边拍好的原图。"""
from pathlib import Path
from threading import Event
import json, os, signal, subprocess as sp, sys, time
base = Path(__file__).resolve().parents[3]/'dist/take'
tmp = base/'tmp'
S, lang, scenes, *args = sys.argv[1:]
B = 'io.github.1518213712-eng.shoal'
sim = ['xcrun', 'simctl']
pause = lambda s: Event().wait(s)
def run(*a): return sp.run([*sim, *a], text=True, check=True, capture_output=True).stdout.strip()
def launch(*a): run('launch', '--terminate-running-process', S, B, *a, '-frames', str(tmp/'desk'), *args)
def film(n, seconds):
    v = tmp/f'{lang}-{n}.mov'; v.unlink(missing_ok=True)
    p = sp.Popen([*sim, 'io', S, 'recordVideo', '--force', '--codec=h264', v], stderr=sp.PIPE, text=True)
    for line in p.stderr:
        if 'Recording started' in line: break
    t = time.time(); pause(.6)
    pause(max(0, seconds-(time.time()-t)))
    p.send_signal(signal.SIGINT); p.wait(timeout=40)
    root = base/f'app-{lang}'/str(n); root.mkdir(parents=True, exist_ok=True)
    for f in root.glob('*.jpg'): f.unlink()
    sp.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-threads', '2', '-i', v, '-vf', 'fps=30', '-q:v', '2', root/'%05d.jpg'], check=True)
    print(lang, n, len(list(root.glob('*.jpg'))), '帧', flush=True)
run('ui', S, 'appearance', 'dark')
run('status_bar', S, 'override', '--time', '9:41', '--batteryState', 'discharging', '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4')
for n in scenes.split(','):
    if n == '3': launch('-demo', 'live'); pause(6); film(3, 4)
    if n == '4': launch('-demo', 'live', '-desk', 'YES'); pause(6); film(4, 4)

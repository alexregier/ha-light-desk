"""Off and on while music plays, and Music Assistant going away. Real Sendspin server."""
import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import asyncio,aiohttp,json,os,pathlib,shutil,signal,subprocess,sys,time
D=pathlib.Path('/tmp/test_power');shutil.rmtree(D,ignore_errors=True);D.mkdir();(D/'options.json').write_text('{"sendspin_port":8942}')
env={**os.environ,'LIGHT_DESK_PORT':'8842','LIGHT_DESK_MDNS':'0','LIGHT_DESK_DATA':str(D),'PYTHONDONTWRITEBYTECODE':'1'};log=open(D/'log','w');PY=sys.executable
P=subprocess.Popen([PY,str(ROOT/'light_desk/bridge.py')],env=env,stdout=log,stderr=log);time.sleep(4);fail=0
def ok(n,c,x=''):
    global fail;fail+=not c;print('ok  ' if c else 'FAIL',n,x)
async def st(ws,n):
    end=time.time()+n;last={}
    while time.time()<end:
        try:m=json.loads((await ws.receive(timeout=.5)).data)
        except TimeoutError:continue
        last.update({k:m[k] for k in('connected','playing','title','power') if k in m})
    return last
music=lambda:subprocess.Popen([PY,str(ROOT/'tests/sim.py'),'8942','3','156','meta'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
async def main():
    async with aiohttp.ClientSession() as s,s.ws_connect('http://127.0.0.1:8842/ws') as ws:
        m=music();x=await st(ws,9);ok('plays',x.get('playing') and x['title']=='Songs für Liam',x)
        t=time.time();await ws.send_json({'power':False})
        while (await st(ws,.2)).get('power') is not False and time.time()-t<20:pass
        ok('turns off quickly',time.time()-t<3,round(time.time()-t,1));await ws.send_json({'power':True});x=await st(ws,3);ok('turns on',x.get('power') is True and x.get('playing') is False,x);m.kill()
        m=music();x=await st(ws,9);ok('plays again after off and on',x.get('playing') is True,x);m.kill();x=await st(ws,8);ok('stops when Music Assistant is gone',x.get('playing') is False and x.get('connected') is False,x)
try:asyncio.run(main())
finally:P.send_signal(signal.SIGTERM);print('ended with',P.wait(15));print(*[l for l in open(D/'log') if 'ERROR' in l or 'Error' in l])
sys.exit(bool(fail))

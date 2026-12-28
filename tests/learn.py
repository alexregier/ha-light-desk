"""A song plays twice through a real Sendspin server: found by ear first, known in advance the second time, then changed by hand and kept."""
import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import asyncio,aiohttp,json,os,shutil,signal,subprocess,sys,time
D=pathlib.Path('/tmp/test_learn');shutil.rmtree(D,ignore_errors=True);D.mkdir();(D/'options.json').write_text('{"sendspin_port":8943,"online_lyrics":false,"online_mood":false}')
exec(open(ROOT/'tests/sim.py').read().split('async def main')[0])
BPM=150;PARTS=[('calm',5),('build',7),('drop',8)];pcm,truth=song(BPM,PARTS,1);LEN=len(pcm)/SR;LEAD=3
(D/'songs').mkdir();(D/'songs'/'x.song').write_text('{}')
env={**os.environ,'LIGHT_DESK_PORT':'8843','LIGHT_DESK_MDNS':'0','LIGHT_DESK_DATA':str(D),'PYTHONDONTWRITEBYTECODE':'1'};log=open(D/'log','w')
P=subprocess.Popen([sys.executable,str(ROOT/'light_desk/bridge.py')],env=env,stdout=log,stderr=log);time.sleep(4);fail=0
def ok(n,c,x=''):
    global fail;fail+=not c;print('ok  ' if c else 'FAIL',n,x)
from aiosendspin.server.roles.metadata.state import Metadata
async def main():
    srv=SendspinServer(loop=asyncio.get_running_loop(),identity=Identity.generate(),server_name="Test",pairing_store=InMemoryServerPairingStore(),allow_noncompliant_clients=False);srv.connect_to_client("ws://127.0.0.1:8943/sendspin")
    while not srv.connected_clients:await asyncio.sleep(.05)
    c=srv.connected_clients[0];await srv.approve_unpaired(c.client_id);await asyncio.sleep(.8);c=srv.get_client(c.client_id);data=(np.repeat(pcm[:,None],2,1)*30000).astype('<i2')
    async with aiohttp.ClientSession() as s,s.ws_connect('http://127.0.0.1:8843/ws') as ws:
        got=[];maps=[]
        async def read():
            async for m in ws:
                m=json.loads(m.data)
                if 'map' in m:maps.append(m['map'])
                elif 'connected' in m:got.append(m)
        r=asyncio.create_task(read())
        async def play():
            got.clear();st=c.group.start_stream();N=SR//10;t0=None
            for i in range(0,len(data)-N,N):
                st.prepare_audio(data[i:i+N].tobytes(),AudioFormat(sample_rate=SR,bit_depth=16,channels=2));ts=await st.commit_audio()
                if t0 is None:
                    t0=ts/1e6;wait=t0-srv.clock.now_us()/1e6;await asyncio.sleep(max(0,wait));c.group.group_role('metadata').set_metadata(Metadata(title='Lied',artist='Band',track_progress=0,track_duration=int(LEN*1000),playback_speed=1000))
                while ts/1e6-srv.clock.now_us()/1e6>LEAD:await asyncio.sleep(.02)
            await asyncio.sleep(LEAD-.3);out=[m for m in got if m.get('pos') is not None];await c.group.stop();await asyncio.sleep(1);return out
        a=await play();ok('position is known',len(a)>300 and a[-1]['pos']>LEN-3,a and a[-1]['pos']);ok('first time by ear',all(m['size'] is None for m in a));ok('map says first time',any(m and not m['complete'] for m in maps))
        b=await play();real=lambda t:[n for x,n in truth if x<=t][-1];same=lambda m:(m['section']=='build' and real(m['pos'])=='build') or {'verse':'build','outro':'calm'}.get(m['section'],m['section'])==real(m['pos']);far=[m for m in b if min(abs(m['pos']-x) for x,_ in truth)>1];good=sum(map(same,far))/len(far)
        ok('second time all parts are right',good>.95,f'{good:.0%}');ok('peak is announced from far away',max(m['nextIn'] or 0 for m in b if m['next']=='drop')>15 and all(m['nextIn'] is not None for m in b if m['section'] in ('calm','verse','build')));m=[m for m in maps if m][-1];ok('map is complete',m['complete'] and m['plays']>=1 and [p[1] for p in m['parts']]==['calm','verse','drop'],m)
        step=[y['nextIn'] is not None and x['next']==y['next'] and y['nextIn']-x['nextIn']>1 for x,y in zip(b,b[1:]) if x['nextIn'] is not None];ok('countdown does not jump back',sum(step)<=2,sum(step))
        t=asyncio.create_task(play());await asyncio.sleep(9);await ws.send_json({'parts':{'title':'Lied','artist':'Band','parts':[[0,'drop'],[14,'calm']],'upto':0}});await asyncio.sleep(1);ok('change by hand counts at once',got[-1]['section']=='drop' and maps[-1]['mine'],got[-1]['section'])
        await ws.send_json({'parts':{'title':'Lied','artist':'Band','parts':[[0,'nonsense']],'upto':0}});await ws.send_json({'parts':{'title':'Other','artist':'Band','parts':None}});await ws.send_json({'parts':'x'});await asyncio.sleep(1);ok('nonsense changes nothing',maps[-1]['mine'] and got[-1]['section']=='drop');c3=await t
        ok('old notes are set aside',(D/'songs-before-0.6'/'x.song').exists() and not (D/'songs').exists());await ws.send_json({'one':True});ok('kept on disk',any(json.loads(f.read_text())['mine']==[[0,'drop'],[14,'calm']] for f in (D/'learned').glob('*.song')));r.cancel()
        t=asyncio.create_task(play());r=asyncio.create_task(read());await asyncio.sleep(8);await ws.send_json({'forget':{'title':'Other','artist':'Band'}});await asyncio.sleep(.5);ok('only the current song can be forgotten',maps[-1]['mine']);await ws.send_json({'forget':{'title':'Lied','artist':'Band'}});await asyncio.sleep(1);m=maps[-1];ok('song is forgotten',not m['mine'] and not m['complete'] and m['plays']==0 and 'drop' not in [p[1] for p in m['parts']] and not list((D/'learned').glob('*.song')),m);await t;r.cancel()
    await srv.close()
try:asyncio.run(main())
finally:P.send_signal(signal.SIGTERM);print('ended with',P.wait(15));bad=[l for l in open(D/'log') if 'ERROR' in l or 'Error' in l or 'Traceback' in l];print(*bad);fail+=bool(bad)
sys.exit(bool(fail))

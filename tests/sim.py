"""Plays a synthetic rock song through a real Sendspin server to the bridge."""
import asyncio,sys,json,time,numpy as np,aiohttp
from aiosendspin.server.server import SendspinServer
from aiosendspin.server.audio import AudioFormat
from aiosendspin.noise.keys import Identity
from aiosendspin.noise.trust_store import InMemoryServerPairingStore
SR=48000
def song(bpm,parts,seed=1):
    r=np.random.default_rng(seed);bl=60/bpm;tot=sum(p[1] for p in parts)*4*bl;t=np.arange(int(tot*SR))/SR;b=t/bl;q=(b%1)*bl;q8=((b*2)%1)*bl/2;n=r.standard_normal(len(t)).astype(np.float32)
    out=np.zeros(len(t));bar=0;truth=[]
    for name,k in parts:
        m=(b>=bar*4)&(b<(bar+k)*4);truth.append((bar*4*bl,name));bt=np.floor(b).astype(int)
        kick=np.sin(2*np.pi*60*q)*np.exp(-q*14);sn=n*np.exp(-q*16)*(bt%2);hat=n*np.exp(-q8*50);ch=np.floor(b/8).astype(int)%4;f=np.array([110,98,130.8,87.3])[ch];saw=lambda f:2*((f*t)%1)-1
        gtr=np.tanh(3*(saw(f*2)+saw(f*3)))
        if name=='calm':x=.12*np.sin(2*np.pi*f*2*t)+.04*hat+.1*kick*(bt%4==0)
        elif name=='build':x=.35*kick+.14*sn+.05*hat+.10*gtr+.15*np.sin(2*np.pi*f*t)
        else:x=.45*kick+.25*sn+.10*hat+.26*gtr+.2*np.sin(2*np.pi*f*t)+.05*n*np.exp(-(((b/8)%1)*8*bl)*1.2)
        out[m]=x[m];bar+=k
    return np.clip(out,-1,1).astype(np.float32),truth
async def main():
    port=int(sys.argv[1]);speed_ahead=float(sys.argv[2]);bpm=float(sys.argv[3]);withbeats=len(sys.argv)>4
    store=InMemoryServerPairingStore();srv=SendspinServer(loop=asyncio.get_running_loop(),identity=Identity.generate(),server_name="Test Music Assistant",pairing_store=store,allow_noncompliant_clients=False)
    srv.connect_to_client(f"ws://127.0.0.1:{port}/sendspin")
    for _ in range(200):
        await asyncio.sleep(.05)
        cs=srv.connected_clients
        if cs:break
    c=cs[0];print('client',c.name if hasattr(c,'name') else c.client_id,'roles',c.negotiated_role_ids)
    await srv.approve_unpaired(c.client_id);await asyncio.sleep(.8)
    c=srv.get_client(c.client_id)
    pcm,truth=song(bpm,[('calm',4),('build',8),('drop',8),('build',8),('drop',8),('calm',4)])
    data=(np.repeat(pcm[:,None],2,1)*30000).astype('<i2')
    st=c.group.start_stream();N=SR//10;t0=None;got=[]
    async def watch():
        async with aiohttp.ClientSession() as s:
            async with s.ws_connect("http://127.0.0.1:8899/ws") as ws:
                async for m in ws:got.append((srv.clock.now_us()/1e6,json.loads(m.data)))
    w=asyncio.create_task(watch())
    end=None
    for i in range(0,len(data)-N,N):
        st.prepare_audio(data[i:i+N].tobytes(),AudioFormat(sample_rate=SR,bit_depth=16,channels=2));ts=await st.commit_audio()
        if t0 is None:t0=ts/1e6
        if i==0 and withbeats:
            from aiosendspin.server.roles.metadata.state import Metadata
            c.group.group_role('metadata').set_metadata(Metadata(title='Songs für Liam',artist='Kraftklub'))
            from aiosendspin.models.visualizer import BeatTiming
            c.group.group_role('visualizer').append_beat_schedule([BeatTiming(int((t0+k*60/bpm)*1e6),k%4==0) for k in range(150)])
        while ts/1e6-srv.clock.now_us()/1e6>speed_ahead:await asyncio.sleep(.02)
    await asyncio.sleep(speed_ahead);w.cancel()
    errs=[];secs=[];last=None;bp=[];ah=[]
    for t,m in got:
        if not m.get('playing'):continue
        s=t-t0
        if m['section']!=last:secs.append((round(s,1),m['section']));last=m['section']
        if s>12 and m['locked']:
            bp.append(m['bpm']);e=(m['beat']-s*bpm/60+.5)%1-.5;errs.append(e*60/bpm*1000);ah.append(m['ahead'])
    errs=np.array(errs);bp=np.array(bp)
    print(f'bpm {bpm}: right {np.mean(np.abs(bp/bpm-1)<.015)*100:.0f}% last {bp[-1]:.1f} | beat error median {np.median(errs):.0f} ms, 90% within {np.percentile(np.abs(errs-np.median(errs)),90):.0f} ms | ahead {np.median(ah):.1f}s')
    print(' got ',secs);print(' true',[(round(a,1),b) for a,b in truth]);print(' next seen before change:',max([m['nextIn'] or 0 for _,m in got if m.get('playing')]+[0]));print(' character',got[-1][1].get('character'))
    await srv.close()
asyncio.run(main())

"""Learning a song: three plays with a jump, corrections by hand, damaged files. No network."""
import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import sys,tempfile,json;sys.path.insert(0,str(ROOT/'light_desk'));import numpy as np
exec(open(ROOT/'tests/sim.py').read().split('async def main')[0])
from analyzer import Analyzer
from songs import *
fail=0
def ok(n,c,x=''):
    global fail;fail+=not c;print('ok  ' if c else 'FAIL',n,x)
D=pathlib.Path(tempfile.mkdtemp());wr=lambda p,d:p.write_bytes(d);lib=Library(D,wr)
S=[('calm',8),('build',8),('drop',8),('calm',4),('build',8),('drop',12),('calm',4)];x,truth=song(120,S,1);x=x+.004*np.random.default_rng(0).standard_normal(len(x)).astype(np.float32);T=len(x)/SR;kind=lambda s:[n for a,n in truth if a<=s][-1]
def play(lis,start=0.,end=None,lead=3.,jump=None,offset=1000.):
    """plays x from start; returns how often section fits and whether the end of a part was known early"""
    a=Analyzer();a.ease=(lis.library.limits[0]-CALM,lis.library.limits[1]-PEAK);lis.start('T','A',T);lis.progress(offset,start,1);a.new_song(offset);good=n=0;early=0;sizes=set();t=offset;pushed=offset;pos=start;zero=offset-start
    while pos<(end or T)-.2:
        while pushed<t+lead and pushed-zero<T-.1:
            i=int(round((pushed-zero)*SR));a.push(x[i:i+4800],pushed);pushed+=.1
        lis.tick(t,a.around(t)['section'],a.loudness);h=a.around(t);k=lis.parts_around(t,a.on_beat) or lis.by_lyrics(t,h);s=a.state(t,k);real=kind(pos)
        if min(abs(pos-b) for b,_ in truth)>1.5:n+=1;good+=s['section'].replace('outro','calm')==real
        if s['nextIn'] and s['nextIn']>20:early+=1
        if s['section']=='drop':sizes.add(s['size'])
        if jump and pos>=jump[0]:
            pos=jump[1];jump=None;a.cut(t);pushed=t;zero=t-pos;lis.progress(t,pos,1);continue
        t+=.1;pos+=.1
    return good/n,early,sizes
L=Listener(lib);first=play(L);L.finish();ok('first play goes by ear',first[2]=={None},f'{first[0]:.0%} right');s=lib.get('T','A',T);ok('song is known afterwards',bool(s.parts) and s.plays==1,s.parts)
off=[min(abs(p[0]-b) for b,_ in truth) for p in s.parts];ok('parts start where they should, s',max(off)<=1.5,max(off))
second=play(Listener(lib));ok('second play is right and looks ahead',second[0]>.93 and second[1]>200,f'{second[0]:.0%} right, {second[1]} steps with more than 20 beats notice');ok('the last peak is the biggest',1.0 in second[2] and len(second[2])==2,second[2])
j=play(Listener(lib),jump=(10,60));ok('a jump stays right',j[0]>.9,f'{j[0]:.0%}')
D2=pathlib.Path(tempfile.mkdtemp());l2=Library(D2,wr);A=Listener(l2);play(A,end=40);A.finish();h=l2.get('T','A',T);ok('half a song is kept, not judged',.3<h.heard<.6 and not h.parts,h.heard);B=Listener(l2);play(B,start=38);B.finish();h=l2.get('T','A',T);ok('the other half completes it',h.heard>.95 and bool(h.parts),h.heard)
# by hand
E1=Listener(lib);E1.start('T','A',T);E1.progress(0,0,1);E1.edit([[0,'calm'],[20,'drop'],[50,'calm']],0);ok('by hand wins',E1.parts_around(25,lambda t,e:t)['section']=='drop' and lib.get('T','A',T).mine==[(0,'calm'),(20,'drop'),(50,'calm')]);E1.edit(None,0);ok('back to automatic',E1.parts_around(60,lambda t,e:t)['section']!='calm' or not lib.get('T','A',T).mine)
F=Listener(l2);l2.file('N','A',100.);F.start('N','A',100.);F.progress(0,0,1);F.live=[(0.,'calm'),(10.,'build')];F.edit([[0,'calm'],[8,'drop']],12);ok('by hand in the first play counts up to now',F.parts_around(9,lambda t,e:t)['section']=='drop' and F.parts_around(14,lambda t,e:t) is None,F.track())
for bad in ([],[[0,'x']],[['a','calm']],[[float('nan'),'calm']],'x',[[0]]):
    try:F.edit(bad,5);ok('bad parts refused',False,bad)
    except (ValueError,TypeError,IndexError,KeyError):pass
# lessons
before=lib.limits;g=s.gaps();s.mine=[(p[0],'build' if p[1]=='drop' and i==2 else p[1]) for i,p in enumerate(s.parts)];s.upto=T;lib.put(s);ok('corrections teach',lib.lessons and lib.limits!=before and all(3<=v[0]<=12 and .5<=v[1]<=6 for v in lib.lessons.values()),f'{before} -> {lib.limits}');ok('lessons survive a restart',Library(D,wr).limits==lib.limits);s.mine=[];lib.put(s);ok('and are forgotten with the correction',lib.limits==before)
lib.file('T','A',T).write_text('{"v":1,"cells":"!"}');ok('damaged file starts over',lib.get('T','A',T).plays==0)
r=Listener(lib);r.start('T','A',T);r.progress(0,0,1);r.noted=T-1;r.fresh=200;r.progress(T,0,1);r.tick(T+1,'calm',lambda a,b:None);ok('the same song again counts as a new play',r.fresh==0 and r.song.plays==1)
z=Listener(lib);z.start('Radio','',0);ok('streams without length are left alone',z.song is None and z.picture() is None and z.position(5) is None and z.parts_around(5,lambda t,e:t) is None)
# lyrics: verse and chorus equally loud, only the text tells them apart
from lyrics import parse,stretches
LR='\n'.join(f'[{int(t//60):02d}:{t%60:05.2f}] {w}' for t,w in [(16,'verse one'),(20,'verse two'),(24,'verse three'),(28,'verse four'),(32,'Sing, it loud!'),(36,'sing it again'),(40,'Oh (oh)'),(44,'forever'),(48,''),(56,'other one'),(60,'other two'),(64,'other three'),(68,'other four'),(72,'sing it loud'),(76,'Sing it again'),(80,'oh'),(84,'forever'),(96,'')])
ln=parse(LR);ch,su=stretches(ln);ok('chorus found in lyrics',ch==[(32,48),(72,87.0)] or [round(c[0]) for c in ch]==[32,72],ch);ok('no lyrics, no chorus',stretches([])==([],[]) and stretches(parse('[00:01.0] a\n[00:05.0] b'))[0]==[] and parse('plain text')==[])
x,_=song(120,[('calm',8),('drop',16),('calm',4),('drop',20),('calm',4)],1);x=x+.004*np.random.default_rng(0).standard_normal(len(x)).astype(np.float32);truth=[(0,'calm'),(16,'build'),(32,'drop'),(48,'calm'),(56,'build'),(72,'drop'),(88,'drop'),(96,'calm')];T=len(x)/SR
D3=pathlib.Path(tempfile.mkdtemp());l3=Library(D3,wr);plain=play(Listener(l3))
G=Listener(Library(pathlib.Path(tempfile.mkdtemp()),wr));st=G.start;G.start=lambda *a:(st(*a),setattr(G.song,'lines',ln));w=play(G);ok('first play with lyrics is better',w[0]>plain[0]+.1 and w[0]>.8,f'{plain[0]:.0%} -> {w[0]:.0%}');G.finish();ok('known parts use the lyrics',[p[1] for p in G.song.parts][:6]==['calm','build','drop','calm','build','drop'],G.song.parts)
d=G.song.dump();ok('no text is stored','loud' not in json.dumps(d) and Song.load(json.loads(json.dumps(d))).lines==ln)
# asking for lyrics: a small stand-in for the real service
import asyncio,lyrics;from aiohttp import web,ClientSession
async def ask():
    seen=[]
    async def h(r):
        q=r.query;seen.append((q['track_name'],q['artist_name'],q['duration'],r.headers['User-Agent']));t=q['track_name']
        if t=='broken':return web.Response(status=500)
        if t=='Song' and q['artist_name']=='Band':return web.json_response({'syncedLyrics':LR})
        return web.json_response({'code':404},status=404)
    app=web.Application();app.router.add_get('/api/get',h);run=web.AppRunner(app);await run.setup();await web.TCPSite(run,'127.0.0.1',8977).start();lyrics.API='http://127.0.0.1:8977/api/get'
    async with ClientSession() as s:
        a=await lyrics.look_up(s,'Song (Remastered 2011)','Band/Guest',199.6,'1');b=await lyrics.look_up(s,'Unknown','Band',100,'1');c=await lyrics.look_up(s,'broken','Band',100,'1');lyrics.API='http://127.0.0.1:1/';d=await lyrics.look_up(s,'Song','Band',100,'1')
    await run.cleanup();ok('lyrics are asked for',a==ln and b==[] and c is None and d is None and seen[1][:3]==('Song','Band','200') and 'ha-light-desk' in seen[0][3],seen)
asyncio.run(ask())
# the one
res=[]
for bpm in (92,120,157):
    for off in range(4):
        y,_=song(bpm,[('build',12),('drop',12)],bpm+off);y=y[int(off*60/bpm*SR):];a=Analyzer();a.new_song(50);tt=None
        for i in range(0,len(y)-4800,4800):
            a.push(y[i:i+4800],50+i/SR)
            if a.one and tt is None:tt=i/SR
        e=a.end_time-1;true=(e-50)*bpm/60+off;res.append((a.one,round(a.beat_at(e)-true)%4,tt and round(tt)))
ok('the first beat of the bar is found',sum(r[0]=='heard' and r[1]==0 for r in res)>=11 and not any(r[0] and r[1] for r in res),res)
a.tell_one(a.end_time-60/157*1.1,a.end_time-3);ok('told by hand',a.one=='told' and round(a.beat_at(a.end_time-60/157*1.1))%4==0)
import os;ok('size of a song file',(os.path.getsize(next(D2.glob('*.song')))<9000),os.path.getsize(next(D2.glob('*.song'))))
sys.exit(bool(fail))

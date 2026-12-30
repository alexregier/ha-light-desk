"""Kick and snare are found where they are played, and the beats of a known song are right from its start."""
import sys,pathlib,numpy as np;sys.path.insert(0,str(pathlib.Path(__file__).parents[1]/'light_desk'))
from analyzer import Analyzer
from grid import fit,clean,count_from
from songs import Song,Listener,Library
import json,tempfile
R=48000;bad=0
def ok(n,c,x=''):
    global bad;bad+=not c;print('ok  ' if c else 'FAIL',n,x)
def music(T,bpm=130,kicks=(0,2.5),snares=(1,3),quiet=(),shift=0.):
    """bass and guitar in eighths, kick and snare at these beats of a bar. quiet: from, to without drums"""
    r=np.random.default_rng(2);n=int(T*R);t=np.arange(n)/R;B=60/bpm;e=(t%(B/2));y=.12*np.sin(2*np.pi*82*t)*np.exp(-e*6)+.08*np.tanh(4*np.sin(2*np.pi*330*t))*np.exp(-e*5)+.002*r.normal(size=n);K=[];S=[]
    for bar in range(int(T/B/4)+1):
        for l,o in ((kicks,K),(snares,S)):o+=[(bar*4+k)*B+shift for k in l if (bar*4+k)*B+shift<T-.3 and not(quiet and quiet[0]<=(bar*4+k)*B+shift<quiet[1])]
    q=np.arange(int(.25*R))/R;kick=.7*np.sin(2*np.pi*(50*q+3*(1-np.exp(-q*35))))*np.exp(-q*16);kick[:200]+=.15*r.normal(size=200)
    for a in K:i=int(a*R);y[i:i+len(q)]+=kick
    for a in S:i=int(a*R);y[i:i+len(q)]+=.35*r.normal(size=len(q))*np.exp(-q*22)+.3*np.sin(2*np.pi*200*q)*np.exp(-q*25)
    return y.astype(np.float32),K,S
def run(y,grid=None,wrong=0.,one='heard'):
    a=Analyzer();a.new_song(100.);out=[];hits={};led=False
    for i in range(0,len(y)-4800,4800):
        a.push(y[i:i+4800],100+i/R);now=100+(i+4800)/R-3
        if now<100:continue
        if grid and not led:a.lead(grid,100+wrong,one,now);led=True
        s=a.state(now);out.append((now-100,s))
        for d,k,v in s['hits'] or []:hits[round((now-100+d)/.03),k]=now-100+d
    return a,out,[sorted(v for (_,k),v in hits.items() if k==kind) for kind in (0,1)]
def share(got,want):
    got=[g for g in got if 2<g<min(want[-1],36.)];want=[w for w in want if 2<w<min(want[-1],36.)];return np.mean([min(abs(g-w) for w in want)<.04 for g in got] or [0]),np.mean([min([abs(g-w) for g in got] or [9])<.04 for w in want])
y,K,S=music(40,quiet=(16,28));a,o,h=run(y);p,q=share([x for x in h[0]],K),share([x for x in h[1] if not 15<x<29],S)
ok('kicks are found where they are',min(p)>.95,p);ok('snares too',min(q)>.9,q);ok('no drums, no hits',all(s['hits'] is None for t,s in o if 21<t<25),sum(s['hits'] is not None for t,s in o if 21<t<25));ok('they come back',all(s['hits'] is not None for t,s in o if 31<t<35))
on=lambda o,B,a,b,z=0.:np.mean([abs((s['beat']-(t-z)/B+.5)%1-.5)*B<.06 for t,s in o if a<t<b])
# kicks between the beats, snares on them, as in fast punk
y,K,S=music(40,150,(.5,1.5,2.5,3.5),(1,3));a,o,_=run(y);ok('snares tell the beat from the middle',on(o,.4,12,36)>.95,on(o,.4,12,36))
# house: a kick on every beat and a loud hi-hat between all of them, which can pass for a snare
r=np.random.default_rng(3);t=np.arange(30*R)/R;B=60/126;q=t%B;off=(t+B/2)%B;n=r.normal(size=len(t));y=(.6*np.sin(2*np.pi*(48*q+3*(1-np.exp(-q*35))))*np.exp(-q*12)+.12*np.diff(n,prepend=0,n=2,append=0)*np.exp(-off*25)+.25*np.sin(2*np.pi*55*t)*np.minimum(1,off*30)*np.exp(-off*5)+.05*np.sign(np.sin(2*np.pi*440*t))).astype(np.float32)
a,o,_=run(y);ok('a kick on every beat wins against the hi-hat',on(o,B,8,26)>.95,on(o,B,8,26))
# a fill for a bar, half a beat off, moves nothing. Another tempo does, soon
y,K,S=music(40,120);z,_,_=music(40,120,(.5,1.5,2.5,3.5),(),shift=0);y[20*R:22*R]=z[20*R:22*R];a,o,_=run(y);d=[s['beat']-t*2 for t,s in o if 10<t<36];ok('a fill does not move the beat',max(d)-min(d)<.15,max(d)-min(d))
for x,v in ((120,140),(150,100),(128,96)):
    n=int(60/x*48*R);y=np.concatenate([music(60/x*48+1,x)[0][:n],music(22,v)[0]]);_,o,_=run(y);ok(f'follows from {x} to {v}',on(o,60/v,n/R+9.5,n/R+18,n/R)>.95,on(o,60/v,n/R+9.5,n/R+18,n/R))
# a grid from what was followed
B=60/128.3;x=[(t,t/B+.3+7*(t>50)+.5*(t<15),128+.4*np.sin(t)) for t in np.arange(0,180,.5)];g=fit(x,185.);ok('one grid from many looks',g and abs((g[1][1]-g[0][1])/g[1][0]*60-128.3)<.02 and abs((g[0][1]-.3+.5)%1-.5)<.02,g)
x=[(t,t/B+.3+.5*(t<110),128.3) for t in np.arange(0,180,.5)];g=fit(x,185.,[((k-.3)*B,1.) for k in range(5,300,2)]);ok('snares decide which half is right',g and abs((g[0][1]-.3+.5)%1-.5)<.02,g)
ok('music without a steady tempo has none',fit([(t,t*2+(t/25)**2,120+4.8*t/25) for t in np.arange(0,180,.5)],185.)==[]);ok('neither has a short stay',fit([(t,t*2,120.) for t in np.arange(0,35,.5)],185.)==[] and fit([],185.)==[])
ok('odd files are no grid',all(clean(z)==[] for z in (None,5,[[1]],[[0,0]],[[0,0],[0,5]],[[0,0],[10,900]],[['a',1],[2,3]],[[0,0],[float('nan'),3]])))
g=count_from([[0.,.2],[100.,200.2]],[.4+4*.5*2,20.4]);ok('counts from the known first beat',round(np.interp(.4,[0,100],[g[0][1],g[1][1]]))%4==0,g)
# known from the start: a quiet beginning, and the position is off by a tenth
y,K,S=music(40,125,quiet=(0,14));y[:int(14*R)]*=.05;B=60/125;g=[[0.,8.],[40.,8+40/B]]
for w in (0.,.06,-.06):a,o,_=run(y,g,w);ok(f'beats of a known song, position off by {w} s',on(o,B,16,36)>.95 and on(o,B,0,10)>.95 and a.guide,(on(o,B,0,10),on(o,B,16,36)))
ok('and it knows the first of a bar',o[5][1]['one']=='heard' and o[5][1]['beatSource']=='memory');a,o,_=run(y,[[0.,0.],[40.,40*131/60]]);ok('beats of another recording are given up',a.misled and not a.guide and on(o,B,33,36.5)>.9,on(o,B,33,36.5))
a,o,_=run(y,g);by=a.tell_one(137.5+B,137.);ok('the count can be corrected',abs(a.to_one(137.5+B))<B/2 and a.guide)
s=Song('T','A',185.);s.grid=[[0.,.3],[185.,400.]];ok('kept in the file',Song.load(json.loads(json.dumps(s.dump()))).grid==s.grid);d=s.dump();d['grid']=d.pop('beats');ok('older files have none',Song.load(d).grid==[])
D=pathlib.Path(tempfile.mkdtemp());L=Listener(Library(D,lambda p,d:p.write_bytes(d)));L.start('T','A',120.);L.progress(0,0,1)
for t in np.arange(0,119,.1):L.beat(t,t*2+.25,120.,[]);L.tick(t,'calm',lambda a,b:np.full(43,-20.))
L.finish();g=L.library.get('T','A',120.).grid;ok('learned after one play',g and abs(g[0][1]-.25)<.02 and abs(g[1][1]-240.25)<.05,g);L.start('T','A',120.);L.progress(500,0,1);L.fresh=99;L.finish();ok('a short second play keeps it',L.library.get('T','A',120.).grid==g)
print('bad',bad);sys.exit(bad>0)

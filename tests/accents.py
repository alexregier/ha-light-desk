"""Short outliers are seen, steady music has none, and the sound of a part is only called changed when it is."""
import sys,pathlib,numpy as np;sys.path.insert(0,str(pathlib.Path(__file__).parents[1]/'light_desk'))
from analyzer import Analyzer
from songs import find_turns,CELL,TONES
R=48000;B=.5;r=np.random.default_rng(1);bad=0
def ok(n,c,x=''):
    global bad;bad+=not c;print('ok  ' if c else 'FAIL',n,x)
def song(T,stop=(),hit=()):
    t=np.arange(int(T*R))/R;b=t%B;y=.5*np.sin(2*np.pi*55*t)*np.exp(-b*18)+.12*r.normal(size=len(t))*np.exp(-((t+B)%(2*B))*14)+.07*np.sin(2*np.pi*220*t)+.05*np.sin(2*np.pi*1320*t)
    for a,e in stop:y[int(a*R):int(e*R)]*=.01
    for a,e in hit:y[int(a*R):int(e*R)]*=2.2
    return y.astype(np.float32)
def run(y):
    a=Analyzer();a.new_song(100.);i=0;t=100.;out=[]
    while t<100+len(y)/R-3.2:
        while i/R<t-97 and i<len(y):a.push(y[i:i+4800],100+i/R);i+=4800
        out.append((round(t-100,2),a.accent(t)));t+=.05
    return out
o=run(song(60));ok('steady music has none',not any(k for _,k in o))
o=run(song(60,stop=[(30,31)],hit=[(42,42.5)]));s=[t for t,k in o if k=='stop'];h=[t for t,k in o if k=='hit']
ok('a stop is seen while it lasts',s and abs(s[0]-30)<.15 and abs(s[-1]-31)<.15,s[:1]+s[-1:]);ok('a hit is seen while it lasts',h and abs(h[0]-42)<.15 and abs(h[-1]-42.5)<.15,h[:1]+h[-1:])
o=run(song(60,stop=[(30,38)]));ok('a long pause is no outlier',not any(k=='stop' for t,k in o if 30.1<t<35),[x for x in o if x[1]][:2])
n=int(48/CELL);c=np.tile([-20.,-18,-24],(n,1))+r.normal(size=(n,3));q=r.random((8,TONES))[np.arange(n)//4%8]
ok('chords alone are no change',find_turns(c,q)==[],find_turns(c,q));d=c.copy();d[n//2:,0]+=7;ok('a bass that comes in is one',[abs(i-n//2)<=2 for i in find_turns(d,q)]==[True],find_turns(d,q))
e=c.copy();e[40:44]-=15;ok('a short pause is no change',find_turns(e,q)==[]);ok('short parts are left alone',find_turns(c[:20],q[:20])==[])
def jump(gain,bass=1,back=0):
    y=song(30);k=int(15*R);t=np.arange(len(y))/R;y[:k]*=gain
    if not bass:y[:k]-=(gain*.5*np.sin(2*np.pi*55*t)*np.exp(-(t%B)*18))[:k].astype(np.float32)
    a=Analyzer();a.new_song(100.)
    for i in range(0,len(y),4800):a.push(y[i:i+4800],100+i/R)
    return a.jump(100+15-back)
v=[jump(1),jump(.3),jump(1,0),jump(1,1,14.6)];ok('steady music has no jump, a step up has one, bass that comes in too',abs(v[0])<1 and v[1]>8 and v[2]>4 and v[3] is None,v);print('bad',bad);sys.exit(bad>0)

"""Song change, gap, cut and long songs, straight on the analyzer."""
import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import sys;sys.path.insert(0,str(ROOT/'light_desk'));import numpy as np
exec(open(ROOT/'tests/sim.py').read().split('async def main')[0])
from analyzer import Analyzer
S=[('calm',4),('build',8),('drop',12),('build',8),('drop',8)]
for lead in (3,10):
    x1,_=song(120,S,1);x2,_=song(150,S,2);x=np.concatenate([x1,x2])+.004*np.random.default_rng(0).standard_normal(len(x1)+len(x2)).astype(np.float32);T=len(x1)/SR;a=Analyzer();told=False;bad=[0,0];tot=[0,0];jump=0;prev=None;chars=set();parts=[]
    for i in range(0,len(x)-4800,4800):
        a.push(x[i:i+4800],100+i/SR);now=i/SR+.1-lead
        if not told and now>T-20:a.new_song(100+T);told=True
        if now<8:continue
        s=a.state(100+now);k=int(now>=T);tot[k]+=1;bad[k]+=abs(s['bpm']/(150 if k else 120)-1)>.03
        if prev is not None and abs(s['beat']-prev-.1*s['bpm']/60)>.35:jump+=1
        prev=s['beat'];c=a.character(100+now);
        if k==0 and now>16:chars.add(c is None)
        parts.append((round(now),s['section'],s['nth']))
    print('lead',lead,'wrong bpm old/new song %',[round(100*b/t) for b,t in zip(bad,tot)],'beat jumps',jump,'character missing in song 1:',True in chars,'last parts',[p for p in dict.fromkeys((q[1],q[2]) for q in parts)])
x,_=song(130,S,3);a=Analyzer();n=len(x)//2
for i in range(0,n,4800):a.push(x[i:i+4800],50+i/SR)
f=len(a.db);p=len(a.parts);e=50+i/SR+.1
a.push(x[n:n+4800],e+.1);print('gap keeps frames',f,'->',len(a.db),'parts',p,len(a.parts))
a.cut(e-1);
for i in range(0,48000*12,4800):a.push(x[n+i:n+i+4800],e-1+i/SR)
print('after a skip: locked',a.locked,round(a.bpm),'frames',len(a.db))
x,_=song(128,[('build',8),('drop',8)]*14,4);a=Analyzer()
for i in range(0,len(x)-4800,4800):a.push(x[i:i+4800],i/SR+1)
print('long song, count of last peaks',[q for q in a.parts if q[1]=='drop'][-1],'memory frames',len(a.db),'anchors',len(a.anchors))

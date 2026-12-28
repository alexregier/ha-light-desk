import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import sys;sys.path.insert(0,str(ROOT/'light_desk'));sys.argv=['x'];import importlib.util,numpy as np
src=open(ROOT/'tests/sim.py').read().split('async def main')[0];exec(src)
from analyzer import Analyzer
S=[('calm',4),('build',8),('drop',8),('build',8),('drop',8),('build',4),('drop',12),('calm',4)]
for bpm in(118,133,143,157,172,92):
    x,truth=song(bpm,S,int(bpm));x=x+.004*np.random.default_rng(0).standard_normal(len(x)).astype(np.float32);a=Analyzer();secs=[];last=None;ok=tot=0;errs=[];A=3.0
    for i in range(0,len(x)-4800,4800):
        a.push(x[i:i+4800],10+i/48000);t=i/48000+.1-A
        if t<0:continue
        s=a.state(10+t);tr=[n for u,n in truth if u<=t][-1]
        if t>15:
            tot+=1;ok+=s['section']==tr
            r=s['bpm']/bpm;m=min((1,.5,2),key=lambda k:abs(r-k));errs.append(abs(((s['beat']-t*bpm/60*m+.5)%1)-.5)*60/bpm*1000 if abs(r-m)<.02 else 999)
        if s['section']!=last:secs.append((round(t,1),s['section']));last=s['section']
    print(bpm,'->',round(a.bpm,1),f'parts right {100*ok/tot:.0f}%  beat err median {np.median(errs):.0f} ms p90 {np.percentile(errs,90):.0f}');print('  got ',secs);print('  true',[(round(u,1),n) for u,n in truth])
print(a.character(10+t))

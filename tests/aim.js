const A=require('../light_desk/www/aim.js'),E=require('../light_desk/www/engine.js'),{MOVES,RIG,profileOf,Engine,toDmx}=E,R=Math.PI/180;
const rot=(v,ax,a)=>{const c=Math.cos(a),s=Math.sin(a),[x,y,z]=v;return ax=='x'?[x,c*y-s*z,s*y+c*z]:ax=='y'?[c*x+s*z,y,-s*x+c*z]:[c*x-s*y,s*x+c*y,z]};
// real room: 5 x 4 m, 2.5 m high, lamps turned and mounted crooked, some mirrored in tilt
const rig=JSON.parse(JSON.stringify(RIG)),lamps=rig.fixtures.map((l,i)=>({x:-2+4*i/7,y:.2,yaw:(i*77%360)*R,rx:(i%3-1)*6*R,ry:(i%2)*5*R,m:i%4==3?-1:1}));
const H=2.5,W=2.5,D=2,toLamp=(L,v)=>{let d=rot(rot(rot(v,'z',L.yaw),'x',L.rx),'y',L.ry);return[d[0]*L.m,d[1],d[2]]},fromLamp=(L,d)=>rot(rot(rot([d[0]*L.m,d[1],d[2]],'y',-L.ry),'x',-L.rx),'z',-L.yaw);
const aimAt=(L,x,y)=>{const d=toLamp(L,[x-L.x,y-L.y,H]);return[Math.atan2(d[1],d[0])/R,Math.atan2(Math.hypot(d[0],d[1]),d[2])/R]};
const hit=(L,p,t)=>{const v=fromLamp(L,A.direction(p,t));return[L.x+v[0]/v[2]*H,L.y+v[1]/v[2]*H]};
rig.fixtures.forEach((l,i)=>l.frame=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>aimAt(lamps[i],a*W,b*D)));
let worst=0;rig.fixtures.forEach((l,i)=>{const F=A.saved(l);if(!F){console.log('no frame',i,l.frame);return}for(let k=0;k<200;k++){const u=Math.random()*2-1,v=Math.random()*2-1,q=A.solve(F.at(u,v),null,profileOf(rig,l),0),[x,y]=hit(lamps[i],q.pan,q.tilt);worst=Math.max(worst,Math.hypot(x-u*W,y-v*D))}});
console.log('point error in the room, m:',worst.toFixed(5));
console.log('homes',rig.fixtures.map(l=>A.saved(l).home.map(x=>x.toFixed(2)).join('/')).join(' '));
console.log('bad order rejected:',A.makeFrame([rig.fixtures[0].frame[0],rig.fixtures[0].frame[2],rig.fixtures[0].frame[1],rig.fixtures[0].frame[3]])===null,' line rejected:',A.makeFrame([[0,-20],[0,0],[0,10],[0,20]])===null);
for(const [name,r] of [['calibrated',rig],['default',RIG]])for(const mv in MOVES){const S=new A.Solver();let out=0,errs=[],pmax=0,jump=0,fastP=0,n=0,prev;const P=RIG.fixtures.map(()=>null);
 for(let t=0;t<120;t+=1/50){const b=t*128/60,fx=r.fixtures.map((l,i)=>{const s=i/7*2-1;let[q,v]=MOVES[mv](s,b);if(P[i]){const m=2.4/50;q=P[i][0]+Math.max(-m,Math.min(m,q-P[i][0]));v=P[i][1]+Math.max(-m,Math.min(m,v-P[i][1]))}P[i]=[q,v];return{pan:q,tilt:v}});
  const pos=S.step(fx,r,profileOf,1/50);
  pos.forEach((q,i)=>{const F=S.frames[i],h=F.home,pt=(h,q)=>q<0?h+(-1-h)*-q:h+(1-h)*q,u=pt(h[0],Math.max(-1,Math.min(1,fx[i].pan))),v=pt(h[1],Math.max(-1,Math.min(1,fx[i].tilt))),d=F.at(u,v),m=Math.hypot(...d),e=A.direction(q.pan,q.tilt);errs.push(Math.acos(Math.min(1,(d[0]*e[0]+d[1]*e[1]+d[2]*e[2])/m))/R);
   if(r===rig){const[x,y]=hit(lamps[i],q.pan,q.tilt);if(t>1&&(Math.abs(x)>W+.05||Math.abs(y)>D+.05))out++}pmax=Math.max(pmax,Math.abs(q.pan));if(prev){const w=Math.abs(q.pan-prev[i].pan)*50;if(w>200)fastP++}n++});prev=pos.map(x=>({...x}))}
 errs.sort((a,b)=>a-b);console.log(name.padEnd(10),mv.padEnd(7),'err° median',errs[n>>1].toFixed(2),'p95',errs[n*.95|0].toFixed(1),'max',errs[n-1].toFixed(1),'| outside',out && (process.exitCode = 1) ? out : 0,'| max pan',pmax.toFixed(0),'| fast pan %',(100*fastP/n).toFixed(1))}
// fine channels
const e=[new Set(),new Set()],S=new A.Solver();for(let t=0;t<4;t+=1/44){const fx=RIG.fixtures.map(()=>({pan:.3*Math.sin(t/3),tilt:.2,dim:1,rgb:[255,255,255],rgb2:null,strobe:0,wheel:0,gobo:'open',spin:0,zoom:.3}));const d=toDmx(fx,RIG,S.step(fx,RIG,profileOf,1/44));e[0].add(d[2]);e[1].add(d[2]*256+d[3])}
console.log('slow move: coarse steps',e[0].size,'with fine',e[1].size);

// corners that point up to the front, how the lamp hangs, copying and moving an area
{const ok=(n,c,x='')=>{console.log(c?'ok  ':'FAIL',n,x);if(!c)process.exitCode=1},to=(x,y,z)=>[Math.atan2(y,x)/R,Math.atan2(Math.hypot(x,y),z)/R],P=profileOf(RIG,RIG.fixtures[0]),fold=([p,t])=>Math.abs(p)>90?[p-Math.sign(p)*180,-t]:[p,t];
 const area=(h,z)=>[[-2,-1.5,h],[2,-1.5,h],[2,4,z],[-2,4,z]].map(k=>fold(to(...k))),room=d=>d.map(x=>x/Math.hypot(...d)),near=(a,b,e=.02)=>a.every((x,i)=>Math.abs(x-b[i])<e);
 for(const z of [2.4,1,0,-1.1,-2.2]){const F=A.makeFrame(area(2.4,z));if(!F){ok('front height '+z,false,'rejected');continue}const a=[];for(let v=-1;v<=1.001;v+=.05){const d=F.at(0,v);a.push(Math.atan2(d[1],d[2])/R)}const st=a.slice(1).map((x,i)=>x-a[i]);ok('front corners at height '+(2.4-z).toFixed(1)+' m',Math.min(...st)>0&&Math.max(...st)<12&&[[-.8,.3],[0,-.9],[.6,.9]].every(([u,v])=>near(F.locate(F.at(u,v)),[u,v],1e-6)),'largest step '+Math.max(...st).toFixed(1)+'°')}
 let bad=0;lamps.forEach((L,i)=>{if(L.rx||L.ry)return});for(const yaw of [0,40,90,170,-120])for(const m of [1,-1]){const L={yaw:yaw*R,rx:0,ry:0,m},f=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{const d=toLamp(L,[a*2,b*2+.5,2.4]);return to(...d)}),F=A.makeFrame(f);if(!F||![[.7,-.4],[-1,1],[.2,.9]].every(([u,v])=>near(room(F.toRoom(F.at(u,v))),room([u*2,v*2+.5,-2.4]))&&near(F.fromRoom(F.toRoom(F.at(u,v))),F.at(u,v),1e-9)))bad++}ok('area shows how the lamp hangs',!bad,bad);
 const c=area(2.4,0),F=A.makeFrame(c),a=room(F.toRoom(F.at(0,0)));for(const [ax,i] of [['side',0],['depth',1]]){const n=A.moveCorners(c,ax,5,P),G=n&&A.makeFrame(n),b=G&&room(G.toRoom(G.at(0,0)));ok('move '+ax,!!b&&b[i]-a[i]>.04*(i?.3:1),b&&(b[i]-a[i]).toFixed(3));const back=n&&A.moveCorners(n,ax,-5,P);ok('and back',back&&back.every((x,j)=>near(A.direction(...x),A.direction(...c[j]),.001)))}
 ok('out of reach is refused',A.moveCorners(area(2.4,-1.1),'depth',40,P)===null);
 ok('turn',A.moveCorners(c,'turn',5,P)!==null);const from={panInvert:false,tiltInvert:true,panZero:10},t={panInvert:true,tiltInvert:false,panZero:-20},x=A.copyCorners(A.defaultCorners(from,P),from,t,P),y=A.defaultCorners(t,P);ok('copy respects inverts and pan zero',x.every((q,i)=>near(q,y[i],1e-6)));}

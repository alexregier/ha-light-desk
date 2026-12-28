const E=require('../light_desk/www/engine.js'),S=require('../light_desk/www/state.js'),{Desk}=S;let fail=0;const ok=(n,c,x='')=>{if(!c)fail++;console.log(c?'ok  ':'FAIL',n,x)};
const R=(()=>{let a=7;return()=>{a=a*16807%2147483647;return a/2147483647}})(),pick=l=>l[Math.floor(R()*l.length)];
const mus=(t,bpm,sec='drop')=>({playing:true,title:'x',artist:'y',locked:true,beat:t*bpm/60,bpm,level:1,section:sec,nth:0,beatsIn:t*bpm/60+4,next:'',nextIn:null});
// flashes per second, strobe not allowed
let worst=[0];for(const d of Object.keys(E.DIMMER))for(const sp of[.25,.5,1,2])for(const bpm of[90,128,174,200,240]){const D=new Desk({overrides:{spot:{dimmer:d,dimmerSpeed:sp,movement:'still'},beam:{dimmer:d,dimmerSpeed:sp,movement:'still'},color:'single'},intensity:100});let p=null,up=[],low=1;for(let t=0;t<12;t+=1/44){if(Math.round(t*44)%2==0)D.setMusic(mus(t,bpm),t);D.step(t,1/44);const v=D.fx[1].dim;low=Math.min(low,v);if(t>2&&v>low+.35){up.push(t);low=v}if(p!==null&&v>p)low=low;else low=Math.min(low,v);p=v}const r=up.length/10;if(r>worst[0])worst=[r,d,sp,bpm]}
ok('at most 5 flashes per second',worst[0]<=5,worst.join(' '));
// random rigs: blackout and limits must hold in the DMX values
const kinds=Object.keys(E.CHANNELS);let n=0,bad={range:0,dark:0,limit:0,dup:0};
for(let k=0;k<400;k++){const prof=Array.from({length:1+R()*3|0},(_,i)=>({...E.TEMPLATES[R()*E.TEMPLATES.length|0],id:'q'+i,...(R()<.6?{channels:Array.from({length:2+R()*12|0},()=>({kind:pick(kinds),value:R()*255|0}))}:{})}));
 const rig=E.sanitizeRig({profiles:prof,fixtures:Array.from({length:1+R()*32|0},(_,i)=>({profile:pick(prof).id,address:1+i*16}))}),lim=R();
 const over=()=>({movement:pick(Object.keys(E.MOVES)),dimmer:pick(Object.keys(E.DIMMER)),size:R()*1.5,spread:R()*1.5,offset:R(),depth:R(),speed:pick([.25,.5,1,2])});
 const mk=()=>new Desk({rig,strobeOk:R()<.5,intensity:R()*100,limits:{spot:lim,beam:lim},overrides:{spot:over(),beam:over(),color:pick(Object.keys(E.COLORS))}}),D=mk(),bpm=20+R()*280;
 for(let i=0;i<40;i++){const t=i/44+(i>20?R()*50:0);D.setMusic(mus(t-3,bpm,pick(['calm','build','drop','outro'])),i/44);D.setLive('p',{blinder:R()<.2,strobe:R()<.3,hold:R()<.2?R()*8|0:-1},i/44);const dark=i%10===9;D.set({blackout:dark});const x=D.step(i/44,1/44);n++;
  D.fx.forEach((f,j)=>{if(![f.dim,f.pan,f.tilt,f.zoom,...f.rgb].every(Number.isFinite))bad.range++;const l=rig.fixtures[j],p=E.profileOf(rig,l),has=c=>E.has(p,c),rgb=['red','green','blue','white'].some(has);if(l.address+p.channels.length>513)return;
   const v=c=>{const a=p.channels.findIndex(q=>q.kind===c);return a<0?null:x[l.address-1+a]};
   const light=(d)=>{const dim=has('dimmer')?v('dimmer')/255:has('dimstrobe')?(v('dimstrobe')<=0?0:f.strobe&&v('dimstrobe')!==Math.round(p.dimMin+(p.dimMax-p.dimMin)*f.dim)?1:f.dim):has('shutter')&&!rgb?(v('shutter')===p.closed?0:1):1;const col=rgb?Math.max(...['red','green','blue','white'].map(c=>v(c)||0))/255:1;return dim*col};
   if(!has('dimmer')&&!has('dimstrobe')&&!rgb)return;if(dark&&light()>.005)bad.dark++;if(light()>lim+.02)bad.limit++})}}
ok(n+' random steps: finite values',!bad.range,bad.range);ok('blackout is dark in the DMX values',!bad.dark,bad.dark);ok('brightness limit holds in the DMX values',!bad.limit,bad.limit);
// a bad message must not poison the motors
{const D=new Desk({});D.setMusic(mus(0,120),0);D.step(0,.02);D.setMusic({playing:true,bpm:120},.1);for(let t=.1;t<3;t+=.02)D.step(t,.02);ok('bad music message is ignored',D.solver.pos.every(p=>Number.isFinite(p.pan+p.tilt)))}
{const D=new Desk({}),a=JSON.stringify(D.doc.rig);D.doc.rig.fixtures[0].address=77;const c=D.set({rig:{nonsense:1},intensity:33,scenes:[{colors:[['#ff0000'],'#00ff00']}]});ok('invalid rig keeps the old one',D.doc.rig.fixtures[0].address===77&&D.doc.intensity===33&&!('rig'in c));ok('nested color rejected',typeof D.doc.scenes[0].colors[0]==='string')}
{const D=new Desk({blackout:false,limits:{spot:0,beam:0}});D.setLive('a',{aim:[0,10,10]},0);D.step(0,.02);ok('aiming respects limit',D.fx[0].dim===0);D.set({limits:{spot:1,beam:1}});D.step(0,.02);ok('aiming lights one lamp',D.fx[0].dim===.7&&D.fx.slice(1).every(f=>!f.dim));D.set({blackout:true});D.step(0,.02);ok('aiming respects blackout',D.fx[0].dim===0)}
// saved look moves like the live one
{const o={spot:{movement:'circle',size:1.2,dimmerSpeed:.5},beam:{}},A=new Desk({overrides:o,intensity:100}),span=D=>{let m=0;for(let t=0;t<30;t+=1/44){D.setMusic({...mus(t,120),beatsIn:8},t);D.step(t,1/44);if(t>12)m=Math.max(m,Math.abs(D.fx[0].tilt))}return m},a=span(A),B=new Desk({intensity:100});B.set({scenes:[S.lookToScene(A.engine.info.look,'n',0)]});B.set({active:0});const b=span(B);ok('saved look has the same size',Math.abs(a-b)<.06,a.toFixed(2)+' '+b.toFixed(2))}
// page that joins later shows the same song profile
{const D=new Desk({}),c=(e)=>({energy:e,valence:.5,danceability:.5,acousticness:.2,hardness:.5,dynamics:.4});for(let t=0;t<100;t+=.05)D.setMusic({...mus(t,120),character:t<12?null:c(t<40?.3:.8)},t);const p=S.profileFor(D.heard.name,{...D.heard},{},{});ok('late page has the same looks',JSON.stringify(p.looks)===JSON.stringify(D.song().looks)&&D.heard.character.energy===.8)}
{const r=E.sanitizeRig({profiles:[{...E.TEMPLATES[1],id:12345}],fixtures:[{profile:12345,address:510}]});ok('numeric profile id',r.fixtures[0].profile==='12345');ok('fixture past 512 stays off',E.toDmx([{pan:0,tilt:0,dim:1,rgb:[255,255,255],zoom:1,strobe:0,wheel:-1}],r).every(v=>!v))}
process.exit(fail?1:0);

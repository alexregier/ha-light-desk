"""Several devices on the add-on: crossing edits, offline, undo, typing, pads, off switch, sleep. Starts its own bridge."""
import pathlib;ROOT=pathlib.Path(__file__).resolve().parent.parent
import json,os,sys,pathlib,shutil,signal,subprocess,time
from playwright.sync_api import sync_playwright
D=pathlib.Path('/tmp/test_desk');shutil.rmtree(D,ignore_errors=True);D.mkdir();(D/'options.json').write_text('{"sendspin_port":8941}')
env={**os.environ,'LIGHT_DESK_PORT':'8841','LIGHT_DESK_MDNS':'0','LIGHT_DESK_DATA':str(D),'LIGHT_DESK_SLEEP':'3','PYTHONDONTWRITEBYTECODE':'1'};log=open(D/'log','w')
P=subprocess.Popen([sys.executable,str(ROOT/'light_desk/bridge.py')],env=env,stdout=log,stderr=log);time.sleep(4);fail=0
def ok(n,c,x=''):
    global fail;fail+=not c;print('ok  ' if c else 'FAIL',n,x)
node=lambda:subprocess.run(['pgrep','-P',str(P.pid)],capture_output=True,text=True).stdout.split()
SLOW="const W=window.WebSocket;window.WebSocket=class extends W{send(x){window.cut?0:setTimeout(()=>{try{super.send(x)}catch(e){}},150)}}"
try:
  with sync_playwright() as p:
    b=p.chromium.launch();err=[]
    def page(slow=False):
        g=b.new_context(viewport={'width':390,'height':900}).new_page();g.on('pageerror',lambda e:err.append(str(e)));slow and g.add_init_script(SLOW);g.goto('http://127.0.0.1:8841/');g.wait_for_timeout(1300);return g
    a,c=page(True),page(True);w=lambda ms=700:a.wait_for_timeout(ms);t=lambda g,q:g.inner_text(q).replace('\n',' ')
    a.fill('#st','20');c.fill('#st','90');w(1200);ok('crossing edits end equal',a.input_value('#st')==c.input_value('#st'),a.input_value('#st')+' '+c.input_value('#st'))
    c.click('#latch');c.click('#pad3');w();a.click('nav [data-s=scenes]');a.click('#scenePick button:nth-child(6)');w();ok('editing keeps the running preset',t(c,'#look')=='Preset: Heartbeat',t(c,'#look'));ok('preview is marked','this screen' in t(a,'#look'))
    c.click('#pad3');c.click('#latch');w()
    c.click('nav [data-s=scenes]');c.click('#scenePick button:nth-child(6)');c.fill('#ebrightness','30');w();a.click('#scenePick button:nth-child(2)');a.fill('#ename','AAA');w();c.click('#undo');w();ok("undo keeps other people's edits",t(a,'#pad1' if 0 else '#scenePick button:nth-child(2)')=='AAA' and t(c,'#scenePick button:nth-child(2)')=='AAA')
    a.click('#ename');a.keyboard.type('B');c.click('#scenePick button:nth-child(7)');c.fill('#ebrightness','40');w();ok('typing is not interrupted',a.evaluate("document.activeElement.id")=='ename');a.keyboard.type('C');w();ok('typed name arrives',t(c,'#scenePick button:nth-child(2)').endswith('BC'),t(c,'#scenePick button:nth-child(2)'))
    a.click('nav [data-s=live]');c.click('nav [data-s=live]');bb=a.locator('#pad2').bounding_box();a.mouse.move(bb['x']+20,bb['y']+30);a.mouse.down();w(400);c.click('#latch');w();a.mouse.up();w();ok('held pad releases after latch was switched on',t(c,'#look').startswith('Auto'),t(c,'#look'));c.click('#latch');w()
    a.locator('body').press('2') if 0 else None;a.keyboard.down('2');a.keyboard.down('Shift');a.keyboard.up('Shift');a.keyboard.up('2');w();ok('number key releases',t(a,'#look').startswith('Auto'))
    # offline: the engine dies and comes back, a change made meanwhile arrives
    a.evaluate("window.cut=true");os.kill(P.pid,signal.SIGSTOP);time.sleep(8);w(500);os.kill(P.pid,signal.SIGCONT);w(200)
    a.evaluate("window.cut=false");w(3500);a.fill('#gspot','12');w(1500);ok('works again after a break',c.input_value('#gspot')=='12',c.input_value('#gspot'))
    # fixture edit, then a click elsewhere at once
    a.click('nav [data-s=fixtures]');a.click('.lz:nth-child(8) button');a.fill('.lz .more [data-k=address]','200');n=a.locator('.lz').count();a.click('.lz .more [data-a=trash]');w();ok('first click after an input counts',a.locator('.lz').count()==n-1);a.click('#rigUndo');w()
    a.click('.lz:nth-child(8) button') if a.locator('.lz .more').count()==0 else None;a.fill('.lz .more [data-k=panZero]','999');a.keyboard.press('Tab');w(300);ok('cleaned value is shown',a.input_value('.lz .more [data-k=panZero]')=='180');ok('focus stays in the list',a.evaluate("document.activeElement.tagName")!='BODY',a.evaluate("document.activeElement.tagName"))
    # off and on
    a.click('nav [data-s=live]');a.click('#power');a.click('#power');w(1500);ok('off on all devices',a.is_visible('#offBox') and c.is_visible('#offBox'));ok('engine is gone',not node(),node());ok('off survives a restart',(D/'off').exists());x=[float(v) for v in open(f'/proc/{P.pid}/stat').read().rsplit(')',1)[1].split()[11:13]];time.sleep(5);y=[float(v) for v in open(f'/proc/{P.pid}/stat').read().rsplit(')',1)[1].split()[11:13]];ok('computing power while off, % of a core',sum(y)-sum(x)<5,(sum(y)-sum(x))/5)
    c.click('#powerOn');w(2500);ok('on again',a.is_hidden('#offBox') and c.is_hidden('#offBox') and len(node())==1);c.fill('#st','35');w();ok('sync after off',a.input_value('#st')=='35')
    a.context.close();c.context.close();time.sleep(5);ok('sleeps without pages and music',not node(),node());g=page();g.wait_for_timeout(1500);ok('wakes up for a page',g.input_value('#st')=='35');ok('no page errors',not err,err);b.close()
finally:
    P.send_signal(signal.SIGTERM);print('ended with',P.wait(10),'| log errors:',[l for l in open(D/'log') if 'ERROR' in l or 'Traceback' in l])
sys.exit(bool(fail))

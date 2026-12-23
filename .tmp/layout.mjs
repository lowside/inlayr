import {run,start,p,click,key,esc,shot,load,art,gen,measure,more,size,wheel,scroll,log,download,welcome,settle,focus} from './probe.mjs';
await run(async()=>{
 await start();await welcome();await measure('clean');await shot('clean');await load();await art();await shot('art');
 for(const [w,h] of [[1280,720],[1280,900],[390,844],[599,844],[600,800],[601,800],[768,800],[640,240]]){
 const t=w+'x'+h;await size(w,h);await measure(t+'-before');await gen();await p.mouse.move(w-25,h-25);await wheel(-5000);await measure(t+'-fresh');await shot(t+'-fresh');
 await more();await measure(t+'-drawer');await shot(t+'-drawer');await click('#rawExport');await esc();await p.mouse.move(w-25,h-25);await measure(t+'-uncut');await shot(t+'-uncut');
 await key('ArrowRight');await measure(t+'-edited');await shot(t+'-edited');
 await more();await click('#rawExport');await esc();
 if(w>=600){await wheel(97);const before=await scroll();await gen();await click('#sidebarToggle');await measure(t+'-collapsed');await shot(t+'-collapsed');await key('Shift+Tab');log(t+'-reverseTab',await focus());await key('Enter');await measure(t+'-collapsed-drawer');await shot(t+'-collapsed-drawer');if(h===240){log('tinySave',await download(()=>click('#save'),'tiny.inlayr'));await measure('tinySaveSuccess')}
 await esc();log(t+'-escape',await focus());if(w===600){await key('Shift+Tab');log('keyboard export',await download(()=>key('Enter'),'plate.3mf'));await key('Shift+Tab');await key('ArrowRight');await key('Enter');await measure('keyboard generated');log('pointer export',await download(()=>click('#export3mf')));await click('#generate')}
 await click('#sidebarToggle');await settle();log(t+'-scroll',[before,await scroll()]);await key('ArrowRight');}
 }
});

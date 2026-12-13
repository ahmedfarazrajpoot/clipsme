// Run from repo root with playwright-core and Chrome. Use isolated browser storage.
const {chromium}=require('playwright-core'), fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict');
const start=+(process.argv[2]||1),last=+(process.argv[3]||59);
const ids='made studio library tell-me home-faq post watch hub all-features shorts-hub downloader sm-downloader char-guide mode-proof smart-tools compare trending bulk analytics agent agent-audit streamers editor transcript voiceover prompts characters brandkit rewards referral team campaigns review byok tools blog help-blogs faq audit playModal browserModal dlWizard authModal comparison analyzer search channel-stats channel-audit title hashtags captions hooks calculator earnings length thumbpreview description script thumbnail-maker'.split(' ');
const site='https://clipsme.vercel.app';
const record=(n,p,info)=>{
 const row={id:n,pass:p,name:ids[n-1],...info};
 if(process.env.AUDIT_LOG)fs.appendFileSync(process.env.AUDIT_LOG,JSON.stringify(row)+'\n');
 console.log(n,p,row.name,info.elements,info.check||'');
};
async function make(browser,owner,light,fixture){
 const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1920,height:1080}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',e=>{if(e.type()==='error'&&!e.text().includes('Failed to load resource'))errors.push(e.text().slice(0,125))});
 await page.addInitScript(({owner,light})=>{
  if(window!==window.top)return;
  localStorage.setItem('cmTheme',light?'light':'dark');
  if(owner)localStorage.setItem('cmOwnerModeV1','1');
 },{owner,light});
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin===site){
   if(u.pathname==='/')return r.fulfill({...(fixture?{body:fixture}:{path:'index.html'}),contentType:'text/html'});
   if(/^\/(assets|fonts)\/[\w.-]+$|^\/manifest.webmanifest$/.test(u.pathname)&&fs.existsSync('.'+u.pathname))return r.fulfill({path:'.'+u.pathname});
   errors.push('missing '+u.pathname);
  }
  if(u.pathname==='/health')return r.fulfill({headers:{'access-control-allow-origin':'*'},json:{ok:true,ffmpegClip:true}});
  return r.abort();
 });
 await page.goto(site+'/',{waitUntil:'domcontentloaded'});
 await page.addStyleTag({content:'*{transition:none!important;animation:none!important;scroll-behavior:auto!important}'});
 await page.evaluate(async()=>{await document.fonts.ready});
 return {page,errors,owner,light};
}
function inspect({n,id,owner,light,pass}){
 const $=s=>document.querySelector(s), problems=[];
 const sel=n>43?'[data-tool="'+id+'"]':'#'+id;
 if(document.body.classList.contains("cm-owner")!==owner|| (document.documentElement.dataset.theme==='light')!==light)problems.push('mode');
 if(document.querySelectorAll(sel).length!==1)return {problems:['missing or duplicate root '+sel]};
 const el=$(sel),visible=e=>!!(e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
 const blocked=[21,34,39].includes(n)&&!owner;
 if(blocked&&visible(el))problems.push('visitor sees owner section');
 if(!blocked&&!visible(el))problems.push('hidden '+sel);
 const all=[el,...el.querySelectorAll('*')].filter(visible);
 if(!blocked&&!el.innerText.trim())problems.push('empty');
 if(document.documentElement.scrollWidth>innerWidth+1)problems.push('document overflow '+(document.documentElement.scrollWidth-innerWidth));
 let leaves=0,controls=0;
 const parse=s=>(s.match(/[\d.]+/g)||[]).map(Number);
 const lum=a=>a.slice(0,3).reduce((z,v,i)=>z+[.2126,.7152,.0722][i]*((v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4),0);
 for(const e of all){
  const s=getComputedStyle(e),r=e.getBoundingClientRect();
  const label=e.id||e.className||e.tagName;
  if(r.width>2&&r.height>2&&(r.right>innerWidth+2||r.left< -2)&&!e.closest('[class*="scroll"],[class*="carousel"],[class*="marquee"],[class*="track"],[class*="slider"],.table-wrap')) {
   let ok=false;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement)if(['auto','scroll'].includes(getComputedStyle(a).overflowX)){ok=true;break}
   if(!ok)problems.push('outside '+label+' '+Math.round(r.left)+'..'+Math.round(r.right));
  }
  if(e.id&&document.querySelectorAll('#'+CSS.escape(e.id)).length!==1)problems.push('duplicate '+e.id);
  if(e.matches('button,input,textarea,select,a[href]')){
   controls++;
   if(!e.matches('input[type=hidden]')&&!(e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||e.title||e.labels?.length||e.textContent?.trim()||e.querySelector('img[alt]')||e.placeholder||e.closest('label')))problems.push('unnamed '+label);
  }
  for(const k of ['aria-controls','aria-labelledby','aria-describedby','for'])if(e.getAttribute(k))for(const ref of e.getAttribute(k).split(/\s+/))if(!document.getElementById(ref))problems.push('broken '+k+' '+ref);
  if(!Array.from(e.childNodes).some(c=>c.nodeType===3&&c.textContent.trim())||e.matches('option,script,style,select,:disabled')||r.width<2||r.height<2)continue;
  leaves++;
  if(e.scrollWidth>e.clientWidth+3&&e.clientWidth&&s.overflowX==='visible'&&s.display!=='inline'&&!e.closest('pre,code'))problems.push('text overflow '+label+' '+(e.scrollWidth-e.clientWidth));
  let bg=null;
  for(let a=e;a;a=a.parentElement){
   const css=getComputedStyle(a),col=parse(css.backgroundColor);
   if(css.backgroundClip==='text')continue;
   if(css.backgroundImage!=='none'){
    const m=css.backgroundImage.match(/rgb\([^)]+\)/g);
    if(m)bg=parse(m[pass===1?0:m.length-1]);
    if(bg||!css.backgroundImage.startsWith('radial-gradient'))break;
   }
   if(col.length===3||col[3]>.97){bg=col;break}
  }
  const fg=parse(s.color);if(!bg||fg.length!==3||s.webkitTextFillColor==='rgba(0, 0, 0, 0)'||s.textShadow!=='none')continue;
  const a=lum(fg),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  if(ratio<(parseFloat(s.fontSize)>=(+s.fontWeight>=700?18.66:24)?3:4.5)-.003)
   problems.push('contrast '+label+' '+e.innerText.trim().slice(0,18)+' '+ratio.toFixed(2)+' '+fg+' / '+bg);
 }
 return {problems:[...new Set(problems)].slice(0,8),elements:all.length,controls,leaves};
}
async function route({page},n,id,pass){
 await page.evaluate(({n,id,pass})=>{
  document.querySelectorAll('.modal.open').forEach(e=>e.classList.remove('open'));
  if(n>=40&&n<=43){document.getElementById(id).classList.add('open');return}
  const hash='#'+(n>43?'tool-':'')+id;
  history.replaceState(null,'',hash);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  if(pass===2)document.querySelectorAll('#'+CSS.escape(id)+' details').forEach(d=>d.open=true);
 },{n,id,pass});
}
async function audit(browser){
 const states=await Promise.all([0,1,2,3].map(i=>make(browser,!!(i&1),!!(i&2))));
 for(let n=start;n<=last;n++){
  const id=ids[n-1];
  for(let pass=1;pass<=2;pass++){
   const totals={elements:0,controls:0,leaves:0,cases:0};
   const issues=[];
   await Promise.all(states.map(async st=>{
    const {page,errors,owner,light}=st;
    await route(st,n,id,pass);
    for(const width of (pass===1?[1920,768,390]:[390,768,1920])){
     await page.setViewportSize({width,height:({1920:1080,768:1024,390:844})[width]});
     const data=await page.evaluate(inspect,{n,id,owner,light,pass});
     for(const k of ['elements','controls','leaves'])totals[k]+=data[k]||0;
     totals.cases++;
     for(const err of [...data.problems,...errors.splice(0)])issues.push([width,owner?'owner':'visitor',light?'light':'dark',err]);
    }
   }));
   if(issues.length)throw Error(JSON.stringify({n,id,pass,issues:issues.filter((v,i,a)=>a.findIndex(x=>x[3]===v[3])===i).slice(0,12)}));
   if(n>=44)totals.check=await exercise(states[pass===1?0:3].page,id,pass);
   record(n,pass,totals);
  }
 }
}
if(require.main===module)(async()=>{const b=await chromium.launch({channel:'chrome',headless:true});try{await audit(b)}finally{await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={make,inspect,route,site};


async function exercise(page,id,pass){
 const result=await page.evaluate(({id,pass})=>{
  const $=k=>document.getElementById(k),text=k=>($(k).value||$(k).innerText||'').trim();
  const type=(k,v)=>{$(k).value=v;$(k).dispatchEvent(new Event('input',{bubbles:true}))};
  const click=k=>$(k).click();
  const topic=pass===1?'How to make coffee':'Coffee & tea <sample>';
  const requests={comparison:'cmp',analyzer:'vid',search:'search','channel-stats':'cs','channel-audit':'ca'};
  if(requests[id]){
   const prefix=requests[id],out=prefix+'Status';
   type(prefix==='cmp'?'cmpCh1':prefix+'Input',pass===1?'':'not a valid @@@ link');
   $(out).textContent='';
   click(prefix+'Run');return {value:text(out).slice(0,120),ok:text(out).length>4};
  }
  const generators={title:['toolTitleTopic','genTitles','titleResults'],hashtags:['toolHashTopic','genHashtags','hashResults'],captions:['toolCapTopic','genCaptions','captionResults'],hooks:['toolHookTopic','genHooks','hookResults'],description:['descTopic','genDesc','descResults'],script:['swTopic','genScript','scriptResults']};
  if(generators[id]){
   const [field,go,out]=generators[id];type(field,topic);click(go);
   const value=text(out);return {value:value.length,ok:value.length>35&&!$(out).querySelector('sample')&&!/undefined|\[object Object\]/.test(value)};
  }
  if(id==='calculator'){
   type('calcMin',pass===1?0:4);type('calcSec',0);click('calcRun');
   const value=text('calcResults');return {value:value.slice(0,75),ok:(pass===1?/too short/i:/240 seconds/).test(value)};
  }
  if(id==='earnings'){
   type('earnViews',pass===1?-100:100000);type('earnRpm','2.50');click('earnRun');
   const value=text('earnResults');return {value:value.slice(0,145),ok:(pass===1?/enter.*views/i:/250/).test(value)};
  }
  if(id==='length'){
   const len=pass===1?75:101;type('lenTitle','t'.repeat(len));
   const value=text('lenTitleCount');return {value,ok:value.startsWith(len+' / 100')};
  }
  if(id==='thumbpreview'){
   click('thumbSampleBtn');const value=$('thumbSizes').querySelectorAll('img,canvas').length;return {value,ok:value===3};
  }
  type('tmTopic',topic);click('tmGen');const c=$('tmCanvas'),value=[c.width,c.height,text('tmTitle').length,c.toDataURL().length];
  return {value,ok:c.width===1280&&c.height===720&&value[2]>0&&value[3]>10000};
 },{id,pass});
 assert.ok(result.ok,id+' '+JSON.stringify(result));return result.value;
}

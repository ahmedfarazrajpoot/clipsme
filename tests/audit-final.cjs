const {make,route,inspect}=require('./audit-ui.cjs'),{chromium}=require('playwright-core');
const fs=require('fs'),assert=require('assert/strict'),vm=require('vm');
const n=+process.argv[2],pass=+process.env.AUDIT_PASS,html=fs.readFileSync('index.html','utf8');
async function check(){
 const browser=await chromium.launch({channel:'chrome'});
 try{
 const {page:p,errors}=await make(browser,true,pass===2);
 if(n===84){
  assert(await p.evaluate(()=>document.body.classList.contains('cm-owner')));
  assert(await p.evaluate(()=>{
   sessionStorage.setItem('cmOwnerToken','fixture');
   document.querySelector('#ownerAdminTokenInput').value='fixture';
   document.querySelector('#ownerLockBtn').click();
   return !sessionStorage.getItem('cmOwnerToken')&&!document.querySelector('#ownerAdminTokenInput').value&&
     [...document.querySelectorAll('.owner-only')].every(el=>getComputedStyle(el).display==='none')
  }));
 }else if(n===86){
  const escape=vm.runInNewContext('('+html.match(/function escapeHtml\(s\).*$/m)[0]+')');
  const sample=pass===1?'<sample> A & B "text"':{value:1};
  assert.equal(await p.evaluate(s=>{const t=document.createElement('div');t.innerHTML=s;return t.children.length?'unexpected':t.textContent},escape(sample)),String(sample));
  assert(!html.includes('Scan stopped:</b> "+msg'));
  const review = Buffer.from(JSON.stringify({
   s:4,e:64,r:"9:16",yt:pass===1?"abcdefghijk":"invalid thumbnail",t:"<em>Review</em>",cap:"Caption <b>text</b>"
  })).toString("base64url");
  await p.goto("https://clipsme.vercel.app/#review="+review);
  await p.reload({waitUntil:"domcontentloaded"});
  assert.equal(await p.locator("#rvBox h4").textContent(),"<em>Review</em>");
  assert.equal(await p.locator("#rvBox img").count(),pass===1?1:0);
  assert.equal(await p.locator("#rvBox [onerror], #rvBox [onload], #rvBox h4 em").count(),0);
  await p.locator("#rvApprove").click();
  assert.match(await p.locator("#rvBox .nt-tag").textContent(),/Approved/);
  assert.equal(await p.evaluate(async()=>{
   try{await window.__cmServerClipFile("blob:fixture",{});return false}
   catch(error){return error.message==="Local export requires permission"}
  }),true);
 }else if(n===90){
  const env={URL};
  vm.runInNewContext(html.slice(html.indexOf('var EXT_VERSION='),html.indexOf('function extTextFiles(')),env);
  assert.equal(JSON.parse(env.extManifest(true)).manifest_version,3);
  for(const code of [env.POPUP_JS,env.CONTENT_JS,env.BG_JS])new vm.Script(code);
  let click; const sent=[];
  vm.runInNewContext(env.BG_JS,{URL,chrome:{runtime:{onInstalled:{addListener(){}}},contextMenus:{onClicked:{addListener(f){click=f}}},tabs:{create:o=>sent.push(o)}}});
  for(const url of ['https://youtube.com/',pass===1?'https://youtube.com/watch?v=abcdefghijk':'https://www.twitch.tv/videos/123'])click({menuItemId:'clipsme-clip'},{url});
  assert.equal(sent.length,1);assert(sent[0].url.endsWith('#studio'));
 }else if(n===91){
  let handle;
  const source=fs.readFileSync('clipsme-extractor-clean/clipsme-worker-with-upstream.js','utf8').replace(/\r\n/g,"\n").trim();
  assert.equal(await p.evaluate(()=>window.CM_WORKER_CODE),source);
  const ctx={URL,Response,fetch:()=>assert.fail("Worker must only redirect"),addEventListener:(_,fn)=>handle=request=>fn({request,respondWith:v=>ctx.response=v})};
  vm.runInNewContext(source,ctx);
  if(pass===2)ctx.UPSTREAM='https://extractor.example';
  for(const [method,path,status] of [['OPTIONS','',204],['POST','',405],['GET','invalid',400],['GET','https://media.example/file.mp4',302]]){
    handle({method,url:'https://worker.example/?url='+encodeURIComponent(path)});
    const r=await ctx.response;
    assert.equal(r.status,status);assert.equal(r.headers.get('access-control-allow-origin'),'*');
    if(status===302)assert.equal(r.headers.get('location'),pass===1?path:ctx.UPSTREAM+'/download?url='+encodeURIComponent(path)+'&quality=1080')
  }
 }else if(n===92){
  const routes=[...html.matchAll(/"#([\w-]+)":\{el:"(\w+)",title:/g)].map(m=>m.slice(1));
  assert(routes.length>=14);routes.unshift(['library','library'],['download',null]);
  for(const width of [390,768,1920]){
   await p.setViewportSize({width,height:900});
   for(const [hash,id] of routes){
    await route({page:p},1,hash,pass);
    const dims=await p.evaluate(id=>[document.documentElement.scrollWidth,!!(!id||document.getElementById(id)?.getClientRects().length)],id);
    assert(dims[0]<=width+1&&dims[1],hash+' '+width+' '+dims);
   }
  }
 }else if(n===93){
  for(const width of [390,360,768]){
   await p.setViewportSize({width,height:844});
   const small=await p.evaluate(()=>[...document.querySelectorAll('.topbar :is(button,a,input,select),#mobileNav :is(a,button),.footer-links a')].filter(e=>e.getClientRects().length&&(e.offsetHeight<44||e.offsetWidth<44)).map(e=>[e.id||e.className||e.textContent.slice(0,12),e.offsetWidth,e.offsetHeight]));
   assert(!small.length,JSON.stringify(small.slice(0,16)))
  }
 }else if(n===94){
  const routes=[...html.matchAll(/"#([\w-]+)":\{el:"(\w+)",title:/g)].map(m=>m.slice(1));
  assert(routes.length>=14);routes.unshift(['library','mobileNav'],['library','topbarAudit']);await p.evaluate(()=>document.querySelector('.topbar').id='topbarAudit');const problems=[];
  for(const width of [390,1920]){
   await p.setViewportSize({width,height:900});
   for(const [hash,id] of routes){
    await route({page:p},1,hash,pass);
    const r=await p.evaluate(inspect,{n:1,id,owner:true,light:pass===2,pass});
    for(const msg of r.problems)if(msg.startsWith('contrast'))problems.push(id+' '+msg);
   }
  }
  assert(!problems.length,JSON.stringify([...new Set(problems)].slice(0,10)))
 }else if(n===95){
  const assets=fs.readdirSync('fonts').map(x=>'fonts/'+x).concat(fs.readdirSync('assets').map(x=>'assets/'+x));
  for(const icon of JSON.parse(fs.readFileSync('manifest.webmanifest')).icons)assert(assets.includes(icon.src));
  const failed=await p.evaluate(async paths=>{
   const bad=[];
   for(const path of paths){
    const r=await fetch(path);if(!r.ok)bad.push(path);
    if(path.endsWith('.woff2'))await new FontFace('test',await r.arrayBuffer()).load();
    else if(path.startsWith('assets/')){let img=new Image();img.src=path;await img.decode();if(!img.naturalWidth)bad.push(path)}
   }
   return bad;
  },assets);
  assert.deepEqual(failed,[]);
 }else if(n===96){
  await p.addInitScript(()=>{window.rejections=[];window.addEventListener('unhandledrejection',e=>window.rejections.push(String(e.reason)))});
  await p.reload({waitUntil:'domcontentloaded'});
  for(const id of ['studio','library','editor','extension','privacy','home-faq','studio'])await route({page:p},1,id,pass);
  await p.waitForTimeout(1400);
  assert.deepEqual(await p.evaluate(()=>window.rejections),[]);
 }else if(n===97){
  for(const id of ['playModal','browserModal','dlWizard','authModal']){
   await p.locator('.topbar .brand').first().focus();
   await route({page:p},40,id,pass);
   const dialog=p.locator('#'+id);
   assert(await dialog.getAttribute('aria-label'));
   assert.equal(await dialog.getAttribute('aria-modal'),'true');
   for(let i=0;i<16;i++){
    await p.keyboard.press(pass===1?'Tab':'Shift+Tab');
    assert(await dialog.evaluate(d=>d.contains(document.activeElement)),id+' focus');
   }
   await p.keyboard.press('Escape');
   assert(!(await dialog.isVisible()),id);
   assert(await p.evaluate(()=>document.activeElement.matches('.brand')),id+' restore');
  }
 }else if(n===98){
  await p.setViewportSize({width:pass===1?1366:390,height:850});
  await p.addInitScript(()=>{
   window.metric={cls:0,lcp:0,interaction:0};
   for(const type of ['layout-shift','largest-contentful-paint','event'])new PerformanceObserver(list=>{
    for(const e of list.getEntries()){
     if(type==='layout-shift'&&!e.hadRecentInput){
      metric.cls+=e.value;
      if(e.value>.01)metric.sources=(metric.sources||[]).concat(e.sources.map(s=>[e.value.toFixed(3),s.node?.id||s.node?.className||s.node?.nodeName,s.previousRect.y,s.currentRect.y]));
     }
     if(type==='largest-contentful-paint')metric.lcp=e.startTime;
     if(type==='event'&&e.interactionId)metric.interaction=Math.max(metric.interaction,e.duration);
    }
   }).observe({type,buffered:true,durationThreshold:16});
  });
  await p.reload({waitUntil:'domcontentloaded'});await p.waitForTimeout(1150);
  await p.locator('.topbar a.brand').first().click();
  await p.waitForTimeout(500);
  const metric=await p.evaluate(()=>window.metric);
  console.log(metric);assert(metric.lcp>0&&metric.lcp<=2500&&metric.cls<=0.1&&metric.interaction<=200)
 }else if(n===99){
  const root='https://ahmedfarazrajpoot.github.io/clipsme/';
  const data=await p.evaluate(()=>({
   canonical:document.querySelector('[rel=canonical]').href,
   url:document.querySelector('[property="og:url"]').content,
   images:['[property="og:image"]','[name="twitter:image"]'].map(s=>document.querySelector(s).content),
   schema:[...document.querySelectorAll('script[type="application/ld+json"]')].map(e=>JSON.parse(e.textContent)['@type']),
   manifest:document.querySelector('[rel="manifest"]').getAttribute('href')
  }));
  assert(data.canonical===root&&data.url===root);
  assert.deepEqual(data.schema,['WebApplication','FAQPage']);
  for(const image of data.images)assert(image.startsWith(root)&&fs.existsSync(image.slice(root.length)));
  assert(fs.readFileSync('robots.txt','utf8').includes(root+'sitemap.xml'));
  assert(fs.readFileSync('sitemap.xml','utf8').includes('<loc>'+root+'</loc>'));
  const manifest=JSON.parse(fs.readFileSync(data.manifest));
  assert(fs.existsSync(manifest.start_url));
  for(const icon of manifest.icons)assert.equal(await p.evaluate(async src=>{const im=new Image();im.src=src;await im.decode();return im.width+'x'+im.height},icon.src),icon.sizes);
 }else throw Error('missing check '+n);
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});

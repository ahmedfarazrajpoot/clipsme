const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync:run}=require('node:child_process');
const test=+process.argv[2],pass=+process.env.AUDIT_PASS;
const site="https://clipsme.vercel.app",pc="http://127.0.0.1:8787",cloud="https://clipsme-extractor-1.onrender.com";
const key="abcdefghijk",other="12345678901";
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cm-player-'));
 const source=path.join(dir,'source.mp4'),out=path.join(dir,'out.mp4');
 const browser=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
 try{
  const p=await browser.newPage(),errors=[],requests=[],files=[],thumbs=[];
  let allowPreview=test!==72||pass===1;
  await p.context().grantPermissions(['local-network-access'],{origin:site});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('download',d=>files.push(d.suggestedFilename()));
  run('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=360x640:r=20:d=4','-f','lavfi','-i','sine=frequency=400:duration=4','-c:v','libx264','-preset','ultrafast','-c:a','aac',source]);
  await p.addInitScript(({key,other,test,pass})=>{
   if(test===67&&pass===2){
    const BrowserRecorder=window.MediaRecorder;
    let injected=false;
    window.MediaRecorder=class extends BrowserRecorder {
     constructor(stream,options){
      const audio=stream.getAudioTracks();
      if(!injected&&audio.length){
       injected=true;
       super(new MediaStream(audio),{mimeType:"audio/mp4"});
      }else super(stream,options);
     }
    };
   }
   const clips=Array.from({length:test===68?10:1},(_,i)=>{
    const start=60+i*70;
    return {n:i+1,ytId:i>=5?other:key,source:"yt",start,end:start+(test===67?4:66),title:"Test "+i,caption:"",ratio:"9:16",score:60,batch:"Test source",captionCues:[{t:start,end:start+2,text:'First cue'},{t:start+2,end:start+4,text:'दूसरी पंक्ति'}]};
   });
   localStorage.setItem("clipsmeSavedSessionV1",JSON.stringify({clips,ytId:key,source:"yt",duration:1248,ytTitle:"Test"}));
   if(test===72)window.YT={Player:class{constructor(el,o){this.destroy=()=>{};setTimeout(()=>o.events.onError({data:pass===1?101:150}),80)}}};
  },{key,other,test,pass});
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   const headers={'access-control-allow-origin':site,'access-control-expose-headers':'X-ClipsMe-Trimmed'};
   if(u.origin===site&&u.pathname==='/')return r.fulfill({path:'index.html',contentType:'text/html'});
   if(u.hostname==='i.ytimg.com'){
    thumbs.push(u.pathname);
    if(pass===2||!u.pathname.includes('maxresdefault'))return r.fulfill({path:'assets/icon-192.png',contentType:'image/png'});
   }
   if(![pc,cloud].includes(u.origin))return r.abort();
   if(u.pathname==='/health')return r.fulfill({headers,json:{ok:true,ffmpegClip:true}});
   if(u.pathname!=='/download')return r.abort();
   requests.push([u.origin,u.searchParams.get('start')]);
   if(!allowPreview)return r.fulfill({status:403,headers,json:{code:"youtube_region_unavailable"}});
   if(test===68&&pass===2&&u.searchParams.get('url').endsWith(key))return r.fulfill({status:403,headers,json:{code:"youtube_region_unavailable"}});
   return r.fulfill({headers:{...headers,'X-ClipsMe-Trimmed':'1'},path:source,contentType:'video/mp4'});
  });
  await p.goto(site+'/#library',{waitUntil:'domcontentloaded'});
  if(test===67){
   if(pass===2){await p.selectOption('#capPosition','middle');await p.selectOption('#capAccent','#22c55e')}
   const dl=p.waitForEvent('download',{timeout:30000});
   await p.locator(pass===1?'#clipGrid .clip-dl-btn':'#downloadAllClips').first().click({timeout:5500});
   const recording=await dl.catch(async error=>{
    const detail=await p.evaluate(()=>({ toast:document.querySelector("#toast")?.textContent,
      button:document.querySelector("#clipGrid .clip-dl-btn")?.textContent, status:document.querySelector("#dlAllStatus")?.textContent }));
    throw new Error(error.message+" "+JSON.stringify({detail,errors,requests}));
   });
   if(pass===2)assert.match(recording.suggestedFilename(),/\.webm$/);
   await recording.saveAs(out);
   const pixels=t=>run('ffmpeg',['-v','error','-ss',String(t),'-i',out,'-frames:v','1','-vf','scale=270:480','-pix_fmt','rgb24','-f','rawvideo','-']);
   const a=pixels(.9),b=pixels(2.8);let colored=0;
   for(let i=0;i<a.length;i+=3){
    const y=Math.floor(i/810);
    if((pass===1?y>365:y>190&&y<285)&&a[i+1]>110&&(pass===1?a[i]>150&&a[i+2]<160:a[i]<110))colored++;
   }
   console.log('colored pixels',colored);assert.ok(colored>30&&!a.equals(b));
  }else if(test===68){
   await p.uncheck('#optCaptions');await p.click('#downloadAllClips',{timeout:7000});
   await p.waitForFunction(()=>!document.querySelector('#downloadAllClips').disabled,null,{timeout:25000});
   await p.waitForTimeout(300);console.log(files.length,requests.length);
   assert.equal(files.length,pass===1?10:5);assert.equal(requests.length,pass===1?10:7);
   if(pass===2)assert.ok((await p.innerText('#dlAllStatus')).includes('Use original file'));
  }else if(test===71){
   await p.waitForTimeout(800);const img=p.locator('#clipGrid .lib-yt-wrap img').first();
   const data=await img.evaluate(e=>[e.src,e.naturalWidth]);console.log(data);
   assert.ok(data[0].includes(pass===1?'hqdefault':'maxresdefault')&&data[1]>120);
  }else if(test===72){
   await p.locator('#clipGrid .lib-yt-wrap button').first().click({timeout:6000});
    if(pass===2){
      const player=p.locator('#clipGrid');
      await player.getByRole('status').filter({hasText:'The preview is unavailable in the extractor’s region.'}).waitFor({timeout:20000});
      allowPreview=true;
      await player.getByRole('button',{name:'Retry preview'}).click();
    }
   const v=p.locator('#clipGrid video').first();
   await v.waitFor({state:'attached',timeout:25000});
   await p.waitForFunction(()=>document.querySelector('#clipGrid video')?.readyState>=2,null,{timeout:6000});
    if(pass===1)assert.equal(requests.length,1);
    assert.deepEqual(requests.at(-1),[cloud,'60.00']);
  }else throw Error('test number');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e.message);process.exitCode=1});

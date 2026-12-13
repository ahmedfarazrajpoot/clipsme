const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8'),pass=+(process.env.AUDIT_PASS||1);
const state={},ctx=vm.createContext({state,URL,fmt:String});
const load=(name)=>{
 const i=html.indexOf("function "+name+"("),block=html.slice(i,html.indexOf('\n}',i)+2);
 assert.ok(i>=0,name);vm.runInContext(block,ctx);return ctx[name];
};
const id=+process.argv[2];
if(id===60){
 const parse=load("ytIdFrom"),dur=load("parseManualDur");
 const key=pass===1?'YCrazWKd11o':'Yn3mP-H0IvY';
 for(const url of [key,'https://youtu.be/'+key+'?si=1','youtube.com/watch?start=2&v='+key,'https://music.youtube.com/watch?v='+key,'https://youtube.com/shorts/'+key,'watch https://youtube.com/live/'+key,'https://www.youtube-nocookie.com/embed/'+key])assert.equal(parse(url),key);
 for(const url of ['https://example.org/watch?v='+key,'https://notyoutube.com/watch?v='+key,'https://youtu.be/'+key+'abc'])assert.equal(parse(url),null,url);
 for(const [v,n] of Object.entries({'74:25':4465,'1:02:03':3723,'1：02：03':3723,'65':65,'1:65':0,'1::60':0,'-10':0,'1.1:1':0,'1:60:12':0}))assert.equal(dur(v),n,v);
}

if(id===61||id===63){
 for(const name of ['shortsFlowScoreSegment','speechRatio','energyPeakRatio','snapBoundaryToPause','cmHighlights'])load(name);
}
if(id===61){
 const peak=(t,value)=>({start_time:t-1,end_time:t+1,value});
 const heat=Array.from({length:32},(_,i)=>peak(2+i*48,i%2?.1:1-i/120));
 for(const dur of [59,60,61,127,235,1494]){
  const result=ctx.cmHighlights(dur,pass===1?60:90,pass===1?72:120,heat,[],null,[],[]);
  assert.equal(result.length>0,dur>=60);
  assert.ok(result.length<=10);
  for(const [i,c] of result.entries()){
   assert.ok(c.start>=0&&c.end<=dur&&c.end-c.start>=60&&c.start<=c.peak&&c.peak<c.end);
   assert.ok(result.slice(0,i).every(p=>p.rank>=c.rank&&(c.end<=p.start||c.start>=p.end)));
  }
 }
 assert.equal(ctx.cmHighlights(200,60,72,[peak(4,.2),peak(100,.2)],[],null,[],[]).length,0);
}

if(id===62)(async()=>{
 const path=require('node:path'),os=require('node:os'), {execFileSync}=require("node:child_process");
 const {make}=require('./audit-ui.cjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cm-video-'));
 const file=path.join(dir,'test.mp4');
 const b=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
 try{
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=white:s=320x180:r=10:d=65','-f','lavfi','-i','sine=frequency=440:duration=65','-vf','drawbox=t=fill:c=black:enable=between(t\\,22\\,44)','-af','volume=0:enable=lt(t\\,18)','-c:v','libx264','-preset','ultrafast','-c:a','aac','-movflags','+faststart',file]);
  if(pass===2){
   const size=151*1024*1024,box=Buffer.alloc(8);box.writeUInt32BE(size);box.write('free',4);
   fs.appendFileSync(file,box);fs.truncateSync(file,fs.statSync(file).size+size-8);
  }
  const {page,errors}=await make(b,false,false,html.replace('function analyzeFileMedia(f){','function analyzeFileMedia(f){window.testMedia=state;'));
  await page.locator('#fileInput').setInputFiles(file,{timeout:20000});
  await page.waitForFunction(()=>window.testMedia?.sceneCuts&&window.testMedia?.speechMap,null,{timeout:16000}).catch(()=>{});
  const stats=await page.evaluate(()=>{const s=window.testMedia;return {bytes:s.fileSize,cuts:s.sceneCuts?.length,peak:Math.max(...(s.rmsMap||[]).filter(Number.isFinite)),quiet:s.speechMap?.some(x=>x===false),speech:s.speechMap?.some(x=>x===true)}});
  console.log(stats,errors);assert.ok(stats.peak>0&&stats.quiet&&stats.speech&&stats.cuts>=2);assert.deepEqual(errors,[]);
 }finally{await b.close();fs.rmSync(file,{force:true});fs.rmdirSync(dir)}
})().catch(e=>{console.error(e.message);process.exitCode=1});

if(id===63){
 const peak=pass===1?93:153,base=peak-33;
 const picks=ctx.cmHighlights(300,60,72,[{start_time:peak-1,end_time:peak+1,value:1}],[],null,[base-2,base+.4],[]);
 assert.equal(picks[0].start,base);
 const script=[{t:1,text:'welcome'},{t:201,text:'Wait! What?! [laughter]',end:204}];
 const top=ctx.cmHighlights(300,60,72,[],script,null,[],[])[0];
 assert.ok(top.start<=201&&top.end>201&&top.caption.includes('laughter'));
 state.speechMap=Array.from({length:1200},(_,i)=>i>=base*4+2);
 assert.equal(ctx.snapBoundaryToPause(base,-2,2,false),base+.5);
}
if(id===64||id===65){
 vm.runInContext(html.slice(html.indexOf("function cmEven("),html.indexOf('function cmCropLine(')),ctx);
}
if(id===64){
 for(const [w,h] of pass===1?[[1920,1080],[1280,720],[3840,2160]]:[[1080,1920],[721,1281],[1024,1024]]){
  const crop=ctx.cmCrop916(w,h,.5,'centre'),sp=ctx.cmSplit916(w,h,.5,'centre');
  for(const [c,r] of [[crop,9/16],[sp,9/8]]){
   assert.ok(Math.abs(c.w-c.h*r)<2,JSON.stringify([w,h,c.w,c.h]));
   assert.ok(c.w<=w&&c.h<=h&&c.w%2===0&&c.h%2===0&&c.y>=0&&c.y+c.h<=h);
  }
  assert.equal(sp.bottomX,sp.topX);
 }
}
if(id===65){
 const [w,h]=pass===1?[1920,1080]:[1280,720];
 for(const [mode,fx] of [['left',0],['centre',.5],['face',.34],['motion',.75]]){
  const a=ctx.cmCrop916(w,h,fx,mode);
  const b=ctx.cmCrop916(w,h,Number(((a.x+a.w/2)/w).toFixed(3)),'face');
  assert.ok(Math.abs(a.x-b.x)<=1);
  assert.equal(a.x,Math.min(w-a.w,Math.max(0,Math.round(fx*w-a.w/2))));
 }
 const handler=html.slice(html.indexOf('var nRatio=tp.'),html.indexOf('if(c.peak!=null&&',html.indexOf('var nRatio=tp.')));
 const c={cropMode:'face',focusX:.8,cropFocus:.25,split:true,crop:{srcW:w,srcH:h}};
 Object.assign(ctx,{tp:{querySelector:()=>({value:'9:16'})},c,cmLastSrc:{w:3840,h:2160}});
 vm.runInContext(handler,ctx);assert.equal(c.crop.srcW,w);assert.ok(Math.abs(c.cropFocus-.8)<.002);
}

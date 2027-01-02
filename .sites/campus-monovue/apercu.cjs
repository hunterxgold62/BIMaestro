'use strict';
const fs=require('node:fs/promises'),p=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{pathToFileURL}=require('node:url');
async function run(){
 const temp=await fs.mkdtemp(p.join(os.tmpdir(),'site-apercu-'));
 const output=p.join(__dirname,'Dans-Site.png');
 const args=['--headless=new','--no-default-browser-check','--no-first-run','--disable-sync',
 '--disable-background-networking','--disable-component-update','--disable-extensions',
 '--user-data-dir='+temp,'--window-size=1440,930','--timeout=33000','--virtual-time-budget=54000',
 '--screenshot='+output,pathToFileURL(p.join(__dirname,'Site-Paris.html')).href];
 const result=await new Promise(resolve=>execFile('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args,
  {shell:false,windowsHide:true,timeout:49000,maxBuffer:1600000},(e,out,err)=>resolve([e?.message?.slice(0,120),e?.code,e?.signal,out.slice(-120),err.slice(-600)])));
 console.log(result,await fs.stat(output).then(r=>r.size).catch(()=>0));
 if(!result[0]&&p.dirname(temp)===os.tmpdir()&&p.basename(temp).startsWith('site-apercu-'))
   await fs.rm(temp,{recursive:true,maxRetries:3}).catch(e=>console.log(e.message));
}
run();
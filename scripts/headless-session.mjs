// Isolated ephemeral static server and browser. Never attaches to a user's browser/server.
import { createServer } from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function headlessSession(){
  const root=path.resolve('dist/nosia/browser');
  const server=createServer(async(req,res)=>{
    const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/Nosia\//,'').replace(/^\/+/, '');
    const resolved=path.resolve(root,file||'index.html');
    if(!resolved.startsWith(root+path.sep)){res.writeHead(404).end();return;}
    try{const bytes=await readFile(resolved);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp'})[path.extname(resolved)]||'application/octet-stream');res.end(bytes);}catch{res.writeHead(404).end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  let browser,socket,send,spawnError;
  const until=async(fn,description)=>{for(let i=0;i<200;i++){if(spawnError)throw spawnError;const result=await fn();if(result)return result;await sleep(50);}throw Error('Timed out: '+description);};
  const close=async()=>{
    if(send)await Promise.race([send('Browser.close').catch(()=>{}),sleep(1000)]);
    socket?.close();
    if(browser&&browser.exitCode===null){browser.kill();await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),sleep(1000)]);}
    await new Promise(resolve=>server.close(resolve));
  };
  try{
    const profile=await mkdtemp(path.join(tmpdir(),'nosia-NOS30-headless-'));
    browser=spawn(process.env.NOSIA_HEADLESS_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
      '--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--disable-background-networking',
      '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',`--user-data-dir=${profile}`,'about:blank'
    ],{windowsHide:true,stdio:'ignore'});browser.on('error',error=>spawnError=error);
    const port=await until(async()=>{try{return(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}catch{return false;}},'private headless browser');
    const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(10000)})).json();
    socket=new WebSocket(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
    let sequence=0;const pending=new Map();
    socket.onmessage=event=>{const message=JSON.parse(event.data),item=pending.get(message.id);if(item){pending.delete(message.id);message.error?item.reject(Error(JSON.stringify(message.error))):item.resolve(message.result);}};
    send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});socket.send(JSON.stringify({id,method,params}));});
    const evaluate=async(expression)=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
    await send('Network.enable');await send('Network.setBlockedURLs',{urls:['https://*','*/api/*']});
    return{send,evaluate,until,close,origin:`http://127.0.0.1:${server.address().port}`,profile};
  }catch(error){await close();throw error;}
}

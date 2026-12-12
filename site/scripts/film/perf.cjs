// usage: [PAGE=workspace-zh.html] node perf.cjs: wheels through the film; frame times, layouts, style work, errors.
const {chromium}=require('../../../apps/desktop/node_modules/playwright');
const http=require('http'),fs=require('fs'),path=require('path');
const root=require('path').join(__dirname,'../..');
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2'};
const srv=http.createServer((q,r)=>{const f=path.join(root,decodeURIComponent(q.url.split('?')[0]));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);r.end();return}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});r.end(b)})}).listen(0,'127.0.0.1');
(async()=>{
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1440,height:900},colorScheme:'dark',deviceScaleFactor:2});
const errs=[];p.on('console',m=>['error','warning'].includes(m.type())&&errs.push(m.text()));p.on('pageerror',e=>errs.push(e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/${process.env.PAGE||'index.html'}`);await p.waitForTimeout(3000);
const s=await p.context().newCDPSession(p);await s.send('Performance.enable');
const m0=Object.fromEntries((await s.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]));
await p.evaluate(()=>{window.f=[];let l=performance.now();const t=n=>{f.push(n-l);l=n;requestAnimationFrame(t)};requestAnimationFrame(t)});
await p.mouse.move(700,400);
for(let i=0;i<500;i++){await p.mouse.wheel(0,30);await p.waitForTimeout(24)}
await p.waitForTimeout(800);
const r=await p.evaluate(()=>({n:f.length,over20:f.filter(x=>x>20).length,over34:f.filter(x=>x>34).length,max:Math.max(...f),u:document.querySelector('.film-pin').dataset.u,end:document.querySelector('.film-end').style.opacity}));
const m1=Object.fromEntries((await s.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]));
console.log(r,['LayoutCount','RecalcStyleCount','ScriptDuration','LayoutDuration','RecalcStyleDuration','TaskDuration'].map(k=>k+' '+(m1[k]-m0[k]).toFixed(2)).join(' | '));
console.log('errors',errs);
await b.close();srv.closeAllConnections();srv.close();})();

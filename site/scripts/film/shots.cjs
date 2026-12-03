// usage: [PAGE=workspace-zh.html] node shots.cjs <out dir> <width> <height> dark|light <u1,u2,…>: the film at those moments.
const {chromium}=require('../../../apps/desktop/node_modules/playwright');
const http=require('http'),fs=require('fs'),path=require('path');
const root=require('path').join(__dirname,'../..');
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2'};
const srv=http.createServer((q,r)=>{const f=path.join(root,decodeURIComponent(q.url.split('?')[0]));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);r.end();return}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});r.end(b)})}).listen(0,'127.0.0.1');
(async()=>{const [,,out,W='1440',H='900',theme='dark',list]=process.argv;fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:+W,height:+H},colorScheme:theme,deviceScaleFactor:1});
p.on('console',m=>['error','warning'].includes(m.type())&&console.log(m.type(),m.text()));p.on('pageerror',e=>console.log('ERR',e.message,e.stack.split('\n')[1]));
await p.goto(`http://127.0.0.1:${srv.address().port}/${process.env.PAGE||'index.html'}`);await p.waitForTimeout(2500);
for(const u of list.split(',')){
 await p.evaluate(u=>scrollTo(0,u*.9*document.querySelector('.film-pin').offsetHeight),+u);await p.waitForTimeout(750);
 await p.screenshot({path:`${out}/${(+u).toFixed(2).padStart(5,'0')}.png`});}
await b.close();srv.closeAllConnections();srv.close();})();

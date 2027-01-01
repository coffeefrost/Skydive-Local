import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ask,login,validatePrompt} from './assistant.mjs';
import {macCatalog,runMacAction} from './mac.mjs';

const port = 48321;
const host = '127.0.0.1';
const root = path.resolve(import.meta.dirname,'../dist');
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const headers = {
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'"
};
export function createServer({getLogin=login,reply=ask,act=runMacAction}={}) {
  let current;
  const server = http.createServer(async (req,res) => {
    const json = (status,value) => {
      if (!res.destroyed && !res.writableEnded) res.writeHead(status,{...headers,'Content-Type':'application/json'}).end(JSON.stringify(value));
    };
    const fail = (code,error) => json(code,{error});
    const h=req.headers;
    const authority=host+':'+req.socket.localPort;
    const url=req.url.split('?')[0];
    try {
      if (h.host!==authority || (h.origin && h.origin!=='http://'+authority)) return fail(403,'Wrong origin.');
      if (!url.startsWith('/api/')) {
        const name=url==='/' ? '/index.html' : url;
        const type=mime[path.extname(name)];
        if (!['HEAD','GET'].includes(req.method) || !type || !/^\/(?:assets\/)?[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(name)) return fail(404,'Not found.');
        const file=await readFile(path.join(root,name)).catch(()=>null);
        if (!file) return fail(404,'Not found.');
        res.writeHead(200,{...headers,'Content-Type':type}).end(file);
        return;
      }
      // Only same-origin JavaScript can make these requests from a browser. No CORS.
      if (h['x-skydive']!=='mac' || (h['sec-fetch-site'] && h['sec-fetch-site']!=='same-origin')) return fail(403,'Open Skydive Local on this Mac.');
      if (url==='/api/status' && req.method==='GET') return json(200,{...await getLogin(),catalog:macCatalog()});
      if (req.method!=='POST' || !h.origin || h['content-type']!=='application/json') return fail(403,'Invalid request.');
      if (!['/api/ask','/api/action'].includes(url)) return fail(404,'Unknown action.');
      const max=url==='/api/ask'?5000000:610000;
      if (+h['content-length']>max) return fail(413,'Request too large.');
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>max) return fail(413,'Request too large.');
        chunks.push(chunk);
      }
      let body;
      try {body=JSON.parse(Buffer.concat(chunks).toString())} catch {}
      if (!body || typeof body!=='object' || Array.isArray(body)) return fail(400,'Invalid format.');
      if (url==='/api/action') {
        if (body.approved!==true || !macCatalog().some(a=>a.id===body.id)) return fail(400,'Choose an available Mac action.');
        try {return json(200,await act(body.id,body.text))} catch(e){return fail(400,e.message)}
      }
      // Point mode is opt-in for one explicitly requested screen frame. Reject
      // invalid input before touching provider state even for an injected reply.
      if (body.mode==='point') {
        try {validatePrompt(body)} catch(e) {return fail(400,e.message)}
      }
      if (current) return fail(409,'Another request is in progress. Wait for it to finish or stop it first.');
      const controller=current=new AbortController();
      const timer=setTimeout(()=>controller.abort(),body.mode==='point'?30000:120000);
      res.once('close',()=>controller.abort());
      try {json(200,await reply(body,controller.signal))}
      catch(e) {fail(400,controller.signal.aborted?'Request timed out. Try a shorter question.':e.code?'Could not start the connector. Check the ChatGPT app.':e.message)}
      finally {clearTimeout(timer); current=null}
    } catch {fail(500,'Could not complete this request.')}
  });
  server.requestTimeout=15000;
  server.on('shutdown',()=>{current?.abort();server.close();server.closeAllConnections()});
  return server;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=createServer();
  server.on('error',e=>{console.error(e.code);process.exit(e.code==='EADDRINUSE'?98:1)});
  const quit=()=>server.emit('shutdown');
  process.on('SIGTERM',quit);
  process.on('SIGINT',quit);
  if (process.env.SKYDIVE_MAC==='1') process.stdin.resume().on('end',quit);
  server.listen(port,host,()=>console.log('READY'));
}

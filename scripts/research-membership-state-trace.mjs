import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFile} from 'node:fs/promises';
process.env.RESEARCH_MEMBERSHIP_RPC_ORIGIN='https://eth-mainnet.g.alchemy.com';
const {chromium,expect}=await import(pathToFileURL(resolve('node_modules/@playwright/test/index.mjs')));
const {setup}=await import(pathToFileURL(resolve('tests/app-recovery/membership-fixture.ts')));
const base=process.env.RESEARCH_TRACE_BASE||'http://127.0.0.1:4361';
const events=[];const add=e=>{if(events.length<400)events.push({n:events.length,...e});};
const browser=await chromium.launch();let f;
const wrapped=new Proxy(browser,{get(target,key){if(key!=='newContext'){const v=target[key];return typeof v==='function'?v.bind(target):v;}return async options=>{
 const context=await target.newContext({baseURL:base,...options});const route=context.route.bind(context);
 const addInit=context.addInitScript.bind(context);context.addInitScript=(fn,arg)=>typeof fn==='function'?addInit({content:'('+fn.toString()+')('+JSON.stringify(arg)+');'+`(()=>{const p=window.ethereum;if(!p)return;const request=p.request.bind(p);p.request=async a=>{const r=await request(a);if(['eth_accounts','eth_requestAccounts'].includes(a.method))window.__membershipTrace?.({walletMethod:a.method,accounts:Array.isArray(r)?r.length:null});return r;};})();`}):addInit(fn,arg);

 context.route=(pattern,handler,opts)=>route(pattern,async r=>{
  const u=new URL(r.request().url());
  if(u.origin===base&&u.pathname.startsWith('/api/')&&!['/api/contributors','/api/rooms','/api/community'].includes(u.pathname)){add({kind:'blocked-api',category:'other'});return r.fulfill({status:503,json:{error:'Synthetic trace has no backend authority'}});}
  return handler(r,r.request());
 },opts);
 const rpcIds=new WeakMap();let nextRpc=0;context.on('requestfailed',req=>{if(rpcIds.has(req))add({kind:'synthetic-rpc-failed',id:rpcIds.get(req),reason:['net::ERR_ABORTED','net::ERR_BLOCKED_BY_CLIENT','net::ERR_FAILED'].includes(req.failure()?.errorText)?req.failure().errorText:'other'});});context.on('response',response=>{const req=response.request();if(rpcIds.has(req))add({kind:'synthetic-rpc-response',id:rpcIds.get(req),status:response.status()});});context.on('request',req=>{const u=new URL(req.url());if(['eth-mainnet.g.alchemy.com','ethereum-rpc.publicnode.com'].includes(u.hostname)&&req.method()==='POST'){try{const p=req.postDataJSON();rpcIds.set(req,++nextRpc);add({kind:'synthetic-rpc',id:nextRpc,methods:(Array.isArray(p)?p:[p]).map(r=>r.method)});}catch{add({kind:'unparsed-rpc'});}}});
 const newPage=context.newPage.bind(context);context.newPage=async()=>{const page=await newPage();await page.exposeFunction('__membershipTrace',s=>add({kind:'dom',...s}));await page.addInitScript(()=>{
  let last='';let count=0;const scan=()=>{const t=document.body?.innerText||'';const buttons=[...document.querySelectorAll('button')];const s={route:['/','/chat','/contribute','/contributors/apply'].includes(location.pathname)?location.pathname:'other',apply:t.includes('Apply to contribute'),join:t.includes('Join Bittrees Research'),unavailable:t.includes('Membership verification unavailable'),checking:t.includes('Checking membership')||t.includes('Verifying current membership'),researcher:buttons.some(b=>b.textContent?.trim()==='Researcher'),submit:buttons.some(b=>b.textContent?.trim()==='Submit application')};const key=JSON.stringify(s);if(key!==last&&count++<100){last=key;window.__membershipTrace(s);}};new MutationObserver(scan).observe(document,{subtree:true,childList:true,attributes:true});document.addEventListener('DOMContentLoaded',scan);
 });return page;};return context;};}});
try{
 f=await setup(wrapped,base,'valid');const page=f.page;
 await page.addLocatorHandler(page.getByRole('region',{name:'Analytics preferences'}),async()=>{await page.getByRole('button',{name:'Decline',exact:true}).click();});
 await page.goto('/contributors/apply');await expect(page).toHaveURL(/\/contribute$/);await f.connect();await expect(page).toHaveURL(base+'/');
 await page.evaluate(()=>{history.pushState(null,'','/contribute');dispatchEvent(new PopStateEvent('popstate'));});
 await expect(page.getByRole('heading',{name:'Apply to contribute',exact:true})).toBeVisible();
 let found=true;try{await expect(page.getByRole('button',{name:'Researcher',exact:true})).toBeVisible();}catch{found=false;}
 const stats=f.stats();add({kind:'result',researcherVisible:found,checks:stats.checks,calls:stats.calls,nftReads:stats.nftReads,writes:stats.writes.length});
 console.log(JSON.stringify({researcherVisible:found,events:events.length,checks:stats.checks,calls:stats.calls,writes:stats.writes.length}));
}catch(e){add({kind:'trace-error',name:e.name});console.log(JSON.stringify({traceError:e.name,events:events.length}));}
finally{await writeFile(resolve(process.env.RESEARCH_TRACE_OUT||'/tmp/research-membership-trace.json'),JSON.stringify({source:process.env.RESEARCH_TRACE_LABEL||'public production expected 6ff99d6; no real backend or RPC requests',events},null,2)+'\n');if(f)await f.close();await browser.close();}

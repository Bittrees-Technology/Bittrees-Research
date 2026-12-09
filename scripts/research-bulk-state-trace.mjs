import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFile} from 'node:fs/promises';
const {chromium,expect}=await import(pathToFileURL(resolve('node_modules/@playwright/test/index.mjs')));
const {privateKeyToAccount}=await import(pathToFileURL(resolve('node_modules/viem/_esm/accounts/index.js')));
const {deriveEncKeypair,encryptApplication}=await import(pathToFileURL(resolve('src/lib/appcrypto.ts')));
const base=process.env.RESEARCH_TRACE_BASE||'http://127.0.0.1:4361';
const events=[];const add=e=>{if(events.length<300)events.push({n:events.length,...e});};
const account=privateKeyToAccount('0x'+'1'.repeat(64)),wallet=account.address.toLowerCase();
const kp=await deriveEncKeypair({signMessage:args=>account.signMessage({message:args.message})},account.address);
const app={name:'Batch applicant',specialty:'Documentation',expertise:['Research'],region:['EMEA'],languages:[],heardFrom:'Website',email:'',twitter:'',telegram:'',wallet:account.address,referrer:''};
const envelope=encryptApplication(JSON.stringify(app),[{addr:account.address,pub:kp.publicKey}]);kp.secretKey.fill(0);
const browser=await chromium.launch();const context=await browser.newContext({baseURL:base});const page=await context.newPage();let signatures=0;const saved=[];
await page.exposeFunction('__trace',s=>add(s));await page.exposeFunction('__bulkSign',async params=>{signatures++;add({kind:'signature',count:signatures});return account.signMessage({message:{raw:params[0]}});});
await page.addInitScript(({wallet,persist})=>{
 let connected=persist&&sessionStorage.getItem('synthetic-bulk-consent')==='yes';const listeners=new Map();const provider={isMetaMask:true,on(e,f){if(!listeners.has(e))listeners.set(e,new Set());listeners.get(e).add(f);},removeListener(e,f){listeners.get(e)?.delete(f);},async request({method,params}){if(method==='eth_accounts'){window.__trace({kind:'wallet',method,connected});return connected?[wallet]:[];}if(method==='eth_requestAccounts'){connected=true;if(persist)sessionStorage.setItem('synthetic-bulk-consent','yes');window.__trace({kind:'wallet',method,connected});return[wallet];}if(method==='eth_chainId')return'0x1';if(method==='personal_sign')return window.__bulkSign(params);throw Error('Synthetic trace refuses method');}};window.ethereum=provider;const announce=()=>window.dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:{info:{uuid:'e8fedc6a-9159-4b34-8591-68a4b95bc728',name:'MetaMask',icon:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',rdns:'io.metamask'},provider}}));window.addEventListener('eip6963:requestProvider',announce);announce();
 let last='';const scan=()=>{const t=document.body?.innerText||'';const region=document.querySelector('[aria-label="Application list"]');const state={kind:'dom',rows:region?[...region.querySelectorAll('th[scope="row"]')].filter(e=>e.textContent?.trim()==='Batch applicant').length:null,walletMismatch:t.includes('differs from the saved session'),connectPrompt:t.includes('Verify wallet and continue'),loading:t.includes('Checking your contributor session'),savedNotice:t.includes('2 saved.')};const key=JSON.stringify(state);if(key!==last){last=key;window.__trace(state);}};new MutationObserver(scan).observe(document,{subtree:true,childList:true,attributes:true});document.addEventListener('DOMContentLoaded',scan);
},{wallet,persist:process.env.RESEARCH_TRACE_PERSIST==='1'});
await page.route('**/*',async r=>{
 const req=r.request(),u=new URL(req.url());
 if(u.pathname.endsWith('/graphql')){const b=req.postDataJSON();return r.fulfill({json:{data:{attestations:b.query.includes('query Topics(')?[1,2].map(i=>({id:'0x'+String(i).repeat(64),attester:wallet,refUID:'0x'+'0'.repeat(64),schemaId:b.variables.schemaId,expirationTime:0,revocationTime:0,time:1700000000,decodedDataJson:JSON.stringify([{name:'community',value:{value:b.variables.community}},{name:'body',value:{value:JSON.stringify(envelope)}}])})):[]}}});}
 if(u.origin===base&&u.pathname==='/api/contributors'){
  if(req.method()==='GET'){add({kind:'server-session',savedRows:saved.length});return r.fulfill({json:{session:{wallet,csrf:'test'}}});}
  const b=req.postDataJSON();if(b.action==='import_base_review'){saved.push({...app,id:b.uid,identity:'applicant',wallet,state:'submitted',project:'Test',version:1,walletVerification:'verified',sourceAttestation:{uid:b.uid},reviews:[],memos:[],proposals:[],validations:[]});add({kind:'server-save',row:saved.length});}
  else add({kind:'server-list',savedRows:saved.length});return r.fulfill({json:{applications:saved,persona:{id:'partner',canReview:true,canDecide:true}}});
 }
 if(u.origin===base&&!u.pathname.startsWith('/api/')&&['GET','HEAD'].includes(req.method()))return r.continue();
 return r.fulfill({status:503,body:'Synthetic trace has no remote authority'});
});
try{
 await page.addLocatorHandler(page.getByRole('region',{name:'Analytics preferences'}),async()=>{await page.getByRole('button',{name:'Decline',exact:true}).click();});
 await page.goto('/admin/contributors');await page.getByRole('banner').getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('button',{name:/^MetaMask(?:\s|$)/}).click();await page.getByRole('button',{name:'Unlock and save all applications',exact:true}).click();await expect(page.getByText('2 saved.',{exact:false})).toBeVisible();await expect(page.getByRole('region',{name:'Application list',exact:true}).getByText('Batch applicant',{exact:true})).toHaveCount(2);
 add({kind:'before-reload',savedRows:saved.length,signatures});await page.reload();let restored=true;try{await expect(page.getByRole('region',{name:'Application list',exact:true}).getByText('Batch applicant',{exact:true})).toHaveCount(2);}catch{restored=false;}add({kind:'after-reload',restored,savedRows:saved.length,signatures});await page.waitForTimeout(1500);const settledRows=await page.getByRole('region',{name:'Application list',exact:true}).getByText('Batch applicant',{exact:true}).count();add({kind:'settled-after-reload',settledRows,savedRows:saved.length,signatures});console.log(JSON.stringify({restored,settledRows,savedRows:saved.length,signatures,events:events.length}));
}catch(e){add({kind:'error',name:e.name});console.log(JSON.stringify({error:e.name,savedRows:saved.length,signatures,events:events.length}));}
finally{await writeFile(resolve(process.env.RESEARCH_TRACE_OUT||'/tmp/research-bulk-trace.json'),JSON.stringify({persistConsent:process.env.RESEARCH_TRACE_PERSIST==='1',events},null,2)+'\n');await context.close();await browser.close();}

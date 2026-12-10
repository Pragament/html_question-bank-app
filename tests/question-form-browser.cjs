// Runs against local pages with Firebase mocked. Real editor libraries load from CDNs.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const base=process.env.PAPER_TEST_URL || 'http://localhost:8000';
const output=process.env.PAPER_TEST_OUTPUT || '/private/tmp';
const firestoreMock=`
const taxonomy={c:{type:'class',label:'IX',parentId:''},s:{type:'subject',label:'Mathematics',parentId:'c'},h:{type:'chapter',label:'Algebra',parentId:'s'},t:{type:'topic',label:'Equations',parentId:'h'}};
export const getFirestore=()=>({});export const collection=(_,name)=>({collection:name});let n=0;export const doc=(db,name,id)=>db.collection?{collection:db.collection,id:'auto-'+(++n)}:{collection:name,id};
export const query=(ref,...constraints)=>({...ref,constraints});export const where=(...a)=>({a});export const and=(...a)=>({a});export const or=(...a)=>({a});export const limit=()=>({});export const orderBy=()=>({});export const documentId=()=>'';export const startAfter=()=>({});export const arrayUnion=(...a)=>a;export const deleteField=()=>null;
const snapshot=ref=>({docs:ref.collection==='qb_taxonomy_v1'?Object.entries(taxonomy).map(([id,data])=>({id,data:()=>data})):[],forEach(){}});
export const getDocs=async ref=>snapshot(ref);export const onSnapshot=(ref,cb)=>{setTimeout(()=>cb(snapshot(ref)),0);return()=>{};};
export const serverTimestamp=()=>1;export const getDoc=async()=>({exists:()=>false});export const setDoc=async()=>{};export const updateDoc=async()=>{};
export const addDoc=async(ref,data)=>{(globalThis.__saved ||= []).push({ref,data});return{id:'created'};};
export const writeBatch=()=>{const writes=[];return {set(ref,data){writes.push({ref,data})},update(ref,data){writes.push({ref,data})},commit:async()=>{(globalThis.__batches ||= []).push(writes)}}};
`;
(async()=>{
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE}:{})});
try{
 const page=await browser.newPage({viewport:{width:1280,height:950}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>localStorage.setItem('qb_hide_onboarding_prompt_v1','true'));
 await page.route('https://www.gstatic.com/firebasejs/**',async route=>{
  const url=route.request().url();const body=url.includes('firebase-app')?'export const initializeApp=()=>({});':url.includes('firebase-auth')?`export const getAuth=()=>({});export class GoogleAuthProvider{};export const onAuthStateChanged=(a,cb)=>setTimeout(()=>cb({uid:'me',displayName:'Teacher'}),10);export const signInWithPopup=async()=>{};export const signOut=async()=>{};`:firestoreMock;
  await route.fulfill({contentType:'application/javascript',body});
 });
 await page.goto(base+'/index.html');
 await page.click('#newQuestionBtn');
 assert.equal(await page.inputValue('#qType'),'short_answer');
 await page.selectOption('#qClass','c');await page.selectOption('#qSubject','s');await page.selectOption('#qChapter','h');await page.selectOption('#qTopic','t');
 await page.locator('#qPrompt').fill('Solve x + 1 = 3.');
 await page.locator('#shortAnswer').fill('x = 2');
 await page.selectOption('#questionListSelect','__new__');
 assert.equal(await page.locator('#questionNewListField').isVisible(),true);
 await page.fill('#questionNewListName','Quick list');
 await page.click('#saveQuestionBtn');
 await page.waitForFunction(()=>globalThis.__batches?.length===1);
 const writes=await page.evaluate(()=>globalThis.__batches[0]);
 assert.equal(writes.length,2);assert.equal(writes[0].data.type,'short_answer');assert.equal(writes[1].data.name,'Quick list');assert.equal(writes[1].data.questionIds[0],writes[0].ref.id);
 await page.click('#newQuestionBtn');
 assert.equal(await page.inputValue('#qType'),'short_answer');
 assert.equal(await page.inputValue('#questionListSelect'),writes[1].ref.id);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: Short Answer default, inline new-list creation, atomic question/list save, remembered list and phone layout.');
}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});

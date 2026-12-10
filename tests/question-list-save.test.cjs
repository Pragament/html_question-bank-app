const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
function fixture(selection='',{fail=false,existing=false,confirm=true}={}){
 const fields={};for(const id of ['questionSaveStatus','qType','qDifficulty','qStatus','qPrompt','qExplanation','qFormat','qClass','qSubject','qChapter','qTopic','qPassage','questionListSelect','questionNewListName','saveQuestionBtn'])fields[id]={value:'value',innerHTML:'Question',textContent:'',disabled:false};
 Object.assign(fields.qType,{value:'short_answer'});fields.qFormat.value='single';fields.questionListSelect.value=selection;fields.questionNewListName.value='Quick list';
 const writes=[];let committed=0,closed=false,next=0;
 const context=vm.createContext({$:id=>fields[id],currentUser:{uid:'me'},activeQuestionId:existing?'q-old':null,questions:existing?[{id:'q-old',authorUid:'me'}]:[],lists:[{id:'list',ownerUid:'me',status:'active'},{id:'foreign',ownerUid:'other'}],COLLECTIONS:{questions:'questions',lists:'lists'},db:{},PASSAGES_COLLECTION:'passages',comprehensionQuestions:[],comprehensionIndex:0,questionPage:1,
 selectedPromptLabel:()=> 'Taxonomy',sanitizeRich:v=>v,stripHtml:v=>v,collectTranslations:()=>({}),collectQuestionAnswer:()=>null,referencesPassage:()=>false,serverTimestamp:()=>1,deleteField:()=>null,collection:(db,name)=>name,doc:(...args)=>({id:args.length===1?`new-${++next}`:args.at(-1),collection:args.length===1?args[0]:args[1]}),arrayUnion:(...ids)=>({union:ids}),writeBatch:()=>({set:(ref,data)=>writes.push({ref,data}),update:(ref,data)=>writes.push({ref,data}),commit:async()=>{if(fail)throw Error('failed');committed++;}}),toast:()=>{},closeQuestionDialog:()=>{closed=true},loadQuestionPage:()=>{},renderQuestionListOptions:()=>{},window:{confirm:()=>confirm},console:{error:()=>{}}});
 vm.runInContext(source.slice(source.indexOf('async function saveQuestion('),source.indexOf('function collectQuestionAnswer(')),context);
 return {context,fields,writes,save:()=>context.saveQuestion({preventDefault(){}}),get committed(){return committed},get closed(){return closed}};
}
test('new question and new list save in one batch with generated question reference',async()=>{
 const f=fixture('__new__');await f.save();assert.equal(f.committed,1);assert.equal(f.writes.length,2);assert.equal(f.writes[0].data.type,'short_answer');assert.deepEqual(Array.from(f.writes[1].data.questionIds),[f.writes[0].ref.id]);assert.equal(f.writes[1].data.ownerUid,'me');assert.equal(f.closed,true);
});
test('existing list uses arrayUnion and editing keeps the original question ID',async()=>{
 const f=fixture('list',{existing:true});await f.save();assert.equal(f.committed,1);assert.equal(f.writes[0].ref.id,'q-old');assert.deepEqual(Array.from(f.writes[1].data.questionIds.union),['q-old']);
});
test('foreign list or blank new list name prevents any writes',async()=>{
 for(const selection of ['foreign','__new__']){const f=fixture(selection);if(selection==='__new__')f.fields.questionNewListName.value=' ';await f.save();assert.equal(f.writes.length,0);}
});
test('failed atomic save keeps the form open and allows retry',async()=>{
 const f=fixture('__new__',{fail:true});await f.save();assert.equal(f.closed,false);assert.equal(f.committed,0);assert.match(f.fields.questionSaveStatus.textContent,/failed/);assert.equal(f.fields.saveQuestionBtn.disabled,false);
});
test('saving without a list writes only the question',async()=>{
 const f=fixture();await f.save();assert.equal(f.writes.length,1);assert.equal(f.committed,1);
});

test('canceling no-list confirmation leaves the question unsaved and form open',async()=>{
 const f=fixture('',{confirm:false});await f.save();assert.equal(f.writes.length,0);assert.equal(f.closed,false);assert.equal(f.fields.saveQuestionBtn.disabled,false);
});

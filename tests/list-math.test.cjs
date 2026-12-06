const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../list-math.js'),'utf8').replaceAll('export function','function'),context);
test('legacy quadratic formula in an option becomes one math segment',()=>{
 const formula=String.raw`x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}`;
 const segments=context.mathSegments('A. 65° '+formula+' B. 105°');
 assert.equal(segments.filter(s=>s.latex).length,1);
 assert.equal(segments.find(s=>s.latex).latex,formula);
 assert.equal(segments[0].text,'A. 65° ');
 assert.equal(segments.at(-1).text,' B. 105°');
});
test('inline and display delimiters preserve formulas containing spaces',()=>{
 const segments=context.mathSegments(String.raw`Find \(x = 2\) and \[\frac{1}{2}\].`);
 assert.equal(segments.filter(s=>s.latex).length,2);
 assert.equal(segments.find(s=>s.display).latex,String.raw`\frac{1}{2}`);
});
test('ordinary options, prose and malformed bare formulas remain plain text',()=>{
 for(const text of ['A. 65° B. 105° C. 115° (correct)','Price ₹500 and $20','x=2',String.raw`\frac{a}{b`])assert.equal(context.mathSegments(text).some(s=>s.latex),false);
});

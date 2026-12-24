import test from 'node:test';
import assert from 'node:assert/strict';
import { scopedKey, ensureOwner, evidenceLevel, validateBackup, tutorPrompt, tutorQuestion, reviewDue, nextReviewDue, reviewQueue } from '../src/core.js';

test('學習者和科目組成不同隔離鍵', () => {
  assert.notEqual(scopedKey('family-a','math'), scopedKey('family-b','math'));
  assert.notEqual(scopedKey('family-a','math'), scopedKey('family-a','english'));
  assert.throws(() => scopedKey('a:b','math'));
});

test('拒絕跨學習者使用科目', () => {
  assert.throws(() => ensureOwner({ learnerId:'a' }, 'b'), /不屬於/);
  assert.doesNotThrow(() => ensureOwner({ learnerId:'a' }, 'a'));
});

test('掌握證據只依無提示作答判定', () => {
  assert.equal(evidenceLevel([]),'待驗證');
  assert.equal(evidenceLevel([{result:'correct',hints:1,kind:'recall'}]),'提示後答對');
  assert.equal(evidenceLevel([{result:'correct',hints:0,kind:'recall'}]),'獨立回憶');
  assert.equal(evidenceLevel([{result:'correct',hints:0,kind:'transfer'}]),'遷移應用');
});

test('匯入備份限制格式與作答欄位', () => {
  const backup = {schema:'adaptive-learning-os/v1',learner:{name:'甲'},subject:{name:'數學'},attempts:[{question:'1+1',answer:'2',result:'correct',kind:'recall',hints:0}]};
  assert.equal(validateBackup(backup).subjectName,'數學');
  assert.throws(() => validateBackup({...backup,attempts:[{...backup.attempts[0],result:'admin'}]}));
  assert.throws(() => validateBackup({...backup,schema:'unknown'}));
});

test('字幕來源及版本允許備份，但拒絕未知 MIME', () => {
  const source = {name:'lesson.srt', type:'application/x-subrip'};
  const backup = {schema:'adaptive-learning-os/v1', learner:{name:'甲'}, subject:{name:'中文', material:'合成逐字稿', materialVersion:1, materialSource:source}, attempts:[], materialVersions:[{version:1, content:'合成逐字稿', source, contentHash:null, parserStatus:'confirmed', createdAt:'2026-11-23T00:00:00.000Z'}]};
  assert.equal(validateBackup(backup).subjectName, '中文');
  const vttSource = {name:'lesson.vtt', type:'text/vtt'};
  assert.equal(validateBackup({...backup, subject:{...backup.subject, materialSource:vttSource}, materialVersions:[{...backup.materialVersions[0], source:vttSource}]}).subjectName, '中文');
  assert.throws(() => validateBackup({...backup, subject:{...backup.subject, materialSource:{name:'invalid', type:'application/x-unknown'}}}), /教材來源無效/);
});

test('提示只包含指定家人科目與傳入紀錄', () => {
  const text = tutorPrompt({name:'甲'}, {name:'數學',material:'加法'}, [{question:'1+1',result:'correct',hints:0}]);
  assert.match(text,/甲/); assert.match(text,/加法/); assert.doesNotMatch(text,/乙/);
});

test('複習日期依階段遞增', () => {
  const start = new Date('2026-11-22T08:00:00Z');
  assert.ok(new Date(reviewDue(0,start)) < new Date(reviewDue(3,start)));
});


test('逐題排程只累計同題連續無提示答對，答錯或提示重置', () => {
  const now = new Date('2026-12-11T08:00:00Z');
  const a = {question:'A', result:'correct', hints:0};
  const b = {...a, question:'B'};
  assert.equal(nextReviewDue([b,b,b],a,now),reviewDue(0,now));
  assert.equal(nextReviewDue([a,b,{...a,question:' A '}],a,now),reviewDue(2,now));
  assert.equal(nextReviewDue([a,a,a,a],a,now),reviewDue(3,now));
  for (const reset of [{...a,result:'incorrect'}, {...a,hints:1}]) {
    assert.equal(nextReviewDue([a,a],reset,now),reviewDue(0,now));
    assert.equal(nextReviewDue([a,a,reset,b],a,now),reviewDue(0,now));
  }
});

test('同一天重複答對只算一次，隔天答對才拉長間隔', () => {
  const at = (day, hour) => new Date(2026, 0, day, hour);
  const right = (day, hour) => ({question:'A', result:'correct', hints:0, createdAt:at(day, hour).toISOString()});
  const now = at(5, 20);
  assert.equal(nextReviewDue([right(5, 9), right(5, 10), right(5, 11)], right(5, 20), now), reviewDue(0, now));
  assert.equal(nextReviewDue([right(1, 9), right(1, 10), right(2, 9), right(5, 9)], right(5, 20), now), reviewDue(2, now));
  assert.equal(nextReviewDue([right(4, 9), {...right(5, 9), result:'incorrect'}], right(5, 20), now), reviewDue(0, now));
});

test('複習到期日當天整天都列入待複習', () => {
  const item = {question:'A', result:'correct', hints:0, reviewDue:new Date(2026, 0, 2, 20).toISOString()};
  assert.equal(reviewQueue([item], new Date(2026, 0, 2, 0, 1)).due.length, 1);
  assert.equal(reviewQueue([item], new Date(2026, 0, 1, 23, 59)).due.length, 0);
});

test('複習和補強清單以每題最後一次作答為準', () => {
  const now = new Date('2026-12-11T08:00:00Z');
  const old = {question:'A',result:'incorrect',hints:0,reviewDue:'2026-12-10T08:00:00Z'};
  const current = {...old,question:' A ',result:'correct',reviewDue:'2026-12-14T08:00:00Z'};
  const other = {...old,question:'B',result:'correct',hints:1};
  assert.deepEqual(reviewQueue([old,current,other],now),{due:[other],mistakes:[other]});
  assert.deepEqual(reviewQueue([],now),{due:[],mistakes:[]});
});

test('Socratic prompts narrow the question, explain repeated errors and check reasoning', () => {
  const prompt = tutorPrompt({name:'甲'}, {name:'物理', material:''}, []);
  assert.match(prompt, /每次只問一題/);
  assert.match(prompt, /縮小問題.*簡短解釋再換題/);
  assert.match(prompt, /追問理由或反例/);
  assert.match(prompt, /接續學習者最新一步.*最多一個作答要求/);
  assert.match(prompt, /問完就停.*充分條件/);
  assert.match(prompt, /雙向證明.*假設→目標.*消去後的式子.*引用進階公式/);
  assert.match(prompt, /驗算也要展示中間步驟/);
  assert.match(prompt, /證明須點明關鍵假設.*中間等式.*核對前提/);
  assert.match(prompt, /驗算必須另起一行.*含具體數值的等式.*不可只說驗算成立/);
  assert.match(prompt, /代回原條件.*驗算.*提示階段不透露答案/);
});

test('the visible question includes a proof check only when a question is present', () => {
  assert.equal(tutorQuestion(''), '');
  const prompt = tutorQuestion('請完整解題');
  assert.match(prompt, /第一步也要寫出依據.*適用的界與範圍/);
  assert.match(prompt, /逐式寫出代入數值.*原問題另建關係.*重加相同分項不算/);
  assert.match(prompt, /覆蓋全域.*特例不能代替.*截斷位置、誤差界/);
  assert.match(prompt, /分別算出左右兩側.*列舉前逐項核對條件.*代換時保留符號與上下限/);
  assert.doesNotMatch(prompt, /可重算的界或特例/);
  assert.match(prompt, /反算原始已知量.*從定義逐一核對斷言.*原定義另取一條路徑.*只報小數不算驗算/);
  assert.match(tutorQuestion('問題'), /問題\n\n僅在要求完整解答或直接解題時（含各科計算）.*單未知數方程.*勿循環引用/);
});

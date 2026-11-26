export const VERSION = '2.2.0';
export const TOPICS = ['일상', '업무', '기술', '면접'];
export const STORAGE_KEY = 'shadowlab-v2';
export const LEGACY_KEY = 'shadowlab-integrated-v1';
const DAY = 86400000;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const finite = (x, min, max) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
export function localDate(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
}
export function validDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function learningOverview(plan, state, now = new Date()) {
  const completed = p => p.ids.filter(id => (state.days[p.day] || []).includes(id)).length;
  const week = Array.from({length:7}, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i, 12);
    const key = localDate(date);
    return {date:key, seconds:state.sessions[key] || 0};
  });
  // Count calendar days, including yesterday's streak before today's first practice.
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!(state.sessions[localDate(cursor)] > 0)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (state.sessions[localDate(cursor)] > 0) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return {
    week, streak,
    weekSeconds:week.reduce((sum, day) => sum + day.seconds, 0),
    activeDays:week.filter(day => day.seconds > 0).length,
    completedDays:plan.filter(p => completed(p) === p.ids.length).length,
    completedSentences:plan.reduce((sum, p) => sum + completed(p), 0),
    totalSentences:plan.reduce((sum, p) => sum + p.ids.length, 0),
    nextDay:plan.find(p => completed(p) < p.ids.length)?.day ?? null
  };
}
export function words(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']/g, ' ').trim().split(/\s+/).filter(Boolean);
}
export const normalized = text => words(text).join(' ');
export function validateItem(x) {
  if (!object(x)) throw new Error('각 콘텐츠는 JSON 객체여야 합니다.');
  if (typeof x.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(x.id) || ['constructor','prototype'].includes(x.id)) throw new Error('ID는 영문·숫자로 시작하는 80자 이하 문자열이어야 합니다.');
  if (!TOPICS.includes(x.topic) || !['B2','C1'].includes(x.level)) throw new Error('주제 또는 난이도를 확인하세요.');
  const out = { id:x.id, topic:x.topic, level:x.level };
  for (const k of ['title','en','ko','chunk','prompt']) {
    if (typeof x[k] !== 'string' || !x[k].trim() || x[k].length > 2000) throw new Error(`${x.id}: ${k} 필드를 확인하세요.`);
    out[k] = x[k];
  }
  if (!words(x.en).length || words(x.en).length > 150) throw new Error('영문은 1~150단어여야 합니다.');
  for (const k of ['tip','chunkKo']) {
    if (x[k] != null && (typeof x[k] !== 'string' || x[k].length > 2000)) throw new Error(`${k} 형식 오류`);
    out[k] = x[k] || (k === 'tip' ? '핵심 표현을 한 호흡으로 읽고, 문장 끝을 또렷하게 마무리하세요.' : '문맥 속 의미를 해석과 함께 확인하세요.');
  }
  return out;
}
export function validatePlan(plan, seed) {
  if(!Array.isArray(plan)||!plan.length||plan.length>750) throw new Error('학습 과정은 1~750일이어야 합니다.');
  const available=new Set(seed.map(x=>x.id)),assigned=new Set();
  for(const [index,day] of plan.entries()) {
    if(!object(day)||day.day!==index+1||!Array.isArray(day.ids)||day.ids.length!==4||!['title','speaking','guide'].every(k=>typeof day[k]==='string'&&day[k].trim()&&day[k].length<=2000)) throw new Error('학습 과정의 순서 또는 필수 항목을 확인하세요.');
    for(const id of day.ids) {
      if(!available.has(id)||assigned.has(id)) throw new Error('과정에 없거나 중복된 문장 ID가 있습니다.');
      assigned.add(id);
    }
  }
  if(assigned.size!==available.size) throw new Error('모든 기본 문장을 학습 과정에 배정하세요.');
  return plan;
}
export function mergeItems(base, incoming) {
  if (!Array.isArray(incoming) || incoming.length > 2000) throw new Error('콘텐츠는 최대 2,000개인 JSON 배열이어야 합니다.');
  const checked = incoming.map(validateItem), ids = new Set(base.map(x=>x.id)), texts = new Set(base.map(x=>normalized(x.en)));
  const added=[]; let skipped=0;
  for (const item of checked) {
    if(ids.has(item.id) || texts.has(normalized(item.en))) { skipped++; continue; }
    ids.add(item.id); texts.add(normalized(item.en)); added.push(item);
  }
  if (base.length + added.length > 3000) throw new Error('전체 콘텐츠는 3,000개까지 저장할 수 있습니다.');
  return {items:[...base,...added], added, skipped};
}
export function compareWords(expected, spoken) {
  const a=words(expected), b=words(spoken);
  if (!a.length || !b.length) throw new Error('영어 문장을 입력하거나 음성 인식을 먼저 실행하세요.');
  if(a.length>150 || b.length>300) throw new Error('한 번에 300단어 이하로 입력하세요.');
  const d=Array.from({length:a.length+1},()=>Array(b.length+1).fill(0));
  for(let i=0;i<=a.length;i++) d[i][0]=i;
  for(let j=0;j<=b.length;j++) d[0][j]=j;
  for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++) d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  const changes=[];let i=a.length,j=b.length;
  while(i||j) {
    if(i&&j&&d[i][j]===d[i-1][j-1]+(a[i-1]===b[j-1]?0:1)) {changes.push({type:a[i-1]===b[j-1]?'match':'replace',expected:a[--i],actual:b[--j]});}
    else if(i&&d[i][j]===d[i-1][j]+1) changes.push({type:'missing',expected:a[--i],actual:''});
    else changes.push({type:'extra',expected:'',actual:b[--j]});
  }
  return {score:Math.max(0,Math.round(100*(1-d[a.length][b.length]/a.length))), edits:d[a.length][b.length], changes:changes.reverse()};
}
export function schedule(previous, rating, now=Date.now()) {
  if(!['again','good','easy'].includes(rating)) throw new Error('복습 평가 오류');
  const p=previous || {interval:0,reps:0,lapses:0};
  const interval=rating==='again'?0:rating==='easy'?Math.min(60,Math.max(3,Math.round(p.interval*2.5))):Math.min(60,Math.max(1,Math.round(p.interval*2)));
  return {interval,reps:p.reps+1,lapses:p.lapses+(rating==='again'?1:0),due:now+(rating==='again'?600000:interval*DAY),last:now};
}
export function emptyState() {
  return {schema:2,custom:[],done:[],weak:[],scores:{},reviews:{},sessions:{},days:{},speakingNotes:{},seconds:0,settings:{speed:0.9,voice:'',gap:2},selectedDay:1};
}
export function restoreState(raw, seed, {courseDays=Math.ceil(seed.length/4)}={}) {
  if (!object(raw)) throw new Error('올바른 백업 파일이 아닙니다.');
  const legacy=raw.schema==null&&Array.isArray(raw.items);
  if(!legacy&&raw.schema!==2) throw new Error('지원하지 않는 백업 버전입니다.');
  const s=emptyState();
  const validDay=day=>/^[1-9]\d{0,2}$/.test(String(day))&&Number(day)<=courseDays;
  const legacyItems=legacy?raw.items.map(x=>object(x)?{...x,level:x.level||'B2',title:x.title||x.en,chunk:x.chunk||'Review this sentence'}:x):null;
  s.custom=mergeItems(seed,legacy?legacyItems:raw.custom).added;
  const ids=new Set([...seed,...s.custom].map(x=>x.id));
  for(const k of ['done','weak']) {
    if(!Array.isArray(raw[k]) || raw[k].length>3000 || !raw[k].every(x=>typeof x==='string')) throw new Error(`${k} 기록 형식 오류`);
    s[k]=[...new Set(raw[k])].filter(x=>ids.has(x));
  }
  if(raw.seconds!=null&&!finite(raw.seconds,0,1e10)) throw new Error('학습 시간 형식 오류');
  s.seconds=raw.seconds||0;
  if(raw.scores!=null&&!object(raw.scores)) throw new Error('평가 기록 형식 오류');
  for(const [id,value] of Object.entries(raw.scores||{})) {
    if(!finite(value,0,100)) throw new Error('단어 일치율 기록 오류');
    if(ids.has(id)) s.scores[id]=value;
  }
  if(!legacy) {
    for(const k of ['reviews','sessions','days','settings']) if(!object(raw[k])) throw new Error(`${k} 기록 형식 오류`);
    for(const [id,r] of Object.entries(raw.reviews)) {
      if(!object(r)||!['interval','reps','lapses','due','last'].every(k=>finite(r[k],0,k==='interval'?60:1e15))) throw new Error('복습 일정 오류');
      if(ids.has(id)) s.reviews[id]={interval:r.interval,reps:r.reps,lapses:r.lapses,due:r.due,last:r.last};
    }
    for(const [date,seconds] of Object.entries(raw.sessions)) {
      if(!validDateKey(date)||!finite(seconds,0,86400)) throw new Error('일별 학습 시간 오류');
      s.sessions[date]=seconds;
    }
    for(const [day,idsDone] of Object.entries(raw.days)) {
      if(!validDay(day)||!Array.isArray(idsDone)||idsDone.length>3000||!idsDone.every(x=>typeof x==='string')) throw new Error('학습 과정 기록 오류');
      s.days[day]=[...new Set(idsDone)].filter(x=>ids.has(x));
    }
    if(!Number.isInteger(raw.selectedDay)||!validDay(raw.selectedDay)) throw new Error('선택한 학습일 오류');
    s.selectedDay=raw.selectedDay;
    const p=raw.settings;
    if(!finite(p.speed,0.65,1.25)||!finite(p.gap,1,5)||typeof p.voice!=='string'||p.voice.length>300) throw new Error('음성 설정 오류');
    s.settings={speed:p.speed,gap:p.gap,voice:p.voice};
    // Optional in 2.1 backups. Retain schema 2 compatibility for existing records.
    if(raw.speakingNotes!=null) {
      if(!object(raw.speakingNotes)) throw new Error('말하기 메모 형식 오류');
      for(const [day,note] of Object.entries(raw.speakingNotes)) {
        if(!validDay(day)||typeof note!=='string'||note.length>6000) throw new Error('말하기 메모 형식 오류');
        if(note) s.speakingNotes[day]=note;
      }
    }
  }
  for(const id of s.weak) if(!own(s.reviews,id)) s.reviews[id]={due:0,last:0,interval:0,reps:0,lapses:0};
  return s;
}
export function readStoredState(storage, seed, options) {
  let raw = null, key = STORAGE_KEY;
  try {
    raw = storage.getItem(key);
    if(raw === null) { key = LEGACY_KEY; raw = storage.getItem(key); }
    if(raw === null) return {state:emptyState(), legacy:false};
    return {state:restoreState(JSON.parse(raw),seed,options), legacy:key===LEGACY_KEY};
  } catch(error) {
    // Never turn a failed read into an empty state that can overwrite the source.
    return {state:null,error,raw,key};
  }
}
export function dueItems(items, state, now=Date.now()) {
  return items.filter(x=>own(state.reviews,x.id)&&state.reviews[x.id].due<=now)
    .sort((a,b)=>state.reviews[a.id].due-state.reviews[b.id].due);
}
export function dayQueue(plan, items, state, day, now=Date.now()) {
  const lesson=plan.find(x=>x.day===day); if(!lesson) return [];
  const completed=new Set(state.days[day]||[]), assigned=new Set(lesson.ids.filter(id=>!completed.has(id)));
  const review=dueItems(items,state,now).filter(x=>!assigned.has(x.id)).slice(0,6);
  const lookup=new Map(items.map(x=>[x.id,x]));
  return [...review,...lesson.ids.filter(id=>!completed.has(id)).map(id=>lookup.get(id)).filter(Boolean)];
}
export function markPractice(state, id, rating, {now=Date.now(),day=null,plan=[]}={}) {
  state.reviews[id]=schedule(state.reviews[id],rating,now);
  if(!state.done.includes(id)) state.done.push(id);
  if(rating==='again') {if(!state.weak.includes(id))state.weak.push(id);}
  else state.weak=state.weak.filter(x=>x!==id);
  if(day&&plan.find(x=>x.day===day)?.ids.includes(id)) state.days[day]=[...new Set([...(state.days[day]||[]),id])];
  return state;
}

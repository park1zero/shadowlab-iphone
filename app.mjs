import {VERSION,STORAGE_KEY,localDate,validateItem,validatePlan,mergeItems,emptyState,restoreState,readStoredState,learningOverview,compareWords,dayQueue,dueItems,markPractice,schedule} from './core.mjs';
import {MediaSession} from './media.mjs';
const platform = window.Capacitor?.getPlatform?.();
const nativeMobile = platform === 'android' || platform === 'ios';
const nativeSpeech = nativeMobile && window.Capacitor.Plugins.TextToSpeech;
const iosWeb = !nativeMobile && (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
let lessonAudio = {};
let deviceVoices = [];
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
let seed=[],plan=[],state=emptyState(),view='today',returnView='today',queue=[],pos=0,queueDay=null,storageBlocked=false,pendingRestore=null,registration=null;
let sessionRated=new Set();
let installPrompt=null;
let lastActivity=Date.now(),lastTick=Date.now(),toastTimer,activeTimer=false,timerLeft=60,timerEnd=0,speakingDay=null;
const items=()=>[...seed,...state.custom];
const current=()=>queue[pos];
const lesson=()=>plan.find(x=>x.day===state.selectedDay);
function notify(message){$('status').textContent=message;$('status').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('status').hidden=true,6500);}
function storageWarning(message){$('storage-warning').hidden=false;$('storage-warning').textContent=message;}
function save(next=state,{force=false}={}){
  if(storageBlocked&&!force)return false;
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(next));storageBlocked=false;$('storage-warning').hidden=true;return true;}
  catch{storageWarning('기록을 저장하지 못했습니다. 브라우저 저장 공간을 확인하고, 설정에서 지금 기록을 백업하세요.');return false;}
}
async function exportBlob(blob,name){
  try{
    const dataURL=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await window.Capacitor.Plugins.DocumentExport.save({name,type:blob.type.split(';')[0],base64:dataURL.split(',')[1]});
  }catch{notify('파일을 저장하지 못했습니다. 저장할 위치를 확인하고 다시 시도하세요.');}
}
function download(data,name,type='application/json'){
  if(nativeMobile)return exportBlob(new Blob([data],{type}),name);
  const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function backup(){download(JSON.stringify({...state,appVersion:VERSION,exportedAt:new Date().toISOString()},null,2),`shadowlab-backup-${localDate()}.json`);}
function badges(x){const row=el('div',null,'badges');row.append(el('span',x.topic,`badge topic-${x.topic}`),el('span',x.level,'badge'));return row;}
function row(x,onClick,{compact=false,sub=''}={}){
  const b=el('button',null,'lesson-item');b.append(badges(x),el('h3',x.title));
  if(!compact){const p=el('p',x.en);p.lang='en';b.append(p);}
  b.append(el('span',sub||(state.done.includes(x.id)?'✓ 연습한 문장':x.chunk),'sub'));b.addEventListener('click',onClick);return b;
}
function showView(name,{focus=true}={}){
  if(view!==name)media.leave();
  if(view==='speaking'&&name!=='speaking')activeTimer=false;
  view=name;document.querySelectorAll('.view').forEach(n=>n.hidden=n.id!==`view-${name}`);
  document.querySelectorAll('[data-view]').forEach(b=>{const active=b.dataset.view===name||(name==='practice'&&b.dataset.view===returnView)||(name==='speaking'&&b.dataset.view==='today');if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  renderStats();if(name==='today')renderToday();if(name==='library')renderLibrary();if(name==='review')renderReview();if(name==='settings')renderSettings();
  if(focus){window.scrollTo({top:0,behavior:'instant'});$('main').focus({preventScroll:true});}
}
function renderStats(){
  const due=dueItems(items(),state).length,seconds=state.sessions[localDate()]||0;
  $('nav-due').textContent=due;$('due-count').textContent=due;$('learned-count').textContent=state.done.length;
  const num=el('span',' / 20분');$('today-minutes').replaceChildren(document.createTextNode(String(Math.floor(seconds/60))),num);$('minute-progress').value=seconds;
  $('date-label').textContent=new Date().toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'long'});
  $('connection').textContent=navigator.onLine?'나만의 영어 연습':'오프라인 학습 중';
}
function renderToday(){
  const l=lesson();if(!l)return;
  const complete=l.ids.filter(id=>(state.days[l.day]||[]).includes(id)).length;
  $('course-day').textContent=`DAY ${String(l.day).padStart(2,'0')} / ${plan.length}`;$('day-title').textContent=l.title;$('day-completion').textContent=`${complete} / 4 문장`;
  const completed=new Set(state.days[l.day]||[]);
  const q=dayQueue(plan,items(),state,l.day),reviews=q.filter(x=>!l.ids.includes(x.id)||completed.has(x.id)).length;
  $('queue-description').textContent=`새 문장 ${4-complete}개 · 복습 ${reviews}개 · 응용 말하기`;
  $('start-session').textContent=q.length?(complete?'이어서 학습하기':'오늘의 학습 시작'):'네 문장 다시 연습';
  $('day-speaking').textContent=l.speaking;$('day-guide').textContent=l.guide;
  $('day-cards').replaceChildren(...l.ids.map(id=>{const x=items().find(x=>x.id===id);return row(x,()=>startQueue([x],{from:'today',day:l.day}),{compact:true,sub:(state.days[l.day]||[]).includes(id)?'✓ 오늘 과정 연습 완료':x.chunk});}));
  const stage=Math.floor((l.day-1)/30);
  $('course-stage').value=String(stage);
  $('day-grid').replaceChildren(...plan.slice(stage*30,(stage+1)*30).map(p=>{const count=p.ids.filter(id=>(state.days[p.day]||[]).includes(id)).length;const b=el('button',String(p.day));b.className=(p.day===l.day?'current ':'')+(count===p.ids.length?'complete':'');b.setAttribute('aria-label',`${p.day}일차: ${p.title} · ${count}/${p.ids.length} 완료`);b.setAttribute('aria-pressed',String(p.day===l.day));b.onclick=()=>{state.selectedDay=p.day;save();renderToday();};return b;}));
  renderOverview();
}
function renderOverview(){
  const summary=learningOverview(plan,state);
  $('course-summary').textContent=`${summary.completedDays} / ${plan.length}일차 완료`;
  $('course-progress').max=summary.totalSentences;$('course-progress').value=summary.completedSentences;
  $('course-detail').textContent=`과정 문장 ${summary.completedSentences} / ${summary.totalSentences}개 완료`;
  $('continue-course').hidden=summary.nextDay===null||summary.nextDay===state.selectedDay;
  $('continue-course').textContent=`미완료 과정으로 · DAY ${String(summary.nextDay||1).padStart(2,'0')}`;
  $('course-complete').hidden=summary.nextDay!==null;
  $('streak-count').textContent=`${summary.streak}일`;
  $('week-summary').textContent=`최근 7일 중 ${summary.activeDays}일 연습 · ${Math.floor(summary.weekSeconds/60)}분 ${summary.weekSeconds%60}초`;
  const peak=Math.max(1200,...summary.week.map(day=>day.seconds));
  $('week-activity').replaceChildren(...summary.week.map((day,i)=>{
    const date=new Date(`${day.date}T12:00:00`),li=el('li');
    if(i===6)li.className='is-today';
    const duration=day.seconds<60?`${day.seconds}초`:`${Math.floor(day.seconds/60)}분`;
    li.setAttribute('aria-label',`${date.getMonth()+1}월 ${date.getDate()}일: ${Math.floor(day.seconds/60)}분 ${day.seconds%60}초 연습`);
    const track=el('div',null,'activity-track'),bar=el('span',null,'activity-bar');
    bar.style.height=`${day.seconds?Math.max(4,day.seconds/peak*100):0}%`;track.append(bar);
    const value=el('span',duration,'activity-value'),label=el('span',i===6?'오늘':date.toLocaleDateString('ko-KR',{weekday:'short'}),'activity-label');
    for(const child of [value,track,label]){child.setAttribute('aria-hidden','true');li.append(child);}
    return li;
  }));
}
function filtered(){const q=$('search').value.trim().toLowerCase();return items().filter(x=>(!$('category').value||x.topic===$('category').value)&&(!$('level').value||x.level===$('level').value)&&(!q||[x.en,x.ko,x.title,x.chunk].some(t=>t.toLowerCase().includes(q))));}
function renderLibrary(){const found=filtered();$('library-intro').textContent=`기본 ${seed.length}개 문장과 직접 추가한 ${state.custom.length}개 문장. 필요한 상황을 골라 연습하세요.`;$('library-count').textContent=`${found.length}개 문장 · 전체 ${items().length}개`;$('library-list').replaceChildren(...(found.length?found.map((x,i)=>row(x,()=>startQueue(found,{from:'library',start:i}))):[el('p','조건에 맞는 문장이 없습니다. 주제나 난이도를 바꿔보세요.','empty')]));}
function reviewPool(){return $('weak-only').checked?items().filter(x=>state.weak.includes(x.id)):dueItems(items(),state);}
function renderReview(){const pool=reviewPool();$('review-summary').textContent=$('weak-only').checked?`취약 문장 ${pool.length}개 · 복습 예정일과 관계없이 연습할 수 있어요.`:`복습할 문장 ${pool.length}개 · 어려워요 10분 / 괜찮아요 1일 이상 / 쉬워요 3일 이상`;$('start-review').disabled=!pool.length;$('start-review').textContent=$('weak-only').checked?'취약 문장 연습 시작':'오늘 복습 시작';$('review-list').replaceChildren(...(pool.length?pool.map((x,i)=>row(x,()=>startQueue(pool,{from:'review',start:i}),{sub:state.reviews[x.id]?.due>Date.now()?`다음 복습: ${new Date(state.reviews[x.id].due).toLocaleDateString('ko-KR')}`:'지금 복습할 문장'})):[el('p','지금 복습할 문장이 없어요. 새 문장을 연습하면 다음 복습 일정이 만들어집니다.','empty')]));}
function renderSettings(){const values=Object.values(state.scores);$('history-summary').textContent=`연습 ${state.done.length}개 · 누적 ${Math.floor(state.seconds/60)}분 · 평균 단어 일치율 ${values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length)+'%':'아직 없음'}`;$('recent-history').replaceChildren(...Object.entries(state.sessions).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,7).map(([date,s])=>el('div',`${date} · ${Math.floor(s/60)}분 ${s%60}초`)));$('gap').value=String(state.settings.gap);voices();}
if(nativeMobile){
  $('save-audio').onclick=async event=>{
    event.preventDefault();
    const link=$('save-audio'),name=link.download;
    try{const response=await fetch(link.href);await exportBlob(await response.blob(),name);}
    catch{notify('녹음 파일을 읽지 못했습니다.');}
  };
  const template=document.querySelector('a[download][href="./content-template.json"]');
  template.onclick=async event=>{
    event.preventDefault();
    try{download(await (await fetch(template.href)).text(),'content-template.json');}
    catch{notify('예시 파일을 읽지 못했습니다.');}
  };
}
const media=new MediaSession(window,{
  clipFor: text => Object.hasOwn(lessonAudio, text) ? lessonAudio[text] : null,
  nativeSpeech: nativeSpeech && {engine:nativeSpeech, voices:()=>deviceVoices},
  status:notify,
  play:text=>$('play-status').textContent=text,
  recognition:active=>{$('recognize').textContent=active?'인식 중지':'음성 인식';$('recognize').setAttribute('aria-pressed',String(active));},
  recording:(active,pending)=>{$('record').disabled=active||pending;$('end').disabled=!active;$('record').textContent=pending?'권한 확인 중…':active?'● 녹음 중':'● 녹음 시작';$('record-status').textContent=active?'녹음 중 · 최대 2분':pending?'마이크 사용을 허용해 주세요':'최대 2분 · 이 문장에서만 보관';},
  audio:data=>{$('audio').pause();$('audio').hidden=!data;$('save-audio').hidden=!data;if(data){$('audio').src=data.url;$('save-audio').href=data.url;const ext=data.type.includes('mp4')?'m4a':data.type.includes('ogg')?'ogg':'webm';$('save-audio').download=`shadowlab-${current()?.id||'recording'}.${ext}`;}else{$('audio').removeAttribute('src');$('audio').load();$('save-audio').removeAttribute('href');}}
});
function startQueue(list,{from='today',day=null,start=0}={}){media.leave();sessionRated=new Set();queue=[...list];pos=start;returnView=from;queueDay=day;lastActivity=Date.now();showView('practice');renderPractice();}
function renderPractice(){
  media.leave();const x=current();$('practice-content').hidden=!x;$('session-finish').hidden=!!x;$('session-position').textContent=x?`${queueDay?'DAY '+String(queueDay).padStart(2,'0')+' · ':''}${pos+1} / ${queue.length} 문장`:'학습 큐를 마쳤습니다';
  if(!x){$('finish-count').textContent=`이번 목록 ${queue.length}개 중 ${sessionRated.size}개를 연습으로 기록했습니다. 건너뛴 문장은 완료 처리하지 않았습니다.`;$('finish-question').textContent=lesson()?.speaking||'';return;}
  $('sentence-meta').replaceChildren(...badges(x).childNodes);$('practice-heading').textContent=x.title;$('sentence').textContent=x.en;$('sentence').hidden=false;$('hidden-script').hidden=true;
  $('meaning').textContent=x.ko;$('meaning').hidden=true;$('hide').textContent='스크립트 숨기기';$('hide').setAttribute('aria-pressed','false');$('translate').textContent='해석 보기';$('translate').setAttribute('aria-expanded','false');
  $('chunk').textContent=x.chunk;$('chunk-meaning').textContent=x.chunkKo;$('pronunciation').textContent=x.tip;$('prompt').textContent=x.prompt;
  $('transcript').value='';$('result').replaceChildren();$('prev').disabled=pos===0;updateWeak();
  $('speed').value=state.settings.speed;$('rate').textContent=state.settings.speed.toFixed(2)+'×';
  for(const rating of ['good','easy'])$(`${rating}-interval`).textContent=`${schedule(state.reviews[x.id],rating).interval}일 뒤`;
  $('recognition-help').textContent=(window.SpeechRecognition||window.webkitSpeechRecognition)?'음성 인식은 브라우저 제공업체의 서버를 사용할 수 있습니다. 결과를 수정하거나 직접 입력할 수도 있어요.':'이 브라우저는 음성 인식을 지원하지 않습니다. 직접 입력으로 문장 일치율을 확인하세요.';
}
function updateWeak(){const yes=state.weak.includes(current()?.id);$('weak').textContent=yes?'복습에 담김':'복습에 담기';$('weak').setAttribute('aria-pressed',String(yes));}
function move(delta){media.leave();pos=Math.max(0,pos+delta);renderPractice();window.scrollTo({top:0,behavior:'instant'});$('main').focus({preventScroll:true});}
function evaluate(){const x=current();if(!x)return;try{const result=compareWords(x.en,$('transcript').value);state.scores[x.id]=result.score;if(result.score<85){if(!state.weak.includes(x.id))state.weak.push(x.id);const prev=state.reviews[x.id];state.reviews[x.id]=prev?{...prev,due:Math.min(Date.now(),prev.due)}:{due:Date.now(),last:0,interval:0,reps:0,lapses:0};}save();updateWeak();renderStats();const strong=el('strong',`단어 일치율 ${result.score}%`);const diff=el('div',null,'diff');for(const c of result.changes){let text=c.expected;if(c.type==='missing')text=`빠짐: ${c.expected}`;if(c.type==='replace')text=`${c.actual} → ${c.expected}`;if(c.type==='extra')text=`추가: ${c.actual}`;diff.append(el('span',text,c.type));}const missed=result.changes.filter(c=>c.type==='missing'||c.type==='replace').map(c=>c.expected);const detail=el('p',result.score<85?`복습에 담았어요. ${missed.length?'다시 연습할 단어: '+[...new Set(missed)].join(', '):'불필요하게 추가된 단어를 확인해 보세요.'}`:'문장의 단어를 잘 재현했어요. 녹음을 원음과 비교해 리듬도 확인하세요.');$('result').replaceChildren(strong,diff,detail);}catch(e){notify(e.message);}}
function voices(){const select=$('voice'),synth=window.speechSynthesis;select.replaceChildren(new Option(iosWeb?'기본 영어 음성 · 내장 듣기':'기본 영어 음성',''));if(nativeSpeech||synth)(nativeSpeech?deviceVoices.filter(v=>v.localService):synth.getVoices()).filter(v=>/^en([-_]|$)/i.test(v.lang)).forEach(v=>select.add(new Option(`${v.name} · ${v.lang}${v.localService?' · 기기 음성':''}`,v.voiceURI||v.name)));if([...select.options].some(o=>o.value===state.settings.voice))select.value=state.settings.voice;}
function openSpeaking(){media.leave();speakingDay=state.selectedDay;timerLeft=60;activeTimer=false;$('speaking-clock').textContent='01:00';$('speaking-timer').textContent='60초 연습 시작';$('speaking-question').textContent=lesson().speaking;$('speaking-guide').textContent=lesson().guide;$('speaking-day').textContent=`DAY ${String(speakingDay).padStart(2,'0')} · 나의 답변 노트`;$('speaking-note').value=state.speakingNotes[speakingDay]||'';$('note-status').textContent=storageBlocked?'기록 저장이 중지되었습니다. 작성한 메모는 설정에서 백업하세요.':'메모는 이 기기에 자동 저장되며 백업에도 포함됩니다.';showView('speaking');}
async function readJSON(file){if(!file)throw new Error('파일을 선택하세요.');if(file.size>5*1024*1024)throw new Error('JSON 파일은 5MB 이하로 가져오세요.');try{return JSON.parse(await file.text());}catch{throw new Error('JSON 문법을 확인하세요. 코드 블록 표시 없이 JSON만 저장해야 합니다.');}}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>showView(b.dataset.view));
$('start-session').onclick=()=>{let q=dayQueue(plan,items(),state,state.selectedDay);if(!q.length)q=lesson().ids.map(id=>items().find(x=>x.id===id));startQueue(q,{from:'today',day:state.selectedDay});};
$('continue-course').onclick=()=>{const next=learningOverview(plan,state).nextDay;if(next===null)return;state.selectedDay=next;save();renderToday();$('start-session').focus();window.scrollTo({top:0,behavior:'instant'});};
$('course-stage').onchange=()=>{const group=plan.slice(Number($('course-stage').value)*30,(Number($('course-stage').value)+1)*30);const next=group.find(p=>p.ids.some(id=>!(state.days[p.day]||[]).includes(id)))||group[0];if(!next)return;state.selectedDay=next.day;save();renderToday();};
$('category').onchange=$('level').onchange=$('search').oninput=renderLibrary;
$('weak-only').onchange=renderReview;$('start-review').onclick=()=>startQueue(reviewPool(),{from:'review'});
$('play').onclick=()=>{$('audio').pause();if(current())media.speak(current().en,state.settings);};$('repeat').onclick=()=>{$('audio').pause();if(current())media.speak(current().en,{...state.settings,count:3});};
$('stop').onclick=()=>{media.stopSpeech();media.stopRecognition();};
$('record').onclick=()=>media.startRecording();$('end').onclick=()=>media.endRecording();
$('recognize').onclick=()=>{$('audio').pause();const id=current()?.id;if(!id)return;media.recognize(text=>{if(current()?.id!==id||view!=='practice')return;$('transcript').value=text;evaluate();});};
$('audio').onplay=()=>{media.stopSpeech();media.stopRecognition();media.cancelRecording();};
$('hide').onclick=()=>{const hidden=!$('sentence').hidden;$('sentence').hidden=hidden;$('hidden-script').hidden=!hidden;$('hide').textContent=hidden?'스크립트 보기':'스크립트 숨기기';$('hide').setAttribute('aria-pressed',String(hidden));};
$('translate').onclick=()=>{const visible=$('meaning').hidden;$('meaning').hidden=!visible;$('translate').textContent=visible?'해석 숨기기':'해석 보기';$('translate').setAttribute('aria-expanded',String(visible));};
$('speed').oninput=()=>{state.settings.speed=Number($('speed').value);$('rate').textContent=state.settings.speed.toFixed(2)+'×';save();};
$('gap').onchange=()=>{state.settings.gap=Number($('gap').value);save();};$('voice').onchange=()=>{state.settings.voice=$('voice').value;save();};
$('voice-test').onclick=()=>media.speak('A little practice every day makes a difference.',state.settings);
$('check').onclick=evaluate;
$('weak').onclick=()=>{const x=current();if(!x)return;if(state.weak.includes(x.id))state.weak=state.weak.filter(id=>id!==x.id);else{state.weak.push(x.id);const r=state.reviews[x.id];state.reviews[x.id]=r?{...r,due:Date.now()}:{due:Date.now(),last:0,interval:0,reps:0,lapses:0};}save();updateWeak();renderStats();};
document.querySelectorAll('[data-rating]').forEach(b=>b.onclick=()=>{const x=current();if(!x)return;markPractice(state,x.id,b.dataset.rating,{day:queueDay,plan});sessionRated.add(x.id);save();move(1);renderStats();});
$('skip').onclick=()=>move(1);$('prev').onclick=()=>move(-1);$('back-session').onclick=()=>showView(returnView);$('finish-home').onclick=()=>showView('today');
$('open-speaking').onclick=$('finish-speaking').onclick=()=>openSpeaking();$('speaking-done').onclick=()=>{activeTimer=false;save();showView('today');notify('응용 말하기를 마쳤어요. 수고하셨습니다.');};
$('speaking-timer').onclick=()=>{if(activeTimer){timerLeft=Math.max(0,Math.ceil((timerEnd-Date.now())/1000));activeTimer=false;$('speaking-timer').textContent='이어서 연습';}else{if(timerLeft<=0)timerLeft=60;timerEnd=Date.now()+timerLeft*1000;activeTimer=true;lastActivity=Date.now();$('speaking-timer').textContent='잠시 멈추기';}};
$('speaking-reset').onclick=()=>{activeTimer=false;timerLeft=60;$('speaking-clock').textContent='01:00';$('speaking-timer').textContent='60초 연습 시작';};
$('speaking-note').oninput=()=>{if(speakingDay===null)return;const note=$('speaking-note').value;if(note)state.speakingNotes[speakingDay]=note;else delete state.speakingNotes[speakingDay];$('note-status').textContent=save()?'메모를 이 기기에 저장했습니다.':'메모를 저장하지 못했습니다. 화면을 닫기 전에 설정에서 기록을 백업하세요.';};
$('backup').onclick=$('backup-before-restore').onclick=backup;
$('import').onchange=async e=>{try{const result=mergeItems(items(),await readJSON(e.target.files[0]));state.custom.push(...result.added);save();renderStats();notify(`${result.added.length}개 추가 · 중복 ${result.skipped}개 건너뜀`);}catch(err){notify(err.message);}finally{e.target.value='';}};
$('restore').onchange=async e=>{try{const raw=await readJSON(e.target.files[0]);pendingRestore=restoreState(raw,seed);if(raw.schema==null)migrateDays(pendingRestore);$('restore-summary').textContent=`연습 ${pendingRestore.done.length}개 · 추가 문장 ${pendingRestore.custom.length}개 · 누적 ${Math.floor(pendingRestore.seconds/60)}분`;$('restore-dialog').showModal();}catch(err){notify(err.message);}finally{e.target.value='';}};
$('cancel-restore').onclick=()=>{pendingRestore=null;$('restore-dialog').close();};$('restore-dialog').addEventListener('cancel',()=>pendingRestore=null);
$('confirm-restore').onclick=()=>{if(!pendingRestore)return;if(!save(pendingRestore,{force:true})){notify('저장하지 못해서 복원을 적용하지 않았습니다. 기존 기록은 유지됩니다.');return;}media.leave();state=pendingRestore;pendingRestore=null;$('restore-dialog').close();renderSettings();renderStats();notify('백업을 복원했습니다.');};
$('copy').onclick=async()=>{const weak=items().filter(x=>state.weak.includes(x.id)).slice(0,20).map(x=>x.chunk).join(', ');const prompt=`B2~C1 수준 한국인 제어 엔지니어의 영어 쉐도잉 문장 20개를 작성해. 일상 8, 업무 4, 기술 4, 면접 4. 자연스러운 구어체 12~30단어, 문장별 정확한 한국어 해석, 핵심 표현 뜻, 개별 발음 팁, 실제 경험에 맞춰 답할 응용 질문을 포함해. 개인 경력이나 성과를 사실로 지어내지 마. JSON 배열만 출력하고 각 객체는 id(영문·숫자로 시작하는 고유 ID), topic(일상/업무/기술/면접), level(B2/C1), title, en, ko, chunk, chunkKo, prompt, tip 문자열 필드를 사용해. 취약 표현: ${weak||'없음'}. 기존 문장과 중복되지 않도록 새 상황을 사용해.`;try{await navigator.clipboard.writeText(prompt);notify('생성 프롬프트를 복사했습니다.');}catch{$('copy-fallback').hidden=false;$('copy-fallback').value=prompt;$('copy-fallback').focus();$('copy-fallback').select();notify('아래 프롬프트를 길게 눌러 복사하세요.');}};
function migrateDays(s){for(const p of plan){const done=p.ids.filter(id=>s.done.includes(id));if(done.length)s.days[p.day]=done;}s.selectedDay=plan.find(p=>p.ids.some(id=>!s.done.includes(id)))?.day||plan.length;}
function loadState(){
  const loaded=readStoredState({getItem:key=>localStorage.getItem(key)},seed);
  if(loaded.error){
    storageBlocked=true;storageWarning('기존 기록을 읽지 못해 자동 저장을 중지했습니다. 원본은 그대로 보존했습니다. 설정에서 정상 백업을 복원해 주세요.');
    if(loaded.raw!==null){const b=el('button','기존 데이터 파일 저장');b.onclick=()=>download(loaded.raw,`shadowlab-recovery-${localDate()}.json`);$('storage-warning').append(b);}
    return;
  }
  state=loaded.state;
  if(loaded.legacy){migrateDays(state);if(save())notify('이전 버전 학습 기록을 이어받았습니다.');}
}
async function setupOffline(){
  if(nativeMobile){
    $('mobile-install-guide').hidden=true;
    $('offline-status').textContent='전체 과정이 이 기기에 설치되었습니다. 영어 읽기는 기기에 설치된 영어 음성을 사용합니다.';
    $('check-update').hidden=true;
    const refreshVoices=async()=>{
      try{deviceVoices=(await nativeSpeech.getSupportedVoices()).voices;voices();}
      catch{/* The system can still speak English without enumerating voices. */}
    };
    await refreshVoices();
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshVoices();});
    if(!deviceVoices.length)setTimeout(refreshVoices,1200);
    return;
  }
  if(!('serviceWorker'in navigator)||!window.isSecureContext){$('offline-status').textContent='오프라인 설치는 HTTPS 또는 localhost에서 사용할 수 있습니다.';return;}
  try{
    registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
    const waiting=()=>{if(registration.waiting&&navigator.serviceWorker.controller)$('update-banner').hidden=false;};waiting();
    registration.addEventListener('updatefound',()=>{const worker=registration.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed')waiting();});});
    await navigator.serviceWorker.ready;$('offline-status').textContent='오프라인 텍스트 학습 준비 완료 · 기기 음성은 별도 확인';
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(sessionStorage.getItem('shadowlab-update')==='yes'){sessionStorage.removeItem('shadowlab-update');location.reload();}});
  }catch{$('offline-status').textContent='오프라인 저장에 실패했습니다. 연결 상태와 브라우저 저장 공간을 확인하세요.';}
}
$('check-update').onclick=async()=>{if(!registration){notify('앱을 HTTPS 주소로 열어 오프라인 설치를 먼저 완료하세요.');return;}try{await registration.update();notify(registration.waiting?'새 버전이 준비되었습니다. 상단에서 업데이트하세요.':'업데이트 확인을 요청했습니다. 새 버전이 준비되면 상단에 표시됩니다.');}catch{notify('업데이트를 확인하지 못했습니다. 인터넷 연결을 확인하세요.');}};
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;$('install-app').hidden=false;});
window.addEventListener('appinstalled',()=>{installPrompt=null;$('install-app').hidden=true;notify('앱이 설치되었습니다. 홈 화면에서 열어 오프라인 준비 상태를 확인하세요.');});
$('install-app').onclick=async()=>{if(!installPrompt)return;const prompt=installPrompt;installPrompt=null;$('install-app').hidden=true;try{await prompt.prompt();const result=await prompt.userChoice;if(result.outcome!=='accepted')notify('설치는 브라우저 메뉴에서 다시 시작할 수 있어요.');}catch{notify('브라우저 메뉴의 앱 설치 또는 홈 화면에 추가를 이용하세요.');}};
$('update-app').onclick=()=>{if(!save())return;media.leave();try{sessionStorage.setItem('shadowlab-update','yes');}catch{notify('업데이트 후 앱을 다시 열어주세요.');}registration?.waiting?.postMessage({type:'SKIP_WAITING'});};
for(const event of ['pointerdown','keydown','input'])document.addEventListener(event,()=>lastActivity=Date.now(),{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden){media.pauseForBackground();if(activeTimer){timerLeft=Math.max(0,Math.ceil((timerEnd-Date.now())/1000));activeTimer=false;$('speaking-timer').textContent='이어서 연습';}save();}lastTick=Date.now();});
window.addEventListener('pagehide',()=>{media.leave();save();});window.addEventListener('online',renderStats);window.addEventListener('offline',renderStats);
window.addEventListener('storage',e=>{if((e.key===STORAGE_KEY||e.key===null)&&e.storageArea===localStorage){storageBlocked=true;storageWarning('다른 창에서 학습 기록이 바뀌었습니다. 이 창의 추가 저장을 멈췄습니다. 이 창에서 변경한 내용은 백업한 뒤 새로고침하세요.');}});
setInterval(()=>{
  const now=Date.now();if(activeTimer&&!document.hidden){timerLeft=Math.max(0,Math.ceil((timerEnd-now)/1000));$('speaking-clock').textContent=`${String(Math.floor(timerLeft/60)).padStart(2,'0')}:${String(timerLeft%60).padStart(2,'0')}`;if(!timerLeft){activeTimer=false;$('speaking-timer').textContent='한 번 더 연습';notify('60초를 마쳤어요. 답변에 구체적인 사례를 넣었는지 돌아보세요.');}}
  const elapsed=Math.floor((now-lastTick)/1000);if(elapsed<5)return;lastTick=now;
  if(!document.hidden&&['practice','speaking'].includes(view)&&(view!=='practice'||!!current())&&now-lastActivity<90000){const add=Math.min(elapsed,5),date=localDate();state.seconds+=add;state.sessions[date]=Math.min(86400,(state.sessions[date]||0)+add);save();renderStats();}
},1000);
try{
  const response=await Promise.all([fetch('./content.json'),fetch('./plan.json')]);if(response.some(r=>!r.ok))throw new Error('콘텐츠 파일을 읽지 못했습니다.');
  const [content,course]=await Promise.all(response.map(r=>r.json()));seed=content.map(validateItem);plan=course;
  if(seed.length<28||new Set(seed.map(x=>x.id)).size!==seed.length)throw new Error('기본 콘텐츠의 형식이 올바르지 않습니다.');
  validatePlan(plan,seed);
  $('course-heading').textContent=`나의 ${plan.length}일 여정`;$('journey-heading').textContent=`${plan.length}일 학습 여정`;$('sidebar-course').textContent=`B2–C1 · ${plan.length}일 코스`;
  $('course-stage').replaceChildren(...Array.from({length:Math.ceil(plan.length/30)},(_,i)=>new Option(`${i===0?'기본 표현':i===1?'상황별 확장':`확장 ${i}`} · ${i*30+1}–${Math.min((i+1)*30,plan.length)}일`,String(i))));
  if (iosWeb) {
    try {
      const clips = await fetch('./lesson-audio.json');
      if (clips.ok) lessonAudio = await clips.json();
    } catch { /* Device speech remains available if the download is interrupted. */ }
  }
  loadState();voices();window.speechSynthesis?.addEventListener('voiceschanged',voices);$('loading').hidden=true;showView('today',{focus:false});setupOffline();
}catch(error){$('loading').hidden=true;$('load-error').hidden=false;$('load-error-text').textContent=`${error.message} ZIP을 푼 뒤 HTTP 서버 또는 배포된 HTTPS 주소로 열어주세요. 파일을 직접 여는 방식은 지원하지 않습니다.`;document.querySelectorAll('[data-view]').forEach(b=>b.disabled=true);}

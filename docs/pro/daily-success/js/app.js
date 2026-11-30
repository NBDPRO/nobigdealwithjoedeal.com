let _di; // module-local (globals Tranche 1 — was window.*)
const STORE='nbd_dsp_v1';
const NBD_CFG='nbd_user_config';
// Every user-typed value that reaches innerHTML/an attribute goes through E().
// The page data is the user's own, but it syncs from the cloud and a
// </textarea> in a note used to break the page apart on the next render.
const E=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MONTHS=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const QUOTES=['The rep you don\'t want to do is the one that makes the difference.','Your competition is sleeping. Are you?','Every door is a chance. Most people don\'t even knock.','You don\'t rise to your goals — you fall to your systems.','Consistency beats intensity every single time.','One more door. One more set. One more day.','Show up. Do the work. Repeat until it\'s yours.','Champions are made on days like today.','The gap between who you are and who you want to be is what you do today.','Small daily improvements compound into staggering long-term results.'];
const HABITS=['Hit protein goal','Completed workout','Knocked doors (floor)','Journaled at night','In bed by 10 PM','Read / no screens PM','Drank 3L water','Took supplements'];
const LIFTS=['Bench Press','Squat','Deadlift','OHP','Barbell Row','Pull-Ups','Hip Thrust'];
const MEALS=['Breakfast','Lunch','Dinner','Snacks / Pre-WO'];
const MINDSET_ITEMS=[
  {id:'ms1',title:'No phone for the first 15 minutes',sub:'Your mind belongs to you before it belongs to the feed.',time:'5:30 AM'},
  {id:'ms2',title:'Write your #1 non-negotiable for today',sub:'The one thing that must get done. Not 3. One.',time:'5:35 AM'},
  {id:'ms3',title:'Read your goals out loud',sub:'90-day vision + monthly big 3. Say them like you mean it.',time:'5:40 AM'},
  {id:'ms4',title:'5-minute visualization',sub:'See yourself closing, completing, winning today.',time:'5:45 AM'},
  {id:'ms5',title:'Drink 16 oz water immediately',sub:'Hydrate before coffee. Non-negotiable.',time:'5:30 AM'},
  {id:'ms-workout',title:'Completed today\'s workout',sub:'Log it in Fitness section. Non-negotiable.',time:'6:15 AM'},
  {id:'ms-protein',title:'Hit protein goal for the day',sub:'30–40g per meal. Track it.',time:'All Day'},
  {id:'ms-lights',title:'In bed by 10 PM',sub:'7–8 hrs. Sleep is where the gains happen.',time:'10:00 PM'},
];
const REGIMENT=[
  {t:'5:30 AM',a:'Wake — No Phone',n:'First 15 min belongs to you. Water immediately.'},
  {t:'5:45 AM',a:'Journal & Goals Review',n:'Write top 3 intentions. Read goals aloud.'},
  {t:'6:15 AM',a:'Workout',n:'45–60 min. Log every set. Non-negotiable.'},
  {t:'7:15 AM',a:'Breakfast + Supplement Stack',n:'30–40g protein. Morning supps per protocol.'},
  {t:'8:00 AM',a:'Route & Script Prep',n:'Map territory. Rehearse opener. Know your number.'},
  {t:'9:00 AM',a:'First Door',n:'Always the hardest. Do it anyway.'},
  {t:'12:00 PM',a:'Midday Reset',n:'Check KPIs. Eat. Adjust pace if needed.'},
  {t:'6:00 PM',a:'Wrap & Field Debrief',n:'Sales notes while fresh. Update objection log.'},
  {t:'8:00 PM',a:'Daily Log & Reflection',n:'Rate day 1–10. One win. One lesson.'},
  {t:'10:00 PM',a:'Lights Out',n:'7–8 hrs. Sleep is where the gains happen.'},
];

const FLOOR_PRESETS={
'Make more money':[
{label:'Doors Knocked',targetValue:60,unit:'doors'},
{label:'Closes',targetValue:1,unit:'closes'},
{label:'Follow-up Calls',targetValue:10,unit:'calls'},
{label:'Revenue',targetValue:500,unit:'$'},
{label:'Journaled',targetValue:1,unit:'done'}
],
'Build a stronger body':[
{label:'Workout complete',targetValue:1,unit:'done'},
{label:'Protein ≥ bodyweight (g)',targetValue:'BW',unit:'g'},
{label:'Steps',targetValue:8000,unit:'steps'},
{label:'Sleep 7+ hrs',targetValue:7,unit:'hrs'},
{label:'Water intake',targetValue:3,unit:'L'}
],
'Improve discipline & habits':[
{label:'Journaled',targetValue:1,unit:'done'},
{label:'Sleep 7+ hrs',targetValue:7,unit:'hrs'},
{label:'No phone first 30 min',targetValue:1,unit:'done'},
{label:'Meditation',targetValue:10,unit:'min'},
{label:'1 Big Task done',targetValue:1,unit:'done'}
],
'Grow my business':[
{label:'Revenue-generating tasks',targetValue:3,unit:'tasks'},
{label:'Outreach messages',targetValue:20,unit:'msgs'},
{label:'Content created / posted',targetValue:1,unit:'post'},
{label:'Learning / skill dev',targetValue:30,unit:'min'},
{label:'Journaled',targetValue:1,unit:'done'}
],
'Other':[
{label:'Sleep 7+ hrs',targetValue:7,unit:'hrs'},
{label:'Workout complete',targetValue:1,unit:'done'},
{label:'Protein ≥ bodyweight (g)',targetValue:'BW',unit:'g'},
{label:'1 Big Task',targetValue:1,unit:'done'},
{label:'Journaled',targetValue:1,unit:'done'}
]
};

const FOCUS_EXTRA={
sales:[
{label:'Doors Knocked',targetValue:60,unit:'doors'},
{label:'Closes',targetValue:1,unit:'closes'},
{label:'Revenue',targetValue:500,unit:'$'}
],
fitness:[
{label:'Workout complete',targetValue:1,unit:'done'},
{label:'Steps',targetValue:8000,unit:'steps'}
],
nutrition:[
{label:'Protein ≥ bodyweight (g)',targetValue:'BW',unit:'g'},
{label:'Water intake',targetValue:3,unit:'L'}
],
mindset:[
{label:'Journaled',targetValue:1,unit:'done'},
{label:'Meditation',targetValue:10,unit:'min'},
{label:'No phone first 30 min',targetValue:1,unit:'done'}
],
learning:[
{label:'Learning / reading',targetValue:30,unit:'min'}
]
};

function getBodyweight(){const cfg=getUserConfig();return cfg&&cfg.bodyweight?cfg.bodyweight:150;}

function resolveProtein(floors,bw){
bw=bw||getBodyweight();
return floors.map(f=>({...f,targetValue:f.targetValue==='BW'?bw:f.targetValue}));
}

function normalizeLabel(s){return s.toLowerCase().replace(/[^a-z0-9]/g,'');}

function buildMergedFloors(cat,focusAreas,bw){
bw=bw||150;
const primary=(FLOOR_PRESETS[cat]||FLOOR_PRESETS['Other']).map(f=>({...f}));
const seen=new Set(primary.map(f=>normalizeLabel(f.label)));
const merged=[...primary];
focusAreas.forEach(area=>{
const extras=FOCUS_EXTRA[area]||[];
extras.forEach(f=>{
const key=normalizeLabel(f.label);
if(!seen.has(key)&&merged.length<7){seen.add(key);merged.push({...f});}
});
});
return resolveProtein(merged.slice(0,7).map((f,i)=>({...f,id:'f'+Date.now()+i})),bw);
}

function getDefaultFloors(){
const bw=getBodyweight();
return resolveProtein([
{id:'qs1',label:'Sleep 7+ hrs',targetValue:7,unit:'hrs'},
{id:'qs2',label:'Workout complete',targetValue:1,unit:'done'},
{id:'qs3',label:'Protein ≥ bodyweight (g)',targetValue:'BW',unit:'g'},
{id:'qs4',label:'1 Big Task',targetValue:1,unit:'done'},
{id:'qs5',label:'Journaled',targetValue:1,unit:'done'}
],bw);
}

function getUserConfig(){try{return JSON.parse(localStorage.getItem(NBD_CFG))||null;}catch{return null;}}
function getFloors(){const c=getUserConfig();return c&&c.floors&&c.floors.length?c.floors:getDefaultFloors();}

let pages=[],cur=0,dirty=false,searchOpen=false,charts=[];
let exCount=0;
let obStep=1,obFloors=[];

function toggleTheme(){} // legacy stub — no-op
function initTheme(){} // handled by dsApplyTheme boot block below


function todayKey(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function dk2d(dk){const[y,m,d]=dk.split('-');return new Date(+y,+m-1,+d);}
function dkShort(dk){return dk2d(dk).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'}).toUpperCase();}
function dkFull(dk){return dk2d(dk).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}).toUpperCase();}
function tlbl(p){const b=p.name||dkShort(p.dk);return p.suf>1?`${b} (${p.suf})`:b;}
function isToday(dk){return dk===todayKey();}

function mkPage(dk){const suf=pages.filter(p=>p.dk===dk).length+1;return{id:Date.now()+Math.random(),dk,suf,name:'',data:{},kpi:{doors:0,contacts:0,appts:0,closes:0,noshow:0},exercises:[],objections:[],commissions:[]};}
// _dsSnap: page id → content snapshot, so savePages can stamp `mt` on only
// the pages that actually changed (ds-sync-logic.js — the cloud merge keeps
// the newer copy by `mt`, and the push sends only stamped pages).
const _dsSnap=new Map();
const DS_TOMB='nbd_dsp_tomb';
function loadPages(){try{pages=JSON.parse(localStorage.getItem(STORE))||[];}catch{pages=[];}if(window.NBDDsSync)window.NBDDsSync.seedSnapshots(pages,_dsSnap);_dashFresh=false;if(!pages.length){pages=[mkPage(todayKey())];savePages();}}
// Returns true when the phone took the write. A full or blocked storage (private mode, quota) used to throw out of every caller; now it
// says so once in the red toast and returns false (audit M9).
let _saveErrAt=0;
function savePages(){_dashFresh=false;try{if(window.NBDDsSync)window.NBDDsSync.stampChanged(pages,_dsSnap,Date.now());localStorage.setItem(STORE,JSON.stringify(pages));return true;}catch(e){if(Date.now()-_saveErrAt>5000){_saveErrAt=Date.now();toastErr('Could not save on this device. Free some space or leave private mode.');}return false;}}
// A deleted page is remembered until the cloud has been told, or the next
// sign-in's merge would bring it straight back.
function dsTombstone(id){try{const t=JSON.parse(localStorage.getItem(DS_TOMB)||'[]');if(!t.includes(String(id)))t.push(String(id));localStorage.setItem(DS_TOMB,JSON.stringify(t));}catch(e){}dsRestoredMark(id,false);}
// A page brought back from Undo / Recently deleted is listed here until a push has told the cloud (ds-firebase-sync.js clears it), so a pull
// that still reads the cloud copy as deleted does not drop it again.
const DS_RESTORED='nbd_dsp_restored';
function dsRestoredMark(id,on){try{const r=JSON.parse(localStorage.getItem(DS_RESTORED)||'[]').map(String).filter(x=>x!==String(id));if(on)r.push(String(id));if(r.length)localStorage.setItem(DS_RESTORED,JSON.stringify(r));else localStorage.removeItem(DS_RESTORED);}catch(e){}}
// Settings + goal targets sync to userSettings/{uid} (ds-firebase-sync.js);
// the *_at stamp lets the newer copy win across devices.
function dsSettingsChanged(key){_dashFresh=false;try{localStorage.setItem(key+'_at',String(Date.now()));}catch(e){}if(window.NBDDsCloud&&typeof window.NBDDsCloud.pushSettings==='function')window.NBDDsCloud.pushSettings();}
function smartNewPage(){const tk=todayKey(),idx=pages.findIndex(p=>p.dk===tk&&!p.name);if(idx>=0){const w=collectPage(true);cur=idx;renderTabs();renderPage();if(w!==false)markSaved();toast('Jumped to today');return;}const w=collectPage(true);pages.push(mkPage(todayKey()));const w2=savePages();cur=pages.length-1;renderTabs();renderPage();if(w!==false&&w2!==false)markSaved();if(window.NBDNav)window.NBDNav.viewChanged();toast('New page created');}
// Delete with undo (flow batch 3, D6 / audit M10): a delete happens at once and an 8-second Undo toast restores the page (menu-ui.js shows it).
// The page is also kept in "Recently deleted" (Notebook, this device, 30 days). Flip DS_CONFIRM_DELETE to true to ask "Delete page?" first.
const DS_CONFIRM_DELETE=false;
const DS_TRASH='nbd_ds_deleted';
function trashLoad(){try{return NBDNotebook.trashPrune(JSON.parse(localStorage.getItem(DS_TRASH)||'[]'),Date.now());}catch(e){return [];}}
function trashSave(l){try{localStorage.setItem(DS_TRASH,JSON.stringify(l));}catch(e){}}
function triggerDel(idx){idx=idx??cur;if(!pages[idx]){toast('Open a day first');return;}if(pages.length<=1){toast('Cannot delete the only page');return;}if(!DS_CONFIRM_DELETE){deletePageAt(idx);return;}_di=idx;document.getElementById('mDelMsg').textContent=`Delete "${tlbl(pages[idx])}"? You can undo it for 8 seconds, or bring it back from the Notebook.`;openM('mDel');}
function doDelete(){closeM('mDel');deletePageAt(_di??cur);}
function deletePageAt(i){
const gone=pages[i];if(!gone)return;
// Collect whatever is on screen first, even when it is another page than the one being deleted (an edit not yet written would be lost).
collectPage(true);const stay=cur>=0&&cur!==i?pages[cur]:null;
const label=tlbl(gone);
trashSave(NBDNotebook.trashAdd(trashLoad(),{page:gone,idx:i,label:label},Date.now()));
dsTombstone(gone.id);_dsSnap.delete(String(gone.id));pages.splice(i,1);savePages();
// Deleting a page other than the open one leaves you where you were; deleting the open page moves to the one before it.
cur=stay?pages.indexOf(stay):(cur<0?-1:Math.min(i>0?i-1:0,pages.length-1));renderTabs();killCharts();if(cur===-1)renderDash();else renderPage();
const landed=pages[cur]?tlbl(pages[cur]):'';
const msg='Deleted "'+label+'"'+(landed?'. Now showing "'+landed+'".':'.');
if(window.NBDMenuUI&&window.NBDMenuUI.undoToast)window.NBDMenuUI.undoToast(msg,gone.id);else toast('Page deleted');
}
// Put a deleted page back where it was and clear its tombstone, so the cloud copy is not dropped again. Used by the Undo toast and the Notebook.
function restoreDeleted(id){
const t=NBDNotebook.trashTake(trashLoad(),id);if(!t.entry)return false;
const pg=t.entry.page;
try{const tb=JSON.parse(localStorage.getItem(DS_TOMB)||'[]').filter(x=>String(x)!==String(pg.id));localStorage.setItem(DS_TOMB,JSON.stringify(tb));}catch(e){}
trashSave(t.list);dsRestoredMark(pg.id,true);
if(!pages.some(p=>String(p.id)===String(pg.id))){collectPage(true);pages.splice(Math.min(Math.max(0,t.entry.idx),pages.length),0,pg);savePages();}
cur=pages.findIndex(p=>String(p.id)===String(pg.id));
renderTabs();killCharts();renderPage();markSaved();if(window.NBDNav)window.NBDNav.viewChanged();
return true;
}
function openRename(){if(cur<0||!pages[cur]){toast('Open a day first');return;}document.getElementById('renInp').value=pages[cur].name||'';openM('mRen');setTimeout(()=>document.getElementById('renInp').focus(),80);}
function applyRen(){pages[cur].name=document.getElementById('renInp').value.trim();savePages();closeM('mRen');renderTabs();toast('Renamed');}

// Save on the way out (audit Q3): an edit is written to storage about 800 ms after the last change, and at once when the app goes to
// the background or the page is hidden. The 30 s timer and the SAVE button stay as they were.
let _saveT=null;
function flushDirty(){clearTimeout(_saveT);_saveT=null;if(!dirty||cur<0)return;if(collectPage(true)){syncToWidgetKeys();markSaved();}}
function markDirty(){clearTimeout(_saveT);_saveT=setTimeout(flushDirty,800);if(dirty)return;dirty=true;if(window.NBDSyncChip&&window.NBDSyncChip.setDirty)window.NBDSyncChip.setDirty(true);else{const e=document.getElementById('sdot');e.textContent='● UNSAVED';e.className='sdot dirty';}}
function markSaved(){dirty=false;if(window.NBDSyncChip&&window.NBDSyncChip.setDirty)window.NBDSyncChip.setDirty(false);else{const e=document.getElementById('sdot');e.textContent='● SAVED';e.className='sdot ok';}}
function collectPage(silent){
// Only collect from the page that is ON SCREEN. After a cloud sync the
// dashboard was shown while `cur` still pointed at a page, and the next tab
// tap collected that page from a DOM with no rows — wiping its Exercise Log.
if(cur<0)return;const p=pages[cur];if(!p)return;const _shown=document.getElementById('main');if(!_shown||_shown.dataset.dsPage!==String(p.id))return;
document.querySelectorAll('[data-k]').forEach(el=>{p.data[el.dataset.k]=el.value||'';});
p.exercises=[];for(let i=0;i<exCount;i++){const r={};['name','sets','reps','weight','notes'].forEach(f=>{const el=document.querySelector(`[data-k="ex-${i}-${f}"]`);r[f]=el?el.value:'';});p.exercises.push(r);}
// A save the phone refused (full / blocked storage) leaves the page UNSAVED: never SAVED or "Saved ✓" over a write that did not happen (audit 2026-11-14 #9).
const wrote=savePages();if(!silent&&wrote)markSaved();return wrote;
}
function saveNow(){const r=collectPage();if(r===false)return;toast('Saved ✓');}
// Re-render whatever view is current (after the cloud merge replaced `pages`).
// Scroll position per view (audit Q10): the Dashboard and every day keep their place across tab switches and a background refresh.
const _scrollMemo={};let _shownKey='';
function viewKey(){return cur<0?'dash':String(pages[cur]&&pages[cur].id);}
function rememberScroll(){if(_shownKey)_scrollMemo[_shownKey]=window.scrollY||0;}
// The cards other scripts add after a render (food, coach, review) make the page taller a beat later and the browser nudges the scroll
// to keep its place, so the saved spot is applied again a moment later unless Jo has already moved the page himself.
let _userMoved=false;
['wheel','touchmove','keydown'].forEach(ev=>window.addEventListener(ev,()=>{_userMoved=true;},{passive:true}));
function restoreScroll(){
const key=_shownKey=viewKey(),top=_scrollMemo[key]||0;_userMoved=false;window.scrollTo({top:top,behavior:'auto'});
[0,250].forEach(ms=>setTimeout(()=>{if(_shownKey===key&&!_userMoved&&Math.abs((window.scrollY||0)-top)>2)window.scrollTo({top:top,behavior:'auto'});},ms));
}
function dsRefreshView(){_dashFresh=false;if(cur>=pages.length)cur=pages.length-1;renderTabs();if(cur===-1)renderDash();else renderPage();}
function switchTo(idx){_dashFresh=false;const w=collectPage(true);cur=idx;renderTabs();killCharts();if(cur===-1)renderDash();else renderPage();if(w!==false)markSaved();if(window.NBDNav)window.NBDNav.viewChanged();}

function renderTabs(){
// Notebook (2026-10-25): the row is Dash · Today · the open page · Notebook (n) · +, never one tab per page. Every page is filed
// in the notebook drawer (notebook-logic.js / notebook-ui.js) by month, newest first.
const w=document.getElementById('tabrow');w.innerHTML='';
NBDNotebook.tabSet(pages,cur,todayKey()).forEach(tab=>{
// Open-to (flow batch 3, D1): the unlabeled "+" is a labelled TODAY tab. With a page for today it is the Today tab itself (below), so the
// "+" tab only shows when there is none, and then it starts today's page when tapped (nothing is created at boot).
if(tab.kind==='new'){if(NBDNotebook.tabSet(pages,cur,todayKey()).some(x=>x.kind==='today'))return;const nt=document.createElement('div');nt.className='tab tab-newtoday';nt.setAttribute('role','button');nt.tabIndex=0;nt.title="Start today's page";nt.dataset.action='smart-new-page';nt.innerHTML='<span class="tlbl">+ TODAY</span>';w.appendChild(nt);return;}
const t=document.createElement('div');
if(tab.kind==='dash'){t.className='tab dtab'+(tab.active?' active':'');t.dataset.action='switch-to';t.dataset.pageIdx='-1';t.innerHTML='<span class="tlbl">📊 DASH</span>';w.appendChild(t);return;}
if(tab.kind==='notebook'){t.className='tab ntab';t.dataset.action='notebook-open';t.setAttribute('role','button');t.tabIndex=0;t.title='All pages, filed by month';t.innerHTML=`<span class="tlbl">📓 NOTEBOOK</span><span class="ntab-n">${tab.count}</span>`;w.appendChild(t);return;}
const p=pages[tab.idx];if(!p)return;
t.className='tab'+(tab.active?' active':'');t.dataset.action='switch-to';t.dataset.pageIdx=tab.idx;
// The today tab reads TODAY; no tab carries a × (Delete lives in the ⋯ menu and the Notebook, flow batch 3 D6).
const td=tab.kind==='today'?'<span class="today-dot"></span>':'';
t.innerHTML=`<span class="tlbl">${E(tlbl(p))}</span>${td}`;
if(tab.kind==='today'){t.querySelector('.tlbl').textContent='TODAY';t.title=tlbl(p);}
w.appendChild(t);
});
setTimeout(()=>{const a=w.querySelector('.active');if(a)a.scrollIntoView({behavior:window.NBDA11yLogic&&NBDA11yLogic.scrollBehavior(),block:'nearest',inline:'nearest'});},50);
try{window.dispatchEvent(new CustomEvent('nbd-pages-changed'));}catch(e){}
}

// Flow batch 3, D2: the quote printed twice (the poster's italic line AND the orange Mindset card). Dropped. Flip to true to bring the card back.
const DS_COVER_QCARD=false;
function buildCover(p,qi){
const ds=dkFull(p.dk)+(p.suf>1?` · ENTRY ${p.suf}`:'');
const q=QUOTES[qi];
return ` <div class="cover"> <div class="cover-eyebrow">No Big Deal with Joe Deal · Daily Success Program</div> <div class="cover-title">SHOW<br>UP.<span> WIN.</span></div> <div class="cover-date">📅 ${ds}</div> <div class="cover-quote">"${q}"</div> <div class="cover-corner">WIN</div> </div>${DS_COVER_QCARD?` <div class="qcard"><div class="ql">Today's Mindset</div><div class="qt">${q}</div></div>`:''}`;
}

function buildDayScore(p){
const d=p.data||{};
const floors=getFloors();
const cfg=getUserConfig();
const items=floors.map(f=>{
const met=d['floormet-'+f.id]==='1';
return `<div class="dsc-item" data-action="toggle-floor" data-floor-id="${f.id}"><div class="dsc-dot ${met?'hit':''}"></div><span class="dsc-lbl ${met?'hit':''}">${E(f.label)}</span></div>`;
}).join('');
const metCount=floors.filter(f=>d['floormet-'+f.id]==='1').length;
const total=floors.length;
const pct=total?Math.round(metCount/total*100):0;
const allMet=total>0&&metCount===total;
// the Floor Score panel is always dark, so its numbers use the on-dark colours (a light skin's --gold / --ac are dark browns there)
const scoreColor=allMet?'#4caf82':pct>=67?'var(--gold-on-dark,var(--gold))':'var(--ac-on-dark,var(--ac))';
const lbl=allMet?'PERFECT DAY':pct>=67?'SOLID DAY':pct>=34?'KEEP GRINDING':'RESET + PUSH';
const goose=cfg?cfg.goose:'';
const showGoose=cfg?cfg.showGoose:false;
const eggHtml=allMet
?`<div class="floor-egg earned"><div><div class="floor-egg-title">🏆 EARNED — ALL FLOORS CLEARED</div>${showGoose&&goose?`<div class="floor-egg-goose">Goose: ${E(goose)}</div>`:''}</div></div>`
:`<div class="floor-egg not-earned"><div class="floor-egg-title">⬡ NOT EARNED — ${total-metCount} FLOOR${(total-metCount)!==1?'S':''} LEFT</div></div>`;
return `${eggHtml}<div class="dsc" id="day-score-card"><div class="dsc-left"><div class="dsc-title">Today's Floor Score — tap to mark met</div><div class="dsc-checks">${items}</div><div class="dsc-bar"><div class="dsc-bar-fill" style="width:${pct}%"></div></div></div><div class="dsc-score-wrap"><div class="dsc-score ${allMet?'perfect':''}" style="color:${scoreColor}">${pct}%</div><div class="dsc-score-lbl">${lbl}</div></div></div>`;
}

function toggleFloor(floorId){
const p=pages[cur];p.data=p.data||{};
p.data['floormet-'+floorId]=p.data['floormet-'+floorId]==='1'?'0':'1';
markDirty();
const wrap=document.getElementById('day-score-wrap');if(wrap)wrap.innerHTML=buildDayScore(p);
updateTodayBar();
}

// Tick (or untick) a floor on the page for a DATE, whichever page is open (flow batch 3, D3 / D5; audit M3 says "by date key, not pages[cur]").
// Writes the same floormet-<id> key the manual tap writes. Returns true when a page for that date took it.
function setFloorByDk(dk,floorId,on){
const p=pages.find(x=>x.dk===dk&&(Number(x.suf)||1)===1)||pages.find(x=>x.dk===dk);if(!p)return false;
p.data=p.data||{};p.data['floormet-'+floorId]=on?'1':'0';
savePages();syncToWidgetKeys();
if(pages[cur]===p){const wrap=document.getElementById('day-score-wrap');if(wrap)wrap.innerHTML=buildDayScore(p);updateTodayBar();}
else if(cur===-1)renderDash();
try{window.dispatchEvent(new CustomEvent('nbd-floors-changed',{detail:{dk:dk,id:String(floorId),on:!!on}}));}catch(e){}
return true;
}

function buildMindsetSection(p){
const d=p.data||{};
const items=MINDSET_ITEMS.map(item=>{
const on=d[item.id]==='1';
return `<div class="mc-item" data-action="toggle-mindset" data-mindset-id="${item.id}"><div class="mc-check ${on?'on':''}" data-ms="${item.id}"></div><div class="mc-label"><div class="mc-title ${on?'done':''}">${item.title}</div><div class="mc-sub">${item.sub}</div></div><div class="mc-time">${item.time}</div></div>`;
}).join('');
return `<div class="rl">Check off each item to build your morning momentum</div>${items} <div class="dv"><span class="dvt">Morning Intention</span></div> <div><div class="rl">Today's non-negotiable</div><div class="rln"><textarea class="ed" data-k="ms-nonneg" placeholder="The one thing that must get done today…" rows="2">${E(d['ms-nonneg'])}</textarea></div></div> <div><div class="rl">Affirmation / personal mantra</div><div class="rln"><textarea class="ed" data-k="ms-mantra" placeholder="Write it like you mean it…" rows="1">${E(d['ms-mantra'])}</textarea></div></div>`;
}

function toggleMindset(id,rowEl){
const p=pages[cur];p.data=p.data||{};
const on=p.data[id]!=='1';p.data[id]=on?'1':'0';
const check=rowEl.querySelector('.mc-check');const title=rowEl.querySelector('.mc-title');
if(check)check.classList.toggle('on',on);if(title)title.classList.toggle('done',on);
markDirty();
}

function buildRegimentSection(p){
const d=p.data||{};
const rows=REGIMENT.map((r,i)=>`<div class="srow" ${i===REGIMENT.length-1?'style="border:none"':''}><div class="stime">${r.t}</div><div class="sact-wrap"><div class="sact">${r.a}</div><div class="snote">${r.n}</div></div></div>`).join('');
return `<div class="rl">Your daily blueprint — the schedule that produces the result</div>${rows} <div class="dv"><span class="dvt">Today's Adjustments</span></div> <div><div class="rl">Any schedule changes or notes</div><div class="rln"><textarea class="ed" data-k="reg-notes" placeholder="Late start, appointment in field, double session…" rows="2">${E(d['reg-notes'])}</textarea></div></div>`;
}

function buildDietSection(p){
const d=p.data||{};
const rows=MEALS.map((meal,i)=>`<tr><td><input data-k="diet-m${i}-name" placeholder="${meal}" value="${E(d['diet-m'+i+'-name'])}" data-input-action="calc-macros"></td><td><input data-k="diet-m${i}-p" placeholder="—" value="${E(d['diet-m'+i+'-p'])}" data-input-action="calc-macros"></td><td><input data-k="diet-m${i}-c" placeholder="—" value="${E(d['diet-m'+i+'-c'])}" data-input-action="calc-macros"></td><td><input data-k="diet-m${i}-f" placeholder="—" value="${E(d['diet-m'+i+'-f'])}" data-input-action="calc-macros"></td><td><input data-k="diet-m${i}-cal" placeholder="—" value="${E(d['diet-m'+i+'-cal'])}" data-input-action="calc-macros"></td></tr>`).join('');
return `<div class="tbl-wrap"><table class="dt"><thead><tr><th>Meal</th><th>Protein (g)</th><th>Carbs (g)</th><th>Fat (g)</th><th>Calories</th></tr></thead><tbody>${rows}<tr class="dt-total"><td><input readonly placeholder="DAILY TOTAL" style="font-weight:700;font-family:'Barlow Condensed',sans-serif;font-size:11px;width:100%;background:transparent;border:none;outline:none;padding:5px 7px;"></td><td><input id="dt-p" readonly placeholder="—" style="width:100%;background:transparent;border:none;outline:none;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;color:var(--ac-text,var(--ac));padding:5px 7px;"></td><td><input id="dt-c" readonly placeholder="—" style="width:100%;background:transparent;border:none;outline:none;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;color:var(--ac-text,var(--ac));padding:5px 7px;"></td><td><input id="dt-f" readonly placeholder="—" style="width:100%;background:transparent;border:none;outline:none;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;color:var(--ac-text,var(--ac));padding:5px 7px;"></td><td><input id="dt-cal" readonly placeholder="—" style="width:100%;background:transparent;border:none;outline:none;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;color:var(--ac-text,var(--ac));padding:5px 7px;"></td></tr></tbody></table></div> <div class="macro-summary"><div class="mpill protein"><div class="mpill-val" id="ms-p">—</div><div class="mpill-lbl">Protein g</div></div><div class="mpill carbs"><div class="mpill-val" id="ms-c">—</div><div class="mpill-lbl">Carbs g</div></div><div class="mpill fat"><div class="mpill-val" id="ms-f">—</div><div class="mpill-lbl">Fat g</div></div><div class="mpill cals"><div class="mpill-val" id="ms-cal">—</div><div class="mpill-lbl">Calories</div></div></div> <div><div class="rl">Energy / hunger notes</div><div class="rln"><textarea class="ed" data-k="diet-notes" placeholder="Energy levels, cravings, anything to adjust…" rows="2">${E(d['diet-notes'])}</textarea></div></div>`;
}

function calcMacros(){
['p','c','f','cal'].forEach(f=>{
let sum=0,any=false;
MEALS.forEach((_,i)=>{const el=document.querySelector(`[data-k="diet-m${i}-${f}"]`);if(el&&el.value){const n=parseFloat(el.value);if(!isNaN(n)){sum+=n;any=true;}}});
const val=any?Math.round(sum*10)/10:'—';
const t=document.getElementById('dt-'+f);const p=document.getElementById('ms-'+f);
if(t)t.value=any?val:'';if(p)p.textContent=val;
});
updateTodayBar();
}

// The sticky Today bar: floors met, calories, protein, workout. Reads what is already on the page (the Floor Score card
// and the macro summary), so it can never disagree with them; pure numbers come from day-layout-logic.js.
function updateTodayBar(){
const bar=document.getElementById('today-bar');if(!bar||typeof NBDDayLayout==='undefined')return;
const total=document.querySelectorAll('#day-score-card .dsc-item').length;
const hit=document.querySelectorAll('#day-score-card .dsc-dot.hit').length;
const txt=(id)=>{const e=document.getElementById(id);return e?e.textContent:'';};
let sessions=[];try{sessions=JSON.parse(localStorage.getItem('nbd_ds_workouts')||'[]');}catch(e){}
const p=pages[cur];
const s=NBDDayLayout.todaySummary({hit:hit,total:total,cal:txt('ms-cal'),protein:txt('ms-p'),workout:NBDDayLayout.workoutDone(sessions,p&&p.dk)});
// Rings layout (data-ui="rings"): the same numbers drawn as four rings instead of the one-line bar.
const ui=document.documentElement.getAttribute('data-ui'),rings=ui==='rings',cockpit=ui==='cockpit',quest=ui==='quest',onething=ui==='onething',journal=ui==='journal',arcade=ui==='arcade';
if(bar.classList){bar.classList.toggle('today-rings',rings);bar.classList.toggle('today-cockpit',cockpit);bar.classList.toggle('today-quest',quest);bar.classList.toggle('today-onething',onething);bar.classList.toggle('today-journal',journal);bar.classList.toggle('today-arcade',arcade);}
// Arcade layout (data-ui="arcade"): Quest's data as a scoreboard (arcade-ui.js / arcade-logic.js).
if(arcade&&window.NBDArcadeUI&&window.NBDQuest){const fl3=getFloors(),pd3=(p&&p.data)||{};
bar.innerHTML=NBDArcadeUI.html({floors:fl3.map(f=>({id:f.id,label:f.label,met:pd3['floormet-'+f.id]==='1'})),workout:s.workout,sessions:sessions,days:NBDQuest.daysFrom(pages,fl3),today:todayKey(),xp:window.NBDXp,coach:window.NBDCoach});return;}
// Journal layout (data-ui="journal"): a paper page with an intention and a note; both are page fields (data-k), so they save
// with the page. Read what is typed back before re-rendering, or a floor toggle would wipe it (journal-ui.js).
if(journal&&window.NBDJournalUI&&p){p.data=p.data||{};bar.querySelectorAll('[data-k]').forEach(el=>{p.data[el.dataset.k]=el.value||'';});
bar.innerHTML=NBDJournalUI.html({dk:p.dk,isToday:isToday(p.dk),intention:p.data['journal-intention']||'',note:p.data['journal-note']||'',floorsMet:hit,floorsTotal:total,workout:s.workout,recent:NBDJournalUI.recentIntentions(pages,p.dk,5)});return;}
// One Thing layout (data-ui="onething"): one big "do this next" card (onething-ui.js / onething-logic.js).
if(onething&&window.NBDOneThingUI){const fl2=getFloors(),pd2=(p&&p.data)||{};
bar.innerHTML=NBDOneThingUI.html({floors:fl2.map(f=>({id:f.id,label:f.label,met:pd2['floormet-'+f.id]==='1'})),workout:s.workout,dk:p&&p.dk,today:todayKey()});return;}
// Quest layout (data-ui="quest"): the bar is a quest board; floors are quests you tap (quest-ui.js / quest-logic.js).
if(quest&&window.NBDQuestUI&&window.NBDQuest){const fl=getFloors(),pd=(p&&p.data)||{};
bar.innerHTML=NBDQuestUI.html({floors:fl.map(f=>({id:f.id,label:f.label,met:pd['floormet-'+f.id]==='1'})),workout:s.workout,sessions:sessions,days:NBDQuest.daysFrom(pages,fl),today:todayKey(),xp:window.NBDXp,coach:window.NBDCoach});return;}
// Cockpit layout (data-ui="cockpit"): one dense HUD of today's numbers plus the training week (cockpit-ui.js).
if(cockpit&&window.NBDCockpitUI){let tg2={};try{tg2=(window.NBDFoodLogUI&&window.NBDFoodLogUI.targets&&window.NBDFoodLogUI.targets())||{};}catch(e){}
bar.innerHTML=NBDCockpitUI.html({summary:s,targets:tg2,sessions:sessions,today:todayKey(),coach:window.NBDCoach,xp:window.NBDXp});return;}
if(rings){let tg={};try{tg=(window.NBDFoodLogUI&&window.NBDFoodLogUI.targets&&window.NBDFoodLogUI.targets())||{};}catch(e){}
bar.innerHTML=NBDDayLayout.ringsHtml(NBDDayLayout.ringsFor({hit:hit,total:total,cal:txt('ms-cal'),protein:txt('ms-p'),calTarget:tg.calories,proteinTarget:tg.protein,workout:s.workout}));return;}
bar.innerHTML='<button type="button" data-action="tb-go" data-go="floors" class="tb-i'+(s.allMet?' ok':'')+'">\u{1F525} <b>'+s.floors+'</b> floors</button><button type="button" data-action="tb-go" data-go="cal" class="tb-i">\u{1F37D} <b>'+s.cal+'</b> cal</button><button type="button" data-action="tb-go" data-go="protein" class="tb-i"><b>'+s.protein+'</b> g protein</button><button type="button" data-action="tb-go" data-go="workout" class="tb-i'+(s.workout?' ok':'')+'">\u{1F3CB} '+(s.workout?'done':'\u2014')+'</button>';
}

// A layout switch redraws the bar at once.
window.addEventListener('nbd-layout',updateTodayBar);

// Number fields open the number pad (audit 2026-11-29, quick win 2). The kind comes from the field's data-k (numeric-fields-logic.js) and is set
// after the markup is built, so a section another module rebuilds keeps it. Only the keyboard changes: nothing is validated or rewritten.
function dsNumericFields(root){const N=window.NBDNumericFields;if(!N||!root)return;root.querySelectorAll('input[data-k]').forEach(el=>{const a=N.attrsFor(el.dataset.k);if(a)Object.keys(a).forEach(k=>el.setAttribute(k,a[k]));});}

function addExercise(data,isDynamic){
data=data||{};const i=exCount++;const tb=document.getElementById('ex-tbody');if(!tb)return;
const tr=document.createElement('tr');
const mk=(f,ph,v)=>`<input data-k="ex-${i}-${f}" placeholder="${ph}" value="${(v||'').replace(/"/g,'&quot;')}" data-input-action="mark-dirty">`;
tr.innerHTML=`<td>${mk('name','Exercise name',data.name)}</td><td>${mk('sets','3',data.sets)}</td><td>${mk('reps','10',data.reps)}</td><td>${mk('weight','lbs',data.weight)}</td><td>${mk('notes','PR? notes',data.notes)}</td><td><button class="ex-del" data-action="delete-exercise">×</button></td>`;
tb.appendChild(tr);dsNumericFields(tr);if(isDynamic)markDirty();
}

function buildFitnessSection(p){
const d=p.data||{};
return `<div class="g2"><div><div class="rl">Training Focus</div><div class="rln"><input class="ed" data-k="fit-focus" placeholder="Push / Pull / Legs / Full Body…" value="${E(d['fit-focus'])}"></div></div><div><div class="rl">Pre-Workout Stack</div><div class="rln"><input class="ed" data-k="fit-pre" placeholder="HWMF / Intake / Hydraulic 2…" value="${E(d['fit-pre'])}"></div></div></div> <div><div class="rl">Exercise Log</div><div class="tbl-wrap"><table class="dt"><thead><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Weight</th><th>Notes</th><th></th></tr></thead><tbody id="ex-tbody"></tbody></table></div><button class="addbtn" data-action="add-exercise">+ ADD EXERCISE</button></div> <div class="rating-row"><div class="rbox"><span class="rbox-lbl">Duration (min)</span><input data-k="fit-dur" placeholder="45" value="${E(d['fit-dur'])}"></div><div class="rbox"><span class="rbox-lbl">Intensity (1–10)</span><input data-k="fit-int" placeholder="8" value="${E(d['fit-int'])}"></div><div class="rbox"><span class="rbox-lbl">Session Rating</span><input data-k="fit-rate" placeholder="_/10" value="${E(d['fit-rate'])}"></div></div> <div><div class="rl">Session notes</div><div class="rln"><textarea class="ed" data-k="fit-notes" placeholder="What felt strong, what lagged, any PR…" rows="2">${E(d['fit-notes'])}</textarea></div></div>`;
}

function buildPRSection(p){
const d=p.data||{};
const cards=LIFTS.map(lift=>{const key='pr-'+lift.toLowerCase().replace(/[\s/]+/g,'-');const val=d[key]||'';const stamp=d[key+'-stamp']||'';return `<div class="pr-card"><div class="pr-lift">${lift}<button class="pr-hist-btn" data-action="open-pr-history" data-lift="${lift}" data-pr-key="${key}">HISTORY</button></div><div class="pr-inp-row"><input class="pr-inp" data-k="${key}" placeholder="0" value="${E(val)}" data-input-action="pr-stamp" data-pr-key="${key}"><span class="pr-unit">lbs</span></div><div class="pr-stamp" id="${key}-stamp">${stamp?'Set: '+E(stamp):''}</div></div>`;}).join('');
const bmFields=[['wt','Weight (lbs)'],['bf','Body Fat %'],['chest','Chest (in)'],['waist','Waist (in)'],['arms','Arms (in)'],['legs','Legs (in)']];
const bmCells=bmFields.map(([k,l])=>`<div class="bm-cell"><span class="bm-lbl">${l}</span><input class="bm-inp" data-k="bm-${k}" placeholder="—" value="${E(d['bm-'+k])}" data-input-action="mark-dirty"></div>`).join('');
return `<div class="rl">Auto-timestamps when you update a lift PR</div><div class="pr-grid">${cards}</div><div class="dv"><span class="dvt">Weekly Body Metrics</span></div><div class="bm-grid">${bmCells}</div><div><div class="rl">Progress notes</div><div class="rln"><textarea class="ed" data-k="bm-notes" placeholder="Changes in how clothes fit, energy trends…" rows="2">${E(d['bm-notes'])}</textarea></div></div>`;
}

function prStamp(key,val){
if(!val||!val.trim())return;const p=pages[cur];if(!p)return;
const now=new Date().toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'}).toUpperCase();
p.data=p.data||{};p.data[key+'-stamp']=now;
const el=document.getElementById(key+'-stamp');if(el)el.textContent='Set: '+now;
}

function openPRHistory(liftName,key){
const entries=[];
pages.forEach((p,i)=>{const val=p.data?.[key];const stamp=p.data?.[key+'-stamp'];if(val&&parseFloat(val)>0)entries.push({val:parseFloat(val),stamp:stamp||dkShort(p.dk),page:tlbl(p),idx:i});});
document.getElementById('prh-title').textContent=liftName+' History';
document.getElementById('prh-sub').textContent=`${entries.length} PR${entries.length!==1?'s':''} across all pages`;
const list=document.getElementById('prh-list');
if(!entries.length){list.innerHTML='<div class="de">No entries yet for this lift.</div>';openM('mPRH');return;}
const chrono=[...entries].sort((a,b)=>a.idx-b.idx);
list.innerHTML=chrono.map((e,i)=>{const prev=i>0?chrono[i-1].val:null;const delta=prev!==null?e.val-prev:null;const best=e.val===Math.max(...entries.map(x=>x.val));const dh=delta===null?'':(delta>0?`<span class="prh-delta up">+${delta}lbs</span>`:(delta<0?`<span class="prh-delta dn">${delta}lbs</span>`:''));return `<div class="prh-row"><span class="prh-date">${E(e.stamp)}</span><span class="prh-page">${E(e.page)}${best?' 🏆':''}</span><span class="prh-val">${e.val}lbs</span>${dh}</div>`;}).join('');
openM('mPRH');
}


function buildLogSection(p){
const d=p.data||{};
return `<div class="g2"><div><div class="rl">Top 3 Priorities Today</div>${[1,2,3].map(n=>`<div class="rln"><span class="rn">${n}</span><textarea class="ed" data-k="l-p${n}" rows="1" placeholder="${n===1?'Most important task today…':''}">${E(d['l-p'+n])}</textarea></div>`).join('')}</div><div><div class="rl">Day Ratings (1–10)</div><div class="rln"><input class="ed" data-k="l-ov" placeholder="Overall: _/10" value="${E(d['l-ov'])}"></div><div class="rln"><input class="ed" data-k="l-en" placeholder="Energy: _/10" value="${E(d['l-en'])}"></div><div class="rln"><input class="ed" data-k="l-fo" placeholder="Focus: _/10" value="${E(d['l-fo'])}"></div></div></div> <div class="dv"><span class="dvt">End of Day Review</span></div> <div><div class="rl">One Win Today</div><div class="rln"><textarea class="ed" data-k="l-win" placeholder="What did you crush today?" rows="2">${E(d['l-win'])}</textarea></div></div> <div><div class="rl">One Lesson</div><div class="rln"><textarea class="ed" data-k="l-les" placeholder="What would you do differently?" rows="2">${E(d['l-les'])}</textarea></div></div> <div><div class="rl">Gratitude (3 things)</div>${[1,2,3].map(n=>`<div class="rln"><span class="rn">${n}</span><textarea class="ed" data-k="l-g${n}" rows="1">${E(d['l-g'+n])}</textarea></div>`).join('')}</div>`;
}

function buildGoalsSection(p){
const d=p.data||{};
return `<div><div class="rl">This Month's Big 3</div><div class="rln"><span class="gtag">Financial</span><textarea class="ed" data-k="g-fin" placeholder="Revenue target, income milestone…" rows="1">${E(d['g-fin'])}</textarea></div><div class="rln"><span class="gtag">Physical</span><textarea class="ed" data-k="g-phys" placeholder="Lift PR, body comp, endurance…" rows="1">${E(d['g-phys'])}</textarea></div><div class="rln"><span class="gtag">Personal</span><textarea class="ed" data-k="g-pers" placeholder="Skill, habit, relationship, mindset…" rows="1">${E(d['g-pers'])}</textarea></div></div> <div><div class="rl">90-Day Vision</div><div class="rln"><textarea class="ed" data-k="g-vis" placeholder="Be specific. Numbers, dates, outcomes." rows="3">${E(d['g-vis'])}</textarea></div></div> <div><div class="rl">Long-Term Why</div><div class="rln"><textarea class="ed" data-k="g-why" placeholder="Why does all of this matter? Who are you doing it for?" rows="2">${E(d['g-why'])}</textarea></div></div> <div class="dv"><span class="dvt">Sunday Review</span></div> <div><div class="rl">Honest weekly assessment</div><div class="rln"><textarea class="ed" data-k="g-sun" placeholder="What's working, what's not, what's the next move…" rows="3">${E(d['g-sun'])}</textarea></div></div>`;
}

function buildHabitsTable(p){
const d=p.data||{};
const rows=HABITS.map((h,hi)=>{let score=0;const cells=Array.from({length:7},(_,di)=>{const k=`habit-${hi}-${di}`;const on=d[k]==='1';if(on)score++;return `<td><span class="hd ${on?'on':''}" data-action="toggle-habit" data-habit-key="${k}" data-habit-row="${hi}"></span></td>`;}).join('');return `<tr><td>${h}</td>${cells}<td id="hs-${hi}">${score}/7</td></tr>`;}).join('');
return `<table class="ht"><thead><tr><th>Habit</th><th>M</th><th>T</th><th>W</th><th>T</th><th>F</th><th>S</th><th>S</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function toggleHabit(el,k,hi){
const on=el.classList.toggle('on');pages[cur].data[k]=on?'1':'0';
let c=0;for(let d=0;d<7;d++)if(pages[cur].data[`habit-${hi}-${d}`]==='1')c++;
document.getElementById('hs-'+hi).textContent=c+'/7';markDirty();
}

function buildScorecard(p){
const d=p.data||{};
return `<div class="scg">${MONTHS.map((m,i)=>`<div class="sci"><span class="scm">${m}</span><input class="scinp" data-k="score-${i}" placeholder="—" maxlength="5" value="${E(d['score-'+i])}" data-input-action="mark-dirty"></div>`).join('')}</div>`;
}

function buildIntelligenceBrief(p){
  const floors = getFloors();
  const d = p.data || {};
  const sorted = [...pages].sort((a,b) => a.dk > b.dk ? 1 : -1);
  const idx = sorted.findIndex(x => x.id === p.id);

  // Streak calculation — "don't miss twice" (review-logic.js, Jo 2026-10-02):
  // one missed day warns, two in a row end it; the day in view is never a
  // miss while it is still in progress.
  let streak = 0, streakWarned = false, streakBroken = false;
  if(window.NBDReview){
    const s = window.NBDReview.floorStreak(pages, floors, p.dk);
    streak = s.count; streakWarned = s.warned; streakBroken = s.broken;
  } else {
    for(let i = idx; i >= 0; i--){
      const pd = sorted[i].data || {};
      const met = floors.filter(f => pd['floormet-'+f.id] === '1').length;
      if(met === floors.length && floors.length > 0) streak++;
      else break;
    }
  }

  // Training streak (its name since 2026-11-09, Q13): the Dashboard Workout Streak's one rule (streaks-logic.js), as of this page's day:
  // weeks in a row that hit the coach's weekly goal.
  // It used to count pages in a row with named exercise rows, a third rule that disagreed with the Dashboard and the Stats tile.
  const ws = dsWorkoutStreak(p.dk);
  const workoutStreak = ws ? ws.count : 0;

  // Habit compliance this week (last 7 entries)
  const recent = sorted.slice(Math.max(0, idx - 6), idx + 1);
  const HABITS_LOCAL = typeof HABITS !== 'undefined' ? HABITS : [];
  let habitHits = 0, habitTotal = 0;
  recent.forEach(pg => {
    const pd = pg.data || {};
    HABITS_LOCAL.forEach((h, hi) => {
      for(let di = 0; di < 7; di++){
        if(pd[`habit-${hi}-${di}`] === '1') habitHits++;
        habitTotal++;
      }
    });
  });
  const habitPct = habitTotal > 0 ? Math.round(habitHits / habitTotal * 100) : 0;

  // Personal bests detection
  let pbs = [];
  if(idx >= 1){
    const prLifts = ['bench','squat','deadlift','ohp','row','pullups'];
    prLifts.forEach(lift => {
      const current = parseFloat(d['pr-'+lift]) || 0;
      if(current <= 0) return;
      let prevBest = 0;
      for(let i = 0; i < idx; i++){
        const pv = parseFloat(sorted[i].data?.['pr-'+lift] || 0) || 0;
        if(pv > prevBest) prevBest = pv;
      }
      if(current > prevBest && prevBest > 0){
        pbs.push(`New ${lift.toUpperCase()} PR: ${current} (was ${prevBest})`);
      }
    });
  }

  // Coaching insight based on patterns
  let coaching = '';
  // Floors count Mon-Sat (review-logic.js): on a Monday the missed workday is Saturday.
  if(streakWarned && new Date(p.dk + 'T12:00:00').getDay() === 1) coaching = "Missed Saturday. Don't miss twice — today keeps the floor streak alive.";
  else if(streakWarned) coaching = "Missed yesterday. Don't miss twice — today keeps the floor streak alive.";
  else if(streak >= 7) coaching = "You're on a 7+ day floor streak. This is elite consistency — protect it.";
  else if(streak >= 3) coaching = "3+ day floor streak rolling. Momentum is building. Don't break the chain.";
  else if(streakBroken || (streak === 0 && idx > 0)) coaching = "Two misses in a row ended the floor streak. Today is day one. One floor at a time.";
  else coaching = "New page. Set your intention, hit your floors, earn the day.";

  let html = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:12px;">';

  const streakColor = streak >= 7 ? 'var(--grn)' : streak >= 3 ? 'var(--gold)' : streak >= 1 ? 'var(--ac)' : 'var(--muted)';
  html += `<div style="background:rgba(0,0,0,.03);border:1px solid var(--rule);border-radius:6px;padding:12px;text-align:center;">
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:36px;color:${streakColor};line-height:1;">${streak}</div>
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;letter-spacing:.15em;color:var(--muted);margin-top:2px;">FLOOR STREAK</div>
  </div>`;

  html += `<div style="background:rgba(0,0,0,.03);border:1px solid var(--rule);border-radius:6px;padding:12px;text-align:center;">
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:36px;color:${workoutStreak >= 3 ? 'var(--grn)' : 'var(--muted)'};line-height:1;">${workoutStreak}</div>
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;letter-spacing:.15em;color:var(--muted);margin-top:2px;">TRAINING STREAK</div>
    ${ws ? `<div class="ib-ws-sub" style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.35;">${workoutStreak === 1 ? 'week' : 'weeks'} in a row with ${ws.goal}+ coach workout${ws.goal === 1 ? '' : 's'} · ${ws.thisWeek}/${ws.goal} this week</div>` : ''}
  </div>`;

  html += `<div style="background:rgba(0,0,0,.03);border:1px solid var(--rule);border-radius:6px;padding:12px;text-align:center;">
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:36px;color:${habitPct >= 70 ? 'var(--grn)' : habitPct >= 40 ? 'var(--gold)' : 'var(--muted)'};line-height:1;">${habitPct}%</div>
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;letter-spacing:.15em;color:var(--muted);margin-top:2px;">HABIT RATE (7D)</div>
  </div>`;

  html += `<div style="background:rgba(0,0,0,.03);border:1px solid var(--rule);border-radius:6px;padding:12px;text-align:center;">
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:36px;color:var(--ink);line-height:1;">${pages.length}</div>
    <div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;letter-spacing:.15em;color:var(--muted);margin-top:2px;">DAYS LOGGED</div>
  </div>`;

  html += '</div>';

  if(pbs.length){
    html += '<div style="margin-bottom:10px;">';
    pbs.forEach(pb => {
      html += `<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.2);border-radius:4px;margin-bottom:4px;font-family:'Barlow Condensed',sans-serif;font-size:12px;color:var(--gold);letter-spacing:.05em;">🏆 ${pb}</div>`;
    });
    html += '</div>';
  }

  html += `<div style="padding:10px 14px;background:rgba(0,0,0,.03);border-left:3px solid var(--ac);border-radius:0 4px 4px 0;font-size:12px;color:var(--ink);line-height:1.6;font-style:italic;">${coaching}</div>`;

  return html;
}

// The "CRM Pipeline Snapshot" card that sat here is gone (audit 2026-11-29, quick win 8). It read localStorage nbd_pipeline_cache, and nothing
// anywhere in the repo writes that key (checked: docs/, docs/pro/js, functions/), so on every day page it could only say "Connect your CRM".
// The day page's link to the business is the Today's business tile (business-tile-ui.js).
function renderPage(){
rememberScroll();killCharts();exCount=0;
const main=document.getElementById('main');main.innerHTML='';
const p=pages[cur];
main.dataset.dsPage=String(p&&p.id);

const wrap=document.createElement('div');
wrap.style.cssText='width:100%;max-width:760px;display:flex;flex-direction:column;gap:18px;';
wrap.innerHTML=`<div class="today-bar" id="today-bar"></div> ${buildCover(p,cur%QUOTES.length)} <div id="week-glance-wrap" style="background:#0a1018;width:100%;max-width:760px;border-radius:8px;padding:12px 18px;border:1px solid #1e2d40;"><div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#8fa1b8;margin-bottom:8px;text-align:center;">THIS WEEK AT A GLANCE</div>${buildWeekGlance()}</div> <div id="day-score-wrap">${buildDayScore(p)}</div> <div class="pc" data-sec="intel"><div class="ph" data-action="toggle-section"><span class="badge" style="background:linear-gradient(135deg,#1A3057,#5a2a7e);">INTEL</span><div class="pt">Intelligence Brief</div><span class="collapse-ico">▾</span></div><div class="pb" id="intel-pb"></div></div> <div class="pc" data-sec="mindset"><div class="ph" data-action="toggle-section"><span class="badge b-mindset">01 · MINDSET</span><div class="pt">Morning Mindset & Non-Negotiables</div><span class="collapse-ico">▾</span></div><div class="pb" id="mindset-pb"></div></div> <div class="pc" data-sec="regiment"><div class="ph" data-action="toggle-section"><span class="badge b-daily">02 · REGIMENT</span><div class="pt">Optimal Daily Regiment</div><span class="collapse-ico">▾</span></div><div class="pb" id="regiment-pb"></div></div> <div class="pc" data-sec="diet"><div class="ph" data-action="toggle-section"><span class="badge b-diet">03 · DIET</span><div class="pt">Diet Protocol & Macro Tracker</div><span class="collapse-ico">▾</span></div><div class="pb" id="diet-pb"></div></div> <div class="pc" data-sec="fitness"><div class="ph" data-action="toggle-section"><span class="badge b-fitness">04 · FITNESS</span><div class="pt">Fitness Log</div><span class="collapse-ico">▾</span></div><div class="pb" id="fit-pb"></div></div> <div class="pc" data-sec="pr"><div class="ph" data-action="toggle-section"><span class="badge b-pr">05 · PR TRACKER</span><div class="pt">Personal Records & Body Metrics</div><span class="collapse-ico">▾</span></div><div class="pb" id="pr-pb"></div></div> <div class="pc" data-sec="log"><div class="ph" data-action="toggle-section"><span class="badge b-log">06 · LOG</span><div class="pt">Daily Log & Reflection</div><span class="collapse-ico">▾</span></div><div class="pb" id="log-pb"></div></div> <div class="pc" data-sec="goals"><div class="ph" data-action="toggle-section"><span class="badge b-goals">07 · GOALS</span><div class="pt">Goals & Vision</div><span class="collapse-ico">▾</span></div><div class="pb" id="goals-pb"></div></div> <div class="pc" data-sec="habits"><div class="ph" data-action="toggle-section"><span class="badge b-habits">08 · HABITS</span><div class="pt">Weekly Habit Tracker & Monthly Scorecard</div><span class="collapse-ico">▾</span></div><div class="pb"><div class="rl">Check each habit for each day of the week</div><div style="overflow-x:auto;" id="habits-table-wrap"></div><div class="dv"><span class="dvt">Monthly Scorecard</span></div><div class="rl">Rate each month 1–10 or log a key result</div><div id="scorecard-wrap"></div></div></div> <div class="footer">NO BIG DEAL WITH JOE DEAL · DAILY SUCCESS PROGRAM · ${p.dk}</div>`;

main.appendChild(wrap);

document.getElementById('intel-pb').innerHTML=buildIntelligenceBrief(p);
document.getElementById('mindset-pb').innerHTML=buildMindsetSection(p);
document.getElementById('regiment-pb').innerHTML=buildRegimentSection(p);
document.getElementById('diet-pb').innerHTML=buildDietSection(p);
document.getElementById('fit-pb').innerHTML=buildFitnessSection(p);
document.getElementById('pr-pb').innerHTML=buildPRSection(p);
document.getElementById('log-pb').innerHTML=buildLogSection(p);
document.getElementById('goals-pb').innerHTML=buildGoalsSection(p);
document.getElementById('habits-table-wrap').innerHTML=buildHabitsTable(p);
document.getElementById('scorecard-wrap').innerHTML=buildScorecard(p);

const exs=p.exercises&&p.exercises.length?p.exercises:Array(4).fill({});
exs.forEach(ex=>addExercise(ex,false));

const d=p.data||{};
// The Exercise Log renders from p.exercises; p.data also carries an ex-N-* copy
// that can be older (the Workout Coach writes the list). Don't let the copy
// overwrite a list that has content.
const _exList=(p.exercises||[]).some(r=>r&&Object.values(r).some(v=>String(v||'').trim()));document.querySelectorAll('[data-k]').forEach(el=>{if(d[el.dataset.k]!==undefined&&!el.dataset.k.startsWith('diet-m')&&!(_exList&&el.dataset.k.startsWith('ex-')))el.value=d[el.dataset.k];});
// Focus layout (data-ui="focus", opt-in): groups this same page into a morning, a logging and an evening block (focus-ui.js). It moves
// nodes, never copies a field, so every key still saves from one place; in any other layout it returns without touching the page.
if(window.NBDFocusUI){try{NBDFocusUI.arrange(wrap,p);}catch(e){}}

document.querySelectorAll('textarea.ed').forEach(ta=>{ta.style.height='auto';ta.style.height=ta.scrollHeight+'px';ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=ta.scrollHeight+'px';markDirty();});});
document.querySelectorAll('input.ed,.bm-inp,.rbox input,.pr-inp,.scinp').forEach(e=>e.addEventListener('input',markDirty));
dsNumericFields(main);

document.querySelectorAll('.pc[data-sec]').forEach(card=>{let st={};try{st=JSON.parse(localStorage.getItem('nbd_collapsed')||'{}');}catch(e){}const phone=!!(window.matchMedia&&window.matchMedia('(max-width:768px)').matches);if(window.NBDDayLayout?NBDDayLayout.sectionCollapsed(st,card.dataset.sec,phone):st[card.dataset.sec])card.classList.add('collapsed');});

calcMacros();
updateTodayBar();
restoreScroll();
}

function toggleSection(ph){
const card=ph.closest('.pc');if(!card)return;card.classList.toggle('collapsed');
let st={};try{st=JSON.parse(localStorage.getItem('nbd_collapsed')||'{}')||{};}catch(e){}
st[card.dataset.sec]=card.classList.contains('collapsed');
try{localStorage.setItem('nbd_collapsed',JSON.stringify(st));}catch(e){}
}
// Open the section a field lives in (search hits, Today-bar taps). Same saved state as tapping its header; the notes boxes are
// sized again, because a box measured while its section was closed has no height.
function openSection(card){
// Focus layout: a section Focus keeps under "Show the full page" is shown first, so a Quick Jump, a ?go= shortcut or Next Up never lands on a hidden field.
if(card&&window.NBDFocusUI)NBDFocusUI.reveal(card);
if(!card||!card.classList.contains('collapsed'))return;card.classList.remove('collapsed');
let st={};try{st=JSON.parse(localStorage.getItem('nbd_collapsed')||'{}')||{};}catch(e){}
st[card.dataset.sec]=false;
try{localStorage.setItem('nbd_collapsed',JSON.stringify(st));}catch(e){}
card.querySelectorAll('textarea.ed').forEach(ta=>{ta.style.height='auto';ta.style.height=ta.scrollHeight+'px';});
}
// A jump of more than a screen and a half is instant (a long smooth crawl past five screens of cards is slower than the jump is worth); a short one follows the reduced-motion setting.
function scrollToEl(el){_userMoved=true;if(el){const far=Math.abs(el.getBoundingClientRect().top)>window.innerHeight*1.5;el.scrollIntoView({behavior:far?'auto':(window.NBDA11yLogic?NBDA11yLogic.scrollBehavior():'auto'),block:'center'});}}
// A search hit lands on the match (audit Q10): open its section, bring it on screen, flash it.
function jumpToField(key){
if(!key)return;const el=document.querySelector('[data-k="'+String(key).replace(/["\\]/g,'\\$&')+'"]');if(!el)return;
openSection(el.closest('.pc'));if(window.NBDFocusUI)NBDFocusUI.reveal(el);scrollToEl(el);
el.classList.remove('srch-flash');void el.offsetWidth;el.classList.add('srch-flash');setTimeout(()=>el.classList.remove('srch-flash'),2200);
}
// The Today bar and the Rings / Cockpit numbers are buttons (audit Q9): each goes to the thing it shows.
function tbGo(go){
if(go==='floors'){scrollToEl(document.getElementById('day-score-wrap'));return;}
if(go==='workout'){if(window.NBDCoachUI&&typeof window.NBDCoachUI.open==='function')window.NBDCoachUI.open();return;}
if(go==='cal'||go==='protein'){
const dietBody=document.getElementById('diet-pb'),card=dietBody&&dietBody.closest('.pc');openSection(card);
const q=document.getElementById('fsQuery');
if(q){scrollToEl(q);q.focus({preventScroll:true});}else scrollToEl(card);
}
}


function killCharts(){charts.forEach(c=>{try{c.destroy();}catch{}});charts=[];}

// The Dashboard is drawn once at startup (audit 2026-11-29, quick win 7). Card modules wrap renderDash, and some of them then called the whole
// render again only to mount their own card: five extra full redraws on every launch. Three now mount just their card; the two left (weight,
// measurements) still call renderDash. So, only while the page is still loading: a repeat call that comes through a wrapper added since the
// last draw, with nothing saved or refreshed in between, keeps the Dashboard that is on screen. The wrappers still run after this returns and
// each mounts its card only if it is missing, so the page ends up exactly as a full redraw would leave it. Anything that changes what the
// Dashboard shows (savePages, dsSettingsChanged, a cloud refresh, a view switch, a new day) clears _dashFresh, so a real redraw is never skipped.
let _dashFresh=false,_dashTop=null,_dashBoot=true;
window.addEventListener('DOMContentLoaded',()=>{_dashBoot=false;});
function renderDash(){
if(_dashBoot&&_dashFresh&&window.renderDash!==_dashTop){const m=document.getElementById('main');if(m&&m.dataset.dsPage===''&&m.querySelector('.dw')){_dashTop=window.renderDash;return;}}
// A text field on the Dashboard that had focus (the Measurements box) gets it back after the redraw, caret and all (NBDDash.keepFocus).
const draw=()=>{rememberScroll();killCharts();const main=document.getElementById('main');main.innerHTML='';main.dataset.dsPage='';
// Every card, core and module, comes from one ordered list (dash-registry.js lists the orders; the core cards register just below), each
// in its own try / catch, so one card that throws cannot blank the others. If dash-registry.js did not load (a new file the service
// worker has no copy of yet, on a weak signal), the core cards still draw in their order, each in its own try / catch.
if(window.NBDDash)window.NBDDash.render(main);else dashFallback(main);
restoreScroll();};
if(window.NBDDash&&typeof window.NBDDash.keepFocus==='function')window.NBDDash.keepFocus(draw);else draw();
_dashFresh=true;_dashTop=window.renderDash;
}

// The core Dashboard cards. The door / close / revenue tiles are gone (Joe, 2026-11-14: the CRM tracks those; nothing here could enter them).
// Stored pages keep their kpi / s-revenue fields and the CSV export still carries them.
function dashFloorsCard(){
const floors=getFloors(),todayPage=pages.find(p=>isToday(p.dk));
const todayD=todayPage?todayPage.data||{}:{};
const floorRows=floors.map(f=>{
const met=todayD['floormet-'+f.id]==='1';
return `<div style="display:flex;align-items:center;gap:9px;padding:6px 0;border-bottom:1px solid var(--rule);"> <div style="width:10px;height:10px;border-radius:50%;flex-shrink:0;background:${met?'var(--grn)':'transparent'};border:1.5px solid ${met?'var(--grn)':'var(--muted)'};"></div> <span style="flex:1;font-family:'Barlow Condensed',sans-serif;font-size:12px;color:${met?'var(--grn)':'var(--muted)'};">${E(f.label)}</span> <span style="font-family:'Barlow Condensed',sans-serif;font-size:12px;color:var(--muted);">≥${E(f.targetValue)} ${E(f.unit)}</span> </div>`;
}).join('');
const metToday=todayPage?floors.filter(f=>todayD['floormet-'+f.id]==='1').length:0;
return `<div class="dc"><div class="dct">Daily Floors <small>TODAY'S STATUS</small></div> ${todayPage?`<div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;color:${metToday===floors.length?'var(--grn)':'var(--ac-text,var(--gold))'};margin-bottom:8px;letter-spacing:.1em;">${metToday}/${floors.length} FLOORS MET</div>`:`<div class="de">No entry for today yet</div>`} ${floorRows} </div>`;
}
// The two streaks, each defined once in streaks-logic.js and stated on the card (audit 2026-11-29, big upgrade 6). Workout Streak: weeks
// that hit the coach's weekly goal, from the finished coach workouts (the Stats tile's Week streak, same count). It used to count pages
// whose habit grid had row 1's Monday cell ticked. Win Streak: days at 67% of the floors, Mon-Sat (a Sunday short of it is skipped); today never breaks it before midnight.
// The Workout Streak as of day dk, from the finished coach workouts and the coach's weekly goal (null when streaks-logic.js is missing).
// The Dashboard card and the day page's brief both read it, so the two always agree.
function dsWorkoutStreak(dk){
if(!window.NBDStreaks)return null;
let sess=[],goal;
try{sess=JSON.parse(localStorage.getItem('nbd_ds_workouts')||'[]');}catch(e){}
try{goal=(JSON.parse(localStorage.getItem('nbd_ds_coach')||'{}')||{}).workoutsPerWeek;}catch(e){}
return window.NBDStreaks.workoutStreak(Array.isArray(sess)?sess:[],dk,goal);
}
function dashStreaksCard(){
const S=window.NBDStreaks,tk=todayKey();
const w=dsWorkoutStreak(tk),win=S.winStreak(pages,getFloors().map(f=>f.id),tk);
const tile=(icon,n,lbl,sub,id)=>`<div class="sk ${n>=3?'gold':''}" aria-describedby="${id}"><div class="sk-icon" aria-hidden="true">${icon}</div><div class="sk-val">${n}</div><div class="sk-lbl">${lbl}</div><div class="sk-sub">${E(sub)}</div></div>`;
return `<div class="dc"><div class="dct">Streaks & Records</div><div class="sk-row">${tile('💪',w.count,'Workout Streak',(w.count===1?'week':'weeks')+' · best '+w.best+' · '+w.thisWeek+'/'+w.goal+' this week','skRuleW')}${tile('⭐',win.count,'Win Streak',(win.count===1?'day':'days')+' · best '+win.best+(win.todayWin?' · today counts':''),'skRuleWin')}</div><ul class="sk-rules"><li id="skRuleW"><b>Workout Streak:</b> ${E(w.rule)}</li><li id="skRuleWin"><b>Win Streak:</b> ${E(win.rule)}</li></ul></div>`;
}
function dashNorthStarCard(){
const cfg=getUserConfig();
if(!cfg||!cfg.northStar)return '';
const ns=cfg.northStar;
return `<div class="dc"><div class="dct">⭐ North Star <small>YOUR PRIMARY GOAL</small></div> <div style="margin-bottom:10px;padding:10px 0;border-bottom:1px solid var(--rule);"> <div style="font-family:'Barlow Condensed',sans-serif;font-size:16px;color:var(--ac-text,var(--ac));letter-spacing:.05em;">${E(ns.category)}</div> <div style="font-size:13px;color:var(--ink);margin-top:3px;">${ns.target?E(ns.target):'No specific target set — click ⚙️ to update'}</div> ${ns.deadline?`<div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;color:var(--muted);margin-top:4px;letter-spacing:.1em;">DEADLINE: ${E(ns.deadline)}</div>`:''} </div> </div>`;
}
function dashProgramCard(){
const pc=pages.length;
return `<div class="dhero"><div><div class="dhero-t">Program Dashboard</div><div class="dhero-s">${pc} PAGE${pc!==1?'S':''} · ALL-TIME AGGREGATES</div></div><div style="display:flex;gap:6px;flex-wrap:wrap;"><button class="btn btn-ghost" data-action="export-csv">CSV</button><button class="btn btn-ghost" data-action="open-onboard">⚙️ CUSTOMIZE</button></div></div>`;
}
function dashHabitsCard(){
const pc=pages.length,habTot=HABITS.map(()=>0);
pages.forEach((p)=>{const d=p.data||{};HABITS.forEach((_,hi)=>{for(let di=0;di<7;di++)if(d[`habit-${hi}-${di}`]==='1')habTot[hi]++;});});
return `<div class="dc"><div class="dct">Habit Compliance <small>CUMULATIVE</small></div>${HABITS.map((h,i)=>{const tot=habTot[i],max=pc*7,pct=max?Math.round(tot/max*100):0;return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--rule)"><span style="flex:1;font-size:12px;color:var(--ink)">${h}</span><div style="width:80px;height:5px;background:var(--rule);border-radius:3px;overflow:hidden;flex-shrink:0"><div style="height:100%;width:${pct}%;background:var(--grn);border-radius:3px"></div></div><span style="font-family:'Barlow Condensed',sans-serif;font-size:12px;color:var(--muted);min-width:24px;text-align:right">${tot}</span></div>`;}).join('')}</div>`;
}
function dashPagesCard(){
return `<div class="dc"><div class="dct">All Pages <small>FILED BY MONTH · NEWEST FIRST</small><button class="btn btn-ghost dct-act" data-action="notebook-open">📓 Open notebook</button></div>${!pages.length?`<div class="de">No pages yet</div>`:NBDNotebook.groupByMonth(pages,todayKey()).map(sec=>`<div class="prd-month">${E(sec.label)} <small>${sec.count}</small></div>`+sec.entries.map(en=>{const i=en.idx,p=pages[i];const td=isToday(p.dk)?'<span class="today-dot" style="margin-left:4px"></span>':'';return `<div class="prd" data-action="switch-to" data-page-idx="${i}"><div class="prd-l"><span class="prd-d">${E(tlbl(p))}${td} · ${dkFull(p.dk).split(',')[0]}</span></div><span style="color:var(--muted);flex-shrink:0">→</span></div>`;}).join('')).join('')}</div>`;
}
// One line per card; dash-registry.js lists every order number, the module cards' too. The program header keeps the one .dw block per
// draw that the startup draw-once check (renderDash, above) and its test look for.
function dashCoreCards(){return [
['floors',30,dashFloorsCard,{className:'dk-card',label:'Daily Floors'}],
['streaks',32,dashStreaksCard,{className:'dk-card',label:'Streaks'}],
['northstar',60,dashNorthStarCard,{className:'dk-card',label:'North Star'}],
['program',80,dashProgramCard,{className:'dw',label:'Program header'}],
['habits',82,dashHabitsCard,{className:'dk-card',label:'Habit Compliance'}],
['pages',86,dashPagesCard,{className:'dk-card',label:'All Pages'}],
];}
// No registry (dash-registry.js failed to load): the core cards in order, each in its own boundary. Module cards that insert themselves
// still do; the ones that register need the registry and are simply absent until it loads.
function dashFallback(main){
dashCoreCards().forEach(([id,,mount,opt])=>{
try{const out=mount();if(!out)return;const box=document.createElement('div');box.className=opt.className;box.dataset.dashCard=id;box.innerHTML=out;main.appendChild(box);}
catch(e){try{if(window.NBDErrLog)window.NBDErrLog.note(opt.label+' card',e);}catch(_){}}
});
}
if(window.NBDDash){
dashCoreCards().forEach(([id,order,mount,opt])=>NBDDash.register(id,order,mount,opt));
// Every other card registers itself in its own module (join 2026-11-29): review 50, goals 55, trends 71, weight 72, measurements 74,
// money 90, export 92. None of them wraps renderDash any more while the registry is loaded.
}

function exportCSV(){
const rows=[['Date','Label','Territory','Weather','Hours','Doors','Contacts','Appts','Closes','No-Shows','Revenue','Overall','Energy','Focus','Win','Lesson']];
pages.forEach(p=>{const k=p.kpi||{},d=p.data||{};rows.push([p.dk,tlbl(p),d['s-territory']||'',d['s-weather']||'',d['s-hours']||'',k.doors||0,k.contacts||0,k.appts||0,k.closes||0,k.noshow||0,d['s-revenue']||0,d['l-ov']||'',d['l-en']||'',d['l-fo']||'',d['l-win']||'',d['l-les']||'']);});
const csv=rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
const a=document.createElement('a');a.href='data:text/csv;charset=utf-8,'+encodeURIComponent(csv);a.download='nbd-daily-success.csv';a.click();toast('CSV exported!');
}

function toggleSearch(){searchOpen=!searchOpen;document.getElementById('sbar').classList.toggle('open',searchOpen);document.getElementById('tabrow').classList.toggle('sp',searchOpen);document.getElementById('main').classList.toggle('sp',searchOpen);if(searchOpen)setTimeout(()=>document.getElementById('sinp').focus(),80);else{document.getElementById('sdrop').classList.remove('open');document.getElementById('sinp').value='';}}
// The food card keeps each meal's item list as a JSON string (diet-m{i}-items, food-log-logic.js). Its names are already in
// diet-m{i}-name, so the raw JSON is never searched or shown as a hit.
const SEARCH_SKIP=/^diet-m\d+-items$/;
function doSearch(q){const drop=document.getElementById('sdrop');if(!q.trim()){drop.classList.remove('open');return;}const ql=q.toLowerCase(),hits=[];pages.forEach((p,pi)=>{const ent=Object.entries(p.data||{}).filter(([k])=>!SEARCH_SKIP.test(k));const fields=ent.map(e=>e[1]).join(' ').toLowerCase();if(fields.includes(ql)){const hit=ent.find(e=>String(e[1]).toLowerCase().includes(ql))||['',''];const preview=String(hit[1]);const key=hit[0];hits.push({pi,label:tlbl(p),preview,key});}});if(!hits.length){drop.innerHTML=`<div class="sr0">No results for "${E(q)}"</div>`;drop.classList.add('open');return;}const re=new RegExp(q.replace(/[.*+?^${}()|[]\]/g,'\$&'),'gi');drop.innerHTML=hits.map(h=>`<div class="sri" data-action="search-jump" data-page-idx="${h.pi}" data-hit-key="${E(h.key)}"><div class="srd">${E(h.label)}</div><div class="srt">${E(h.preview).replace(re,m=>`<mark>${m}</mark>`)}</div></div>`).join('');drop.classList.add('open');}

function doPrint(){if(cur<0){toast('Open a page first');return;}saveNow();window.print();}
function openM(id){document.getElementById(id).classList.add('open');}
function closeM(id){document.getElementById(id).classList.remove('open');}
function closeWelcome(){document.getElementById('welcomeModal').style.display='none';localStorage.setItem('nbd-welcome-seen','1');}
// 📖 reopen: #welcomeModal is shown via inline display (welcome-gate.js sets
// display:flex on first visit; closeWelcome sets display:none) and has no
// .open CSS rule — openM's classList.add('open') alone never re-showed it
// (confirmed live 2026-06-10: class added, computed display stayed none).
// Set the inline display to match the close path.
function openWelcomeGuide(){const m=document.getElementById('welcomeModal');m.style.display='flex';openM('welcomeModal');}
// 2026-07-19 consolidation: delegates to the shared /pro/js/toast.js module
// (dashboard contract, loaded by index.html before this script). The old
// #toast singleton here was always-green, so calls map to 'success'.
function toast(msg){window.showToast(msg,'success');}
// A failure is red (audit Q4): the same toast, the 'error' type (longer on screen, announced as an alert).
function toastErr(msg){window.showToast(msg,'error');}

// ═══════════════════════════════════════════
// WIDGET BRIDGE — sync DS data → Home widget keys
// ═══════════════════════════════════════════
function syncToWidgetKeys(){
try{
const cfg=getUserConfig();
const today=todayKey();
const floors=getFloors();
const todayPage=pages.find(p=>p.dk===today);
const td=todayPage?todayPage.data||{}:{};

// Write nbd_ds_config (what widgets read)
const widgetCfg={
northStar:cfg?.northStar?.target||cfg?.northStar?.category||'',
northStarDeadline:cfg?.northStar?.deadline||'',
floors:floors.map(f=>({label:f.label,target:parseFloat(f.targetValue)||1,unit:f.unit||''})),
goldenGoose:cfg?.goose||''
};
localStorage.setItem('nbd_ds_config',JSON.stringify(widgetCfg));

// Write nbd_floor_progress_<date> (what Daily Floors widget reads)
const progress={};
floors.forEach((f,i)=>{
if(td['floormet-'+f.id]==='1') progress[i]=parseFloat(f.targetValue)||1;
else progress[i]=0;
});
localStorage.setItem('nbd_floor_progress_'+today,JSON.stringify(progress));

// Compute and write nbd_streak (what Streak widget reads)
const sorted=[...pages].sort((a,b)=>a.dk>b.dk?1:-1);
let streak=0;
if(window.NBDReview){streak=window.NBDReview.floorStreak(pages,floors,today).count;}
else{
for(let i=sorted.length-1;i>=0;i--){
const p=sorted[i],d=p.data||{};
const metCount=floors.filter(f=>d['floormet-'+f.id]==='1').length;
if(metCount===floors.length&&floors.length>0)streak++;
else break;
}
}
localStorage.setItem('nbd_streak',String(streak));

}catch(e){console.warn('Widget sync error:',e);}
}

// ═══════════════════════════════════════════
// AUTO-SAVE TIMER (every 30s when dirty)
// ═══════════════════════════════════════════
let _autoSaveInterval=null;
function startAutoSave(){
if(_autoSaveInterval)return;
_autoSaveInterval=setInterval(()=>{
if(dirty&&cur>=0&&collectPage(true)){syncToWidgetKeys();markSaved();showAutoSaveBadge();}
},30000);
}
function showAutoSaveBadge(){
const el=document.getElementById('autosave-badge');
if(!el)return;
el.textContent='Auto-saved';el.style.opacity='1';
setTimeout(()=>{el.style.opacity='0';},1800);
}

// ═══════════════════════════════════════════
// STREAK CELEBRATION — confetti burst when all floors hit
// ═══════════════════════════════════════════
let _celebratedToday=false;
function checkStreakCelebration(){
if(_celebratedToday)return;
const p=pages[cur];if(!p)return;
const floors=getFloors();
const d=p.data||{};
const metCount=floors.filter(f=>d['floormet-'+f.id]==='1').length;
if(metCount===floors.length&&floors.length>0){
_celebratedToday=true;
fireConfetti();
}
}
function fireConfetti(){
const canvas=document.createElement('canvas');
canvas.id='confetti-canvas';
canvas.style.cssText='position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:9999;pointer-events:none;';
document.body.appendChild(canvas);
const ctx=canvas.getContext('2d');
canvas.width=window.innerWidth;canvas.height=window.innerHeight;
const colors=['#BD5728','#f59e0b','#22c55e','#3b82f6','#a855f7','#ec4899'];
const particles=[];
for(let i=0;i<120;i++){
particles.push({
x:canvas.width/2+(Math.random()-.5)*200,y:canvas.height/2,
vx:(Math.random()-.5)*14,vy:-Math.random()*16-4,
size:Math.random()*6+3,color:colors[Math.floor(Math.random()*colors.length)],
rot:Math.random()*Math.PI*2,rv:(Math.random()-.5)*.3,
life:1,decay:Math.random()*.015+.008
});
}
let raf;
function draw(){
ctx.clearRect(0,0,canvas.width,canvas.height);
let alive=0;
particles.forEach(p=>{
if(p.life<=0)return;alive++;
p.x+=p.vx;p.y+=p.vy;p.vy+=.35;p.rot+=p.rv;p.life-=p.decay;
ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rot);
ctx.globalAlpha=Math.max(0,p.life);
ctx.fillStyle=p.color;
ctx.fillRect(-p.size/2,-p.size/2,p.size,p.size);
ctx.restore();
});
if(alive>0)raf=requestAnimationFrame(draw);
else{cancelAnimationFrame(raf);canvas.remove();}
}
draw();
toast('🏆 ALL FLOORS HIT — GOLDEN GOOSE EARNED!');
}

// ═══════════════════════════════════════════
// WEEK-AT-A-GLANCE MINI CALENDAR
// ═══════════════════════════════════════════
function buildWeekGlance(){
if(typeof NBDDayLayout==='undefined'||!NBDDayLayout.weekStrip)return '';
let sessions=[];try{sessions=JSON.parse(localStorage.getItem('nbd_ds_workouts')||'[]');}catch(e){}
const cells=NBDDayLayout.weekStrip(pages,getFloors(),sessions,todayKey());
let html='<div style="display:flex;gap:5px;align-items:center;justify-content:center;">';
cells.forEach(c=>{
let bg='transparent',border='#334455',color='#8fa1b8';
if(c.level==='full'){bg='var(--grn)';border='var(--grn)';color='#fff';}
else if(c.level==='half'){bg='var(--gold)';border='var(--gold)';color='#fff';}
else if(c.level==='some'){bg='rgba(249,115,22,.3)';border='var(--ac)';color='var(--ac)';}
const ring=c.isToday?'box-shadow:0 0 0 2px var(--ac);':'';
const pg=c.pageIdx>=0;
html+=`<div style="display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;" ${pg?`data-action="switch-to" data-page-idx="${c.pageIdx}"`:''}><div style="font-family:'Barlow Condensed',sans-serif;font-size:12px;color:${c.isToday?'var(--ac-on-dark,var(--ac-text))':'var(--on-dark,var(--muted))'};letter-spacing:.1em;font-weight:${c.isToday?'700':'400'}">${c.label}</div><div style="width:28px;height:28px;border-radius:50%;background:${bg};border:1.5px solid ${border};display:flex;align-items:center;justify-content:center;font-family:'Barlow Condensed',sans-serif;font-size:12px;color:${color};${ring}">${pg&&c.total>0?c.met:c.day}</div><span class="wg-dot${c.trained?' on':''}" role="img" aria-label="${c.trained?'Workout done':'No workout'}"></span></div>`;
});
html+='</div>';
return html;
}

// ═══════════════════════════════════════════
// DAILY COMPARISON PANEL (vs yesterday / vs best)
// ═══════════════════════════════════════════

// ═══════════════════════════════════════════
// HOOK INTO EXISTING SYSTEMS
// ═══════════════════════════════════════════
// Patch toggleFloor to add celebration + widget sync
const _origToggleFloor=toggleFloor;
function toggleFloorPatched(floorId){
_origToggleFloor(floorId);
checkStreakCelebration();
syncToWidgetKeys();
// Refresh week glance
const wg=document.getElementById('week-glance-wrap');
if(wg){wg.innerHTML='<div style="font-family:\'DM Mono\',monospace;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#8fa1b8;margin-bottom:8px;text-align:center;">THIS WEEK AT A GLANCE</div>'+buildWeekGlance();}
}
window.toggleFloor=toggleFloorPatched;
// Patch collectPage to sync widget keys after save
const _origCollectPage=collectPage;
function collectPagePatched(silent){
// Return the original's result: flushDirty() and the 30 s timer mark the page saved only when a collect happened (the chip said UNSAVED forever without it).
const r=_origCollectPage(silent);
syncToWidgetKeys();
return r;
}
window.collectPage=collectPagePatched;

// ═══════════════════════════════════════════
// ONBOARDING SYSTEM
// ═══════════════════════════════════════════
function checkOnboardBanner(){
if(!localStorage.getItem(NBD_CFG)){
document.getElementById('onboard-banner').classList.add('visible');
document.body.classList.add('has-banner');
}
}

function hideBanner(){
document.getElementById('onboard-banner').classList.remove('visible');
document.body.classList.remove('has-banner');
}

function openOnboard(){
obStep=1;
obFloors=[];
const cfg=getUserConfig();
if(cfg){
if(cfg.northStar){
const s=document.getElementById('ob-cat');if(s)s.value=cfg.northStar.category||'Other';
const t=document.getElementById('ob-target');if(t)t.value=cfg.northStar.target||'';
const d=document.getElementById('ob-deadline');if(d)d.value=cfg.northStar.deadline||'';
}
if(cfg.floors&&cfg.floors.length){
obFloors=cfg.floors.map(f=>({...f}));
}
if(cfg.bodyweight){const bw=document.getElementById('ob-bodyweight');if(bw)bw.value=cfg.bodyweight;}
if(cfg.goose){const g=document.getElementById('ob-goose');if(g)g.value=cfg.goose;}
const sg=document.getElementById('ob-showgoose');if(sg)sg.checked=cfg.showGoose!==false;
}
showOnboardStep(1);
openM('mOnboard');
}

function showOnboardStep(n){
obStep=n;
for(let i=1;i<=4;i++){
const el=document.getElementById('ob-step-'+i);
if(el)el.classList.toggle('active',i===n);
const dot=document.getElementById('ob-dot-'+i);
if(dot)dot.classList.toggle('active',i===n);
}
document.getElementById('ob-progress-lbl').textContent=`Step ${n} of 4`;
const prev=document.getElementById('ob-prev');
if(prev)prev.style.display=n===1?'none':'inline-flex';
const next=document.getElementById('ob-next');
if(next)next.textContent=n===4?'Save & Launch ✓':'Next →';
if(n===3){
if(obFloors.length===0){
const cat=document.getElementById('ob-cat')?.value||'Other';
const bw=parseFloat(document.getElementById('ob-bodyweight')?.value)||150;
const checked=Array.from(document.querySelectorAll('#ob-step-2 input[type=checkbox]:checked')).map(el=>el.value);
obFloors=buildMergedFloors(cat,checked,bw);
}
renderFloorEditor();
const hint=document.getElementById('floor-regen-hint');
if(!hint){
const wrap=document.getElementById('floor-editor');
if(wrap){
const btn=document.createElement('button');
btn.id='floor-regen-hint';
btn.className='addbtn';
btn.style.cssText='margin-top:6px;margin-bottom:2px;border-color:var(--ac);color:var(--ac-text,var(--ac));';
btn.textContent='↺ Regenerate suggestions from Step 1 & 2';
btn.onclick=()=>{
const cat=document.getElementById('ob-cat')?.value||'Other';
const bw=parseFloat(document.getElementById('ob-bodyweight')?.value)||150;
const checked=Array.from(document.querySelectorAll('#ob-step-2 input[type=checkbox]:checked')).map(el=>el.value);
obFloors=buildMergedFloors(cat,checked,bw);
renderFloorEditor();
};
wrap.parentNode.insertBefore(btn,wrap.nextSibling);
}
}
}
}

function onboardNext(){
if(obStep===4){saveOnboardConfig();return;}
if(obStep===2){
const cat=document.getElementById('ob-cat')?.value||'Other';
const bw=parseFloat(document.getElementById('ob-bodyweight')?.value)||150;
const checked=Array.from(document.querySelectorAll('#ob-step-2 input[type=checkbox]:checked')).map(el=>el.value);
obFloors=buildMergedFloors(cat,checked,bw);
}
showOnboardStep(obStep+1);
}

function onboardPrev(){
if(obStep>1)showOnboardStep(obStep-1);
}

function renderFloorEditor(){
const wrap=document.getElementById('floor-editor');
if(!wrap)return;
wrap.innerHTML='';
obFloors.forEach((f,i)=>{
const row=document.createElement('div');
row.className='floor-row';
row.innerHTML=`<input class="floor-inp" placeholder="Floor label" value="${(f.label||'').replace(/"/g,'&quot;')}" data-input-action="ob-floor-label" data-floor-idx="${i}"><input class="floor-inp num" placeholder="Tgt" type="number" value="${f.targetValue||1}" data-input-action="ob-floor-target" data-floor-idx="${i}"><input class="floor-inp num" placeholder="Unit" value="${(f.unit||'done').replace(/"/g,'&quot;')}" data-input-action="ob-floor-unit" data-floor-idx="${i}"><button data-action="remove-floor-row" data-floor-idx="${i}" style="background:transparent;border:none;cursor:pointer;color:#c04040;font-size:17px;line-height:1;padding:0;">×</button>`;
wrap.appendChild(row);
});
}

function removeFloorRow(i){
obFloors.splice(i,1);
renderFloorEditor();
}

function addFloorRow(){
if(obFloors.length>=7){toast('Max 7 floors');return;}
obFloors.push({id:'f'+Date.now(),label:'',targetValue:1,unit:'done'});
renderFloorEditor();
}

function saveOnboardConfig(){
const floors=obFloors.filter(f=>(f.label||'').trim());
if(!floors.length){toast('Add at least one floor');return;}
const config={
northStar:{
category:document.getElementById('ob-cat')?.value||'Other',
target:document.getElementById('ob-target')?.value||'',
deadline:document.getElementById('ob-deadline')?.value||''
},
bodyweight:parseFloat(document.getElementById('ob-bodyweight')?.value)||0,
floors:floors,
goose:document.getElementById('ob-goose')?.value||'',
showGoose:document.getElementById('ob-showgoose')?.checked!==false
};
localStorage.setItem(NBD_CFG,JSON.stringify(config));dsSettingsChanged(NBD_CFG);
closeM('mOnboard');
hideBanner();
toast('Your Daily OS is live ✓');
if(cur===-1)renderDash();else renderPage();
}

// Reset to Quick Start (audit 2026-11-29, quick win 1). It replaces the floors, the North Star and the reward, so it is no longer a one-tap
// button on the Dashboard: it lives at the bottom of Customize, asks first whenever there are settings to replace, and leaves an 8-second Undo.
// Undo puts the earlier settings back AND stamps them as the newest copy (dsSettingsChanged), so the cloud and the other devices take them
// back too; restoring the old stamp would let the already-pushed defaults win the next sync.
function quickStartDefaults(){
const cfg=getUserConfig();
if(!cfg){applyQuickStart();return;}
const n=(cfg.floors||[]).length;
document.getElementById('mResetMsg').textContent='This replaces your '+(n?n+' floor'+(n!==1?'s':''):'floors')+', your North Star and your reward with the starter set. You can undo it for 8 seconds.';
openM('mReset');
}
function applyQuickStart(){
let prev=null;try{prev=localStorage.getItem(NBD_CFG);}catch(e){}
const bw=getBodyweight();
const config={
northStar:{category:'Other',target:'',deadline:''},
bodyweight:bw,
floors:getDefaultFloors(),
goose:'30 min of guilt-free screen time',
showGoose:true
};
try{localStorage.setItem(NBD_CFG,JSON.stringify(config));dsSettingsChanged(NBD_CFG);}catch(e){toastErr('Could not save on this device. Free some space or leave private mode.');return;}
closeM('mReset');closeM('mOnboard');hideBanner();
if(cur===-1)renderDash();else renderPage();
if(prev&&window.NBDMenuUI&&window.NBDMenuUI.actionToast)window.NBDMenuUI.actionToast('Reset to the Quick Start defaults.',()=>undoQuickStart(prev));
else toast('Quick Start applied ✓');
}
function undoQuickStart(prev){
try{localStorage.setItem(NBD_CFG,prev);}catch(e){toastErr('Could not put your settings back on this device.');return false;}
dsSettingsChanged(NBD_CFG);
if(cur===-1)renderDash();else renderPage();
toast('Your floors, North Star and reward are back');return true;
}

document.addEventListener('keydown',e=>{
if((e.ctrlKey||e.metaKey)&&e.key==='s'){e.preventDefault();saveNow();}
// Ctrl/Cmd+F is the browser's again (flow batch 3, D4): search is Ctrl/Cmd+K and the header icon, and both open the jump sheet (quickjump-ui.js).
// Appearance (quick win 10): Escape closes the Theme Guide if it is open, else the picker; nothing under them is touched.
if(e.key==='Escape'){const hm=document.getElementById('nbd-howto-modal'),pm=document.getElementById('nbd-picker-modal');if(hm&&hm.classList.contains('open')){nbdHowtoClose();return;}if(pm&&pm.classList.contains('open')){nbdPickerClose();return;}}
// The reset question sits on top of Customize: Escape answers "no" to it and leaves Customize open.
if(e.key==='Escape'&&document.getElementById('mReset').classList.contains('open')){closeM('mReset');return;}
if(e.key==='Escape'){closeM('mDel');closeM('mRen');closeM('mPRH');closeM('mOnboard');closeM('mSettings');if(searchOpen)toggleSearch();}
});
window.addEventListener('beforeunload',()=>{if(dirty)collectPage(true);});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushDirty();else dsDayCheck();});
// Midnight rollover (audit 2026-11-14 #10): left open overnight, the page kept yesterday as TODAY and the next ticks landed there.
// Coming back after the date changed moves today's view to the new day: today's page if the phone has one, else the Dash and its
// "Open today" card. No page is made here: the cloud pull on return may bring the one another device already started.
// An older day Jo was reading is left where it is.
let _dsDay=todayKey();
function dsDayCheck(){const tk=todayKey();if(tk===_dsDay)return;_dashFresh=false;const was=_dsDay;
if(cur>=0&&pages[cur]&&pages[cur].dk===was){const ti=pages.findIndex(p=>p.dk===tk&&(Number(p.suf)||1)===1);switchTo(ti);}
else{renderTabs();if(cur===-1)renderDash();else updateTodayBar();}
_dsDay=tk;}
window.addEventListener('pageshow',dsDayCheck);window.addEventListener('focus',dsDayCheck);
window.addEventListener('pagehide',flushDirty);

// Open-to (flow batch 3, D1). 'dash' (the default, Jo's usual landing view) or 'today': open on today's page when one exists. Nothing is created at boot.
const DS_OPEN_TO='dash';
// "Open on" (2026-11-29): the same choice as a setting Joe can flip himself (the ⋯ menu, Settings). It is kept on this device under
// nbd_ds_open_to; with nothing chosen the line above decides, so the Dashboard stays the landing view until he picks Today.
const DS_OPEN_KEY='nbd_ds_open_to';
function dsOpenTo(){let v='';try{v=localStorage.getItem(DS_OPEN_KEY)||'';}catch(e){}return v==='today'||v==='dash'?v:DS_OPEN_TO;}
function dsSetOpenTo(v){
if(v!=='today'&&v!=='dash')return;
try{localStorage.setItem(DS_OPEN_KEY,v);}catch(e){toastErr('Could not save on this device. Free some space or leave private mode.');return;}
paintOpenTo();toast(v==='today'?"Opens on today's page from now on":'Opens on the Dashboard from now on');
}
function paintOpenTo(){const on=dsOpenTo();document.querySelectorAll('#mSettings [data-action="set-open-to"]').forEach(b=>{const sel=b.dataset.arg===on;b.classList.toggle('on',sel);b.setAttribute('aria-checked',sel?'true':'false');});}
function openSettings(){paintOpenTo();openM('mSettings');}
initTheme();loadPages();cur=-1;
if(dsOpenTo()==='today'){const ti=pages.findIndex(p=>p.dk===todayKey()&&(Number(p.suf)||1)===1);if(ti>=0)cur=ti;}
renderTabs();if(cur===-1)renderDash();else renderPage();markSaved();checkOnboardBanner();syncToWidgetKeys();startAutoSave();

// ── DAILY SUCCESS THEME SYSTEM ──────────────────
/* ═══════════════════════════════════════════════════════════════════
   NBD UNIFIED APPEARANCE ENGINE v1.0
   Shared by: pro/dashboard.html + pro/daily-success/index.html
   DO NOT EDIT independently in each file — keep in sync.
   ═══════════════════════════════════════════════════════════════════ */

/* ── THEME REGISTRY (10 brand-safe skins; each is a token row in index.html) ── */
const NBD_THEMES = [
  {id:'default', name:'NBD Default', cat:'dark', plan:'blueprint', accent:'#BD5728', bg:'#0A0C0F', s:'#13171d'},
  {id:'light', name:'NBD Light', cat:'light', plan:'blueprint', accent:'#BD5728', bg:'#eef1f5', s:'#12223D'},
  {id:'paper', name:'Warm Paper', cat:'light', plan:'blueprint', accent:'#8A4B14', bg:'#f2ede3', s:'#2b2216'},
  {id:'contrast', name:'High Contrast', cat:'contrast', plan:'blueprint', accent:'#B54500', bg:'#000000', s:'#000000'},
  {id:'midnight', name:'Midnight', cat:'dark', plan:'blueprint', accent:'#5B5FD6', bg:'#0a0a18', s:'#12122e'},
  {id:'forest', name:'Forest', cat:'dark', plan:'blueprint', accent:'#2A7F46', bg:'#040e06', s:'#081808'},
  {id:'ocean', name:'Ocean', cat:'dark', plan:'blueprint', accent:'#1F6FB5', bg:'#03101c', s:'#071a2c'},
  {id:'ember', name:'Ember', cat:'dark', plan:'blueprint', accent:'#C2410C', bg:'#0e0500', s:'#1a0a02'},
  {id:'graphite', name:'Graphite', cat:'dark', plan:'blueprint', accent:'#3F63D9', bg:'#08090b', s:'#0e1014'},
  {id:'terminal', name:'Terminal', cat:'dark', plan:'blueprint', accent:'#0B7A0B', bg:'#000000', s:'#030803'},
];

/* ── FONT PAIRINGS (8 fonts) ──────────────────────────────────────── */
const NBD_FONTS = [
  { id:'nbd-default',    name:'NBD Default',    plan:'blueprint', css:{fd:"'Barlow Condensed',sans-serif",   fu:"'Barlow Condensed',sans-serif", fb:"'Barlow',sans-serif",          fm:"'DM Mono',monospace"},          preview:{d:'NBD PRO', b:'Sharp. Direct. Built for the field.'} },
  { id:'operator',       name:'Operator',       plan:'foundation',css:{fd:"'Unbounded',sans-serif",     fu:"'Unbounded',sans-serif",        fb:"'Inter',sans-serif",            fm:"'JetBrains Mono',monospace"},    preview:{d:'NBD PRO', b:'Technical. Futuristic. Command-grade.'} },
  { id:'editorial',      name:'Editorial',      plan:'infused',   css:{fd:"'Playfair Display',serif",   fu:"'Barlow Condensed',sans-serif", fb:"'Barlow',sans-serif",          fm:"'IBM Plex Mono',monospace"},     preview:{d:'NBD Pro', b:'Refined. Authoritative. Premium feel.'} },
  { id:'terminal-font',  name:'Terminal',       plan:'blueprint', css:{fd:"'Share Tech Mono',monospace",fu:"'Share Tech Mono',monospace",   fb:"'Share Tech Mono',monospace",   fm:"'Share Tech Mono',monospace"},   preview:{d:'> NBD_PRO', b:'All mono. Pure signal. Zero noise.'} },
  { id:'typewriter-font',name:'Typewriter',     plan:'foundation',css:{fd:"'Courier Prime',monospace",  fu:"'Barlow Condensed',sans-serif", fb:"'Courier Prime',monospace",     fm:"'Courier Prime',monospace"},     preview:{d:'NBD PRO', b:'Worn-in. Tactile. Old iron feel.'} },
  { id:'syne',           name:'Syne / Exo',     plan:'team',      css:{fd:"'Syne',sans-serif",           fu:"'Exo 2',sans-serif",            fb:"'Exo 2',sans-serif",            fm:"'JetBrains Mono',monospace"},    preview:{d:'NBD PRO', b:'Geometric. Modern. Interface-native.'} },
  { id:'chakra',         name:'Chakra Petch',   plan:'infused',   css:{fd:"'Chakra Petch',sans-serif",  fu:"'Chakra Petch',sans-serif",     fb:"'Barlow',sans-serif",           fm:"'Space Mono',monospace"},        preview:{d:'NBD PRO', b:'Military-tech. Tactical. Clean edge.'} },
  { id:'classic',        name:'Classic Serif',  plan:'command',   css:{fd:"'Anton',sans-serif",          fu:"'Barlow Condensed',sans-serif", fb:"'Libre Baskerville',serif",     fm:"'IBM Plex Mono',monospace"},     preview:{d:'NBD PRO', b:'Heavy headline. Old press authority.'} },
];

/* ── STATE ────────────────────────────────────────────────────────── */
const NBD_PLAN_ORDER  = ['blueprint','foundation','infused','team','command','professional'];
const NBD_USER_PLAN = (() => {
  // Map from Firestore subscription plan to daily-success plan tier
  const planMap = {
    'professional': 'professional',
    'blueprint': 'blueprint',
    'foundation': 'foundation',
    'pro': 'professional',
    'command': 'command'
  };
  try {
    // Try to read from parent window (dashboard context) or localStorage
    const stored = localStorage.getItem('nbd_user_plan') || 'professional';
    return planMap[stored] || 'professional';
  } catch(e) { return 'professional'; }
})();
let _nbd_activeTheme  = localStorage.getItem('nbd-theme') || 'default';
let _nbd_activeFont   = localStorage.getItem('nbd-font')  || 'nbd-default';
let _nbd_activeCat    = 'all';
let _nbd_customs      = JSON.parse(localStorage.getItem('nbd-customs') || '[]');

// All themes/fonts unlocked — single-tier mode (no plan gating)
const _nbdUnlocked  = p => true;
const _nbdGetTheme  = id => [...NBD_THEMES, ..._nbd_customs].find(t => t.id === id);

/* Swap ONLY the theme-* class. Assigning body.className wiped has-banner (set when the onboarding banner shows), so the
   fixed tab row and content lost their offsets and the banner sat on top of them. */
function nbdSetThemeClass(id) {
  const c = document.body.classList;
  Array.from(c).forEach((k) => { if (k.indexOf('theme-') === 0) c.remove(k); });
  if (id !== 'default') c.add('theme-' + id);
}

/* ── CUSTOM THEME TOKENS (2026-11-17) ───────────────────────────────── */
// A saved custom theme has no stylesheet block, so only --bg / --bar / --ac were ever set for it and its text and muted
// colours were dropped (cream cards, black body text on any page colour). js/custom-theme-logic.js derives the full token
// row from all five colours; it is laid inline here and taken back off when another theme is applied.
let _nbdCustomLaid = [];
function _nbdClearCustom() {
  const R = document.documentElement.style;
  _nbdCustomLaid.forEach((p) => R.removeProperty(p));
  _nbdCustomLaid = [];
}
function _nbdLayCustom(t) {
  const C = window.NBDCustomTheme;
  const c = C && t && t.cat === 'custom' ? C.normCustom(t) : null;
  if (!c) return false;
  const R = document.documentElement.style, v = C.derive(c);
  Object.keys(v).forEach((p) => { R.setProperty(p, v[p]); _nbdCustomLaid.push(p); });
  return true;
}

/* ── APPLY THEME ──────────────────────────────────────────────────── */
function nbdApplyTheme(id) {
  const t = _nbdGetTheme(id);
  if (!t) return;
  if (!_nbdUnlocked(t.plan) && t.cat !== 'custom') {
    nbdToast('🔒 Requires ' + t.plan + ' plan');
    return;
  }
  // 1. body class (v5 system)
  nbdSetThemeClass(id);
  // 2. data-theme attr (v3 system)
  document.documentElement.setAttribute('data-theme', id);
  // 3. Force --ac + legacy DS vars immediately (a previous custom theme's tokens come off first)
  _nbdClearCustom();
  const R = document.documentElement.style;
  R.setProperty('--ac',     t.accent);
  R.setProperty('--orange', t.accent);
  R.setProperty('--gold',   t.accent);
  // bg/surface for DS pages that use --bg/--bar
  R.setProperty('--bg',  t.bg  || '#0A0C0F');
  R.setProperty('--bar', t.s   || '#13171d');
  // 3b. a custom theme: every token, from all five of its colours (overrides the three set just above)
  _nbdLayCustom(t);
  // 4. Persist — write the legacy key AND the canonical engine key (PR #557 F-1
  //    cross-surface convergence) so a theme picked on this standalone page
  //    survives the dashboard's canonical-key read instead of being silently
  //    reverted. The engine calls the legacy 'default' id 'nbd-original'.
  _nbd_activeTheme = id;
  localStorage.setItem('nbd-theme', id);
  try { localStorage.setItem('nbd_pro_theme', id === 'default' ? 'nbd-original' : id); } catch (e) {}
  // 4b. (2026-11-17) the look follows the account: js/look-sync.js records it and ds-firebase-sync.js sends it (the route step 5's note asks for).
  if (window.NBDLook) window.NBDLook.changed();
  // 5. (removed, audit 2026-06-10) A compat-SDK Firestore theme sync lived
  //    here guarded on global `db`/`currentUser` — neither exists on this
  //    page (modular SDK only, module-scoped in ds-firebase-sync.js), so the
  //    guard skipped it on every call since the page was built. localStorage
  //    (above) is the real persistence; the dashboard reads the canonical
  //    key. If cross-device theme sync is ever wanted here, route it through
  //    ds-firebase-sync's authed module instead.
  // 6. UI
  _nbdUpdateLabels(t);
  nbdRenderThemes();
  nbdToast('✓ ' + t.name);
}

/* ── APPLY FONT ───────────────────────────────────────────────────── */
// opts.silent: boot-time restore — no "✓ Font:" toast on every load.
function nbdApplyFont(id, opts) {
  const silent = !!(opts && opts.silent);
  const f = NBD_FONTS.find(f => f.id === id);
  if (!f) return;
  if (!_nbdUnlocked(f.plan)) { if (!silent) nbdToast('🔒 Font requires ' + f.plan + ' plan'); return; }
  const R = document.documentElement.style;
  R.setProperty('--fd', f.css.fd);
  R.setProperty('--fu', f.css.fu);
  R.setProperty('--fb', f.css.fb);
  R.setProperty('--fm', f.css.fm);
  document.body.style.fontFamily = f.css.fb;
  _nbd_activeFont = id;
  localStorage.setItem('nbd-font', id);
  nbdRenderFonts();
  if (!silent) nbdToast('✓ Font: ' + f.name);
}

/* ── LABELS ───────────────────────────────────────────────────────── */
function _nbdUpdateLabels(t) {
  const badge = document.getElementById('abadge') || document.querySelector('.tbb');
  if (badge) badge.textContent = t.name.toUpperCase();
  const nl = document.getElementById('npm-active-name');
  if (nl) nl.textContent = t.name;
  const ns = document.getElementById('npm-active-sub');
  if (ns) {
    const f = NBD_FONTS.find(f => f.id === _nbd_activeFont);
    ns.textContent = t.name + ' · ' + (f ? f.name : 'Default') + ' font';
  }
}

/* ── PICKER MODAL ─────────────────────────────────────────────────── */
function nbdPickerOpen()  { document.getElementById('nbd-picker-modal').classList.add('open'); nbdRenderCats(); nbdRenderThemes(); nbdRenderFonts(); }
function nbdPickerClose() { document.getElementById('nbd-picker-modal').classList.remove('open'); }
document.addEventListener('DOMContentLoaded', () => {
  const pm = document.getElementById('nbd-picker-modal');
  if (pm) pm.addEventListener('click', function(e) { if (e.target === this) nbdPickerClose(); });
});

function nbdPickerTab(tab, el) {
  document.querySelectorAll('.npm-tab').forEach(t => { t.classList.remove('on'); t.setAttribute('aria-pressed', 'false'); });
  el.classList.add('on'); el.setAttribute('aria-pressed', 'true');
  document.querySelectorAll('.npm-panel').forEach(p => p.classList.remove('on'));
  document.getElementById('npm-panel-' + tab).classList.add('on');
}

/* ── RENDER THEMES ────────────────────────────────────────────────── */
function nbdRenderThemes() {
  const grid = document.getElementById('npm-grid');
  if (!grid) return;
  const q = (document.getElementById('npm-search')?.value || '').toLowerCase();
  let list = [...NBD_THEMES, ..._nbd_customs];
  if (_nbd_activeCat !== 'all') list = list.filter(t => t.cat === _nbd_activeCat);
  if (q) list = list.filter(t => t.name.toLowerCase().includes(q));
  if (!list.length) { grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:32px;font-size:11px;color:#5a6478;">No themes found.</div>'; return; }
  grid.innerHTML = '';
  list.forEach(t => {
    const ok = _nbdUnlocked(t.plan) || t.cat === 'custom';
    const isAct = t.id === _nbd_activeTheme;
    const hexLum = h => { const n=parseInt((h||'#000').replace('#',''),16); const r=((n>>16)&255)/255,g=((n>>8)&255)/255,b=(n&255)/255; const tl=c=>c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4); return 0.2126*tl(r)+0.7152*tl(g)+0.0722*tl(b); };
    const textCol = hexLum(t.s||'#13171d') > 0.12 ? '#1a1208' : '#e8eaf0';
    // A real button (audit 2026-11-29, quick win 10): the bubbles were plain divs with onclick, so a keyboard could not reach or press them.
    const d = document.createElement('button');
    d.type = 'button';
    d.id = 'npm-b-' + t.id;
    d.className = 'npm-bubble' + (isAct ? ' active' : '') + (ok ? '' : ' locked');
    d.dataset.action = 'nbd-theme-pick';
    d.dataset.themeId = t.id;
    d.setAttribute('aria-pressed', isAct ? 'true' : 'false');
    d.setAttribute('aria-label', t.name + ' theme');
    d.style.cssText = `background:${t.s||'#13171d'};border-color:${t.accent};box-shadow:inset 0 0 0 1px ${t.accent}33;`;
    if (isAct) d.style.boxShadow = `0 0 0 2.5px #fff, 0 4px 22px rgba(0,0,0,0.6)`;
    d.innerHTML = `<span class="npm-dot" style="background:${E(t.accent)};box-shadow:0 0 5px ${E(t.accent)}88"></span><span class="npm-lbl" style="color:${textCol}">${E(t.name)}</span>${t.jp?`<span class="npm-star" style="color:${E(t.accent)}">★</span>`:''}<span class="npm-activedot"></span>${!ok?'<span class="npm-lock-overlay">🔒</span>':''}`;
    grid.appendChild(d);
  });
}

function nbdRenderCats() {
  const el = document.getElementById('npm-cats');
  if (!el) return;
  const cats = ['all','dark','light','contrast','custom'];
  const labels = {all:'All',dark:'Dark',light:'Light',contrast:'High contrast',custom:'Custom'};
  el.innerHTML = cats.map(c => `<button class="npm-cat${_nbd_activeCat===c?' on':''}" data-action="nbd-set-cat" data-cat="${c}">${labels[c]||c}</button>`).join('');
}

function nbdSetCat(cat, el) {
  _nbd_activeCat = cat;
  document.querySelectorAll('.npm-cat').forEach(b => b.classList.remove('on'));
  el.classList.add('on');
  nbdRenderThemes();
}

function nbdRandom() {
  const ok = NBD_THEMES.filter(t => _nbdUnlocked(t.plan));
  nbdApplyTheme(ok[Math.floor(Math.random() * ok.length)].id);
}

/* ── RENDER FONTS ─────────────────────────────────────────────────── */
function nbdRenderFonts() {
  const el = document.getElementById('npm-fonts');
  if (!el) return;
  el.innerHTML = '';
  NBD_FONTS.forEach(f => {
    const isAct = f.id === _nbd_activeFont;
    const ok = _nbdUnlocked(f.plan);
    const d = document.createElement('button');
    d.type = 'button';
    d.id = 'npm-f-' + f.id;
    d.className = 'npm-font-card' + (isAct ? ' active' : '');
    d.dataset.action = 'nbd-font-pick';
    d.dataset.fontId = f.id;
    d.setAttribute('aria-pressed', isAct ? 'true' : 'false');
    d.setAttribute('aria-label', f.name + ' font pairing');
    d.style.opacity = ok ? '1' : '0.45';
    d.style.cursor = ok ? 'pointer' : 'default';
    d.innerHTML = `<span class="npm-font-head">${f.name} ${!ok?'🔒':''}<span class="npm-font-check"></span></span><span class="npm-font-display" style="font-family:${f.css.fd}">${f.preview.d}</span><span class="npm-font-body" style="font-family:${f.css.fb}">${f.preview.b}</span><span class="npm-font-mono" style="font-family:${f.css.fm}">const lead = { name: 'Dave Pruitt' }</span>`;
    el.appendChild(d);
  });
}

/* ── CUSTOM BUILDER ───────────────────────────────────────────────── */
function nbdLiveCustom() {
  const bg=document.getElementById('ncp-bg').value, s=document.getElementById('ncp-s').value, ac=document.getElementById('ncp-accent').value, t=document.getElementById('ncp-t').value, m=document.getElementById('ncp-m').value;
  _nbdApplyCustomVars(ac,bg,s,t,m);
}
function nbdApplyCustom() { nbdLiveCustom(); nbdToast('Custom preview applied'); }
function nbdSaveCustom() {
  if (!_nbdUnlocked('command')) { nbdToast('🔒 Custom themes require Command plan'); return; }
  const ac=document.getElementById('ncp-accent').value, bg=document.getElementById('ncp-bg').value, s=document.getElementById('ncp-s').value, tc=document.getElementById('ncp-t').value, m=document.getElementById('ncp-m').value;
  const slot = { id:'custom-'+Date.now(), name:'Custom '+((_nbd_customs.length)+1), cat:'custom', plan:'command', accent:ac, bg, s, tc, m };
  _nbd_customs.push(slot);
  localStorage.setItem('nbd-customs', JSON.stringify(_nbd_customs));
  nbdToast('Saved: ' + slot.name);
  nbdRenderThemes();
}
function _nbdApplyCustomVars(accent,bg,s,text,muted) {
  const R = document.documentElement.style;
  const adj=(h,p)=>{const n=parseInt((h||'#000').replace('#',''),16);const r=Math.min(255,Math.max(0,((n>>16)&255)+Math.round(p*2.55)));const g=Math.min(255,Math.max(0,((n>>8)&255)+Math.round(p*2.55)));const b=Math.min(255,Math.max(0,(n&255)+Math.round(p*2.55)));return '#'+((1<<24)+(r<<16)+(g<<8)+b).toString(16).slice(1);};
  R.setProperty('--bg',bg); R.setProperty('--s',s); R.setProperty('--bar',s);
  R.setProperty('--s2',adj(s,5)); R.setProperty('--s3',adj(s,10)); R.setProperty('--rule',adj(s,12));
  R.setProperty('--orange',accent); R.setProperty('--ac',accent);
  R.setProperty('--orange-h',adj(accent,12)); R.setProperty('--orange-a',adj(accent,-10));
  R.setProperty('--t',text); R.setProperty('--m',muted); R.setProperty('--muted',muted);
  try { const rr=parseInt(accent.slice(1,3),16),gg=parseInt(accent.slice(3,5),16),bb=parseInt(accent.slice(5,7),16); R.setProperty('--glow',`rgba(${rr},${gg},${bb},0.28)`); R.setProperty('--glow2',`rgba(${rr},${gg},${bb},0.09)`); } catch(e){}
}

/* ── COPY HELPERS ─────────────────────────────────────────────────── */
function nbdCopyClass() { const c=_nbd_activeTheme==='default'?'(default — no class needed)':`body.theme-${_nbd_activeTheme}`; navigator.clipboard?.writeText(c); nbdToast('Copied: '+c); }

/* ── HOW-TO MODAL ─────────────────────────────────────────────────── */
function nbdHowtoOpen()  { document.getElementById('nbd-howto-modal').classList.add('open'); }
function nbdHowtoClose() { document.getElementById('nbd-howto-modal').classList.remove('open'); }
document.addEventListener('DOMContentLoaded', () => {
  const hm = document.getElementById('nbd-howto-modal');
  if (hm) hm.addEventListener('click', function(e) { if (e.target === this) nbdHowtoClose(); });
});

/* ── TOAST ────────────────────────────────────────────────────────── */
function nbdToast(msg) {
  let el = document.getElementById('nbd-toast') || document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id='nbd-toast'; el.className='nbd-toast'; document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

/* ── GLOBAL ALIASES (backward compat for both pages) ─────────────── */
window.toggleThemeMenu         = nbdPickerOpen;
window.dsApplyTheme            = nbdApplyTheme;
window.buildTopbarThemeGrid    = nbdRenderThemes;
window.buildWelcomeThemePicker = () => {};  // DS welcome modal — no-op, full picker replaces it

/* ── BOOT ─────────────────────────────────────────────────────────── */
(function nbdBoot() {
  // Prefer the canonical engine key (nbd_pro_theme) so a theme picked on the
  // dashboard carries to this page; fall back to the legacy keys. Map the
  // engine's 'nbd-original' back to this surface's legacy 'default' (PR #557 F-1).
  let saved = localStorage.getItem('nbd_pro_theme');
  if (saved === 'nbd-original') saved = 'default';
  if (!saved) saved = localStorage.getItem('nbd-theme') || localStorage.getItem('ds-theme') || 'default';
  const t = _nbdGetTheme(saved) || _nbdGetTheme('default');
  if (t) {
    nbdSetThemeClass(t.id);
    document.documentElement.setAttribute('data-theme', t.id);
    const R = document.documentElement.style;
    R.setProperty('--ac',     t.accent);
    R.setProperty('--orange', t.accent);
    R.setProperty('--gold',   t.accent);
    R.setProperty('--bg',     t.bg  || '#0A0C0F');
    R.setProperty('--bar',    t.s   || '#13171d');
    _nbdLayCustom(t);
    _nbd_activeTheme = t.id;
    _nbdUpdateLabels(t);
  }
  nbdApplyFont(localStorage.getItem('nbd-font') || 'nbd-default', { silent: true });
  nbdRenderCats();
})();

// Welcome modal gating now handled by the inline script directly
// after the modal's HTML block. The modal is hidden by default,
// so no late-hide check is needed here.

// ─────────────────────────────────────────────────
// CSP-safe event delegation. Every inline onclick/oninput/onmouseover/
// onmouseout the page used to carry is now expressed as data-action /
// data-input-action / data-hover-opacity, dispatched here. Keeps the
// strict ** CSP (script-src-attr 'none') applicable to this page.
// ─────────────────────────────────────────────────
(function nbdWireDelegates() {
  const clickHandlers = {
    'close-welcome':       () => closeWelcome(),
    'toggle-search':       () => toggleSearch(),
    'nbd-picker-open':     () => nbdPickerOpen(),
    'nbd-picker-close':    () => nbdPickerClose(),
    'nbd-picker-tab':      (el) => nbdPickerTab(el.dataset.arg, el),
    'open-onboard':        () => openOnboard(),
    'open-welcome-guide':  () => openWelcomeGuide(),
    'open-settings':       () => openSettings(),
    'set-open-to':         (el) => dsSetOpenTo(el.dataset.arg),
    'smart-new-page':      () => smartNewPage(),
    'open-rename':         () => openRename(),
    'trigger-del':         () => triggerDel(),
    'trigger-del-tab':     (el, ev) => { ev.stopPropagation(); triggerDel(+el.dataset.tabIdx); },
    'export-csv':          () => exportCSV(),
    'do-print':            () => doPrint(),
    'save-now':            () => saveNow(),
    'quick-start-defaults':() => quickStartDefaults(),
    'quick-start-confirm': () => applyQuickStart(),
    'hide-banner':         () => hideBanner(),
    'close-m':             (el) => closeM(el.dataset.arg),
    'do-delete':           () => doDelete(),
    'apply-ren':           () => applyRen(),
    'add-floor-row':       () => addFloorRow(),
    'remove-floor-row':    (el) => removeFloorRow(+el.dataset.floorIdx),
    'onboard-prev':        () => onboardPrev(),
    'onboard-next':        () => onboardNext(),
    'nbd-random':          () => nbdRandom(),
    'nbd-apply-custom':    () => nbdApplyCustom(),
    'nbd-save-custom':     () => nbdSaveCustom(),
    'nbd-howto-open':      () => nbdHowtoOpen(),
    'nbd-howto-close':     () => nbdHowtoClose(),
    'nbd-set-cat':         (el) => nbdSetCat(el.dataset.cat, el),
    'nbd-theme-pick':      (el) => { const t = _nbdGetTheme(el.dataset.themeId); if (!t) return; if (_nbdUnlocked(t.plan) || t.cat === 'custom') nbdApplyTheme(t.id); else nbdToast('🔒 ' + t.plan + ' required'); const again = document.getElementById('npm-b-' + t.id); if (again) again.focus({ preventScroll: true }); },
    'nbd-font-pick':       (el) => { const id = el.dataset.fontId; nbdApplyFont(id); const again = document.getElementById('npm-f-' + id); if (again) again.focus({ preventScroll: true }); },
    'switch-to':           (el) => switchTo(+el.dataset.pageIdx),
    'search-jump':         (el) => { const k = el.dataset.hitKey; switchTo(+el.dataset.pageIdx); toggleSearch(); jumpToField(k); },
    'tb-go':               (el) => tbGo(el.dataset.go),
    'toggle-floor':        (el) => toggleFloor(el.dataset.floorId),
    'toggle-mindset':      (el) => toggleMindset(el.dataset.mindsetId, el),
    'toggle-habit':        (el) => toggleHabit(el, el.dataset.habitKey, +el.dataset.habitRow),
    'toggle-section':      (el) => toggleSection(el),
    'add-exercise':        () => addExercise({}, true),
    'delete-exercise':     (el) => { el.closest('tr').remove(); markDirty(); },
    'open-pr-history':     (el) => openPRHistory(el.dataset.lift, el.dataset.prKey),
  };

  const inputHandlers = {
    'do-search':         (el) => doSearch(el.value),
    'nbd-render-themes': () => nbdRenderThemes(),
    'nbd-live-custom':   () => nbdLiveCustom(),
    'mark-dirty':        () => markDirty(),
    'calc-macros':       () => { calcMacros(); markDirty(); },
    'pr-stamp':          (el) => { prStamp(el.dataset.prKey, el.value); markDirty(); },
    'ob-floor-label':    (el) => { obFloors[+el.dataset.floorIdx].label = el.value; },
    'ob-floor-target':   (el) => { obFloors[+el.dataset.floorIdx].targetValue = +el.value; },
    'ob-floor-unit':     (el) => { obFloors[+el.dataset.floorIdx].unit = el.value; },
  };

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const fn = clickHandlers[el.dataset.action];
    if (fn) fn(el, ev);
  });

  document.addEventListener('input', (ev) => {
    const el = ev.target.closest('[data-input-action]');
    if (!el) return;
    const fn = inputHandlers[el.dataset.inputAction];
    if (fn) fn(el, ev);
  });

  document.addEventListener('mouseover', (ev) => {
    const el = ev.target.closest('[data-hover-opacity]');
    if (!el) return;
    el.style.opacity = el.dataset.hoverOpacity;
  });
  document.addEventListener('mouseout', (ev) => {
    const el = ev.target.closest('[data-hover-opacity]');
    if (!el) return;
    el.style.opacity = '1';
  });
})();


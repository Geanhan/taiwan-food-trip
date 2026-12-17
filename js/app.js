const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let currentUser=null,currentProfile=null,authMode='login';
let trip=JSON.parse(localStorage.getItem('tft_trip')||'[]');
let posts=[],adminUsers=[],adminStats={users:0,posts:0,trips:0};
const budgetLabel={1:'$ 平價',2:'$$ 中等',3:'$$$ 享受'};
const budgetRange={1:[300,600],2:[600,1200],3:[1200,2500]};
const LS={users:'tft_local_users_v2',session:'tft_local_session',posts:'tft_local_posts',trips:'tft_saved_trips'};
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.remove('hidden');setTimeout(()=>t.classList.add('hidden'),3600)}
function showView(v){$$('.view').forEach(x=>x.classList.add('hidden'));$('#view-'+v).classList.remove('hidden');$$('.nav').forEach(x=>x.classList.toggle('active',x.dataset.view===v));if(!location.hash.startsWith('#plan='))location.hash=v==='dashboard'?'':v;if(v==='admin')loadAdmin();window.scrollTo({top:0,behavior:'smooth'})}
window.showView=showView;
$$('.nav').forEach(b=>b.onclick=()=>showView(b.dataset.view));

/* ---------- Local-only accounts and data (GitHub Pages static site) ---------- */
function readJSON(key,fallback){try{const v=JSON.parse(localStorage.getItem(key));return v??fallback}catch{return fallback}}
function writeJSON(key,value){localStorage.setItem(key,JSON.stringify(value))}
function randomSalt(){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('')}
async function hashPassword(password,salt){
  if(!crypto?.subtle)throw new Error('此瀏覽器不支援 Web Crypto，無法安全處理本機密碼雜湊');
  const data=new TextEncoder().encode(`${salt}:${password}`);
  const digest=await crypto.subtle.digest('SHA-256',data);
  return[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function makeUser({id,email,password,display_name,role='user',status='active',created_at,last_seen_at}){
  const salt=randomSalt();
  return{id:id||`local-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,email:email.trim().toLowerCase(),display_name:display_name||email.split('@')[0],role,status,salt,passwordHash:await hashPassword(password,salt),created_at:created_at||new Date().toISOString(),last_seen_at:last_seen_at||new Date().toISOString()};
}
function publicUser(u){if(!u)return null;const{salt,passwordHash,password,...safe}=u;return safe}
function localUsers(){const users=readJSON(LS.users,[]);return Array.isArray(users)?users:[]}
function saveLocalUsers(users){writeJSON(LS.users,users)}
async function ensureLocalUsers(){
  if(localStorage.getItem(LS.users)!==null)return localUsers();
  const legacy=readJSON('tft_demo_users',null);
  let users;
  if(Array.isArray(legacy)&&legacy.length){
    users=[];
    for(const u of legacy){
      if(!u?.email||!u?.password)continue;
      users.push(await makeUser({id:u.id,email:u.email,password:u.password,display_name:u.display_name,role:u.role==='admin'?'admin':'user',status:u.status==='disabled'?'disabled':'active',created_at:u.created_at,last_seen_at:u.last_seen_at}));
    }
    const legacySession=localStorage.getItem('tft_demo_session');
    if(legacySession)localStorage.setItem(LS.session,legacySession);
  }else{
    users=[
      await makeUser({id:'demo-admin',email:'admin@demo.local',password:'admin123',display_name:'示範管理員',role:'admin',created_at:new Date(Date.now()-6*864e5).toISOString(),last_seen_at:new Date().toISOString()}),
      await makeUser({id:'demo-user',email:'user@demo.local',password:'user123',display_name:'示範使用者',role:'user',created_at:new Date(Date.now()-3*864e5).toISOString(),last_seen_at:new Date(Date.now()-864e5).toISOString()})
    ];
  }
  saveLocalUsers(users);
  localStorage.removeItem('tft_demo_users');
  localStorage.removeItem('tft_demo_session');
  return users;
}
function setCurrentUser(user){currentUser=publicUser(user);currentProfile=currentUser}
function activeAdminCount(users){return users.filter(u=>u.role==='admin'&&u.status==='active').length}
function assertCanChangeUser(users,target,patch={}){
  if(!target)throw new Error('找不到此本機用戶');
  if(currentProfile&&target.id===currentProfile.id){
    if(patch.delete)throw new Error('不能刪除目前登入的管理員帳號');
    if(patch.role&&patch.role!=='admin')throw new Error('不能把目前登入的管理員降級');
    if(patch.status&&patch.status!=='active')throw new Error('不能停用目前登入的管理員帳號');
  }
  const removesActiveAdmin=target.role==='admin'&&target.status==='active'&&(patch.delete||patch.role==='user'||patch.status==='disabled');
  if(removesActiveAdmin&&activeAdminCount(users)<=1)throw new Error('必須保留至少一位啟用中的管理員');
}
const Adapter={
 async init(){
  const users=await ensureLocalUsers();
  const id=localStorage.getItem(LS.session);
  const user=users.find(x=>x.id===id);
  if(user&&user.status==='active')setCurrentUser(user);
  else{localStorage.removeItem(LS.session);setCurrentUser(null)}
  renderMode();renderAuth();
 },
 async signUp(email,password,name){
  email=email.trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('請輸入有效的 Email');
  if(password.length<6)throw new Error('密碼至少需要 6 個字元；請勿使用重要密碼');
  const users=await ensureLocalUsers();
  if(users.some(u=>u.email===email))throw new Error('此 Email 已在本機瀏覽器註冊');
  const user=await makeUser({email,password,display_name:name?.trim(),role:'user'});
  users.push(user);saveLocalUsers(users);setCurrentUser(user);localStorage.setItem(LS.session,user.id);
 },
 async signIn(email,password){
  email=email.trim().toLowerCase();
  const users=await ensureLocalUsers();
  const user=users.find(x=>x.email===email);
  if(!user||await hashPassword(password,user.salt)!==user.passwordHash)throw new Error('帳號或密碼錯誤');
  if(user.status!=='active')throw new Error('此本機帳號已被停用，無法登入');
  user.last_seen_at=new Date().toISOString();saveLocalUsers(users);setCurrentUser(user);localStorage.setItem(LS.session,user.id);
 },
 async signOut(){localStorage.removeItem(LS.session);setCurrentUser(null);renderAuth();showView('dashboard')},
 async listPosts(){return[...readJSON(LS.posts,[]),...window.DEMO_POSTS]},
 async createPost(p){
  if(!currentUser)throw new Error('請先登入本機帳號再發布分享');
  const arr=readJSON(LS.posts,[]);
  arr.unshift({...p,id:'local-'+Date.now(),author_id:currentUser.id,author:currentProfile?.display_name||currentUser.email,demo:false,local:true,created_at:new Date().toISOString()});
  writeJSON(LS.posts,arr);
 },
 async saveTrip(payload){
  const arr=readJSON(LS.trips,[]);
  const saved={...payload,id:'local-trip-'+Date.now(),owner_id:currentUser?.id||null,owner_name:currentProfile?.display_name||'本機訪客',created_at:new Date().toISOString()};
  arr.unshift(saved);writeJSON(LS.trips,arr);return saved;
 },
 async adminData(){
  const users=await ensureLocalUsers();
  return{users:users.map(publicUser),stats:{users:users.length,posts:readJSON(LS.posts,[]).length+window.DEMO_POSTS.length,trips:readJSON(LS.trips,[]).length}};
 },
 async updateUser(id,patch){
  const users=await ensureLocalUsers();const target=users.find(u=>u.id===id);
  assertCanChangeUser(users,target,patch);
  Object.assign(target,patch);saveLocalUsers(users);
  if(currentProfile?.id===id)setCurrentUser(target);
 },
 async deleteUser(id){
  const users=await ensureLocalUsers();const target=users.find(u=>u.id===id);
  assertCanChangeUser(users,target,{delete:true});
  saveLocalUsers(users.filter(u=>u.id!==id));
 }
};
function renderMode(){
  const b=$('#modeBadge'),banner=$('#setupBanner');
  b.textContent='GitHub Pages・本機帳號示範';b.classList.add('demo');banner.classList.remove('hidden');
  banner.innerHTML='ℹ️ 本站部署於 <strong>GitHub Pages 靜態網站</strong>。登入、後台、分享與已儲存行程都是<strong>本機示範資料</strong>，只存在目前瀏覽器的 localStorage，不是真實多人後台；換裝置或清除瀏覽資料後不會同步。請勿使用重要密碼。';
}
function renderAuth(){
  $('#userLabel').textContent=currentProfile?`${currentProfile.display_name||currentProfile.email}（${currentProfile.role}）`:'';
  $('#authBtn').textContent=currentUser?'登出':'登入';
  $('#postNote').textContent=currentUser?'分享會保存在目前瀏覽器的 localStorage，並顯示於本機分享牆。':'請先登入本機帳號；分享只保存在目前瀏覽器。';
}

/* ---------- Dashboard ---------- */
function uniq(k){return[...new Set(window.PLACES.map(p=>p[k]))]}
function fillSelect(id,vals){const el=$(id);vals.forEach(v=>el.insertAdjacentHTML('beforeend',`<option>${esc(v)}</option>`))}
fillSelect('#fRegion',uniq('region'));fillSelect('#fCity',uniq('city'));fillSelect('#fType',uniq('type'));fillSelect('#fTag',[...new Set(window.PLACES.flatMap(p=>p.tags))].sort());
function filtered(){const q=$('#fKeyword').value.trim().toLowerCase();let arr=window.PLACES.filter(p=>
 (!$('#fRegion').value||p.region===$('#fRegion').value)&&(!$('#fCity').value||p.city===$('#fCity').value)&&(!$('#fType').value||p.type===$('#fType').value)&&
 (!$('#fBudget').value||p.budget==+$('#fBudget').value)&&p.rating>=+$('#fRating').value&&(!$('#fTag').value||p.tags.includes($('#fTag').value))&&
 (!q||JSON.stringify(p).toLowerCase().includes(q)));
 const s=$('#fSort').value;arr.sort((a,b)=>s==='rating'?b.rating-a.rating:s==='stay'?a.stay-b.stay:s==='budget'?a.budget-b.budget:a.name.localeCompare(b.name,'zh-Hant'));return arr}
function bars(el,rows,max){$(el).innerHTML=rows.length?rows.map(([k,v,label])=>`<div class="bar-row"><span>${esc(k)}</span><div class="bar"><i style="width:${max?Math.max(4,v/max*100):0}%"></i></div><b>${esc(label??v)}</b></div>`).join(''):'<p class="note">沒有符合資料</p>'}
function groupAvg(arr,key,val){const m={};arr.forEach(p=>{(m[p[key]]??=[]).push(val(p))});return Object.entries(m).map(([k,v])=>[k,v.reduce((a,b)=>a+b,0)/v.length])}
function renderDashboard(){const arr=filtered();
 const avg=arr.length?(arr.reduce((a,p)=>a+p.rating,0)/arr.length).toFixed(2):'—';
 $('#kpis').innerHTML=[['符合景點',arr.length,' / '+window.PLACES.length+' 個資料點'],['平均評分',avg,'規劃參考評分'],['涵蓋縣市',new Set(arr.map(p=>p.city)).size,'可交叉比較區域'],['行程已加入',trip.length,'點卡片即可加入']].map(x=>`<div class="kpi"><span>${x[0]}</span><strong>${x[1]}</strong><small>${x[2]}</small></div>`).join('');
 const region=groupAvg(arr,'region',()=>1).map(([k,v])=>[k,arr.filter(p=>p.region===k).length]);bars('#chartRegion',region,Math.max(...region.map(x=>x[1]),1));
 const type=groupAvg(arr,'type',p=>p.rating).sort((a,b)=>b[1]-a[1]).slice(0,6);bars('#chartType',type.map(([k,v])=>[k,v,v.toFixed(2)]),5);
 const city=groupAvg(arr,'city',()=>1).map(([k])=>[k,arr.filter(p=>p.city===k).length]).sort((a,b)=>b[1]-a[1]).slice(0,7);bars('#chartCity',city,Math.max(...city.map(x=>x[1]),1));
 $('#chartScatter').innerHTML=`<svg viewBox="0 0 260 170" width="100%" role="img" aria-label="預算與評分散布圖"><line x1="35" y1="145" x2="245" y2="145" stroke="#cbbfa8"/><line x1="35" y1="15" x2="35" y2="145" stroke="#cbbfa8"/>${[1,2,3].map(b=>`<text x="${45+b*55}" y="163" font-size="11">${'$'.repeat(b)}</text>`).join('')}${arr.map((p,i)=>`<circle cx="${45+p.budget*55+((i%5)-2)*5}" cy="${145-(p.rating-4)*150}" r="6" fill="#c7432f" opacity=".72"><title>${esc(p.name)} ${p.rating}</title></circle>`).join('')}</svg><p class="note">越上方評分越高；可搭配篩選找平價高分點。</p>`;
 $('#resultText').textContent=`顯示 ${arr.length} 個景點`;
 $('#placeGrid').innerHTML=arr.map(p=>`<article class="card"><img loading="lazy" src="${p.img}" alt="${esc(p.name)}真實照片"><div class="card-body"><div class="meta">${p.region}・${p.city}・${p.type}</div><h3>${esc(p.name)}</h3><div class="food">必吃：${esc(p.food)}</div><p class="desc">${esc(p.desc)}</p><div class="chips">${p.tags.map(t=>`<span class="chip">#${esc(t)}</span>`).join('')}</div><div class="meta" style="margin-top:10px">預算 ${budgetLabel[p.budget]}｜停留約 ${p.stay} 小時｜${p.season}</div><div class="card-foot"><span class="rating">★ ${p.rating.toFixed(1)}</span><button class="btn primary small" onclick="addToTrip('${p.id}')">＋加入行程</button></div></div></article>`).join('')||'<p>沒有符合條件的景點，請放寬篩選。</p>';
 renderQuick();}
['#fKeyword','#fRegion','#fCity','#fType','#fBudget','#fRating','#fTag','#fSort'].forEach(id=>$(id).addEventListener('input',renderDashboard));
$('#resetFilters').onclick=()=>{['#fKeyword','#fRegion','#fCity','#fType','#fBudget','#fTag'].forEach(id=>$(id).value='');$('#fRating').value='0';renderDashboard()};

/* ---------- Planner ---------- */
function place(id){return window.PLACES.find(p=>p.id===id)}
function saveLocalTrip(){localStorage.setItem('tft_trip',JSON.stringify(trip));$('#tripCount').textContent=trip.length}
window.addToTrip=id=>{if(trip.some(x=>x.id===id)){toast('這個景點已在行程中');return}const days=+$('#tripDays').value||3;const counts=Array.from({length:days},(_,i)=>trip.filter(x=>x.day===i+1).length);const day=counts.indexOf(Math.min(...counts))+1;trip.push({id,day});saveLocalTrip();renderTrip();renderDashboard();toast('已加入第 '+day+' 天行程')};
function fmtTime(h){const hh=Math.floor(h),mm=Math.round((h-hh)*60);return String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')}
function renderTrip(){saveLocalTrip();const days=Math.max(1,Math.min(14,+$('#tripDays').value||1)),limit=+$('#dayLimit').value||9;let totalStay=0,lo=0,hi=0;const regions={};
 trip.forEach(x=>{const p=place(x.id);if(!p)return;totalStay+=p.stay;lo+=budgetRange[p.budget][0];hi+=budgetRange[p.budget][1];regions[p.region]=(regions[p.region]||0)+1});
 $('#tripSummary').innerHTML=`<b>${trip.length}</b> 個景點｜總停留約 <b>${totalStay.toFixed(1)}</b> 小時<br>美食預算估計 <b>NT$ ${lo.toLocaleString()}–${hi.toLocaleString()}</b><br>區域：${Object.entries(regions).map(([k,v])=>k+' '+v).join('、')||'尚未加入'}`;
 $('#tripBoard').innerHTML=Array.from({length:days},(_,di)=>{const items=trip.map((x,i)=>({...x,i})).filter(x=>x.day===di+1);let clock=9,dayStay=0;
  const stops=items.map((x,idx)=>{const p=place(x.id);const start=clock;clock+=p.stay;dayStay+=p.stay;const end=clock;clock+=.5;return`<div class="stop"><b>${fmtTime(start)}–${fmtTime(end)}｜${esc(p.name)}</b><div class="meta">${p.city}・${esc(p.food)}・停留 ${p.stay} 小時</div><div class="stop-actions"><label>第 <select onchange="setDay(${x.i},this.value)">${Array.from({length:days},(_,d)=>`<option value="${d+1}" ${d===di?'selected':''}>${d+1}</option>`).join('')}</select> 天</label><button class="btn small" onclick="moveStop(${x.i},-1)">↑</button><button class="btn small" onclick="moveStop(${x.i},1)">↓</button><button class="btn small danger" onclick="removeStop(${x.i})">移除</button></div></div>`}).join('');
  return`<section class="day ${dayStay>limit?'over':''}"><div class="panel-head"><h3>第 ${di+1} 天</h3><span>${items.length} 個景點・停留 ${dayStay.toFixed(1)} / ${limit} 小時 ${dayStay>limit?'⚠️ 超過建議上限':''}</span></div><div class="timeline">${stops||'<p class="note">尚未安排，從探索頁或下方快速加入。</p>'}</div></section>`}).join('')}
window.setDay=(i,d)=>{trip[i].day=+d;renderTrip()};
window.removeStop=i=>{trip.splice(i,1);renderTrip();renderDashboard()};
window.moveStop=(i,dir)=>{const j=i+dir;if(j<0||j>=trip.length)return;[trip[i],trip[j]]=[trip[j],trip[i]];renderTrip()};
function renderQuick(){$('#quickAdd').innerHTML=window.PLACES.map(p=>`<button onclick="addToTrip('${p.id}')">${esc(p.name)}</button>`).join('')}
$('#tripDays').oninput=renderTrip;$('#dayLimit').oninput=renderTrip;
$('#clearTripBtn').onclick=()=>{if(confirm('確定清空行程？')){trip=[];renderTrip();renderDashboard()}};
function encodeTrip(){const payload={t:$('#tripTitle').value,d:+$('#tripDays').value,items:trip};return btoa(unescape(encodeURIComponent(JSON.stringify(payload)))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')}
function decodeTrip(s){s=s.replaceAll('-','+').replaceAll('_','/');while(s.length%4)s+='=';return JSON.parse(decodeURIComponent(escape(atob(s))))}
async function copyText(t){try{await navigator.clipboard.writeText(t);toast('分享連結已複製')}catch{toast('連結已產生，請手動複製')}}
$('#shareTripBtn').onclick=async()=>{if(!trip.length)return toast('請先加入至少一個景點');
 const encoded=encodeTrip();const url=location.origin+location.pathname+'#plan='+encoded;$('#shareUrl').value=url;history.replaceState(null,'','#plan='+encoded);await copyText(url)};
$('#saveTripBtn').onclick=async()=>{if(!trip.length)return toast('請先加入景點');
 try{await Adapter.saveTrip({title:$('#tripTitle').value,days:+$('#tripDays').value,items:trip});toast('行程已儲存在目前瀏覽器')}catch(e){toast(e.message)}};

/* ---------- Share wall ---------- */
async function loadPosts(){try{posts=await Adapter.listPosts()}catch(e){posts=window.DEMO_POSTS;toast('分享讀取失敗：'+e.message)}
 $('#postWall').innerHTML=posts.map(p=>`<article class="post">${p.image_url&&/^https:\/\//.test(p.image_url)?`<img src="${esc(p.image_url)}" alt="">`:''}<span class="badge ${p.demo?'demo':''}">${p.demo?'示範資料':p.local?'本機資料':'使用者分享'}</span><h3>${esc(p.title)}</h3><div class="meta">${esc(p.place)}｜★ ${p.rating}｜${esc(p.author||'使用者')}｜${String(p.created_at||'').slice(0,10)}</div><p class="desc">${esc(p.content)}</p><div class="chips">${(Array.isArray(p.tags)?p.tags:[]).map(t=>`<span class="chip">#${esc(t)}</span>`).join('')}</div></article>`).join('')||'<p>目前沒有分享。</p>'}
$('#postForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);const img=String(f.get('image_url')||'').trim();if(img&&!/^https:\/\//.test(img))return toast('圖片網址必須是 https');
 try{await Adapter.createPost({title:f.get('title'),place:f.get('place'),content:f.get('content'),rating:+f.get('rating'),tags:String(f.get('tags')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean),image_url:img||null});e.target.reset();await loadPosts();toast('分享已發布到本機分享牆')}catch(err){toast(err.message);if(!currentUser)openAuth()}};

/* ---------- Auth UI ---------- */
function openAuth(){$('#authModal').classList.remove('hidden');$('#authTitle').textContent=authMode==='login'?'登入本機帳號':'註冊本機帳號';$('#authSubmit').textContent=authMode==='login'?'登入':'建立本機帳號';$('#nameField').classList.toggle('hidden',authMode==='login');$('#toggleAuth').textContent=authMode==='login'?'還沒有帳號？註冊':'已有帳號？登入';$('#authPassword').autocomplete=authMode==='login'?'current-password':'new-password';
 $('#authHelp').innerHTML='這是 localStorage 本機示範帳號，不是真實多人後台；資料只存在目前瀏覽器，換裝置不同步。<br><strong>Demo 管理員：</strong>admin@demo.local / admin123<br><strong>Demo 使用者：</strong>user@demo.local / user123<br>新註冊帳號預設為 user。請勿使用重要密碼。'}
$('#authBtn').onclick=async()=>{if(currentUser){await Adapter.signOut();toast('已登出')}else openAuth()};
$('#closeAuth').onclick=()=>$('#authModal').classList.add('hidden');
$('#toggleAuth').onclick=()=>{authMode=authMode==='login'?'register':'login';openAuth()};
$('#authForm').onsubmit=async e=>{e.preventDefault();const wasRegister=authMode==='register';try{if(authMode==='login')await Adapter.signIn($('#authEmail').value,$('#authPassword').value);else await Adapter.signUp($('#authEmail').value,$('#authPassword').value,$('#authName').value);
 $('#authPassword').value='';$('#authModal').classList.add('hidden');renderAuth();await loadPosts();toast(wasRegister?'本機帳號建立成功，已自動登入':'登入成功')}catch(err){toast(err.message)}};

/* ---------- Admin ---------- */
async function loadAdmin(){$('#adminModeText').textContent='讀取目前瀏覽器 localStorage 的本機 users、posts、itineraries；這是示範後台，不是真實多人後台，換裝置不會同步。';
 if(!currentUser||currentProfile?.role!=='admin'){$('#adminGate').classList.remove('hidden');$('#adminContent').classList.add('hidden');$('#adminGate').innerHTML=currentUser?'<h3>需要管理員權限</h3><p>一般 user 不能進入後台。請登出後使用 demo 管理員帳號登入。</p>':'<h3>請先登入管理員帳號</h3><p>Demo 管理員：admin@demo.local / admin123</p><button class="btn primary" onclick="openAuth()">登入</button>';return}
 $('#adminGate').classList.add('hidden');$('#adminContent').classList.remove('hidden');
 try{const d=await Adapter.adminData();adminUsers=d.users;adminStats=d.stats;renderAdmin()}catch(e){toast('後台讀取失敗：'+e.message)}}
window.openAuth=openAuth;$('#refreshAdmin').onclick=loadAdmin;
function renderAdmin(){const active=adminUsers.filter(u=>u.status==='active').length;
 $('#adminKpis').innerHTML=[['本機總用戶',adminStats.users,'local users'],['啟用中用戶',active,'active'],['美食分享',adminStats.posts,'本機分享＋示範資料'],['已儲存行程',adminStats.trips,'local itineraries']].map(x=>`<div class="kpi"><span>${x[0]}</span><strong>${x[1]}</strong><small>${x[2]}</small></div>`).join('');
 const days=[...Array(7)].map((_,i)=>{const d=new Date();d.setDate(d.getDate()-(6-i));return d});
 const dayKey=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
 const reg=days.map(d=>adminUsers.filter(u=>String(u.created_at).slice(0,10)===dayKey(d)).length);
 const seen=days.map(d=>adminUsers.filter(u=>String(u.last_seen_at||'').slice(0,10)===dayKey(d)).length);
 bars('#chartTrend',days.map((d,i)=>[(d.getMonth()+1)+'/'+d.getDate(),reg[i]+seen[i],`註冊 ${reg[i]}・活躍 ${seen[i]}`]),Math.max(...reg.map((v,i)=>v+seen[i]),1));
 bars('#chartContent',[['用戶',adminStats.users],['分享',adminStats.posts],['行程',adminStats.trips]],Math.max(adminStats.users,adminStats.posts,adminStats.trips,1));
 renderUserTable()}
function isProtectedAdmin(u){return u.id===currentProfile?.id||(u.role==='admin'&&u.status==='active'&&adminUsers.filter(x=>x.role==='admin'&&x.status==='active').length<=1)}
function renderUserTable(){const q=$('#userSearch').value.toLowerCase(),r=$('#userRoleFilter').value,s=$('#userStatusFilter').value;
 const rows=adminUsers.filter(u=>(!q||[u.display_name,u.email,u.role,u.status].join(' ').toLowerCase().includes(q))&&(!r||u.role===r)&&(!s||u.status===s));
 $('#userTable').innerHTML=rows.map(u=>{const protectedAdmin=isProtectedAdmin(u);return`<tr><td><b>${esc(u.display_name||'—')}</b>${u.id===currentProfile?.id?'（目前登入）':''}</td><td>${esc(u.email)}</td><td><select aria-label="角色" onchange="updateUserField('${u.id}','role',this.value)"><option value="user" ${u.role==='user'?'selected':''}>user</option><option value="admin" ${u.role==='admin'?'selected':''}>admin</option></select></td><td><select aria-label="狀態" onchange="updateUserField('${u.id}','status',this.value)"><option value="active" ${u.status==='active'?'selected':''}>active</option><option value="disabled" ${u.status==='disabled'?'selected':''}>disabled</option></select></td><td>${String(u.created_at||'').slice(0,10)}</td><td>${String(u.last_seen_at||'—').slice(0,16).replace('T',' ')}</td><td><div class="inline"><button class="btn small" onclick="updateUserField('${u.id}','status','${u.status==='active'?'disabled':'active'}')">${u.status==='active'?'停用':'啟用'}</button><button class="btn small danger" ${protectedAdmin?'disabled title="不能刪除目前登入者或最後一位啟用中管理員"':''} onclick="deleteLocalUser('${u.id}')">刪除</button></div></td></tr>`}).join('')||'<tr><td colspan="7">沒有符合用戶</td></tr>'}
['#userSearch','#userRoleFilter','#userStatusFilter'].forEach(id=>$(id).addEventListener('input',renderUserTable));
window.updateUserField=async(id,field,value)=>{try{await Adapter.updateUser(id,{[field]:value});renderAuth();toast('本機用戶資料已更新');await loadAdmin()}catch(e){toast('更新失敗：'+e.message);renderUserTable()}};
window.deleteLocalUser=async id=>{const user=adminUsers.find(u=>u.id===id);if(!user)return;if(!confirm(`確定刪除本機用戶 ${user.email}？此操作只影響目前瀏覽器。`))return;
 try{await Adapter.deleteUser(id);toast('本機用戶已刪除');await loadAdmin()}catch(e){toast('刪除失敗：'+e.message)}};

/* ---------- Init / shared links ---------- */
(async()=>{await Adapter.init();renderDashboard();renderTrip();await loadPosts();
 if(location.hash.startsWith('#plan=')){try{const p=decodeTrip(location.hash.slice(6));$('#tripTitle').value=p.t||'分享行程';$('#tripDays').value=p.d||3;trip=(p.items||[]).filter(x=>place(x.id));renderTrip();showView('planner');toast('已還原分享行程')}catch{toast('分享連結格式不正確')}}
 else if(['#planner','#share','#admin'].includes(location.hash))showView(location.hash.slice(1));
})();

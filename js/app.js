const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let currentUser=null,currentProfile=null,authMode='login';
const initialAuthHash=new URLSearchParams(location.hash.replace(/^#/,''));
let pendingPasswordSetup=['invite','recovery'].includes(initialAuthHash.get('type'))||new URLSearchParams(location.search).has('code');
let supabaseClient=null,backendReady=false,backendError='',authReady=false,profileLoadPromise=null,lastProfileUserId=null;
let currentTripId=null,currentShareSlug=null,myTrips=[];
let trip=[];
try{trip=JSON.parse(localStorage.getItem('tft_trip_draft')||localStorage.getItem('tft_trip')||'[]');if(!Array.isArray(trip))trip=[]}catch{trip=[]}
let posts=[],adminUsers=[],adminPosts=[],adminTrips=[],adminStats={users:0,posts:0,trips:0};
const budgetLabel={1:'$ 平價',2:'$$ 中等',3:'$$$ 享受'};
const budgetRange={1:[300,600],2:[600,1200],3:[1200,2500]};
// 清除舊版 localStorage 示範帳號，避免與正式 Supabase 帳號混淆；只保留行程草稿。
['tft_local_users_v2','tft_local_session','tft_local_posts','tft_saved_trips','tft_demo_users','tft_demo_session'].forEach(k=>localStorage.removeItem(k));
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.remove('hidden');clearTimeout(toast._timer);toast._timer=setTimeout(()=>t.classList.add('hidden'),4200)}
function showView(v){$$('.view').forEach(x=>x.classList.add('hidden'));$('#view-'+v).classList.remove('hidden');$$('.nav').forEach(x=>x.classList.toggle('active',x.dataset.view===v));if(!location.hash.startsWith('#plan=')&&!new URLSearchParams(location.search).has('trip'))location.hash=v==='dashboard'?'':v;if(v==='admin')loadAdmin();if(v==='share')loadPosts();if(v==='planner')loadMyTrips();window.scrollTo({top:0,behavior:'smooth'})}
window.showView=showView;
$$('.nav').forEach(b=>b.onclick=()=>showView(b.dataset.view));
function setBusy(btn,busy,label){if(!btn)return;if(busy){btn.dataset.originalText=btn.textContent;btn.textContent=label||'處理中…';btn.disabled=true;btn.classList.add('loading')}else{btn.textContent=btn.dataset.originalText||btn.textContent;btn.disabled=false;btn.classList.remove('loading')}}
function friendlyError(error){
  const msg=String(error?.message||error||'發生未知錯誤');
  if(/invalid login credentials/i.test(msg))return 'Email 或密碼錯誤';
  if(/email not confirmed/i.test(msg))return 'Email 尚未驗證，請先點信箱中的確認連結';
  if(/user already registered/i.test(msg))return '此 Email 已註冊，請直接登入';
  if(/password.*at least/i.test(msg))return '密碼長度不足，請設定更長的密碼';
  if(/failed to fetch|network/i.test(msg))return '無法連線到雲端後台，請檢查網路後再試';
  return msg;
}
function requireBackend(){
  if(!backendReady)throw new Error(backendError||'後台尚未連線，請先完成 Supabase 設定');
  return supabaseClient;
}
function requireLogin(){
  requireBackend();
  if(!currentUser||!currentProfile)throw new Error('請先登入');
  if(currentProfile.status!=='active')throw new Error('帳號已停用');
}

/* ---------- Supabase backend ---------- */
function renderMode(){
  const b=$('#modeBadge'),banner=$('#setupBanner');
  b.classList.toggle('ready',backendReady);b.classList.toggle('offline',!backendReady);
  b.textContent=backendReady?'雲端後台已連線':'後台尚未連線';
  banner.classList.toggle('ok',backendReady);
  banner.innerHTML=backendReady
    ?'✅ 本站由 <strong>GitHub Pages</strong> 提供前端，帳號、分享與行程由 <strong>Supabase</strong> 雲端後台保存，可跨裝置同步。'
    :`⚠️ <strong>後台尚未連線。</strong>${esc(backendError||'請填入 js/config.js 的 Supabase Project URL 與 anon key。')} 目前仍可瀏覽景點與編輯本機行程草稿；登入、雲端分享與後台將在連線後啟用。`;
}
function renderAuth(){
  $('#userLabel').textContent=currentProfile?`${currentProfile.display_name||currentProfile.email}（${currentProfile.role}）`:'';
  $('#authBtn').textContent=currentUser?'登出':'登入';
  $('#passwordBtn').classList.toggle('hidden',!currentUser);
  $('#postNote').textContent=!backendReady?'後台尚未連線，完成 Supabase 設定後即可登入發布。':currentUser?'分享會保存到 Supabase 雲端，所有訪客都能閱讀。':'未登入可閱讀公開分享；登入後才能發布。';
  $('#tripNote').innerHTML=!backendReady?'後台尚未連線：目前只能編輯本機草稿與產生離線備援連結。':currentUser?'行程可儲存到 Supabase 雲端並跨裝置同步；公開分享連結格式為 <code>?trip=...</code>。':'登入後可把行程儲存到雲端；未登入仍可編輯草稿與產生離線備援連結。';
}
async function fetchProfile(user){
  const db=requireBackend();
  let {data,error}=await db.from('profiles').select('*').eq('id',user.id).maybeSingle();
  if(error)throw error;
  if(!data){
    // Trigger 正常情況下會自動建立；此處補建 schema 執行前已註冊的帳號。
    const displayName=user.user_metadata?.display_name||user.email?.split('@')[0]||'使用者';
    const inserted=await db.from('profiles').insert({id:user.id,email:user.email,display_name:displayName,role:'user',status:'active'}).select('*').single();
    if(inserted.error)throw inserted.error;
    data=inserted.data;
  }
  return data;
}
async function applySession(session,{notifyDisabled=false}={}){
  const user=session?.user||null;
  if(!user){currentUser=null;currentProfile=null;lastProfileUserId=null;renderAuth();renderMyTrips();return null}
  if(profileLoadPromise&&lastProfileUserId===user.id)return profileLoadPromise;
  lastProfileUserId=user.id;
  profileLoadPromise=(async()=>{
    const profile=await fetchProfile(user);
    if(profile.status!=='active'){
      currentUser=null;currentProfile=null;lastProfileUserId=null;
      await supabaseClient.auth.signOut();
      renderAuth();renderMyTrips();
      const msg='帳號已停用，請聯絡網站管理員';
      if(notifyDisabled)toast(msg);
      throw new Error(msg);
    }
    currentUser=user;currentProfile=profile;renderAuth();
    supabaseClient.from('profiles').update({last_seen_at:new Date().toISOString()}).eq('id',user.id).then(()=>{},()=>{});
    loadMyTrips().catch(()=>{});
    return profile;
  })();
  try{return await profileLoadPromise}finally{profileLoadPromise=null}
}
const Adapter={
 async init(){
  const cfg=window.TFT_CONFIG||{};
  const url=String(cfg.SUPABASE_URL||'').trim(),key=String(cfg.SUPABASE_ANON_KEY||'').trim();
  if(!url||!key){backendError='尚未填入 Supabase Project URL 與 anon key。';renderMode();renderAuth();authReady=true;return}
  if(!/^https:\/\//.test(url)){backendError='Supabase Project URL 必須是 https 網址。';renderMode();renderAuth();authReady=true;return}
  if(!window.supabase?.createClient){backendError='Supabase 程式庫載入失敗，請檢查網路或 CDN 連線後重新整理。';renderMode();renderAuth();authReady=true;return}
  try{
    supabaseClient=window.supabase.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    backendReady=true;backendError='';
  }catch(e){backendError='Supabase 初始化失敗：'+friendlyError(e);renderMode();renderAuth();authReady=true;return}
  renderMode();renderAuth();
  supabaseClient.auth.onAuthStateChange((event,session)=>{
    // 避免在 Supabase callback 內直接 await 造成鎖定，延後處理 profile。
    setTimeout(async()=>{
      try{
        if(event==='SIGNED_OUT'){currentUser=null;currentProfile=null;lastProfileUserId=null;renderAuth();renderMyTrips();return}
        if(session)await applySession(session,{notifyDisabled:event==='SIGNED_IN'});
        if(session&&(pendingPasswordSetup||event==='PASSWORD_RECOVERY')){authMode='setPassword';openAuth()}
        if(event==='SIGNED_IN')await loadPosts();
      }catch(e){if(!/帳號已停用/.test(e.message))toast(friendlyError(e))}
    },0);
  });
  try{
    const {data,error}=await supabaseClient.auth.getSession();
    if(error)throw error;
    if(data.session)await applySession(data.session);
    if(data.session&&pendingPasswordSetup){authMode='setPassword';openAuth()}
  }catch(e){
    if(!/帳號已停用/.test(e.message))toast('登入狀態還原失敗：'+friendlyError(e));
  }finally{authReady=true;renderAuth()}
 },
 async signUp(email,password,name){
  const db=requireBackend();email=email.trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('請輸入有效的 Email');
  if(password.length<6)throw new Error('密碼至少需要 6 個字元');
  const displayName=name?.trim()||email.split('@')[0];
  const {data,error}=await db.auth.signUp({email,password,options:{data:{display_name:displayName},emailRedirectTo:location.origin+location.pathname}});
  if(error)throw new Error(friendlyError(error));
  if(data.session){await applySession(data.session);return{needsConfirmation:false}}
  return{needsConfirmation:true};
 },
 async signIn(email,password){
  const db=requireBackend();
  const {data,error}=await db.auth.signInWithPassword({email:email.trim().toLowerCase(),password});
  if(error)throw new Error(friendlyError(error));
  await applySession(data.session,{notifyDisabled:true});
 },
 async setPassword(password){
  const db=requireBackend();
  if(password.length<6)throw new Error('密碼至少需要 6 個字元');
  const {data,error}=await db.auth.updateUser({password});
  if(error)throw new Error(friendlyError(error));
  pendingPasswordSetup=false;
  return data.user;
 },
 async resetPassword(email){
  const db=requireBackend();email=email.trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('請先輸入有效的 Email');
  const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});
  if(error)throw new Error(friendlyError(error));
 },
 async signOut(){
  if(supabaseClient){const {error}=await supabaseClient.auth.signOut();if(error)throw new Error(friendlyError(error))}
  currentUser=null;currentProfile=null;lastProfileUserId=null;myTrips=[];renderAuth();renderMyTrips();showView('dashboard');
 },
 async listPosts(){
  if(!backendReady)return[];
  const {data,error}=await supabaseClient.from('food_posts').select('*').order('created_at',{ascending:false}).limit(100);
  if(error)throw new Error(friendlyError(error));
  return data||[];
 },
 async createPost(p){
  requireLogin();
  const payload={...p,author_id:currentUser.id,author_name:currentProfile.display_name||currentProfile.email};
  const {data,error}=await supabaseClient.from('food_posts').insert(payload).select('*').single();
  if(error)throw new Error(friendlyError(error));
  return data;
 },
 async saveTrip(payload,{makePublic=false}={}){
  requireLogin();
  const existing=myTrips.find(t=>t.id===currentTripId);const row={owner_id:currentUser.id,title:payload.title||'我的台灣美食之旅',days:payload.days,items:payload.items,is_public:makePublic||payload.is_public||existing?.is_public||false,share_slug:payload.share_slug||currentShareSlug||existing?.share_slug||null,updated_at:new Date().toISOString()};
  if(row.is_public&&!row.share_slug)row.share_slug=makeShareSlug();
  let result;
  if(currentTripId){
    result=await supabaseClient.from('itineraries').update(row).eq('id',currentTripId).eq('owner_id',currentUser.id).select('*').single();
  }else{
    result=await supabaseClient.from('itineraries').insert(row).select('*').single();
  }
  if(result.error)throw new Error(friendlyError(result.error));
  currentTripId=result.data.id;currentShareSlug=result.data.share_slug;
  await loadMyTrips();
  return result.data;
 },
 async listMyTrips(){
  if(!backendReady||!currentUser)return[];
  const {data,error}=await supabaseClient.from('itineraries').select('*').eq('owner_id',currentUser.id).order('updated_at',{ascending:false}).limit(100);
  if(error)throw new Error(friendlyError(error));
  return data||[];
 },
 async getPublicTrip(slug){
  requireBackend();
  const {data,error}=await supabaseClient.from('itineraries').select('*').eq('share_slug',slug).eq('is_public',true).maybeSingle();
  if(error)throw new Error(friendlyError(error));
  return data;
 },
 async deleteTrip(id){
  requireLogin();
  const {error}=await supabaseClient.from('itineraries').delete().eq('id',id);
  if(error)throw new Error(friendlyError(error));
  if(currentTripId===id){currentTripId=null;currentShareSlug=null}
 },
 async adminData(){
  requireLogin();
  if(currentProfile.role!=='admin')throw new Error('需要管理員權限');
  const [users,postsRes,tripsRes,userCount,postCount,tripCount]=await Promise.all([
    supabaseClient.from('profiles').select('*').order('created_at',{ascending:false}).limit(500),
    supabaseClient.from('food_posts').select('*').order('created_at',{ascending:false}).limit(200),
    supabaseClient.from('itineraries').select('*').order('updated_at',{ascending:false}).limit(200),
    supabaseClient.from('profiles').select('*',{count:'exact',head:true}),
    supabaseClient.from('food_posts').select('*',{count:'exact',head:true}),
    supabaseClient.from('itineraries').select('*',{count:'exact',head:true})
  ]);
  for(const r of [users,postsRes,tripsRes,userCount,postCount,tripCount])if(r.error)throw new Error(friendlyError(r.error));
  return{users:users.data||[],posts:postsRes.data||[],trips:tripsRes.data||[],stats:{users:userCount.count??users.data.length,posts:postCount.count??postsRes.data.length,trips:tripCount.count??tripsRes.data.length}};
 },
 async updateUser(id,patch){
  requireLogin();
  assertCanChangeUser(adminUsers,adminUsers.find(u=>u.id===id),patch);
  const {data,error}=await supabaseClient.from('profiles').update(patch).eq('id',id).select('*').single();
  if(error)throw new Error(friendlyError(error));
  if(currentProfile?.id===id)currentProfile=data;
  return data;
 },
 async deletePost(id){
  requireLogin();if(currentProfile.role!=='admin')throw new Error('需要管理員權限');
  const {error}=await supabaseClient.from('food_posts').delete().eq('id',id);
  if(error)throw new Error(friendlyError(error));
 },
 async adminDeleteTrip(id){
  requireLogin();if(currentProfile.role!=='admin')throw new Error('需要管理員權限');
  const {error}=await supabaseClient.from('itineraries').delete().eq('id',id);
  if(error)throw new Error(friendlyError(error));
 }
};
function activeAdminCount(users){return users.filter(u=>u.role==='admin'&&u.status==='active').length}
function assertCanChangeUser(users,target,patch={}){
  if(!target)throw new Error('找不到此用戶');
  if(currentProfile&&target.id===currentProfile.id){
    if(patch.role&&patch.role!=='admin')throw new Error('不能把目前登入的管理員降級');
    if(patch.status&&patch.status!=='active')throw new Error('不能停用目前登入的管理員帳號');
  }
  const removesActiveAdmin=target.role==='admin'&&target.status==='active'&&(patch.role==='user'||patch.status==='disabled');
  if(removesActiveAdmin&&activeAdminCount(users)<=1)throw new Error('必須保留至少一位啟用中的管理員');
}
function makeShareSlug(){
  const bytes=new Uint8Array(9);crypto.getRandomValues(bytes);
  return 'trip-'+[...bytes].map(b=>b.toString(36).padStart(2,'0')).join('').slice(0,14);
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
function saveLocalTrip(){localStorage.setItem('tft_trip_draft',JSON.stringify(trip));$('#tripCount').textContent=trip.length}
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
$('#clearTripBtn').onclick=()=>{if(confirm('確定清空目前編輯的行程？雲端已儲存的行程不會被刪除。')){trip=[];currentTripId=null;currentShareSlug=null;$('#shareUrl').value='';renderTrip();renderDashboard()}};
function encodeTrip(){const payload={t:$('#tripTitle').value,d:+$('#tripDays').value,items:trip};return btoa(unescape(encodeURIComponent(JSON.stringify(payload)))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')}
function decodeTrip(s){s=s.replaceAll('-','+').replaceAll('_','/');while(s.length%4)s+='=';return JSON.parse(decodeURIComponent(escape(atob(s))))}
async function copyText(t){try{await navigator.clipboard.writeText(t);toast('分享連結已複製')}catch{toast('連結已產生，請手動複製')}}
function tripPayload(){return{title:$('#tripTitle').value.trim()||'我的台灣美食之旅',days:Math.max(1,Math.min(14,+$('#tripDays').value||1)),items:trip}}
function applyTripData(data,{cloudId=null,shareSlug=null}={}){
  $('#tripTitle').value=data.title||data.t||'分享行程';
  $('#tripDays').value=data.days||data.d||3;
  trip=(Array.isArray(data.items)?data.items:[]).filter(x=>place(x.id)).map(x=>({id:x.id,day:Math.max(1,Math.min(+$('#tripDays').value||14,+x.day||1))}));
  currentTripId=cloudId;currentShareSlug=shareSlug;
  renderTrip();renderDashboard();
}
$('#hashShareBtn').onclick=async()=>{if(!trip.length)return toast('請先加入至少一個景點');
  const encoded=encodeTrip();const url=location.origin+location.pathname+'#plan='+encoded;$('#shareUrl').value=url;history.replaceState(null,'','#plan='+encoded);await copyText(url)};
$('#shareTripBtn').onclick=async e=>{
  if(!trip.length)return toast('請先加入至少一個景點');
  if(!backendReady)return toast('後台尚未連線，暫時只能使用離線備援連結');
  if(!currentUser){toast('請先登入，才能儲存並分享雲端行程');openAuth();return}
  setBusy(e.currentTarget,true,'儲存到雲端中…');
  try{
    const saved=await Adapter.saveTrip(tripPayload(),{makePublic:true});
    const url=location.origin+location.pathname+'?trip='+encodeURIComponent(saved.share_slug);
    $('#shareUrl').value=url;history.replaceState(null,'','?trip='+encodeURIComponent(saved.share_slug));
    await copyText(url);toast('雲端行程已公開，分享連結已產生');
  }catch(err){toast('雲端分享失敗：'+friendlyError(err))}finally{setBusy(e.currentTarget,false)}
};
$('#saveTripBtn').onclick=async e=>{
  if(!trip.length)return toast('請先加入景點');
  if(!backendReady)return toast('後台尚未連線，草稿只會暫存在此瀏覽器');
  if(!currentUser){toast('請先登入，才能儲存行程到雲端');openAuth();return}
  setBusy(e.currentTarget,true,'儲存中…');
  try{await Adapter.saveTrip(tripPayload());toast('行程已儲存到雲端，可跨裝置同步')}
  catch(err){toast('儲存失敗：'+friendlyError(err))}finally{setBusy(e.currentTarget,false)}
};
function renderMyTrips(){
  const box=$('#myTrips');if(!box)return;
  if(!backendReady){box.innerHTML='<p class="note">後台尚未連線。</p>';return}
  if(!currentUser){box.innerHTML='<p class="note">登入後顯示你儲存的雲端行程。</p>';return}
  box.innerHTML=myTrips.map(t=>`<article class="cloud-item"><h4>${esc(t.title)}</h4><div class="meta">${t.days} 天・${Array.isArray(t.items)?t.items.length:0} 個景點・${t.is_public?'公開分享中':'私人'}・更新 ${String(t.updated_at||'').slice(0,10)}</div><div class="inline"><button class="btn small" onclick="loadCloudTrip('${t.id}')">載入</button>${t.is_public&&t.share_slug?`<button class="btn small" onclick="copyCloudTripLink('${esc(t.share_slug)}')">複製分享連結</button>`:''}<button class="btn small danger" onclick="deleteCloudTrip('${t.id}')">刪除</button></div></article>`).join('')||'<p class="note">尚未儲存雲端行程。</p>';
}
async function loadMyTrips(){
  if(!backendReady||!currentUser){myTrips=[];renderMyTrips();return}
  $('#myTrips').innerHTML='<p class="note">讀取雲端行程中…</p>';
  try{myTrips=await Adapter.listMyTrips();renderMyTrips()}
  catch(e){$('#myTrips').innerHTML='<p class="note warn">讀取失敗：'+esc(friendlyError(e))+'</p>'}
}
$('#refreshTripsBtn').onclick=loadMyTrips;
window.loadCloudTrip=id=>{const t=myTrips.find(x=>x.id===id);if(!t)return;applyTripData(t,{cloudId:t.id,shareSlug:t.share_slug});toast('已載入雲端行程')};
window.copyCloudTripLink=async slug=>{const url=location.origin+location.pathname+'?trip='+encodeURIComponent(slug);$('#shareUrl').value=url;await copyText(url)};
window.deleteCloudTrip=async id=>{const t=myTrips.find(x=>x.id===id);if(!confirm(`確定刪除雲端行程「${t?.title||''}」？`))return;
  try{await Adapter.deleteTrip(id);await loadMyTrips();toast('雲端行程已刪除')}catch(e){toast('刪除失敗：'+friendlyError(e))}};

/* ---------- Share wall ---------- */
async function loadPosts(){
  const wall=$('#postWall');
  if(!backendReady){posts=[];wall.innerHTML='<div class="empty-state panel">後台尚未連線，完成 Supabase 設定後，這裡會顯示所有使用者的公開美食分享。</div>';return}
  wall.innerHTML='<div class="empty-state panel">讀取雲端分享中…</div>';
  try{posts=await Adapter.listPosts()}catch(e){posts=[];wall.innerHTML='<div class="empty-state panel">分享讀取失敗：'+esc(friendlyError(e))+'</div>';return}
  wall.innerHTML=posts.map(p=>`<article class="post">${p.image_url&&/^https:\/\//.test(p.image_url)?`<img src="${esc(p.image_url)}" alt="">`:''}<span class="badge">使用者分享</span><h3>${esc(p.title)}</h3><div class="meta">${esc(p.place)}｜★ ${p.rating}｜${esc(p.author_name||'使用者')}｜${String(p.created_at||'').slice(0,10)}</div><p class="desc">${esc(p.content)}</p><div class="chips">${(Array.isArray(p.tags)?p.tags:[]).map(t=>`<span class="chip">#${esc(t)}</span>`).join('')}</div></article>`).join('')||'<div class="empty-state panel">目前還沒有公開分享，登入後成為第一位分享者。</div>';
}
$('#postForm').onsubmit=async e=>{
  e.preventDefault();
  if(!backendReady)return toast('後台尚未連線，暫時無法發布分享');
  if(!currentUser){toast('請先登入再發布分享');openAuth();return}
  const f=new FormData(e.target),img=String(f.get('image_url')||'').trim();
  if(img&&!/^https:\/\//.test(img))return toast('圖片網址必須是 https');
  const btn=$('#postSubmit');setBusy(btn,true,'發布中…');
  try{
    await Adapter.createPost({title:String(f.get('title')).trim(),place:String(f.get('place')).trim(),content:String(f.get('content')).trim(),rating:+f.get('rating'),tags:String(f.get('tags')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean),image_url:img||null});
    e.target.reset();await loadPosts();toast('分享已發布到雲端分享牆');
  }catch(err){toast('發布失敗：'+friendlyError(err))}finally{setBusy(btn,false)}
};

/* ---------- Auth UI ---------- */
function openAuth(){
  const settingPassword=authMode==='setPassword';
  $('#authModal').classList.remove('hidden');
  $('#authTitle').textContent=settingPassword?'設定密碼':authMode==='login'?'登入':'註冊帳號';
  $('#authSubmit').textContent=settingPassword?'保存密碼':authMode==='login'?'登入':'建立帳號';
  $('#nameField').classList.toggle('hidden',authMode!=='register');
  $('#emailField').classList.toggle('hidden',settingPassword);
  $('#confirmPasswordField').classList.toggle('hidden',!settingPassword);
  $('#authEmail').required=!settingPassword;
  $('#authPasswordConfirm').required=settingPassword;
  $('#toggleAuth').classList.toggle('hidden',settingPassword);
  $('#forgotPassword').classList.toggle('hidden',authMode!=='login');
  $('#toggleAuth').textContent=authMode==='login'?'還沒有帳號？註冊':'已有帳號？登入';
  $('#authPassword').autocomplete=authMode==='login'?'current-password':'new-password';
  $('#authHelp').innerHTML=!backendReady
    ?'後台尚未連線，請先完成 Supabase 專案與 js/config.js 設定。'
    :settingPassword
      ?`你正在為 ${esc(currentUser?.email||'你的帳號')} 設定登入密碼。保存後即可用 Email 與這組密碼登入。`
      :'使用 Email 與密碼登入 Supabase 雲端帳號，分享與行程可跨裝置同步。';
  $('#authSubmit').disabled=!backendReady;
}
window.openAuth=openAuth;
$('#authBtn').onclick=async e=>{
  if(currentUser){setBusy(e.currentTarget,true,'登出中…');try{await Adapter.signOut();toast('已登出')}catch(err){toast('登出失敗：'+friendlyError(err))}finally{setBusy(e.currentTarget,false)}}
  else openAuth();
};
$('#passwordBtn').onclick=()=>{authMode='setPassword';openAuth()};
$('#forgotPassword').onclick=async e=>{
  setBusy(e.currentTarget,true,'寄送中…');
  try{await Adapter.resetPassword($('#authEmail').value);toast('重設密碼信已寄出，請到信箱點連結設定新密碼')}catch(err){toast(friendlyError(err))}finally{setBusy(e.currentTarget,false)}
};
$('#closeAuth').onclick=()=>$('#authModal').classList.add('hidden');
$('#toggleAuth').onclick=()=>{authMode=authMode==='login'?'register':'login';openAuth()};
$('#authForm').onsubmit=async e=>{
  e.preventDefault();
  if(!backendReady)return toast('後台尚未連線');
  const wasRegister=authMode==='register',btn=$('#authSubmit');
  setBusy(btn,true,authMode==='setPassword'?'保存中…':wasRegister?'註冊中…':'登入中…');
  try{
    if(authMode==='setPassword'){
      if($('#authPassword').value!==$('#authPasswordConfirm').value)throw new Error('兩次輸入的密碼不一致');
      await Adapter.setPassword($('#authPassword').value);
      authMode='login';
      toast('密碼已設定完成，你已登入');
    }else if(authMode==='login'){
      await Adapter.signIn($('#authEmail').value,$('#authPassword').value);
      toast('登入成功');
    }else{
      const result=await Adapter.signUp($('#authEmail').value,$('#authPassword').value,$('#authName').value);
      toast(result.needsConfirmation?'註冊成功，請到信箱點確認連結後再登入':'註冊成功，已自動登入');
    }
    $('#authPassword').value='';$('#authPasswordConfirm').value='';$('#authModal').classList.add('hidden');
    renderAuth();await Promise.all([loadPosts(),loadMyTrips()]);
  }catch(err){toast(friendlyError(err))}finally{setBusy(btn,false);if(!$('#authModal').classList.contains('hidden'))openAuth()}
};

/* ---------- Admin ---------- */
async function loadAdmin(){
  $('#adminModeText').textContent='讀取 Supabase profiles、food_posts 與 itineraries 真實資料；僅 admin 可管理。';
  const gate=$('#adminGate'),content=$('#adminContent');
  if(!backendReady){gate.classList.remove('hidden');content.classList.add('hidden');gate.innerHTML='<h3>後台尚未連線</h3><p>請先建立 Supabase 專案、執行 supabase/schema.sql，並填入 js/config.js。</p>';return}
  if(!currentUser||currentProfile?.role!=='admin'){
    gate.classList.remove('hidden');content.classList.add('hidden');
    gate.innerHTML=currentUser?'<h3>需要管理員權限</h3><p>一般 user 不能進入後台。請由現有管理員或專案管理員調整你的 profile role。</p>':'<h3>請先登入管理員帳號</h3><p>登入後系統會依 Supabase profile 的 role 判斷權限。</p><button class="btn primary" onclick="openAuth()">登入</button>';
    return;
  }
  gate.classList.add('hidden');content.classList.remove('hidden');
  $('#adminKpis').innerHTML='<div class="kpi"><span>後台資料</span><strong>讀取中…</strong><small>Supabase</small></div>';
  try{
    const d=await Adapter.adminData();
    adminUsers=d.users;adminPosts=d.posts;adminTrips=d.trips;adminStats=d.stats;renderAdmin();
  }catch(e){toast('後台讀取失敗：'+friendlyError(e))}
}
$('#refreshAdmin').onclick=loadAdmin;
function renderAdmin(){
  const active=adminUsers.filter(u=>u.status==='active').length;
  $('#adminKpis').innerHTML=[['總用戶',adminStats.users,'profiles'],['啟用中用戶',active,'active profiles'],['美食分享',adminStats.posts,'food_posts'],['雲端行程',adminStats.trips,'itineraries']].map(x=>`<div class="kpi"><span>${x[0]}</span><strong>${x[1]}</strong><small>${x[2]}</small></div>`).join('');
  const days=[...Array(7)].map((_,i)=>{const d=new Date();d.setDate(d.getDate()-(6-i));return d});
  const dayKey=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
  const reg=days.map(d=>adminUsers.filter(u=>String(u.created_at).slice(0,10)===dayKey(d)).length);
  const seen=days.map(d=>adminUsers.filter(u=>String(u.last_seen_at||'').slice(0,10)===dayKey(d)).length);
  bars('#chartTrend',days.map((d,i)=>[(d.getMonth()+1)+'/'+d.getDate(),reg[i]+seen[i],`註冊 ${reg[i]}・活躍 ${seen[i]}`]),Math.max(...reg.map((v,i)=>v+seen[i]),1));
  bars('#chartContent',[['用戶',adminStats.users],['分享',adminStats.posts],['行程',adminStats.trips]],Math.max(adminStats.users,adminStats.posts,adminStats.trips,1));
  renderUserTable();renderAdminContent();
}
function renderAdminContent(){
  $('#adminPosts').innerHTML=adminPosts.slice(0,50).map(p=>`<article class="cloud-item"><h4>${esc(p.title)}</h4><div class="meta">${esc(p.author_name||'使用者')}・${esc(p.place)}・★ ${p.rating}・${String(p.created_at||'').slice(0,10)}</div><div class="inline"><button class="btn small danger" onclick="adminDeletePost('${p.id}')">刪除貼文</button></div></article>`).join('')||'<p class="note">目前沒有美食分享。</p>';
  $('#adminTrips').innerHTML=adminTrips.slice(0,50).map(t=>`<article class="cloud-item"><h4>${esc(t.title)}</h4><div class="meta">${t.days} 天・${Array.isArray(t.items)?t.items.length:0} 個景點・${t.is_public?'公開':'私人'}・更新 ${String(t.updated_at||'').slice(0,10)}</div><div class="inline"><button class="btn small danger" onclick="adminDeleteTrip('${t.id}')">刪除行程</button></div></article>`).join('')||'<p class="note">目前沒有雲端行程。</p>';
}
function isProtectedAdmin(u){return u.id===currentProfile?.id||(u.role==='admin'&&u.status==='active'&&activeAdminCount(adminUsers)<=1)}
function renderUserTable(){
  const q=$('#userSearch').value.toLowerCase(),r=$('#userRoleFilter').value,s=$('#userStatusFilter').value;
  const rows=adminUsers.filter(u=>(!q||[u.display_name,u.email,u.role,u.status].join(' ').toLowerCase().includes(q))&&(!r||u.role===r)&&(!s||u.status===s));
  $('#userTable').innerHTML=rows.map(u=>{
    const protectedAdmin=isProtectedAdmin(u);
    return`<tr><td><b>${esc(u.display_name||'—')}</b>${u.id===currentProfile?.id?'（目前登入）':''}</td><td>${esc(u.email)}</td><td><select aria-label="角色" ${protectedAdmin&&u.role==='admin'?'disabled title="不能降級目前登入者或最後一位啟用中管理員"':''} onchange="updateUserField('${u.id}','role',this.value)"><option value="user" ${u.role==='user'?'selected':''}>user</option><option value="admin" ${u.role==='admin'?'selected':''}>admin</option></select></td><td><select aria-label="狀態" ${protectedAdmin&&u.status==='active'?'disabled title="不能停用目前登入者或最後一位啟用中管理員"':''} onchange="updateUserField('${u.id}','status',this.value)"><option value="active" ${u.status==='active'?'selected':''}>active</option><option value="disabled" ${u.status==='disabled'?'selected':''}>disabled</option></select></td><td>${String(u.created_at||'').slice(0,10)}</td><td>${String(u.last_seen_at||'—').slice(0,16).replace('T',' ')}</td><td><button class="btn small" ${protectedAdmin&&u.status==='active'?'disabled':''} onclick="updateUserField('${u.id}','status','${u.status==='active'?'disabled':'active'}')">${u.status==='active'?'停用帳號':'啟用帳號'}</button></td></tr>`;
  }).join('')||'<tr><td colspan="7">沒有符合用戶</td></tr>';
}
['#userSearch','#userRoleFilter','#userStatusFilter'].forEach(id=>$(id).addEventListener('input',renderUserTable));
window.updateUserField=async(id,field,value)=>{
  try{await Adapter.updateUser(id,{[field]:value});renderAuth();toast('用戶資料已更新');await loadAdmin()}
  catch(e){toast('更新失敗：'+friendlyError(e));renderUserTable()}
};
window.adminDeletePost=async id=>{if(!confirm('確定刪除這篇美食分享？'))return;
  try{await Adapter.deletePost(id);toast('貼文已刪除');await Promise.all([loadAdmin(),loadPosts()])}catch(e){toast('刪除失敗：'+friendlyError(e))}};
window.adminDeleteTrip=async id=>{if(!confirm('確定刪除這個雲端行程？'))return;
  try{await Adapter.adminDeleteTrip(id);toast('行程已刪除');await loadAdmin()}catch(e){toast('刪除失敗：'+friendlyError(e))}};

/* ---------- Init / shared links ---------- */
(async()=>{
  renderDashboard();renderTrip();
  await Adapter.init();
  renderAuth();
  const slug=new URLSearchParams(location.search).get('trip');
  if(slug){
    showView('planner');
    if(!backendReady){toast('後台尚未連線，無法讀取雲端分享行程')}
    else{
      $('#tripBoard').innerHTML='<div class="empty-state panel">讀取公開雲端行程中…</div>';
      try{
        const shared=await Adapter.getPublicTrip(slug);
        if(shared){applyTripData(shared,{cloudId:currentUser?.id===shared.owner_id?shared.id:null,shareSlug:shared.share_slug});$('#shareUrl').value=location.href;toast('已載入公開分享行程')}
        else{renderTrip();toast('找不到這個公開行程，或行程已取消公開')}
      }catch(e){renderTrip();toast('公開行程讀取失敗：'+friendlyError(e))}
    }
  }else if(location.hash.startsWith('#plan=')){
    try{applyTripData(decodeTrip(location.hash.slice(6)));showView('planner');toast('已還原離線備援分享行程')}
    catch{toast('分享連結格式不正確')}
  }else if(['#planner','#share','#admin'].includes(location.hash))showView(location.hash.slice(1));
  await Promise.all([loadPosts(),loadMyTrips()]);
})();

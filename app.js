(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const cfg = window.WANDER_CONFIG;
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
  const storage = db.storage.from('trip-photos');
  const story = window.WanderStory;
  let fallback = '';
  const imageTypes = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};
  const maxPhoto = 10*1024*1024;
  let trips = [], owner = false, loadError = '', hasLoaded = false, previewObjectUrl = null;
  let saved = null, liveReady = false, sessionOwner = false, loadGeneration = 0;
  const localPhotoName = /^photo-[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif)$/i;
  async function getSavedJourneys(){
    try {
      const response = await fetch('./stories-backup.json', {cache:'no-cache',signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw Error('Saved journeys unavailable');
      const result = await response.json();
      if(result?.version!==1 || !Array.isArray(result.trips) || !result.images || typeof result.images!=='object')return null;
      return result;
    }catch{return null;}
  }
  let editorBlocks = [], editorBusy = false, currentStoryId = null;
  const safeURL = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; } };
  const publicPhoto = path => {
    if(!story.validPath(path))return '';
    const file=saved?.images?.[path];
    return typeof file==='string'&&localPhotoName.test(file)?'./'+file:storage.getPublicUrl(path).data.publicUrl;
  };
  const imageURL = trip => trip.photo_path ? publicPhoto(trip.photo_path) : safeURL(trip.photo_url);
  const dateLabel = date => date ? new Date(date+'T12:00:00').toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'}) : '';
  const meta = t => [t.category, t.destination, t.location, dateLabel(t.travel_date)].filter(Boolean).join(' · ');
  const elt = (tag, klass, value) => { const e=document.createElement(tag); if(klass)e.className=klass; if(value!=null)e.textContent=value; return e; };
  const btn = (label, cls, action) => { const b=elt('button',cls,label); b.type='button'; b.onclick=action; return b; };
  const open = id => { const modal=$(id); if(!modal.open)modal.showModal(); };
  const close = id => { if($(id).open)$(id).close(); };
  let toastTimer;
  function toast(message){$('toast').textContent=message;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),5500);}
  function options(id, values, label){
    const e=$(id), current=e.value;
    e.replaceChildren(new Option(label,''),...values.sort((a,b)=>a.localeCompare(b)).map(v=>new Option(v,v)));
    if(values.includes(current))e.value=current;
  }
  function filters(){
    options('categoryFilter',[...new Set(trips.map(t=>t.category).filter(Boolean))],'All categories');
    options('locationFilter',[...new Set(trips.map(t=>t.location).filter(Boolean))],'All locations');
  }
  function storyId(){
    const match=location.hash.match(/^#story\/(.+)$/);
    if(!match)return null;
    try{return decodeURIComponent(match[1]);}catch{return null;}
  }
  function renderContent(t){
    const body=$('readStory');body.replaceChildren();
    const blocks=story.decode(t.story);
    for(const block of blocks){
      if(block.type==='text'){
        if(block.text.trim())body.append(elt('p','',block.text));
      }else{
        const src=publicPhoto(block.path);
        if(!src)continue;
        const figure=elt('figure','inline-story-photo'),image=elt('img','');
        image.src=src;image.alt=block.caption||'Photograph from '+t.title;image.loading='lazy';image.decoding='async';
        figure.append(image);
        if(block.caption.trim())figure.append(elt('figcaption','',block.caption));
        body.append(figure);
      }
    }
    if(!body.children.length)body.append(elt('p','','A moment to remember.'));
  }
  const engagement = window.WanderEngagement.create({db, getOwner:()=>owner, getTrips:()=>trips, toast});
  function route({navigate=false}={}){
    const id=storyId(), previous=currentStoryId;
    currentStoryId=id;
    $('homePage').classList.toggle('hidden',!!id);
    $('articlePage').classList.toggle('hidden',!id);
    if(id){
      const t=trips.find(trip=>trip.id===id);
      $('readEdit').classList.toggle('hidden',!owner||!t);
      $('readEdit').onclick=()=>{if(t)editTrip(t);};
      if(t){
        const src=imageURL(t), image=$('readPhoto');
        $('readCover').classList.toggle('hidden',!src);
        if(src){image.src=src;image.alt=t.title;}else image.removeAttribute('src');
        image.onerror=()=>{$('readCover').classList.add('hidden');};
        $('readMeta').textContent=meta(t);
        $('readTitle').textContent=t.title;
        renderContent(t);
        if(liveReady)engagement.show(t.id);else engagement.hide();
        document.title=t.title+' — Wander Notes';
      }else{
        engagement.hide();
        $('readCover').classList.add('hidden');
        $('readMeta').textContent='';
        $('readTitle').textContent=hasLoaded?'Story unavailable':'Loading story…';
        $('readStory').replaceChildren(elt('p','',hasLoaded?(loadError||'This journey may have been removed. Return to all journeys to explore other stories.'):''));
        document.title='Wander Notes — A Travel Diary';
      }
      if(navigate||previous!==id){
        window.scrollTo({top:0,behavior:'instant'});
        $('readTitle').focus({preventScroll:true});
      }
    }else{
      engagement.hide();
      document.title='Wander Notes — A Travel Diary';
      if(navigate||previous){
        const anchor=location.hash.slice(1);
        requestAnimationFrame(()=>{const section=anchor&&document.getElementById(anchor);if(section)section.scrollIntoView({behavior:'instant'});else window.scrollTo({top:0,behavior:'instant'});});
      }
    }
  }
  window.addEventListener('hashchange',()=>route({navigate:true}));
  function render(){
    const grid=$('grid'), q=$('search').value.trim().toLowerCase(), c=$('categoryFilter').value,l=$('locationFilter').value;
    grid.replaceChildren();
    if(!hasLoaded){grid.append(elt('div','loading','Loading travel stories…'));$('count').textContent='Loading journeys…';return;}
    if(loadError){grid.append(elt('div','empty',loadError));$('count').textContent='Unable to load';return;}
    const filtered=trips.filter(t=>(!c||t.category===c)&&(!l||t.location===l)&&(!q||[t.title,t.destination,t.location,t.category,story.text(t.story)].join(' ').toLowerCase().includes(q)));
    $('count').textContent=filtered.length ? filtered.length+' '+(filtered.length===1?'journey':'journeys') : 'No journeys';
    if(!filtered.length){
      const empty=elt('div','empty');
      empty.append(elt('h3','',trips.length?'No matching journeys':'The first page is waiting'),elt('p','',trips.length?'Try a different search or filter.':'New travel stories will appear here.'));
      if(owner && !trips.length)empty.append(btn('Add your first journey','solid',()=>editTrip()));
      grid.append(empty); return;
    }
    for(const t of filtered){
      const article=elt('article','trip'),image=elt('img','');
      const src=imageURL(t)||fallback;if(src)image.src=src;image.alt=t.title;image.loading='lazy';image.onerror=()=>{image.onerror=null;if(fallback)image.src=fallback;else image.removeAttribute('src');};
      const body=elt('div','tripBody'),heading=elt('h3','',t.title);
      const read=elt('a','outline readBtn','Read story');read.href='#story/'+encodeURIComponent(t.id);
      body.append(elt('div','meta',meta(t)),heading,elt('p','',story.text(t.story)||'A moment to remember.'),read);
      if(owner){
        const actions=elt('div','actions');
        actions.append(btn('Edit','outline',()=>editTrip(t)),btn('Delete','outline',()=>deleteTrip(t)));
        body.append(actions);
      }
      article.append(image,body);grid.append(article);
    }
  }
  function setLiveStatus(available){
    liveReady=available;
    $('backupNotice').classList.toggle('hidden',available);
    $('backupMessage').textContent=saved?
      'Showing saved journeys. Live editing, likes and comments are temporarily unavailable.':
      'The live diary is temporarily unavailable.';
    $('adminOpen').disabled=!available&&hasLoaded;
  }
  function syncOwner(){
    const wasOwner=owner;
    owner=sessionOwner&&liveReady;
    $('adminBar').classList.toggle('hidden',!owner);
    $('adminOpen').textContent=owner?'Admin panel':'Admin sign in';
    $('readEdit').classList.toggle('hidden',!owner||!trips.some(t=>t.id===currentStoryId));
    if(!owner&&wasOwner){close('editorModal');close('moderationModal');}
  }
  async function load(){
    const generation=++loadGeneration;
    const backupPromise=getSavedJourneys();
    try{
      const {data,error}=await db.from('trips').select('id,title,destination,location,category,travel_date,created_at,story,photo_path,photo_url').order('travel_date',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}).abortSignal(AbortSignal.timeout(6000));
      if(error)throw error;
      const snapshot=await backupPromise;
      if(generation!==loadGeneration)return;
      saved=snapshot||saved;
      fallback=Object.values(saved?.images||{}).find(f=>localPhotoName.test(f));
      fallback=fallback?'./'+fallback:'';
      const hero=document.querySelector('.hero');
      if(hero&&fallback)hero.style.setProperty('--saved-hero','url("'+fallback+'")');
      trips=data||[];loadError='';hasLoaded=true;setLiveStatus(true);syncOwner();filters();render();route();
    }catch(e){
      const snapshot=await backupPromise;
      if(generation!==loadGeneration)return;
      saved=snapshot||saved;
      fallback=Object.values(saved?.images||{}).find(f=>localPhotoName.test(f));
      fallback=fallback?'./'+fallback:'';
      const hero=document.querySelector('.hero');
      if(hero&&fallback)hero.style.setProperty('--saved-hero','url("'+fallback+'")');
      trips=saved?.trips||[];
      loadError=saved?'':'Travel stories could not be loaded. Please try again later.';
      hasLoaded=true;setLiveStatus(false);syncOwner();filters();render();route();
      console.warn('Live travel stories unavailable; using published backup.');
    }
  }
  function updateSession(session){
    sessionOwner=session?.user?.id===cfg.WANDER_ADMIN_UID;
    syncOwner();render();
  }
  $('retryLive').onclick=()=>load();
  $('adminOpen').onclick=()=>{if(!liveReady){toast('The live diary is temporarily unavailable. Please try again later.');return;}owner?editTrip():open('loginModal');};
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!editorBusy||b.closest('dialog').id!=='editorModal')b.closest('dialog').close();});
  $('editorModal').addEventListener('cancel',e=>{if(editorBusy)e.preventDefault();});
  ['search','categoryFilter','locationFilter'].forEach(id=>$(id).addEventListener(id==='search'?'input':'change',render));
  $('loginForm').onsubmit=async e=>{
    e.preventDefault();const button=e.submitter;button.disabled=true;$('loginMsg').textContent='Signing in…';
    try{
      const {data,error}=await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});
      if(error)throw error;
      if(data.user?.id!==cfg.WANDER_ADMIN_UID){await db.auth.signOut();throw new Error('This account is not the diary administrator.');}
      $('loginForm').reset();$('loginMsg').textContent='';updateSession(data.session);close('loginModal');toast('Welcome back!');await load();
    }catch(err){$('loginMsg').textContent=err.message||'Unable to sign in.';}finally{button.disabled=false;}
  };
  $('logout').onclick=async()=>{const {error}=await db.auth.signOut();if(error){toast(error.message);return;}updateSession(null);await load();toast('Signed out.');};
  function setPreview(src){
    if(previewObjectUrl){URL.revokeObjectURL(previewObjectUrl);previewObjectUrl=null;}
    const img=$('photoPreview');img.classList.toggle('hidden',!src);if(src)img.src=src;else img.removeAttribute('src');
  }
  const textBlock = text => ({type:'text',text:text||''});
  const photoBlock = () => ({type:'photo',path:null,caption:'',file:null,preview:null});
  function releaseBlock(block){if(block?.preview){URL.revokeObjectURL(block.preview);block.preview=null;}}
  function releaseEditor(){editorBlocks.forEach(releaseBlock);editorBlocks=[];setPreview('');}
  function focusBlock(index,selector){
    requestAnimationFrame(()=>{const block=$('storyBlocks').querySelector('[data-index="'+index+'"]');block?.querySelector(selector)?.focus();});
  }
  function insertBlock(index,block){
    if(editorBusy)return;
    editorBlocks.splice(index,0,block);renderBlocks();
    focusBlock(index,block.type==='photo'?'input[type="file"]':'textarea');
  }
  function insertionRow(index){
    const row=elt('div','insert-row');
    row.append(btn('+ Paragraph','insert-btn',()=>insertBlock(index,textBlock(''))),btn('+ Add photo','insert-btn',()=>insertBlock(index,photoBlock())));
    return row;
  }
  function validateFile(file){
    if(!imageTypes[file.type]||file.size>maxPhoto||file.size===0)throw Error('Choose a JPG, PNG, WebP or GIF image up to 10 MB.');
  }
  function renderBlocks(){
    const container=$('storyBlocks');container.replaceChildren(insertionRow(0));
    editorBlocks.forEach((block,index)=>{
      const card=elt('section','story-block');card.dataset.index=index;
      const header=elt('div','block-head'),actions=elt('div','block-actions');
      header.append(elt('span','block-label',block.type==='text'?'Paragraph':'Photograph'));
      function move(delta){
        if(editorBusy)return;const next=index+delta;if(next<0||next>=editorBlocks.length)return;
        [editorBlocks[index],editorBlocks[next]]=[editorBlocks[next],editorBlocks[index]];renderBlocks();
      }
      const up=btn('Move up','block-action',()=>move(-1));up.disabled=index===0;
      const down=btn('Move down','block-action',()=>move(1));down.disabled=index===editorBlocks.length-1;
      const remove=btn('Remove','block-action danger',()=>{if(editorBusy)return;releaseBlock(block);editorBlocks.splice(index,1);if(!editorBlocks.length)editorBlocks.push(textBlock(''));renderBlocks();});
      if(block.type==='text'){
        const area=elt('textarea','');area.rows=4;area.placeholder='Write your travel memory…';area.value=block.text;area.setAttribute('aria-label','Story paragraph');area.addEventListener('input',()=>block.text=area.value);
        const insertAtCursor=btn('Photo at cursor','block-action',()=>{
          if(editorBusy)return;
          const pos=area.selectionEnd??block.text.length,before=area.value.slice(0,pos),after=area.value.slice(pos);
          const replacements=[];if(before)replacements.push(textBlock(before));const photoIndex=index+replacements.length;replacements.push(photoBlock());if(after)replacements.push(textBlock(after));else replacements.push(textBlock(''));
          editorBlocks.splice(index,1,...replacements);renderBlocks();focusBlock(photoIndex,'input[type="file"]');
        });
        actions.append(insertAtCursor,up,down,remove);header.append(actions);card.append(header,area);
      }else{
        actions.append(up,down,remove);header.append(actions);card.append(header);
        const src=block.preview||publicPhoto(block.path);
        if(src){const img=elt('img','inline-photo-preview');img.src=src;img.alt=block.caption||'Photo preview';card.append(img);}
        if(block.file||block.path)card.append(elt('p','photo-detail',block.file?block.file.name:'Saved photograph — choose a file below to replace it.'));
        const input=elt('input','photo-file');input.type='file';input.accept=Object.keys(imageTypes).join(',');input.setAttribute('aria-label',src?'Replace inline photograph':'Choose inline photograph');
        input.onchange=()=>{if(editorBusy)return;const file=input.files[0];if(!file)return;try{validateFile(file);}catch(err){input.value='';toast(err.message);return;}releaseBlock(block);block.file=file;block.preview=URL.createObjectURL(file);renderBlocks();};
        const caption=elt('label','caption-input','Caption (optional)'),field=elt('input','');field.type='text';field.maxLength=300;field.placeholder='A little detail about this moment';field.value=block.caption;field.oninput=()=>block.caption=field.value;caption.append(field);
        card.append(input,caption);
      }
      container.append(card,insertionRow(index+1));
    });
  }
  function editTrip(t){
    if(!owner||editorBusy)return;
    releaseEditor();$('tripForm').reset();$('tripId').value=t?.id||'';$('editorHeading').textContent=t?'Edit journey':'Add a journey';
    for(const [field,val] of Object.entries({title:t?.title,destination:t?.destination,location:t?.location,category:t?.category,tripDate:t?.travel_date,photo:t?.photo_url}))$(field).value=val||'';
    editorBlocks=story.decode(t?.story).map(b=>({...b, ...(b.type==='photo'?{file:null,preview:null}:{})}));
    if(!editorBlocks.length)editorBlocks.push(textBlock(''));renderBlocks();
    $('saveMsg').textContent='';setPreview(t?imageURL(t):'');$('removePhoto').closest('label').classList.toggle('hidden',!(t&&(t.photo_path||t.photo_url)));
    open('editorModal');
  }
  $('editorModal').addEventListener('close',()=>{if(!editorBusy)releaseEditor();});
  $('addTrip').onclick=()=>editTrip();
  $('photoFile').onchange=()=>{
    const file=$('photoFile').files[0];
    if(file){try{validateFile(file);}catch(err){$('photoFile').value='';toast(err.message);return;}if(previewObjectUrl)URL.revokeObjectURL(previewObjectUrl);previewObjectUrl=URL.createObjectURL(file);$('photoPreview').src=previewObjectUrl;$('photoPreview').classList.remove('hidden');$('removePhoto').checked=false;}
  };
  $('removePhoto').onchange=()=>{if($('removePhoto').checked){$('photoFile').value='';$('photo').value='';setPreview('');}};
  function tripPaths(t){return [t?.photo_path,...story.paths(t?.story)].filter(story.validPath);}
  function unusedPaths(paths,exceptId){
    const used=new Set(trips.filter(t=>t.id!==exceptId).flatMap(tripPaths));
    return [...new Set(paths.filter(story.validPath))].filter(path=>!used.has(path));
  }
  async function cleanup(paths){
    const unique=[...new Set(paths.filter(story.validPath))];if(!unique.length)return true;
    try{const {error}=await storage.remove(unique);if(error){console.error(error);return false;}return true;}catch(err){console.error(err);return false;}
  }
  async function deleteTrip(t){
    if(!owner||!window.confirm('Delete this journey permanently?'))return;
    const {data,error}=await db.from('trips').delete().eq('id',t.id).select('id');
    if(error||!data?.length){toast(error?.message||'Delete was not permitted.');return;}
    const ok=await cleanup(unusedPaths(tripPaths(t),t.id));if(storyId()===t.id)location.hash='journeys';
    await load();toast(ok?'Journey deleted.':'Journey deleted. Photo cleanup failed; remove it in Supabase Storage.');
  }
  function pendingUpload(file){
    validateFile(file);
    return {file,path:cfg.WANDER_ADMIN_UID+'/'+crypto.randomUUID()+'.'+imageTypes[file.type]};
  }
  $('tripForm').onsubmit=async e=>{
    e.preventDefault();if(!owner||editorBusy)return;
    const form=$('tripForm'),old=trips.find(t=>t.id===$('tripId').value),file=$('photoFile').files[0],remove=$('removePhoto').checked;
    const controls=[...form.querySelectorAll('button,input,textarea')].map(el=>[el,el.disabled]);
    editorBusy=true;controls.forEach(([el])=>el.disabled=true);
    let uploaded=[],committed=false,writeUncertain=false;
    try{
      $('saveMsg').textContent='Preparing story…';
      const record={title:$('title').value.trim(),destination:$('destination').value.trim(),location:$('location').value.trim(),category:$('category').value.trim(),travel_date:$('tripDate').value||null,story:'',photo_url:old?.photo_url||null,photo_path:old?.photo_path||null};
      if(!record.title||!record.destination||!record.location||!record.category)throw Error('Please fill in all required fields.');
      const url=$('photo').value.trim(),uploads=[];
      if(url&&!safeURL(url))throw Error('Use a valid HTTPS image URL.');
      if(remove){record.photo_url=null;record.photo_path=null;}
      else if(file){const upload=pendingUpload(file);uploads.push(upload);record.photo_path=upload.path;record.photo_url=null;}
      else if(url!==(old?.photo_url||'')){record.photo_url=url||null;record.photo_path=null;}
      const blocks=editorBlocks.map(block=>{
        if(block.type==='text')return {type:'text',text:block.text};
        if(block.file){const upload=pendingUpload(block.file);uploads.push(upload);return {type:'photo',path:upload.path,caption:block.caption};}
        if(!block.path)throw Error('Choose a file for each photograph, or remove that photo block.');
        return {type:'photo',path:block.path,caption:block.caption};
      });
      record.story=story.encode(blocks);
      if(record.story.length>30000)throw Error('This story is too long. Shorten some text or captions before publishing.');
      for(let i=0;i<uploads.length;i++){
        const {file,path}=uploads[i];$('saveMsg').textContent='Uploading photo '+(i+1)+' of '+uploads.length+'…';
        const {error}=await storage.upload(path,file,{contentType:file.type,upsert:false});
        if(error)throw error;uploaded.push(path);
      }
      $('saveMsg').textContent='Publishing story…';writeUncertain=true;
      const result=old?await db.from('trips').update(record).eq('id',old.id).select('id'):await db.from('trips').insert(record).select('id');
      if(result.error||!result.data?.length){
        // A definite client-side rejection cannot have committed. With a network/server error,
        // don't remove an uploaded image that a successfully committed story might reference.
        writeUncertain=!!result.error&&(!result.status||result.status>=500);
        throw result.error||Error('The journey could not be saved. Check your permission.');
      }
      committed=true;writeUncertain=false;
      const retained=new Set(tripPaths(record));
      const obsolete=tripPaths(old).filter(path=>!retained.has(path));
      const cleanupOk=await cleanup(unusedPaths(obsolete,old?.id));
      close('editorModal');releaseEditor();await load();
      toast(cleanupOk?'Journey published!':'Journey saved, but old photograph cleanup failed.');
    }catch(err){
      if(!committed&&!writeUncertain)await cleanup(uploaded);
      $('saveMsg').textContent=(err.message||'Unable to save journey.')+(writeUncertain?' Refresh and check your story before trying again.':'');
    }finally{editorBusy=false;controls.forEach(([el,wasDisabled])=>el.disabled=wasDisabled);}
  };
  db.auth.onAuthStateChange((_event,session)=>{updateSession(session);});
  db.auth.getSession().then(({data})=>updateSession(data.session)).catch(()=>updateSession(null));
  route();load();
})();

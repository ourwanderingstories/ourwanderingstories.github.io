/* Visitor interactions are separate from story editing and owner authentication. */
(function(root) {
  'use strict';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const guestKey = 'wander-notes-visitor-v1';
  function getVisitorId(store, generate) {
    try {
      const existing = store?.getItem(guestKey);
      if (UUID.test(existing || '')) return existing;
    } catch {}
    const generated = generate();
    try { store?.setItem(guestKey, generated); } catch {}
    return generated;
  }
  const normalizeReaction = data => ({
    count: Number.isSafeInteger(Number(data?.count)) ? Math.max(0, Number(data.count)) : 0,
    liked: data?.liked === true
  });
  const cleanComment = (name, body) => ({name: name.trim(), body: body.trim()});
  function validateComment({name, body}) {
    if (name.length > 60) return 'Please use a name of up to 60 characters.';
    if (!body.length || body.length > 1500) return 'Please enter a comment of 1–1500 characters.';
    return '';
  }
  const api = {getVisitorId, normalizeReaction, cleanComment, validateComment};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root?.document) return;
  const $ = id => root.document.getElementById(id);
  const make = (tag, cls, text) => {
    const node = root.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const hide = (id, value) => $(id).classList.toggle('hidden', value);
  const stamp = date => new Date(date).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  const rowsPerPage = 25;

  function create({db, getOwner, getTrips, toast}) {
    let store;
    try { store = root.localStorage; } catch {}
    const visitor = getVisitorId(store, () => root.crypto.randomUUID());
    let active = null, generation = 0, commentRequest = 0, likeRequest = 0;
    let reaction = {count:0, liked:false}, likeReady = false, likeBusy = false;
    let comments = [], commentsTotal = 0, commentsBusy = false, commentSubmitting = false;
    let moderationGeneration=0, moderationRows=[], moderationTotal=0, moderationBusy=false, moderationAction=false;
    const commentColumns = 'id,trip_id,display_name,body,approved,created_at';
    const onStory = (id, g) => active === id && generation === g;

    function drawReaction() {
      $('storyLike').disabled = !likeReady || likeBusy;
      $('storyLike').setAttribute('aria-pressed', String(reaction.liked));
      $('likeHeart').textContent = reaction.liked ? '♥' : '♡';
      $('likeLabel').textContent = reaction.liked ? 'Liked' : 'Like';
      $('likeCount').textContent = likeReady ? String(reaction.count) : '—';
    }
    async function loadReaction() {
      if (!active) return;
      const id=active, g=generation, request=++likeRequest;
      likeReady=false; drawReaction(); $('likeMessage').textContent='';
      try {
        const {data,error}=await db.rpc('get_story_reactions',{p_trip_id:id,p_visitor:visitor});
        if (error) throw error;
        if (!onStory(id,g) || request!==likeRequest) return;
        reaction=normalizeReaction(data); likeReady=true; drawReaction();
      } catch(error) {
        if (!onStory(id,g) || request!==likeRequest) return;
        $('likeMessage').replaceChildren(make('span','','Likes could not be loaded. '), retryButton('Try again',loadReaction));
      }
    }
    function retryButton(label, action) {const b=make('button','text-button',label);b.type='button';b.onclick=action;return b;}
    $('storyLike').onclick=async()=>{
      if(!active||!likeReady||likeBusy)return;
      const id=active,g=generation, request=++likeRequest, desired=!reaction.liked;
      likeBusy=true;drawReaction();$('likeMessage').textContent='';
      try {
        const {data,error}=await db.rpc('set_story_like',{p_trip_id:id,p_visitor:visitor,p_liked:desired});
        if(error)throw error;
        if(!onStory(id,g)||request!==likeRequest)return;
        reaction=normalizeReaction(data);
      }catch(error){
        if(onStory(id,g)&&request===likeRequest){
          $('likeMessage').textContent='Your like could not be confirmed. Please try again.';
          // Re-check an uncertain request instead of showing a fictitious count.
          likeReady=false;
          $('likeMessage').append(' ',retryButton('Refresh likes',loadReaction));
        }
      }finally{
        if(onStory(id,g)&&request===likeRequest){likeBusy=false;drawReaction();}
      }
    };

    function commentCard(row){
      const item=make('article','reader-comment');
      const top=make('div','reader-comment-meta');
      top.append(make('strong','',row.display_name||'Guest'),make('time','',stamp(row.created_at)));
      top.lastChild.dateTime=row.created_at;
      item.append(top,make('p','',row.body)); return item;
    }
    function drawComments(){
      $('commentCount').textContent=String(commentsTotal);
      $('commentList').replaceChildren(...comments.map(commentCard));
      if(!comments.length)$('commentList').append(make('p','comment-empty','No comments yet. Be the first to leave a note.'));
      hide('moreComments',comments.length>=commentsTotal);
    }
    async function loadComments(append=false){
      if(!active || (append&&commentsBusy))return;
      const id=active,g=generation,request=++commentRequest;
      commentsBusy=true; $('moreComments').disabled=true;
      if(!append)$('commentList').replaceChildren(make('p','comment-empty','Loading comments…'));
      try{
        const from=append?comments.length:0;
        const {data,error,count}=await db.from('story_comments').select(commentColumns,{count:'exact'})
          .eq('trip_id',id).eq('approved',true)
          .order('created_at',{ascending:false}).order('id',{ascending:false})
          .range(from,from+rowsPerPage-1);
        if(error)throw error;
        if(!onStory(id,g)||request!==commentRequest)return;
        const merged=append?[...comments,...(data||[])]:data||[];
        comments=[...new Map(merged.map(item=>[item.id,item])).values()];
        commentsTotal=count??comments.length;drawComments();
      }catch(error){
        if(onStory(id,g)&&request===commentRequest){
          if(!append){$('commentCount').textContent='—';$('commentList').replaceChildren(make('p','comment-empty','Comments could not be loaded. Please refresh.'));hide('moreComments',true);}
          else toast('More comments could not be loaded. Try again.');
        }
      }finally{
        if(onStory(id,g)&&request===commentRequest){commentsBusy=false;$('moreComments').disabled=false;}
      }
    }
    $('refreshComments').onclick=()=>loadComments();
    $('moreComments').onclick=()=>loadComments(true);
    $('jumpComments').onclick=()=>{
      $('storyComments').scrollIntoView({behavior:'smooth',block:'start'});
      $('commentsHeading').focus({preventScroll:true});
    };
    $('commentForm').onsubmit=async event=>{
      event.preventDefault();
      if(!active||commentSubmitting)return;
      const id=active,g=generation;
      const value=cleanComment($('commentName').value,$('commentBody').value);
      const issue=validateComment(value);
      const msg=$('commentMessage');msg.classList.remove('success');
      if(issue){msg.textContent=issue;return;}
      if($('commentWebsite').value){msg.textContent='Unable to submit comment. Please try again.';return;}
      commentSubmitting=true;
      $('postComment').disabled=true;msg.textContent='Submitting your comment…';
      try{
        const {data,error}=await db.rpc('submit_story_comment',{p_trip_id:id,p_visitor:visitor,p_name:value.name,p_body:value.body});
        if(error)throw error;
        if(data!==true)throw Error('Comment submission could not be confirmed.');
        if(!onStory(id,g))return;
        $('commentBody').value='';msg.textContent='Thank you! Your comment is awaiting approval.';msg.classList.add('success');
      }catch(error){
        if(onStory(id,g)){
          msg.textContent=error?.code==='22023'?error.message:'Your comment could not be submitted. Please try again.';
        }
      }finally{
        if(onStory(id,g)){commentSubmitting=false;$('postComment').disabled=false;}
      }
    };

    function hideStory(){
      active=null;generation++;hide('storyReactions',true);hide('storyComments',true);
    }
    function show(id){
      if(active===id)return;
      active=id;generation++;
      reaction={count:0,liked:false};likeReady=false;likeBusy=false;
      comments=[];commentsTotal=0;commentsBusy=false;commentSubmitting=false;
      $('commentForm').reset();$('commentMessage').textContent='';$('commentMessage').classList.remove('success');
      $('postComment').disabled=false;$('commentCount').textContent='—';hide('moreComments',true);
      hide('storyReactions',false);hide('storyComments',false);
      drawReaction();void loadReaction();void loadComments();
    }

    const moderationOpen=()=>getOwner()&&$('moderationModal').open;
    const tripTitle=id=>getTrips().find(t=>t.id===id)?.title||'Journey';
    function drawModeration(){
      const list=$('moderationList');
      list.replaceChildren();
      if(!moderationRows.length)list.append(make('p','comment-empty','No comments in this view.'));
      for(const row of moderationRows){
        const card=commentCard(row), context=make('div','moderation-context');
        context.append(make('span','',tripTitle(row.trip_id)),make('span','comment-status '+(row.approved?'published':'pending'),row.approved?'Published':'Awaiting approval'));
        card.prepend(context);
        const actions=make('div','moderation-actions');
        const toggle=retryButton(row.approved?'Unpublish':'Approve',()=>moderate(row, 'toggle'));
        toggle.className=row.approved?'outline':'solid';
        const remove=retryButton('Delete',()=>moderate(row,'delete'));remove.className='outline comment-delete';
        actions.append(toggle,remove);card.append(actions);list.append(card);
      }
      hide('moreModeration',moderationRows.length>=moderationTotal);
    }
    async function loadModeration(append=false){
      if(!moderationOpen()||moderationAction||(append&&moderationBusy))return;
      const g=++moderationGeneration, filter=$('moderationFilter').value;
      moderationBusy=true;$('moreModeration').disabled=true;hide('moreModeration',true);
      $('moderationMessage').textContent='';
      if(!append)$('moderationList').replaceChildren(make('p','comment-empty','Loading comments…'));
      try{
        const from=append?moderationRows.length:0;
        let query=db.from('story_comments').select(commentColumns,{count:'exact'});
        if(filter!=='all')query=query.eq('approved',filter==='approved');
        const {data,error,count}=await query.order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,from+rowsPerPage-1);
        if(error)throw error;
        if(!moderationOpen()||g!==moderationGeneration)return;
        const merged=append?[...moderationRows,...(data||[])]:data||[];
        moderationRows=[...new Map(merged.map(row=>[row.id,row])).values()];
        moderationTotal=count??moderationRows.length;drawModeration();
      }catch(error){
        if(moderationOpen()&&g===moderationGeneration){
          $('moderationMessage').textContent='Unable to load comments. Please refresh.';
          if(!append)$('moderationList').replaceChildren();
        }
      }finally{if(g===moderationGeneration){moderationBusy=false;$('moreModeration').disabled=false;}}
    }
    async function moderate(row,action){
      if(!moderationOpen()||moderationAction||moderationBusy)return;
      if(action==='delete'&&!root.confirm('Permanently delete this comment?'))return;
      moderationAction=true;
      const controls=[...$('moderationModal').querySelectorAll('button,select')].filter(e=>!e.classList.contains('close'));
      controls.forEach(e=>e.disabled=true);
      try{
        const result=action==='delete'
          ?await db.from('story_comments').delete().eq('id',row.id).select('id')
          :await db.from('story_comments').update({approved:!row.approved}).eq('id',row.id).select('id');
        if(result.error||!result.data?.length)throw result.error||Error('Permission denied.');
        toast(action==='delete'?'Comment deleted.':row.approved?'Comment unpublished.':'Comment approved.');
        if(active===row.trip_id)void loadComments();
      }catch(error){toast('Unable to update the comment. Please try again.');}
      finally{
        controls.forEach(e=>e.disabled=false);moderationAction=false;
        if(moderationOpen())void loadModeration();
      }
    }
    $('manageComments').onclick=()=>{
      if(!getOwner())return;
      if(!$('moderationModal').open)$('moderationModal').showModal();
      $('moderationFilter').value='pending';moderationRows=[];moderationTotal=0;
      void loadModeration();
    };
    $('moderationFilter').onchange=()=>loadModeration();
    $('refreshModeration').onclick=()=>loadModeration();
    $('moreModeration').onclick=()=>loadModeration(true);
    $('moderationModal').addEventListener('close',()=>{moderationGeneration++;moderationBusy=false;moderationRows=[];moderationTotal=0;$('moderationList').replaceChildren();});
    return {show, hide:hideStory};
  }
  root.WanderEngagement = {...api,create};
})(typeof window !== 'undefined' ? window : null);

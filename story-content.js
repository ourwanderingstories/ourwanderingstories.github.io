/* Versioned text storage keeps legacy plain-text journeys readable without a migration. */
(function(root){
  'use strict';
  const prefix='WANDER_NOTES_STORY_V1\n';
  const validPath=path=>typeof path==='string'&&/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif)$/i.test(path);
  function decode(story){
    const raw=typeof story==='string'?story:'';
    if(raw.startsWith(prefix)){
      try{
        const doc=JSON.parse(raw.slice(prefix.length));
        if(doc.version===1&&Array.isArray(doc.blocks)&&doc.blocks.every(b=>b&&(
          b.type==='text'&&typeof b.text==='string'||
          b.type==='photo'&&validPath(b.path)&&typeof b.caption==='string'
        )))return doc.blocks.map(b=>b.type==='text'?{type:'text',text:b.text}:{type:'photo',path:b.path,caption:b.caption});
      }catch{}
    }
    return raw ? raw.replace(/\r\n/g,'\n').split('\n\n').map(text=>({type:'text',text})) : [];
  }
  function encode(blocks){
    const clean=blocks.map(b=>{
      if(b.type==='text')return {type:'text',text:String(b.text??'')};
      if(b.type==='photo'&&validPath(b.path))return {type:'photo',path:b.path,caption:String(b.caption??'')};
      throw new Error('Please choose a file for each photograph, or remove the empty photo block.');
    });
    if(clean.some(b=>b.type==='photo'))return prefix+JSON.stringify({version:1,blocks:clean});
    return clean.map(b=>b.text).join('\n\n');
  }
  const text=story=>decode(story).map(b=>b.type==='text'?b.text:b.caption).filter(Boolean).join('\n\n');
  const paths=story=>decode(story).filter(b=>b.type==='photo').map(b=>b.path);
  const api={decode,encode,text,paths,validPath};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WanderStory=api;
})(typeof globalThis==='undefined'?this:globalThis);

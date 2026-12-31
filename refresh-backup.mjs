/* Export public diary content only. No admin login, secrets, or private records. */
import { readFile, writeFile, rename, mkdtemp, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const story = require('./story-content.js');
const config = JSON.parse((await readFile(join(root,'config.js'),'utf8')).match(/window\.WANDER_CONFIG\s*=\s*(\{.*\});/s)[1]);
const base = new URL(config.SUPABASE_URL);
if (base.protocol !== 'https:') throw Error('Expected an HTTPS service URL');
const fields = 'id,title,destination,location,category,travel_date,created_at,story,photo_path,photo_url';
const trips = [];
let previous = null;
try { previous=JSON.parse(await readFile(join(root,'stories-backup.json'),'utf8')); } catch {}
const temp = await mkdtemp(join(root,'.refresh-'));
try {
  for(let offset=0;;offset+=100) {
    const url = new URL('/rest/v1/trips',base);
    for(const [key,val] of Object.entries({select:fields,order:'travel_date.desc.nullslast,created_at.desc,id.asc',limit:'100',offset:String(offset)})) url.searchParams.set(key,val);
    const res=await fetch(url,{headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(30000)});
    if(!res.ok)throw Error('Could not read public journeys: HTTP '+res.status);
    const page=await res.json();
    if(!Array.isArray(page))throw Error('Unexpected journey response');
    trips.push(...page);
    if(page.length<100)break;
  }
  const paths=new Set(trips.flatMap(t=>[t.photo_path,...story.paths(t.story)].filter(Boolean)));
  const images={};
  const namePattern=/^photo-[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif)$/i;
  const staged=[];
  for(const path of paths) {
    if(!story.validPath(path))throw Error('Unexpected image path');
    const file='photo-'+path.split('/').pop();
    if(Object.values(images).includes(file))throw Error('Duplicate photo filename');
    images[path]=file;
    if(previous?.images?.[path]===file&&(await stat(join(root,file)).catch(()=>null))?.size>0)continue;
    const response=await fetch(new URL('/storage/v1/object/public/trip-photos/'+path,base),{signal:AbortSignal.timeout(30000)});
    if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error('Photo could not be fetched: '+file);
    const data=new Uint8Array(await response.arrayBuffer());
    if(!data.length||data.length>24*1024*1024)throw Error('Photo exceeds allowed size or is empty: '+file);
    await writeFile(join(temp,file),data);
    staged.push(file);
  }
  await writeFile(join(temp,'stories-backup.json'),JSON.stringify({version:1,exportedAt:new Date().toISOString(),trips,images},null,2)+'\n');
  for(const file of staged)await rename(join(temp,file),join(root,file));
  await rename(join(temp,'stories-backup.json'),join(root,'stories-backup.json'));
  const keep=new Set(Object.values(images));
  for(const file of Object.values(previous?.images||{}))if(namePattern.test(file)&&!keep.has(file))await rm(join(root,file),{force:true});
  console.log('Saved '+trips.length+' public journeys and '+paths.size+' photos.');
} finally {await rm(temp,{recursive:true,force:true});}

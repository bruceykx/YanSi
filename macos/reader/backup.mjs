const CHUNK=384*1024;
const decoder=new TextDecoder('utf-8',{fatal:true});
const HASH_CHUNK=8*1024*1024;
const U32=0xffffffff,U16=0xffff;
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0});
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function fingerprint(blob){
 const hashes=[];let crc=0xffffffff;
 for(let offset=0;offset<blob.size;offset+=HASH_CHUNK){
  const bytes=new Uint8Array(await blob.slice(offset,offset+HASH_CHUNK).arrayBuffer());
  hashes.push(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
  for(const b of bytes)crc=(crc>>>8)^crcTable[(crc^b)&255];
 }
 const packed=new Uint8Array(hashes.length*32);hashes.forEach((hash,i)=>packed.set(hash,i*32));
 return {sha256:hex(new Uint8Array(await crypto.subtle.digest('SHA-256',packed))),crc:(crc^0xffffffff)>>>0};
}
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const set64=(v,i,n)=>v.setBigUint64(i,BigInt(n),true);
const get64=(v,i)=>{const n=v.getBigUint64(i,true);if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('备份长度超出可读取范围。');return Number(n)};
function zip64Extra(values){
 if(!values.length)return new Uint8Array();
 const b=new Uint8Array(4+8*values.length),v=view(b);v.setUint16(0,1,true);v.setUint16(2,8*values.length,true);values.forEach((n,i)=>set64(v,4+i*8,n));return b;
}
async function portableZip(entries){
 const local=[],central=[];let offset=0,centralLength=0;
 const encoder=new TextEncoder();
 for(const [name,blob,crc] of entries){
  const n=encoder.encode(name),large=blob.size>=U32,far=offset>=U32;
  const extra=zip64Extra(large?[blob.size,blob.size]:[]);
  const localBytes=new Uint8Array(30+n.length+extra.length),l=view(localBytes);
  l.setUint32(0,0x04034b50,true);l.setUint16(4,large?45:20,true);l.setUint16(6,0x800,true);l.setUint16(12,33,true);l.setUint32(14,crc,true);
  l.setUint32(18,large?U32:blob.size,true);l.setUint32(22,large?U32:blob.size,true);l.setUint16(26,n.length,true);l.setUint16(28,extra.length,true);
  localBytes.set(n,30);localBytes.set(extra,30+n.length);local.push(localBytes,blob);
  const centralExtra=zip64Extra([...(large?[blob.size,blob.size]:[]),...(far?[offset]:[])]);
  const centralBytes=new Uint8Array(46+n.length+centralExtra.length),c=view(centralBytes);
  c.setUint32(0,0x02014b50,true);c.setUint16(4,45,true);c.setUint16(6,large||far?45:20,true);c.setUint16(8,0x800,true);c.setUint16(14,33,true);c.setUint32(16,crc,true);c.setUint32(20,large?U32:blob.size,true);c.setUint32(24,large?U32:blob.size,true);c.setUint16(28,n.length,true);c.setUint16(30,centralExtra.length,true);c.setUint32(42,far?U32:offset,true);
  centralBytes.set(n,46);centralBytes.set(centralExtra,46+n.length);central.push(centralBytes);
  centralLength+=centralBytes.length;offset+=localBytes.length+blob.size;
  if(!Number.isSafeInteger(offset+centralLength))throw Error('备份长度超出可写入范围。');
 }
 const count=entries.length,extended=count>=U16||offset>=U32||centralLength>=U32;
 const end=new Uint8Array(22),e=view(end);e.setUint32(0,0x06054b50,true);e.setUint16(8,extended?U16:count,true);e.setUint16(10,extended?U16:count,true);e.setUint32(12,extended?U32:centralLength,true);e.setUint32(16,extended?U32:offset,true);
 const suffix=[];
 if(extended){
  const b=new Uint8Array(56),v=view(b);v.setUint32(0,0x06064b50,true);set64(v,4,44);v.setUint16(12,45,true);v.setUint16(14,45,true);set64(v,24,count);set64(v,32,count);set64(v,40,centralLength);set64(v,48,offset);
  const loc=new Uint8Array(20),q=view(loc);q.setUint32(0,0x07064b50,true);set64(q,8,offset+centralLength);q.setUint32(16,1,true);suffix.push(b,loc);
 }
 return new Blob([...local,...central,...suffix,end],{type:'application/zip'});
}
function parseExtra(bytes,needs){
 if(!needs.some(Boolean))return [];
 const v=view(bytes);let i=0;
 while(i+4<=bytes.length){
  const tag=v.getUint16(i,true),len=v.getUint16(i+2,true);i+=4;
  if(i+len>bytes.length)throw Error('ZIP64 扩展损坏。');
  if(tag===1){let j=i;return needs.map(needed=>{if(!needed)return null;if(j+8>i+len)throw Error('ZIP64 扩展缺少长度。');const n=get64(v,j);j+=8;return n})}
  i+=len;
 }
 throw Error('ZIP64 扩展缺失。');
}
const jsonBlob=value=>new Blob([JSON.stringify(value)],{type:'application/json'});
const safeId=/^[a-f0-9]{32}$/;
const sha=/^[a-f0-9]{64}$/;
const portableName=name=>{
 let value=String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/g,'').replace(/^\.+/,'')||'附件';
 if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value))value='_'+value;
 return value;
};
function bytes64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
function from64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
async function nativeRead(call,asset){
 const parts=[];
 for(let offset=0;offset<asset.size;offset+=CHUNK){
  const bytes=from64(await call('backupRead',{asset:asset.key,offset,count:Math.min(CHUNK,asset.size-offset)}));
  if(bytes.length!==Math.min(CHUNK,asset.size-offset))throw Error('论文附件读取不完整。');
  parts.push(bytes);
 }
 return new Blob(parts);
}
async function nativeWrite(call,action,asset,blob,token){
 for(let offset=0;offset<blob.size;offset+=CHUNK){
  const bytes=new Uint8Array(await blob.slice(offset,offset+CHUNK).arrayBuffer());
  await call(action,{token,asset,offset,chunk:bytes64(bytes)});
 }
}
export async function readDraftFiles(drafts,call){
 const managed=drafts.filter(d=>d.managed);
 if(!managed.length)return [];
 const catalog=await call('backupCatalog',{drafts:managed});
 const files=[];
 for(const draft of managed){
  const asset=catalog.assets.find(a=>a.kind==='draft'&&a.id===draft.id);
  if(!asset)throw Error('找不到初稿文件：'+draft.name);
  files.push([draft,await nativeRead(call,asset)]);
 }
 return files;
}
export async function createBackup({state,call,progress=()=>{}}){
 const entries=[],files=[];
 const add=async(path,blob)=>{const {sha256,crc}=await fingerprint(blob);files.push({path,size:blob.size,sha256});entries.push([path,blob,crc]);};
 const workspace={...state,ideas:[]};delete workspace.attachmentFormat;delete workspace.restoreToken;
 let i=0;
 for(const idea of state.ideas){
  const row={...idea,files:[]};workspace.ideas.push(row);
  for(const {blob,...metadata} of idea.files){
   const path='ideas/'+(++i)+'.bin';await add(path,blob);row.files.push({...metadata,mediaType:blob.type,path});
  }
 }
 const drafts=state.ideas.flatMap(idea=>(idea.drafts??[]).filter(d=>d.managed));
 const papers=await call('backupCatalog',{drafts});
 for(const asset of papers.assets){
  progress('正在备份论文附件…');
  await add('papers/'+asset.key+'.bin',await nativeRead(call,asset));
 }
 await add('workspace.json',jsonBlob(workspace));await add('papers.json',jsonBlob(papers));
 const manifest={format:'org.yansi.portable-workspace',version:1,integrity:'sha256-chunks-8MiB',created:new Date().toISOString(),files};
 const manifestBlob=jsonBlob(manifest),{crc}=await fingerprint(manifestBlob);
 return portableZip([['manifest.json',manifestBlob,crc],...entries]);
}
// Backups produced by YanSi use uncompressed ZIP entries. Read the central
// directory and validate entry names, size and hashes before applying changes.
async function readArchive(blob){
 const tail=new Uint8Array(await blob.slice(Math.max(0,blob.size-65557)).arrayBuffer());
 const v=new DataView(tail.buffer);let e=tail.length-22;
 for(;e>=0;e--)if(v.getUint32(e,true)===0x06054b50&&e+22+v.getUint16(e+20,true)===tail.length)break;
 if(e<0||v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error('不是有效的研思备份 ZIP。');
 let count=v.getUint16(e+10,true),size=v.getUint32(e+12,true),offset=v.getUint32(e+16,true),endPosition=blob.size-tail.length+e;
 if(v.getUint16(e+8,true)!==count)throw Error('备份索引无效。');
 if(count===U16||size===U32||offset===U32){
  if(endPosition<76)throw Error('ZIP64 索引缺失。');
  const locator=new DataView(await blob.slice(endPosition-20,endPosition).arrayBuffer());
  if(locator.getUint32(0,true)!==0x07064b50||locator.getUint32(4,true)!==0||locator.getUint32(16,true)!==1)throw Error('ZIP64 索引无效。');
  const z=get64(locator,8);if(z+56!==endPosition-20)throw Error('ZIP64 目录位置无效。');
  const record=new DataView(await blob.slice(z,z+56).arrayBuffer());
  if(record.getUint32(0,true)!==0x06064b50||get64(record,4)!==44||record.getUint32(16,true)||record.getUint32(20,true))throw Error('ZIP64 目录无效。');
  count=get64(record,32);if(get64(record,24)!==count)throw Error('ZIP64 文件数无效。');size=get64(record,40);offset=get64(record,48);endPosition=z;
 }
 if(offset+size!==endPosition||size>64*1024*1024)throw Error('备份索引无效。');
 const central=new Uint8Array(await blob.slice(offset,offset+size).arrayBuffer()),c=new DataView(central.buffer),entries=new Map();
 let pos=0;
 for(let i=0;i<count;i++){
  if(pos+46>size||c.getUint32(pos,true)!==0x02014b50)throw Error('备份目录损坏。');
  const flags=c.getUint16(pos+8,true),method=c.getUint16(pos+10,true),n=c.getUint16(pos+28,true),extra=c.getUint16(pos+30,true),comment=c.getUint16(pos+32,true);
  let length=c.getUint32(pos+24,true),packed=c.getUint32(pos+20,true),start=c.getUint32(pos+42,true);
  if(method!==0||(flags&~0x800)!==0||pos+46+n+extra+comment>size)throw Error('备份包含不支持的压缩方式或条目。请使用研思原始备份。');
  const needs=[length===U32,packed===U32,start===U32],extended=parseExtra(central.subarray(pos+46+n,pos+46+n+extra),needs);
  if(needs[0])length=extended[0];if(needs[1])packed=extended[1];if(needs[2])start=extended[2];
  if(length!==packed)throw Error('备份文件长度不一致。');
  const name=decoder.decode(central.subarray(pos+46,pos+46+n));pos+=46+n+extra+comment;
  if(!/^(manifest\.json|workspace\.json|papers\.json|ideas\/[1-9][0-9]*\.bin|papers\/[a-f0-9]{32}\.bin)$/.test(name)||entries.has(name)||start+30>offset)throw Error('备份含无效或重复的文件路径。');
  const local=new DataView(await blob.slice(start,start+30).arrayBuffer());
  if(local.getUint32(0,true)!==0x04034b50||local.getUint16(6,true)!==flags||local.getUint16(8,true)!==method)throw Error('备份文件头损坏。');
  const localName=local.getUint16(26,true),localExtra=local.getUint16(28,true),from=start+30+localName+localExtra;
  let u=local.getUint32(22,true),p=local.getUint32(18,true);
  if(from>offset)throw Error('备份文件边界无效。');
  const localNeeds=[u===U32,p===U32],localValues=parseExtra(new Uint8Array(await blob.slice(start+30+localName,from).arrayBuffer()),localNeeds);
  if(localNeeds[0])u=localValues[0];if(localNeeds[1])p=localValues[1];if(u!==length||p!==length)throw Error('备份文件头长度不一致。');
  if(from+length>offset||decoder.decode(new Uint8Array(await blob.slice(start+30,start+30+localName).arrayBuffer()))!==name)throw Error('备份文件边界或路径不一致。');
  entries.set(name,blob.slice(from,from+length));
 }
 if(pos!==size)throw Error('备份目录长度不一致。');
 return entries;
}
function assert(condition,message){if(!condition)throw Error(message)}
function object(value){return value&&typeof value==='object'&&!Array.isArray(value)}
const validId=id=>typeof id==='number'&&Number.isFinite(id)||typeof id==='string'&&id.length>0&&id.length<=200;
function validatePapers(papers,entries){
 assert(object(papers)&&Array.isArray(papers.records)&&Array.isArray(papers.assets),'论文数据结构无效。');
 const assets=new Map(),used=new Set(),ids=new Set(),nodes=new Set(),names=new Map();
 for(const a of papers.assets){
  assert(object(a)&&safeId.test(a.key)&&!assets.has(a.key)&&['attachment','cover','draft'].includes(a.kind)&&Number.isSafeInteger(a.size)&&a.size>=0,'论文附件索引无效。');
  assert(entries.get('papers/'+a.key+'.bin')?.size===a.size,'论文附件缺失。');
  if(a.kind==='attachment'||a.kind==='draft')assert(safeId.test(a.id)&&typeof a.name==='string'&&a.name.length>0,'论文附件标识无效。');
  if(a.kind==='cover')assert(/^(manuscript-)?[a-f0-9]{32}\.png$/.test(a.name),'论文封面标识无效。');
  const key=a.kind==='draft'?'draft:'+a.id:a.kind==='cover'?a.name:a.id;assert(!names.has(key),'论文附件重复。');names.set(key,a);assets.set(a.key,a);
 }
 const categories=['手稿','数据包','Cover Letter','审稿意见','返修回复','补充材料','其他','见刊 PDF'];
 const stages=['待投稿','在审','返修','拒绝','待转投','已录用','已发表'];
 for(const p of papers.records){
  assert(object(p)&&safeId.test(p.id)&&!ids.has(p.id)&&typeof p.title==='string'&&typeof p.authors==='string'&&Array.isArray(p.nodes)&&p.nodes.length>0,'论文记录无效。');ids.add(p.id);
  for(const n of p.nodes){
   assert(object(n)&&safeId.test(n.nodeId)&&!nodes.has(n.nodeId)&&stages.includes(n.stage)&&/^\d{4}-\d{2}-\d{2}$/.test(n.date)&&!isNaN(Date.parse(n.date))&&object(n.files),'论文投稿节点无效。');nodes.add(n.nodeId);
   for(const [category,files] of Object.entries(n.files)){
    assert(categories.includes(category)&&Array.isArray(files),'论文附件类别无效。');
    for(const file of files){
     const asset=names.get(file.id);assert(asset?.kind==='attachment'&&asset.name===file.name,'论文附件关联无效。');used.add(asset.key);
     file.name=portableName(file.name);
    }
   }
  }
 }
 for(const a of assets.values()){
  if(a.kind==='attachment'){assert(used.has(a.key),'存在没有关联的论文附件。');a.name=portableName(a.name)}
  else if(a.kind==='cover')assert(a.name.startsWith('manuscript-')?ids.has(a.name.slice(11,-4)):nodes.has(a.name.slice(0,-4)),'封面没有对应论文。');
 }
}
export async function inspectBackup(blob,progress=()=>{}){
 const entries=await readArchive(blob);
 const read=async name=>{const value=entries.get(name);assert(value,'缺少 '+name);return JSON.parse(await value.text())};
 const manifest=await read('manifest.json');
 assert(manifest.format==='org.yansi.portable-workspace'&&manifest.version===1&&manifest.integrity==='sha256-chunks-8MiB'&&Array.isArray(manifest.files),'备份版本不兼容。');
 const seen=new Set();
 for(const item of manifest.files){
  assert(object(item)&&item.path!=='manifest.json'&&!seen.has(item.path)&&sha.test(item.sha256)&&Number.isSafeInteger(item.size)&&item.size>=0,'备份清单无效。');
  const content=entries.get(item.path);assert(content&&content.size===item.size,'备份缺失文件：'+item.path);
  progress('正在检查备份完整性…');assert((await fingerprint(content)).sha256===item.sha256,'备份校验失败：'+item.path);seen.add(item.path);
 }
 assert(seen.size+1===entries.size,'备份中存在未登记文件。');
 const workspace=await read('workspace.json'),papers=await read('papers.json');
 assert(object(workspace)&&Array.isArray(workspace.ideas),'思路磁贴数据无效。');
 const ideaIds=new Set(),fileIds=new Set(),paths=new Set();
 for(const idea of workspace.ideas){
  assert(object(idea)&&validId(idea.id)&&!ideaIds.has(String(idea.id))&&typeof idea.title==='string'&&typeof idea.origin==='string'&&Array.isArray(idea.groups)&&Array.isArray(idea.files),'思路磁贴结构无效。');ideaIds.add(String(idea.id));
  for(const file of idea.files){
   assert(object(file)&&validId(file.id)&&!fileIds.has(String(file.id))&&typeof file.name==='string'&&['origin','support','refs'].includes(file.section)&&typeof file.note==='string'&&typeof file.group==='string'&&/^ideas\/[1-9][0-9]*\.bin$/.test(file.path)&&entries.has(file.path)&&!paths.has(file.path),'磁贴文件关联无效。');
   fileIds.add(String(file.id));paths.add(file.path);file.blob=new Blob([entries.get(file.path)],{type:file.mediaType||''});delete file.path;delete file.mediaType;
  }
 }
 assert([...entries.keys()].filter(name=>name.startsWith('ideas/')).length===paths.size,'存在未关联的磁贴附件。');
 validatePapers(papers,entries);
 const drafts=new Map(papers.assets.filter(a=>a.kind==='draft').map(a=>[a.id,a]));
 for(const idea of workspace.ideas)for(const draft of idea.drafts??[]){
  if(!draft.managed)continue;
  const a=drafts.get(draft.id);
  assert(a&&a.name===draft.name&&/\.(docx|doc)$/i.test(a.name),'初稿文件关联无效。');
  a.name=portableName(a.name);draft.name=a.name;drafts.delete(draft.id);
 }
 assert(drafts.size===0,'存在未关联的初稿文件。');
 assert([...entries.keys()].filter(name=>name.startsWith('papers/')).length===papers.assets.length,'存在未关联的论文附件。');
 return {workspace,papers,entries,created:manifest.created};
}
export async function preserveBackup(call,blob){
 const token=crypto.randomUUID().replaceAll('-','');
 await call('backupStart',{token,size:blob.size});
 try{await nativeWrite(call,'backupChunk','',blob,token);return await call('backupFinish',{token})}
 catch(e){await call('backupCancel',{token}).catch(()=>{});throw e}
}
export async function restoreBackup({plan,call,token,replace,progress=()=>{}}){
 let staged=false,workspaceSaved=false;
 try{
  await call('restorePrepare',{token,records:plan.papers.records,assets:plan.papers.assets});staged=true;
  for(const asset of plan.papers.assets){
   progress('正在恢复论文附件…');await nativeWrite(call,'restoreChunk',asset.key,plan.entries.get('papers/'+asset.key+'.bin'),token);
  }
  await call('restoreSwap',{token});
  progress('正在恢复思路磁贴…');await replace({...plan.workspace,restoreToken:token});workspaceSaved=true;
  try{await call('restoreRecover',{token})}catch(error){const pending=new Error('数据已写入，清理迁移记录失败。请重新启动研思以完成恢复：'+error.message);pending.recoveryRequired=true;throw pending}
 }catch(e){
  if(staged&&!workspaceSaved)try{await call('restoreRecover',{token:''})}catch(rollbackError){const fatal=new Error('恢复失败，自动回滚尚未完成。请重新启动研思以继续恢复：'+rollbackError.message);fatal.recoveryRequired=true;throw fatal}
  throw e;
 }
}


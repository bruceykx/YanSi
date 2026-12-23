const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const id=/^[a-f0-9]{32}$/;
const cover=/^(manuscript-)?[a-f0-9]{32}\.png$/;
const unsafe=/[<>:"/\\|?*\x00-\x1f]/;
const categories=['手稿','数据包','Cover Letter','审稿意见','返修回复','补充材料','其他','见刊 PDF'];
const stages=['待投稿','在审','返修','拒绝','待转投','已录用','已发表'];
const check=(ok,text)=>{if(!ok)throw Error(text)};
const tokenValue=value=>{check(typeof value==='string'&&id.test(value),'迁移标识无效。');return value};
const exists=async p=>{try{await fs.access(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
const validName=name=>typeof name==='string'&&name.length>0&&name!=='.'&&name!=='..'&&!unsafe.test(name)&&!/[. ]$/.test(name)&&!/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name);
class PortablePaperTransfer{
 constructor(root){
  this.root=root;this.staging=root+'.restore';this.previous=root+'.previous';this.journal=root+'.restore-token';this.backups=path.join(path.dirname(root),'Backups');this.reads=new Map();
 }
 assetPath(root,asset){
  if(asset.kind==='cover'){check(cover.test(asset.name),'封面无效。');return path.join(root,'covers',asset.name)}
  if(asset.kind==='draft'){check(id.test(asset.id)&&validName(asset.name)&&['.docx','.doc'].includes(path.extname(asset.name).toLowerCase()),'初稿路径无效。');return path.join(root,'Drafts',asset.id,asset.name)}
  check(asset.kind==='attachment'&&id.test(asset.id)&&validName(asset.name),'论文附件路径无效。');return path.join(root,'files',asset.id,asset.name);
 }
 async snapshot(store,drafts=[]){
  this.reads.clear();const assets=[],files=new Map(),covers=new Set();
  for(const p of store.papers){covers.add(path.join(store.root,'covers','manuscript-'+p.id+'.png'));
   for(const n of p.nodes){covers.add(path.join(store.root,'covers',n.nodeId+'.png'));for(const group of Object.values(n.files??{}))for(const file of group)files.set(file.id,file)}
  }
  const add=async(asset,source)=>{const key=crypto.randomUUID().replaceAll('-','');this.reads.set(key,source);assets.push({...asset,key,size:(await fs.stat(source)).size})};
  for(const f of files.values())await add({kind:'attachment',id:f.id,name:f.name},store.filePath(f));
  for(const source of covers)if(await exists(source))await add({kind:'cover',name:path.basename(source)},source);
  for(const draft of drafts??[]){const a={kind:'draft',id:draft.id,name:draft.name};await add(a,this.assetPath(this.root,a))}
  return {records:structuredClone(store.papers),assets};
 }
 async read(asset,offset,count){
  check(this.reads.has(asset)&&Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(count)&&count>0&&count<=384*1024,'附件读取范围无效。');
  const handle=await fs.open(this.reads.get(asset),'r');
  try{const bytes=Buffer.alloc(count);let read=0;while(read<count){const r=await handle.read(bytes,read,count-read,offset+read);check(r.bytesRead>0,'论文附件已经变化。');read+=r.bytesRead}return bytes.toString('base64')}finally{await handle.close()}
 }
 async append(file,offset,chunk,total){
  const bytes=Buffer.from(chunk??'','base64');check(Number.isSafeInteger(offset)&&offset>=0&&bytes.length>0&&bytes.length<=384*1024&&offset+bytes.length<=total,'附件写入范围无效。');
  const handle=await fs.open(file,'r+');
  try{check((await handle.stat()).size===offset,'写入位置无效。');let written=0;while(written<bytes.length){const r=await handle.write(bytes,written,bytes.length-written,offset+written);check(r.bytesWritten>0,'附件写入失败。');written+=r.bytesWritten}await handle.sync()}finally{await handle.close()}
 }
 backupPath(token){return path.join(this.backups,'恢复前-'+tokenValue(token)+'.zip')}
 async backupStart(token,size,destination){tokenValue(token);check(Number.isSafeInteger(size)&&size>0,'备份长度无效。');await fs.mkdir(this.backups,{recursive:true});this.backupTarget=destination??this.backupPath(token);this.backupPartial=this.backupTarget+'.'+token+'.partial';await fs.writeFile(this.backupPartial,'',{flag:'wx'});this.backupToken=token;this.backupSize=size}
 async backupChunk(token,offset,chunk){check(this.backupToken===token,'备份会话失效。');await this.append(this.backupPartial,offset,chunk,this.backupSize)}
 async backupFinish(token){check(this.backupToken===token&&(await fs.stat(this.backupPartial)).size===this.backupSize,'备份尚未完整写入。');const dest=this.backupTarget;await fs.rename(this.backupPartial,dest);this.backupToken=null;return dest}
 async backupCancel(token){if(this.backupToken===token){await fs.rm(this.backupPartial,{force:true});this.backupToken=null}}
 async prepare(token,records,assets){
  tokenValue(token);check(!await exists(this.journal)&&!await exists(this.staging)&&!await exists(this.previous),'存在待恢复的迁移，请重新打开研思。');
  check(Array.isArray(records)&&Array.isArray(assets),'论文备份无效。');
  const files=new Map(),keys=new Set(),destinations=new Set(),paperIds=new Set(),nodeIds=new Set(),used=new Set();
  for(const a of assets){const dest=this.assetPath(this.staging,a).toLowerCase();check(id.test(a.key)&&!keys.has(a.key)&&Number.isSafeInteger(a.size)&&a.size>=0&&!destinations.has(dest),'论文附件索引无效。');keys.add(a.key);destinations.add(dest);
   if(a.kind==='attachment'){check(!files.has(a.id),'附件标识重复。');files.set(a.id,a)}
  }
  for(const p of records){
   check(id.test(p.id)&&!paperIds.has(p.id)&&typeof p.title==='string'&&Array.isArray(p.nodes)&&p.nodes.length>0,'论文数据无效。');paperIds.add(p.id);
   for(const n of p.nodes){
    check(id.test(n.nodeId)&&!nodeIds.has(n.nodeId)&&stages.includes(n.stage)&&/^\d{4}-\d{2}-\d{2}$/.test(n.date)&&n.files&&typeof n.files==='object','投稿节点无效。');nodeIds.add(n.nodeId);
    for(const [category,group] of Object.entries(n.files)){check(categories.includes(category)&&Array.isArray(group),'附件类别无效。');for(const f of group){check(files.get(f.id)?.name===f.name,'论文附件关联无效。');used.add(f.id)}}
   }
  }
  check(used.size===files.size,'存在未关联的论文附件。');
  for(const a of assets.filter(a=>a.kind==='cover'))check(a.name.startsWith('manuscript-')?paperIds.has(a.name.slice(11,-4)):nodeIds.has(a.name.slice(0,-4)),'论文封面关联无效。');
  await fs.writeFile(this.journal,token,{flag:'wx'});
  try{
   await fs.mkdir(path.join(this.staging,'files'),{recursive:true});await fs.mkdir(path.join(this.staging,'covers'),{recursive:true});
   await fs.writeFile(path.join(this.staging,'library.json'),JSON.stringify(records,null,2));
   for(const a of assets){const target=this.assetPath(this.staging,a);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,'',{flag:'wx'})}
   this.writing=new Map(assets.map(a=>[a.key,a]));
  }catch(e){await this.recover('');throw e}
 }
 async session(token){check(this.writing&&await exists(this.journal)&&await fs.readFile(this.journal,'utf8')===tokenValue(token),'迁移会话失效。')}
 async chunk(token,asset,offset,chunk){await this.session(token);const a=this.writing.get(asset);check(a,'迁移附件不存在。');await this.append(this.assetPath(this.staging,a),offset,chunk,a.size)}
 async swap(token){await this.session(token);for(const a of this.writing.values())check((await fs.stat(this.assetPath(this.staging,a))).size===a.size,'论文附件尚未完整写入。');await fs.rename(this.root,this.previous);await fs.rename(this.staging,this.root)}
 async recover(committedToken){
  if(!await exists(this.journal))return;
  const token=tokenValue(await fs.readFile(this.journal,'utf8'));
  if(token===committedToken){
   check(await exists(this.root)&&!await exists(this.staging),'迁移状态异常，请保留工作区。');
   if(await exists(this.previous))await fs.rm(this.previous,{recursive:true,force:true});
  }else{
   if(await exists(this.previous)){if(await exists(this.root))await fs.rm(this.root,{recursive:true,force:true});await fs.rename(this.previous,this.root)}
   if(await exists(this.staging))await fs.rm(this.staging,{recursive:true,force:true});
  }
  await fs.rm(this.journal);this.writing=null;this.reads.clear();
 }
}
module.exports=PortablePaperTransfer;


const fs=require('node:fs/promises');
const PortablePaperTransfer=require('./portable-papers.cjs');
const path=require('node:path');
const crypto=require('node:crypto');
const {zipSync,unzipSync,strToU8,strFromU8}=require('fflate');
const {dialog,shell,nativeImage}=require('electron');
const next={'待投稿':['在审'],'在审':['返修','拒绝','已录用'],'返修':['在审','拒绝','已录用'],'拒绝':['待转投'],'待转投':['在审'],'已录用':['已发表'],'已发表':[]};
const categories=['手稿','数据包','Cover Letter','审稿意见','返修回复','补充材料','其他','见刊 PDF'];
const uid=()=>crypto.randomUUID().replaceAll('-','');
const safe=value=>String(value??'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().replace(/^\.+|[. ]+$/g,'')||'未命名';
const escXml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]));
const fileEntries=node=>Object.entries(node.files??{}).flatMap(([category,files])=>files.map(file=>({...file,category})));
const allFiles=papers=>papers.flatMap(p=>p.nodes.flatMap(fileEntries));
const last=paper=>paper.nodes.at(-1);
class PaperStore {
  constructor(root,owner){this.root=path.join(root,'Papers');this.owner=owner;this.papers=[];this.staged=new Map();this.busy=false;this.transfer=new PortablePaperTransfer(this.root);}
  async init(){
    await fs.mkdir(path.join(this.root,'covers'),{recursive:true});
    await fs.mkdir(path.join(this.root,'files'),{recursive:true});
    try{this.papers=JSON.parse(await fs.readFile(path.join(this.root,'library.json'),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  async save(papers){
    const dest=path.join(this.root,'library.json'),tmp=dest+'.'+uid()+'.tmp';
    try{await fs.writeFile(tmp,JSON.stringify(papers,null,2));await fs.rename(tmp,dest);}
    finally{await fs.rm(tmp,{force:true});}
    this.papers=papers;
  }
  async clean(files){
    const used=new Set(allFiles(this.papers).map(file=>file.id));
    for(const id of new Set(files.map(file=>file.id))) {
      if(!used.has(id)&&/^[a-f0-9]{32}$/.test(id)) await fs.rm(path.join(this.root,'files',id),{recursive:true,force:true}).catch(()=>{});
    }
  }
  filePath(file){
    if(!/^[a-f0-9]{32}$/.test(file.id)||file.name!==path.basename(file.name)||file.name==='.'||file.name==='..')throw Error('附件标识无效。');
    return path.join(this.root,'files',file.id,file.name);
  }
  coverPath(paper,node=last(paper)){return path.join(this.root,'covers',node.stage==='已发表'?node.nodeId+'.png':'manuscript-'+paper.id+'.png');}
  async list(){
    return Promise.all(this.papers.map(async paper=>{
      const node=last(paper),cover=this.coverPath(paper);
      let image;
      try{const stat=await fs.stat(cover);image='app://yansi/covers/'+encodeURIComponent(path.basename(cover))+'?t='+stat.mtimeMs;}catch{}
      return {...node,id:paper.id,title:paper.title,authors:paper.authors,history:paper.nodes.slice(0,-1),cover:image};
    }));
  }
  paper(id){const result=this.papers.find(item=>item.id===id);if(!result)throw Error('找不到稿件。');return result;}
  node(paper,id){const node=paper.nodes.find(item=>item.nodeId===id);if(!node)throw Error('找不到投稿节点。');return node;}
  async select(category){
    const pdf=category==='见刊 PDF';
    const result=await dialog.showOpenDialog(this.owner,{title:category,properties:pdf?['openFile']:['openFile','multiSelections'],...(pdf?{filters:[{name:'PDF',extensions:['pdf']}]}:{})});
    return result.canceled?[]:result.filePaths.map(source=>{const id=uid();this.staged.set(id,source);return{id,name:path.basename(source)};});
  }
  async saveTarget(name,extension){
    const result=await dialog.showSaveDialog(this.owner,{defaultPath:name,filters:[{name:extension.toUpperCase(),extensions:[extension]}]});
    return result.canceled?null:result.filePath;
  }
  async thumbnail(source,target){
    const image=await nativeImage.createThumbnailFromPath(source,{width:450,height:620});
    if(image.isEmpty())throw Error('无法生成文件封面。');
    await fs.writeFile(target,image.toPNG());
  }
  async savePaper(req){
    const record=req.record??{};
    const original=req.id?this.paper(req.id):null;
    const paper=original?structuredClone(original):{id:uid(),title:'',authors:'',nodes:[]};
    const editing=original&&!req.advancing;
    const index=editing?paper.nodes.findIndex(n=>n.nodeId===req.nodeId):-1;
    if(editing&&index<0)throw Error('论文节点已变更。');
    const old=editing?paper.nodes[index]:null,previous=old??last(paper);
    const stage=record.stage;
    if(!Object.hasOwn(next,stage)||(!original&&!['待投稿','已发表'].includes(stage))||
      (old&&old.stage!==stage)||(original&&!editing&&!next[previous.stage].includes(stage)))throw Error('当前状态无法执行该操作。');
    const date=record.date;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date??'')||!Number.isFinite(Date.parse(date))||
      (old&&((index>0&&date<paper.nodes[index-1].date)||(index+1<paper.nodes.length&&date>paper.nodes[index+1].date)))||
      (!old&&previous&&date<previous.date))throw Error('节点日期无效或超出相邻节点范围。');
    const title=String(record.title??'').trim(),journal=String(record.journal??'').trim();
    if(!title)throw Error('请输入论文标题。');
    if(stage!=='待投稿'&&!journal)throw Error('请输入期刊名称。');
    if(stage==='待转投'&&!old&&journal.toLowerCase()===previous?.journal.toLowerCase())throw Error('请输入转投的新期刊。');
    if(stage==='已发表'&&!String(record.quartile??'').trim())throw Error('请填写期刊分区。');
    const node={nodeId:old?.nodeId??uid(),stage,date,journal,journalKind:['中文期刊','国际期刊'].includes(record.journalKind)?record.journalKind:'',
      comments:record.comments??'',notes:record.notes??'',doi:record.doi??'',quartile:record.quartile??'',indexing:record.indexing??'',authorOrder:record.authorOrder??'',files:{}};
    const copies=[];
    for(const [category,files] of Object.entries(record.files??{})){
      if(!categories.includes(category)||!Array.isArray(files))throw Error('附件类别无效。');
      node.files[category]=[];
      for(const file of files){
        const existing=previous?.files?.[category]?.find(item=>item.id===file.id);
        if(existing){node.files[category].push(existing);continue;}
        const source=this.staged.get(file.id);
        if(!source||path.basename(source)!==file.name)throw Error('找不到附件：'+file.name);
        const attachment={id:file.id,name:file.name};node.files[category].push(attachment);copies.push({attachment,source});
      }
    }
    let cover,createdCover=false;
    const copied=[];
    try{
      for(const {attachment,source} of copies){
        const target=this.filePath(attachment);
        await fs.mkdir(path.dirname(target),{recursive:true});copied.push(attachment);
        await fs.copyFile(source,target);
      }
      if(stage==='已发表'){
        const pdf=node.files['见刊 PDF']??[];
        if(pdf.length!==1||!pdf[0].name.toLowerCase().endsWith('.pdf'))throw Error('请选择见刊 PDF。');
        if(old&&old.files?.['见刊 PDF']?.[0]?.id!==pdf[0].id)node.nodeId=uid();
        cover=this.coverPath(paper,node);
        try{await fs.access(cover);}catch{await this.thumbnail(this.filePath(pdf[0]),cover);createdCover=true;}
      }
      paper.title=title;paper.authors=String(record.authors??'');
      if(old)paper.nodes[index]=node;else paper.nodes.push(node);
      const papers=original?this.papers.map(p=>p.id===paper.id?paper:p):[...this.papers,paper];
      await this.save(papers);
    }catch(error){
      for(const file of copied)await fs.rm(path.dirname(this.filePath(file)),{recursive:true,force:true}).catch(()=>{});
      if(createdCover)await fs.rm(cover,{force:true}).catch(()=>{});
      throw error;
    }
    for(const file of copied)this.staged.delete(file.id);
    if(old){await this.clean(fileEntries(old));if(old.nodeId!==node.nodeId)await fs.rm(this.coverPath(paper,old),{force:true}).catch(()=>{});}
    return await this.list();
  }
  async zipOutput(papers,nodes,filename){
    const target=await this.saveTarget(filename,'zip');
    if(!target)return null;
    const entries={};
    for(const paper of papers){
      const prefix=nodes?'':(last(paper).stage==='已发表'?'已发表/':'投递与待处理/')+safe(paper.title)+'-'+paper.id.slice(0,8)+'/';
      if(!nodes){
        for(const [coverName,coverFile] of [['投稿封面.png',path.join(this.root,'covers','manuscript-'+paper.id+'.png')],['见刊封面.png',last(paper).stage==='已发表'?this.coverPath(paper):null]]){
          if(coverFile)try{entries[prefix+coverName]=await fs.readFile(coverFile);}catch(error){if(error.code!=='ENOENT')throw error;}
        }
      }
      const selected=nodes??paper.nodes;
      for(const [index,node] of selected.entries()){
        const dir=prefix+(nodes?'':String(index+1).padStart(3,'0')+'-'+node.date+'-'+node.stage+'/');
        entries[dir+'节点信息.txt']=strToU8(['论文：'+paper.title,'作者：'+paper.authors,'日期：'+node.date,'状态：'+node.stage,'期刊：'+node.journal,'分类：'+node.journalKind,'分区：'+node.quartile,'收录：'+node.indexing,'作者顺序：'+node.authorOrder,'DOI：'+node.doi,'审稿意见：'+node.comments,'备注：'+node.notes].join('\n'));
        for(const file of fileEntries(node)){
          let key=dir+safe(file.category)+'/'+safe(file.name),count=2;
          while(Object.hasOwn(entries,key))key=dir+safe(file.category)+'/'+(count++)+'-'+safe(file.name);
          entries[key]=await fs.readFile(this.filePath(file));
        }
      }
    }
    await fs.writeFile(target,zipSync(entries,{level:0}));return target;
  }
  async resume(){
    const target=await this.saveTarget('发表简历.xlsx','xlsx');if(!target)return null;
    const contents=unzipSync(await fs.readFile(path.join(__dirname,'publication-template.xlsx')));
    const sheet='xl/worksheets/sheet1.xml';
    const original=strFromU8(contents[sheet]);
    const rows=[...original.matchAll(/<x:row\b[^>]*>.*?<\/x:row>/gs)];
    if(rows.length<2)throw Error('发表简历模板无效。');
    const styles=[...rows.at(-1)[0].matchAll(/<x:c\b[^>]*\bs="(\d+)"/g)].map(m=>m[1]);
    const papers=this.papers.filter(p=>last(p).stage==='已发表').sort((a,b)=>last(b).date.localeCompare(last(a).date));
    const cells=papers.map((paper,index)=>{
      const n=last(paper),row=index+2;
      return '<x:row r="'+row+'">'+[paper.title,n.journal,n.date,n.indexing,n.authorOrder,n.notes].map((value,i)=>{
        const style=styles[i]??'0',address=String.fromCharCode(65+i)+row;
        if(i===2){const serial=Math.floor(Date.parse(value+'T00:00:00Z')/86400000)+25569;return '<x:c r="'+address+'" s="'+style+'"><x:v>'+serial+'</x:v></x:c>';}
        return '<x:c r="'+address+'" s="'+style+'" t="inlineStr"><x:is><x:t xml:space="preserve">'+escXml(value)+'</x:t></x:is></x:c>';
      }).join('')+'</x:row>';
    }).join('');
    contents[sheet]=strToU8(original.replace(rows.at(-1)[0],cells));
    await fs.writeFile(target,zipSync(contents));return target;
  }
  async importDraft(source){
    if(typeof source!=='string'||!path.isAbsolute(source)||!['.docx','.doc'].includes(path.extname(source).toLowerCase()))throw Error('请选择本机 Word 文档。');
    try{if(!(await fs.stat(source)).isFile())throw Error('not file')}catch{throw Error('找不到原手稿，请使用「替换手稿」重新上传。')}
    const id=uid(),name=safe(path.basename(source)),target=this.transfer.assetPath(this.root,{kind:'draft',id,name});
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.copyFile(source,target);
    return {id,name,managed:true};
  }
  async deleteDraft(id,name){
    const file=this.transfer.assetPath(this.root,{kind:'draft',id,name});
    await fs.rm(file,{force:true});
    try{await fs.rmdir(path.dirname(file))}catch(error){if(!['ENOENT','ENOTEMPTY'].includes(error.code))throw error}
  }
  async dispatch(req){
    if(this.busy)throw Error('上一项论文操作正在进行，请稍候。');
    if(this.migrationLocked&&!req.action.startsWith('backup')&&!req.action.startsWith('restore')&&req.action!=='migrationUnlock')throw Error('数据迁移正在进行，请稍后重试。');
    this.busy=true;
    try{
      switch(req.action){
        case 'migrationLock':this.migrationLocked=true;return true;
        case 'migrationUnlock':this.migrationLocked=false;return true;
        case 'backupCatalog':return await this.transfer.snapshot(this,req.drafts);
        case 'backupRead':return await this.transfer.read(req.asset,req.offset,req.count);
        case 'backupStart':await this.transfer.backupStart(req.token,req.size);return true;
        case 'backupExportStart':{
          const target=await this.saveTarget(path.basename(req.filename??'研思完整备份.zip'),'zip');
          if(!target)return false;
          await this.transfer.backupStart(req.token,req.size,target);return true;
        }
        case 'backupChunk':await this.transfer.backupChunk(req.token,req.offset,req.chunk);return true;
        case 'backupFinish':return await this.transfer.backupFinish(req.token);
        case 'backupCancel':await this.transfer.backupCancel(req.token);return true;
        case 'restorePrepare':await this.transfer.prepare(req.token,req.records,req.assets);return true;
        case 'restoreChunk':await this.transfer.chunk(req.token,req.asset,req.offset,req.chunk);return true;
        case 'restoreSwap':await this.transfer.swap(req.token);this.papers=[];await this.init();return true;
        case 'restoreRecover':await this.transfer.recover(req.token??'');this.papers=[];this.staged.clear();await this.init();return true;
        case 'draftPick':{
          const picked=await dialog.showOpenDialog(this.owner,{title:'选择 Word 手稿',properties:req.single?['openFile']:['openFile','multiSelections'],filters:[{name:'Word 文档',extensions:['docx','doc']}]});
          if(picked.canceled)return [];
          const imported=[];
          try{for(const file of picked.filePaths)imported.push(await this.importDraft(file));return imported}
          catch(e){for(const item of imported)await this.deleteDraft(item.id,item.name).catch(()=>{});throw e}
        }
        case 'draftImportLegacy':return await this.importDraft(req.draftPath);
        case 'draftOpen':{
          const file=this.transfer.assetPath(this.root,{kind:'draft',id:req.id,name:req.filename});
          try{if(!(await fs.stat(file)).isFile())throw Error('not file')}catch{throw Error('找不到手稿副本，请从备份恢复或替换手稿。')}
          const error=await shell.openPath(file);if(error)throw Error(error);return true;
        }
        case 'draftDelete':await this.deleteDraft(req.id,req.filename);return true;
        case 'load':return await this.list();
        case 'pick':return await this.select(req.category);
        case 'savePaper':return await this.savePaper(req);
        case 'journalKind':{
          if(!['','中文期刊','国际期刊'].includes(req.journalKind??''))throw Error('请选择有效分类。');
          const papers=structuredClone(this.papers),paper=papers.find(p=>p.id===req.id);
          this.node(paper,req.nodeId).journalKind=req.journalKind??'';await this.save(papers);return await this.list();
        }
        case 'cover':{
          const paper=this.paper(req.id);let source;
          if(req.fileId){const file=paper.nodes.flatMap(fileEntries).find(f=>f.id===req.fileId&&f.category==='手稿');if(!file)throw Error('找不到手稿。');source=this.filePath(file);}
          else{const result=await dialog.showOpenDialog(this.owner,{properties:['openFile'],filters:[{name:'PDF / DOCX',extensions:['pdf','docx']}]});if(result.canceled)return await this.list();source=result.filePaths[0];}
          if(last(paper).stage==='已发表')throw Error('已发表论文不需要设置投稿封面。');
          await this.thumbnail(source,this.coverPath(paper));return await this.list();
        }
        case 'deletePaper':{
          const paper=this.paper(req.id),result=await dialog.showMessageBox(this.owner,{type:'warning',message:'删除《'+paper.title+'》及其全部节点？',buttons:['取消','删除'],defaultId:0,cancelId:0});
          if(result.response===1){await this.save(this.papers.filter(p=>p.id!==paper.id));await this.clean(paper.nodes.flatMap(fileEntries));for(const node of paper.nodes)await fs.rm(this.coverPath(paper,node),{force:true}).catch(()=>{});}
          return await this.list();
        }
        case 'resume':return await this.resume();
        case 'zip':{const paper=this.paper(req.id),node=this.node(paper,req.nodeId);return await this.zipOutput([paper],[node],node.stage+'-'+node.date+'.zip');}
        case 'moduleZip':{
          const ids=new Set(req.selected??[]),papers=this.papers.filter(p=>ids.has(p.id));
          if(req.kind!=='paper'||!papers.length||papers.length!==ids.size)throw Error('请选择论文。');return await this.zipOutput(papers,null,'论文.zip');
        }
        case 'open':{
          if(req.kind!=='paper')throw Error('请选择论文附件。');
          const file=allFiles(this.papers).find(f=>f.id===req.id);
          if(!file)throw Error('找不到附件。');
          const folder=path.join(this.root,'Opened',uid());await fs.mkdir(folder,{recursive:true});
          const dest=path.join(folder,file.name);await fs.copyFile(this.filePath(file),dest);
          const error=await shell.openPath(dest);if(error)throw Error(error);return true;
        }
        default:throw Error('未知论文操作。');
      }
    }finally{this.busy=false;}
  }
}
module.exports=PaperStore;

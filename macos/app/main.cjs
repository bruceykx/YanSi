const {app,BrowserWindow,protocol,net,ipcMain,dialog,shell}=require('electron');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const PaperStore=require('./papers.cjs');
const smoke=process.argv.includes('--yansi-smoke');
if(!smoke&&!app.requestSingleInstanceLock())process.exit(0);
const settings=smoke?fs.mkdtempSync(path.join(os.tmpdir(),'yansi-smoke-')):path.join(app.getPath('appData'),'YanSi');
const config=path.join(settings,'workspace-location.json');
const pending=path.join(settings,'workspace-move.json');
const home='app://yansi/index.html';
const github='https://github.com/bruceykx/YanSi';
fs.mkdirSync(settings,{recursive:true});
const readSetting=(file,fallback)=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code==='ENOENT')return fallback;throw error;}};
function writeSetting(file,value){const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value));fs.renameSync(tmp,file);}
let workspace=readSetting(config,settings);
let relocationError;
if(fs.existsSync(pending)){
  let staging;
  try{
    const destination=readSetting(pending,null);
    const source=path.join(workspace,'Profile'),target=path.join(destination,'Profile');
    if(fs.existsSync(target)||destination===source||destination.startsWith(source+path.sep))throw Error('目标目录已存在工作区或位于当前工作区之内。');
    staging=path.join(destination,'.yansi-moving-'+Date.now());
    fs.cpSync(source,staging,{recursive:true,errorOnExist:true,force:false,filter:source=>!/^Singleton|^DevToolsActivePort$/.test(path.basename(source))});
    fs.renameSync(staging,target);staging=null;
    writeSetting(config,destination);workspace=destination;
  }catch(error){relocationError='工作区未迁移：'+error.message;if(staging)fs.rmSync(staging,{recursive:true,force:true});}
  finally{fs.rmSync(pending,{force:true});}
}
const profile=path.join(workspace,'Profile');
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
protocol.registerSchemesAsPrivileged([{scheme:'app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
let window,papers,exportFolder;
const safeName=name=>{
  if(typeof name!=='string'||!name||name!==path.basename(name)||name==='.'||name==='..'||name.includes('\\'))throw Error('文件名称无效。');
  return name;
};
function authorized(event){return event.sender===window?.webContents&&event.senderFrame?.url===home;}
function reply(message){if(window&&!window.isDestroyed())window.webContents.send('yansi-reply',message);}
async function relocate(){
  if(papers.busy)throw Error('请等待论文操作完成。');
  const selected=await dialog.showOpenDialog(window,{title:'选择工作区文件夹',properties:['openDirectory','createDirectory']});
  if(selected.canceled)return;
  const destination=await fsp.realpath(selected.filePaths[0]),current=await fsp.realpath(workspace);
  if(destination===current)return;
  if(destination===profile||destination.startsWith(profile+path.sep)||fs.existsSync(path.join(destination,'Profile')))throw Error('请选择当前工作区外、没有 Profile 的新文件夹。');
  await fsp.access(destination,fs.constants.W_OK);
  const choice=await dialog.showMessageBox(window,{type:'question',message:'将工作区复制到新位置并重启研思？',detail:destination+'\n原目录会保留一份副本。',buttons:['取消','更换位置'],cancelId:0,defaultId:1});
  if(choice.response!==1)return;
  writeSetting(pending,destination);
  app.relaunch();app.quit();
}
function start(){
  if(window&&!window.isDestroyed()){window.show();return;}
  window=new BrowserWindow({width:1280,height:850,minWidth:390,minHeight:540,show:!smoke,title:'研思 · 论文思路管理',backgroundColor:'#f1f6f3',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,plugins:true}});
  window.webContents.on('will-navigate',(event,url)=>{
    if(url===home)return;event.preventDefault();if(url===github)shell.openExternal(github);
  });
  window.webContents.setWindowOpenHandler(({url})=>url.startsWith('blob:app://yansi/')?{action:'allow',overrideBrowserWindowOptions:{webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,plugins:true}}}:{action:'deny'});
  window.on('close',event=>{if(papers.busy||papers.migrationLocked){event.preventDefault();reply('workspace-error:论文管理正在保存或导出，请稍后关闭。');}});
  window.on('closed',()=>{window=null;});
  papers.owner=window;
  window.webContents.on('did-finish-load',()=>{if(relocationError){reply('workspace-error:'+relocationError);relocationError=null;}});
  return window.loadURL(home);
}
ipcMain.on('yansi-message',async(event,message)=>{
  if(!authorized(event)||typeof message!=='string')return;
  if(message.startsWith('paper:')){
    let req;try{req=JSON.parse(message.slice(6));const result=await papers.dispatch(req);reply('paper-reply:'+JSON.stringify({ticket:req.ticket,result}));}
    catch(error){if(req)reply('paper-reply:'+JSON.stringify({ticket:req.ticket,error:error.message}));}
    return;
  }
  try{
    switch(message){
      case 'workspace-location':reply('workspace-location:'+profile);break;
      case 'workspace-open':{const error=await shell.openPath(profile);if(error)throw Error(error);break;}
      case 'workspace-pick':await relocate();break;
    }
  }catch(error){reply('workspace-error:'+error.message);}
});
ipcMain.handle('yansi-file',async(event,command,name,bytes)=>{
  if(!authorized(event))throw Error('不允许的文件操作。');
  if(command==='choose-export'){
    const picked=await dialog.showOpenDialog(window,{properties:['openDirectory','createDirectory']});
    if(!picked.canceled)exportFolder=picked.filePaths[0];return exportFolder??null;
  }
  if(command==='reset-export'){exportFolder=undefined;return null;}
  safeName(name);
  if(!(bytes instanceof Uint8Array))throw Error('文件数据无效。');
  if(command==='preview'){
    const directory=await fsp.mkdtemp(path.join(profile,'Preview-'));
    const target=path.join(directory,name);await fsp.writeFile(target,bytes);
    const error=await shell.openPath(target);if(error)throw Error(error);return target;
  }
  if(command!=='download'&&command!=='zip')throw Error('未知文件操作。');
  let target;
  if(command==='zip'&&exportFolder){
    const ext=path.extname(name),stem=path.basename(name,ext);
    for(let i=1;i<1000;i++){
      target=path.join(exportFolder,i===1?name:stem+' ('+i+')'+ext);
      try{await fsp.writeFile(target,bytes,{flag:'wx'});return target;}catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw Error('导出目录中存在过多同名文件。');
  }
  const result=await dialog.showSaveDialog(window,{defaultPath:name});
  if(result.canceled)return null;
  await fsp.writeFile(result.filePath,bytes);return result.filePath;
});
app.whenReady().then(async()=>{
  protocol.handle('app',request=>{
    const url=new URL(request.url);
    if(url.hostname!=='yansi')return new Response('Forbidden',{status:403});
    const file=url.pathname;
    if(['/index.html','/papers.html'].includes(file))return net.fetch(pathToFileURL(path.join(__dirname,file.slice(1))).href);
    if(/^\/reader\/[a-zA-Z0-9_./-]+$/.test(file) && !file.split('/').includes('..')){
      const type={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.wasm':'application/wasm','.json':'application/json; charset=utf-8','.css':'text/css; charset=utf-8'}[path.extname(file)];
      return net.fetch(pathToFileURL(path.join(__dirname,file.slice(1))).href).then(response=>{
        if(!type)return response;
        const headers=new Headers(response.headers);headers.set('Content-Type',type);
        return new Response(response.body,{status:response.status,headers});
      });
    }
    if(/^\/covers\/(?:manuscript-)?[a-f0-9]{32}\.png$/.test(file))return net.fetch(pathToFileURL(path.join(profile,'Papers',file.slice(1))).href);
    return new Response('Not found',{status:404});
  });
  papers=new PaperStore(profile,null);await papers.init();
  await start();
  if(smoke){
    const {run}=require('./smoke.cjs');
    await run(window,papers,profile);
    app.exit(0);
  }
}).catch(error=>{console.error(error);if(!smoke)dialog.showErrorBox('研思启动失败',error.message);app.exit(1);});
app.on('activate',()=>{if(papers)start();});
app.on('second-instance',()=>{if(window){window.show();window.focus();}});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});

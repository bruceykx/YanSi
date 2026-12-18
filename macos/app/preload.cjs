const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('yansiBridge',{
  postMessage(message){ipcRenderer.send('yansi-message',message);},
  addEventListener(name,listener){if(name==='message')ipcRenderer.on('yansi-reply',(_event,data)=>listener({data}));},
  chooseExportFolder(){return ipcRenderer.invoke('yansi-file','choose-export');},
  resetExportFolder(){return ipcRenderer.invoke('yansi-file','reset-export');},
  fileAction(command,name,bytes){return ipcRenderer.invoke('yansi-file',command,name,bytes);}
});

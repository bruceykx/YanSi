const colors={yellow:'#f4cf48',green:'#70c48e',blue:'#76aef4',pink:'#ef9cb7'};
const node=(tag,attrs={},text='')=>{const el=document.createElement(tag);Object.assign(el,attrs);if(text)el.textContent=text;return el};
const button=(text,fn)=>{const el=node('button',{},text);el.addEventListener('click',fn);return el};
const clamp=v=>Math.max(0,Math.min(1,v));
const css=`
.yansi-reader{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;background:#f1f6f3;color:#193d30;border:0;padding:0;z-index:9999;font:14px system-ui,sans-serif;box-sizing:border-box;overflow:hidden;border-radius:0}
.yansi-reader[open]{display:grid;grid-template-rows:auto 1fr}.yr-toolbar{display:flex;gap:8px;align-items:center;padding:12px 16px;background:white;border-bottom:1px solid #d9e7df;flex-wrap:wrap}
.yr-toolbar strong{flex:1;min-width:150px;overflow-wrap:anywhere}.yansi-reader button,.yansi-reader select,.yansi-reader input{border:1px solid #d5e4da;background:white;color:#215b45;padding:8px;border-radius:8px;font:inherit;cursor:pointer}
.yr-layout{display:grid;grid-template-columns:170px minmax(0,1fr) 290px;min-height:0}.yr-nav,.yr-notes{overflow:auto;background:white;padding:12px;min-width:0}.yr-nav{border-right:1px solid #d9e7df}.yr-notes{border-left:1px solid #d9e7df}.yr-nav button{display:block;width:100%;margin:4px 0;text-align:left}.yr-body{overflow:auto;min-width:0;padding:20px;position:relative}.yr-page{position:relative;margin:auto;box-shadow:0 4px 22px #213d3022;background:white}.yr-page canvas{display:block;width:100%;height:100%}.yr-layer,.yr-marks,.yr-region{position:absolute;inset:0}
.yr-layer{overflow:hidden;line-height:1;text-align:initial;transform-origin:0 0;z-index:3;forced-color-adjust:none}.yr-layer span,.yr-layer br{color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0} .yr-layer.textLayer{--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size));text-size-adjust:none;user-select:text}
.yr-layer.textLayer > :not(.markedContent),.yr-layer.textLayer .markedContent span:not(.markedContent){--font-height:0;font-size:calc(var(--text-scale-factor)*var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.yr-layer.textLayer .markedContent{display:contents}.yr-layer.textLayer span[role="img"]{user-select:none;cursor:default}.yr-layer span::selection{background:#89bd9a88}.yr-marks{pointer-events:none;z-index:2}.yr-mark{position:absolute;opacity:.44;mix-blend-mode:multiply}.yr-region{z-index:4;cursor:crosshair;touch-action:none}.yr-card{padding:11px;margin:10px 0;border:1px solid #dce8df;border-left:5px solid var(--tone);border-radius:10px;background:#f8fbf8;overflow-wrap:anywhere}.yr-card textarea{display:block;width:100%;min-height:72px;margin:6px 0;padding:7px;border:1px solid #cadfd1;border-radius:7px;resize:vertical;font:inherit}.yr-card img{width:100%;max-height:180px;object-fit:contain}.yr-card p{white-space:pre-wrap;margin:7px 0}.yr-card button{margin:4px 2px}.yr-status{font-size:12px;color:#466757;min-width:120px}.yr-nav h3,.yr-notes h3{margin:4px 0 12px}.yr-export-label{font-size:12px;color:#466757;margin:0 0 7px}.yr-card button.yr-saved{background:#e3f3e9;border-color:#a9d0b8;color:#236849}.yr-tools{display:flex;flex-wrap:wrap;gap:5px}.yr-active{outline:2px solid #4b9b73}.yr-select{position:absolute;outline:2px dashed #247b52;background:#95cfa733;pointer-events:none}.yr-thumb{display:block;width:100%;margin-top:5px}.yr-reader-title{font-size:15px}.yr-page-number{width:65px}
@media(max-width:850px){.yr-layout{grid-template-columns:90px minmax(0,1fr) 230px}.yr-body{padding:8px}}
`;
let enginePromise;
async function pdfEngine(){
 if(!enginePromise)enginePromise=import('./vendor/pdfjs/pdf.mjs').then(pdf=>{pdf.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;return pdf}).catch(error=>{enginePromise=null;throw error});
 return enginePromise;
}
const localUrl=path=>new URL(path,import.meta.url).href;
let ocrPromise;
async function recognize(canvas){
 if(!ocrPromise)ocrPromise=import('./vendor/ocr/ocr.mjs').then(({PaddleOCR})=>PaddleOCR.create({textDetectionModelName:'PP-OCRv5_mobile_det',textRecognitionModelName:'PP-OCRv5_mobile_rec',textDetectionModelAsset:{url:localUrl('./vendor/ocr/det.tar')},textRecognitionModelAsset:{url:localUrl('./vendor/ocr/rec.tar')},ortOptions:{backend:'wasm',wasmPaths:localUrl('./vendor/ocr/'),numThreads:1}})).catch(e=>{ocrPromise=null;throw e});
 const engine=await ocrPromise;
 const [result]=await engine.predict(canvas);
 return result.items.map(item=>{
  const x=item.poly.map(p=>p[0]/result.image.width),y=item.poly.map(p=>p[1]/result.image.height);
  return {text:item.text,score:item.score,rect:[clamp(Math.min(...x)),clamp(Math.min(...y)),clamp(Math.max(...x)),clamp(Math.max(...y))]};
 }).filter(item=>item.text&&item.rect.every(Number.isFinite));
}
export async function openReader({file,save,download,exportNotes,onClose=()=>{}}){
 const style=node('style',{textContent:css});document.head.append(style);
 const dialog=node('dialog',{className:'yansi-reader'}),toolbar=node('div',{className:'yr-toolbar'});
 const layout=node('div',{className:'yr-layout'}),nav=node('aside',{className:'yr-nav'}),body=node('main',{className:'yr-body'}),notes=node('aside',{className:'yr-notes'});
 layout.append(nav,body,notes);dialog.append(toolbar,layout);document.body.append(dialog);
 let doc,loading,closed=false,pageNumber=1,scale=1.25,busy=false,view,currentCanvas,currentLayer,hasText=false,selectionMode=false;
 let state=structuredClone(file.reader??{annotations:[],ocr:{},page:1});state.annotations??=[];state.ocr??={};
 let pending=Promise.resolve(),savedState=structuredClone(state),editTimer;
 const explicitlySaved=new Map();
 const status=node('span',{className:'yr-status'});const pageInput=node('input',{type:'number',min:1,value:1,className:'yr-page-number',ariaLabel:'页码'});
 const search=node('input',{type:'search',placeholder:'搜索本页文字',ariaLabel:'搜索本页文字'});
 const tone=node('select',{ariaLabel:'高亮颜色'});for(const [key,label] of Object.entries({yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色'}))tone.add(new Option(label,key));
 function report(e){status.textContent=e?.message||String(e)}
 function persist(){
  clearTimeout(editTimer);editTimer=undefined;
  const snapshot=structuredClone(state);
  const task=pending.catch(()=>{}).then(()=>save(snapshot)).then(()=>{savedState=snapshot;status.textContent='已保存'}).catch(e=>{report(e);throw e});
  pending=task;return task;
 }
 async function mutate(fn){fn(state);try{await persist()}catch{/* keep edits visible for retry */}paintNotes();paintMarks()}
 async function close(){
  if(closed)return;
  if(busy){status.textContent='正在处理页面，请稍候';return}
  try{clearTimeout(editTimer);await pending.catch(()=>{});if(JSON.stringify(state)!==JSON.stringify(savedState))await persist()}catch{status.textContent='保存失败，请检查存储后重试关闭。';return}
  closed=true;dialog.close();dialog.remove();style.remove();onClose();await (doc?.destroy()??loading?.destroy());
 }
 dialog.addEventListener('cancel',event=>{event.preventDefault();void close()});
 const markLayer=()=>view?.querySelector('.yr-marks');
 function rectangle(bounds,base){return [clamp((bounds.left-base.left)/base.width),clamp((bounds.top-base.top)/base.height),clamp((bounds.right-base.left)/base.width),clamp((bounds.bottom-base.top)/base.height)]}
 function setRect(el,[x,y,r,b]){Object.assign(el.style,{left:x*100+'%',top:y*100+'%',width:(r-x)*100+'%',height:(b-y)*100+'%'})}
 function paintMarks(){const layer=markLayer();if(!layer)return;layer.replaceChildren();for(const a of state.annotations.filter(a=>a.page===pageNumber))for(const r of a.rects){const mark=node('div',{className:'yr-mark'});setRect(mark,r);mark.style.background=colors[a.color]||colors.yellow;layer.append(mark)}}
 function paintNotes(){
  notes.replaceChildren(node('h3',{},'阅读批注 · '+state.annotations.length));
  notes.append(node('p',{className:'yr-export-label'},'把批注批量导出为'));
  const tools=node('div',{className:'yr-tools'});for(const [fmt,label] of [['txt','TXT'],['docx','Word'],['xlsx','Excel']])tools.append(button(label,()=>exportNotes([fileWithNotes()],fmt).catch(report)));notes.append(tools);
  if(!state.annotations.length)notes.append(node('p',{},'选中文字后点击高亮，或者框选图片区域。'));
  for(const a of [...state.annotations].sort((a,b)=>a.page-b.page||a.created-b.created)){
   const card=node('article',{className:'yr-card'});card.style.setProperty('--tone',colors[a.color]);card.append(button('第 '+a.page+' 页 · 跳转',async()=>{await go(a.page);if(pageNumber===a.page&&view&&a.rects?.length){const r=a.rects[0];body.scrollTop=Math.max(0,view.offsetTop+r[1]*view.clientHeight-body.clientHeight*.23);body.scrollLeft=Math.max(0,view.offsetLeft+r[0]*view.clientWidth-body.clientWidth*.18)}}));
   if(a.image)card.append(node('img',{src:a.image,alt:'框选摘录'}));
   const excerpt=node('textarea',{value:a.text??'',placeholder:'摘录文字，可校正 OCR',ariaLabel:'摘录文字'}),note=node('textarea',{value:a.note??'',placeholder:'写下个人备注',ariaLabel:'备注'}),choice=node('select',{ariaLabel:'修改颜色'});
   for(const [key,label] of Object.entries({yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色'}))choice.add(new Option(label,key));choice.value=a.color;
   const values=()=>({text:excerpt.value,note:note.value,color:choice.value});
   const signature=()=>JSON.stringify(values());
   const savedButton=button('保存',()=>void saveCard(true));
   function refreshSaveButton(){
    const saved=explicitlySaved.get(a.id)===signature();
    savedButton.textContent=saved?'已保存':'保存';
    savedButton.classList.toggle('yr-saved',saved);
   }
   function updateCard(){
    const row=state.annotations.find(x=>x.id===a.id);
    if(row)Object.assign(row,values());
   }
   async function saveCard(explicit){
    updateCard();
    const snapshot=signature();
    if(explicit){savedButton.disabled=true;savedButton.textContent='保存中…'}
    try{
     await persist();
     if(explicit&&signature()===snapshot)explicitlySaved.set(a.id,snapshot);
    }catch{explicitlySaved.delete(a.id)}
    finally{savedButton.disabled=false;refreshSaveButton();paintMarks()}
   }
   // Capture on input so closing the reader also flushes unfinished edits.
   for(const el of [excerpt,note])el.addEventListener('input',()=>{
    explicitlySaved.delete(a.id);refreshSaveButton();updateCard();
    clearTimeout(editTimer);editTimer=setTimeout(()=>{void persist().catch(()=>{})},350);
   });
   choice.onchange=()=>{explicitlySaved.delete(a.id);refreshSaveButton();void saveCard(false)};
   refreshSaveButton();
   card.append(excerpt,note,choice,savedButton,button('删除',()=>{if(confirm('删除这条高亮及备注？')){explicitlySaved.delete(a.id);void mutate(s=>s.annotations=s.annotations.filter(x=>x.id!==a.id))}}));notes.append(card);
  }
 }
 function fileWithNotes(){return {...file,reader:state}}
 function addAnnotation(rects,text='',image=null){
  if(!rects.length)return;
  const a={id:crypto.randomUUID(),page:pageNumber,rects,text,note:'',color:tone.value,image,created:Date.now()};
  void mutate(s=>s.annotations.push(a));
 }
 function findText(){
  if(!currentLayer||!search.value.trim())return;
  const text=search.value.trim().toLowerCase();
  const matches=[...currentLayer.querySelectorAll('span')].filter(el=>el.textContent.toLowerCase().includes(text));
  currentLayer.querySelectorAll('span').forEach(el=>el.style.background='');
  matches.forEach(el=>el.style.background='#f7cf6977');
  status.textContent=matches.length?'找到 '+matches.length+' 处':'本页没有找到，扫描页可先 OCR';
  matches[0]?.scrollIntoView({block:'center'});
 }
 function highlight(){
  if(busy||!view)return;
  const sel=getSelection();if(!sel?.rangeCount||sel.isCollapsed||!currentLayer.contains(sel.anchorNode)||!currentLayer.contains(sel.focusNode)){status.textContent='请先选择本页文字';return}
  const base=view.getBoundingClientRect();const rects=[...sel.getRangeAt(0).getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>rectangle(r,base));
  const text=sel.toString();sel.removeAllRanges();addAnnotation(rects,text);
 }
 function ocrLayer(lines){currentLayer.classList.remove('textLayer');currentLayer.replaceChildren();for(const line of lines){const span=node('span',{},line.text);setRect(span,line.rect);let h=(line.rect[3]-line.rect[1])*view.clientHeight;span.style.fontSize=h+'px';currentLayer.append(span);span.style.width='max-content';span.style.height='auto';const width=span.getBoundingClientRect().width;const target=(line.rect[2]-line.rect[0])*view.clientWidth;if(width>0)span.style.transform='scaleX('+target/width+')'}}
 function regionOverlay(){
  if(!view)return;
  view.querySelector('.yr-region')?.remove();if(!selectionMode)return;
  const overlay=node('div',{className:'yr-region'});view.append(overlay);let start,box;
  const point=e=>{const r=overlay.getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)]};
  overlay.onpointerdown=e=>{overlay.setPointerCapture(e.pointerId);start=point(e);box=node('div',{className:'yr-select'});overlay.append(box)};
  const bounds=p=>[Math.min(start[0],p[0]),Math.min(start[1],p[1]),Math.max(start[0],p[0]),Math.max(start[1],p[1])];
  overlay.onpointermove=e=>{if(start)setRect(box,bounds(point(e)))};
  overlay.onpointercancel=()=>{box?.remove();start=null};
  overlay.onpointerup=e=>{if(!start)return;const r=bounds(point(e));start=null;box.remove();if(r[2]-r[0]<.003||r[3]-r[1]<.003)return;const c=node('canvas');c.width=Math.max(1,Math.round((r[2]-r[0])*currentCanvas.width));c.height=Math.max(1,Math.round((r[3]-r[1])*currentCanvas.height));c.getContext('2d').drawImage(currentCanvas,r[0]*currentCanvas.width,r[1]*currentCanvas.height,c.width,c.height,0,0,c.width,c.height);const lines=state.ocr[pageNumber]??[];const text=lines.filter(({rect:q})=>q[0]<r[2]&&q[2]>r[0]&&q[1]<r[3]&&q[3]>r[1]).map(l=>l.text).join('\n');addAnnotation([r],text,c.toDataURL('image/png'));selectionMode=false;regionOverlay()};
 }
 async function go(number){
  if(busy||!doc||closed)return;
  busy=true;status.textContent='加载页面…';try{
   pageNumber=Math.max(1,Math.min(doc.numPages,Number(number)||1));pageNumber=Math.floor(pageNumber);pageInput.value=pageNumber;
   const page=await doc.getPage(pageNumber),viewport=page.getViewport({scale}),ratio=Math.min(devicePixelRatio||1,2);
   view=node('div',{className:'yr-page'});view.style.width=viewport.width+'px';view.style.height=viewport.height+'px';view.style.setProperty('--scale-factor',scale);view.style.setProperty('--total-scale-factor',scale);
   currentCanvas=node('canvas');currentCanvas.width=Math.ceil(viewport.width*ratio);currentCanvas.height=Math.ceil(viewport.height*ratio);
   currentLayer=node('div',{className:'yr-layer textLayer'});view.append(currentCanvas,node('div',{className:'yr-marks'}),currentLayer);body.replaceChildren(view);
   await page.render({canvasContext:currentCanvas.getContext('2d'),viewport,transform:[ratio,0,0,ratio,0,0]}).promise;
   const content=await page.getTextContent();hasText=content.items.some(x=>x.str?.trim());
   if(state.ocr[pageNumber])ocrLayer(state.ocr[pageNumber]);else if(hasText){const pdf=await pdfEngine();await new pdf.TextLayer({textContentSource:content,container:currentLayer,viewport}).render()}
   paintMarks();regionOverlay();body.scrollTop=0;if(state.page!==pageNumber){state.page=pageNumber;await persist()}
   status.textContent=hasText||state.ocr[pageNumber]?'已保存':'扫描页 · 可使用 OCR 或框选';
  }catch(e){report(e)}finally{busy=false}
 }
 async function runOCR(){
  if(busy||!currentCanvas)return;busy=true;status.textContent='本地 OCR 识别中…';
  try{const lines=await recognize(currentCanvas);state.ocr[pageNumber]=lines;ocrLayer(lines);await persist();status.textContent='已识别 '+lines.length+' 行，可选择文字'}catch(e){report(new Error('OCR 未能运行：'+e.message+'。仍可使用区域框选。'))}finally{busy=false}
 }
 const zoom=step=>{if(!busy){scale=Math.max(.5,Math.min(3,scale+step));void go(pageNumber)}};
 const highlightButton=button('高亮',highlight);highlightButton.addEventListener('pointerdown',e=>e.preventDefault());
 toolbar.append(node('strong',{className:'yr-reader-title'},file.name),button('上一页',()=>go(pageNumber-1)),pageInput,button('下一页',()=>go(pageNumber+1)),button('−',()=>zoom(-.25)),button('＋',()=>zoom(.25)),search,button('查找',findText),tone,highlightButton,button('框选',()=>{if(!view||busy){status.textContent='请等待当前页面加载完成';return}selectionMode=!selectionMode;regionOverlay();status.textContent=selectionMode?'拖动鼠标框选区域':'已退出框选'}),button('本页 OCR',runOCR),button('原文件',()=>download(file.blob,file.name)),status,button('关闭',close));pageInput.onchange=()=>go(pageInput.value);search.onkeydown=e=>{if(e.key==='Enter')findText()};
 dialog.showModal();paintNotes();
 try{
  const pdf=await pdfEngine();if(closed)return;loading=pdf.getDocument({data:new Uint8Array(await file.blob.arrayBuffer()),isEvalSupported:false,cMapUrl:localUrl('./vendor/pdfjs/cmaps/'),cMapPacked:true,standardFontDataUrl:localUrl('./vendor/pdfjs/standard_fonts/'),wasmUrl:localUrl('./vendor/pdfjs/wasm/')});doc=await loading.promise;
  if(closed){await doc.destroy();return}
  const firstPage=await doc.getPage(Math.max(1,Math.min(doc.numPages,state.page||1)));
  const firstViewport=firstPage.getViewport({scale:1});
  const available=Math.max(240,body.clientWidth-40);
  scale=Math.max(.5,Math.min(1.25,available/firstViewport.width));
  pageInput.max=doc.numPages;nav.append(node('h3',{},'页码 · '+doc.numPages));
  for(let n=1;n<=doc.numPages;n++){const b=button('第 '+n+' 页',()=>go(n));nav.append(b)}
  const outline=await doc.getOutline();if(outline?.length){nav.append(node('h3',{},'目录'));const add=items=>items.forEach(item=>{nav.append(button(item.title,async()=>{try{const dest=typeof item.dest==='string'?await doc.getDestination(item.dest):item.dest;if(dest)await go(typeof dest[0]==='number'?dest[0]+1:(await doc.getPageIndex(dest[0]))+1)}catch(e){report(e)}}));if(item.items?.length)add(item.items)});add(outline)}
  await go(state.page||1);
  // Render thumbnails lazily to avoid decoding all pages in large documents.
  const observer=new IntersectionObserver(async entries=>{for(const item of entries){if(!item.isIntersecting||closed)continue;observer.unobserve(item.target);try{const page=await doc.getPage(Number(item.target.dataset.page));if(closed)continue;const v=page.getViewport({scale:.16}),c=node('canvas',{className:'yr-thumb'});c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);await page.render({canvasContext:c.getContext('2d'),viewport:v}).promise;if(!closed)item.target.append(c)}catch{}}},{root:nav});
  [...nav.querySelectorAll('button')].slice(0,doc.numPages).forEach((b,i)=>{b.dataset.page=i+1;observer.observe(b)});dialog.addEventListener('close',()=>observer.disconnect(),{once:true});
 }catch(e){report(new Error('PDF 阅读器加载失败：'+e.message))}
}


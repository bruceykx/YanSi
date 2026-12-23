const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
async function run(window,papers,profile){
  assert.equal(process.arch,'arm64');
  const evaluate=expr=>window.webContents.executeJavaScript(expr);
  const wait=async expr=>{
    for(let i=0;i<100;i++){if(await evaluate(expr))return;await new Promise(resolve=>setTimeout(resolve,100));}
    throw Error('Smoke check timed out: '+expr);
  };
  await wait('!!db && document.querySelector("#startup-notice").open');
  assert.equal(await evaluate('document.querySelector("#github-download").href'),'https://github.com/bruceykx/YanSi');
  await evaluate('document.querySelector("#startup-skip").click();document.querySelector("#startup-notice .primary").click()');
  await wait('!document.querySelector("#startup-notice").open && data.startupNoticeDismissedVersion==="2.1-drafts"');
  await evaluate('document.querySelector("[data-action=open-idea]").click();document.querySelector("[data-action=tab][data-value=notes]").click();document.querySelector("[data-action=add-note]").click();document.querySelector("[name=note]").value="macOS 验证便利贴";document.querySelector("#form").requestSubmit()');
  await wait('document.querySelector(".sticky-note")?.textContent.includes("macOS 验证便利贴")');
  await evaluate('document.querySelector("[data-action=tab][data-value=refs]").click()');
  await wait('document.querySelector(".reference-map") && document.querySelector(".reference-list")');
  await evaluate(`updateIdea(1,idea=>idea.files.push({id:"mac-smoke-ref",section:"refs",group:"理论框架",name:"test.pdf",blob:examplePDF("macOS demo"),note:"验证附件",added:Date.now()}))`);
  await wait('data.ideas[0].files.some(f=>f.id==="mac-smoke-ref")');
  const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
  const toolbar=label=>evaluate('Array.from(document.querySelectorAll(".yr-toolbar button")).find(b=>b.textContent==='+JSON.stringify(label)+').click()');
  await click('.map-open[data-file=mac-smoke-ref]');
  await wait('!!document.querySelector(".yr-layer span")');
  await evaluate('(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector(".yr-layer span"));const s=getSelection();s.removeAllRanges();s.addRange(r)})()');
  await toolbar('高亮');
  await wait('!!document.querySelector(".yr-mark") && !!document.querySelector(".yr-card")');
  await evaluate('(()=>{const n=document.querySelectorAll(".yr-card textarea")[1];n.value="macOS 阅读备注";n.dispatchEvent(new Event("input",{bubbles:true}));Array.from(document.querySelectorAll(".yr-card button")).find(b=>b.textContent==="保存").click()})()');
  await wait('!!document.querySelector(".yr-card .yr-saved") && data.ideas[0].files.find(f=>f.id==="mac-smoke-ref").reader.annotations[0].note==="macOS 阅读备注"');
  assert.equal(await evaluate('document.querySelector(".yr-export-label").textContent'),'把批注批量导出为');
  await toolbar('关闭');await wait('!document.querySelector(".yansi-reader")');
  // OCR is exercised using an actual image-only Chinese/English PDF.
  const scan=(await fs.readFile(path.join(__dirname,'smoke-scan.pdf'))).toString('base64');
  await evaluate('updateIdea(1,idea=>idea.files.push({id:"mac-scan",section:"refs",group:"未分类",name:"scan.pdf",note:"",added:Date.now(),blob:new Blob([Uint8Array.from(atob('+JSON.stringify(scan)+'),c=>c.charCodeAt(0))],{type:"application/pdf"})}))');
  await wait('!!document.querySelector(".map-open[data-file=mac-scan]")');
  await click('.map-open[data-file=mac-scan]');
  await wait('document.querySelector(".yr-status")?.textContent.includes("扫描页")');
  await toolbar('本页 OCR');
  for(let i=0;i<900;i++){
    const status=await evaluate('document.querySelector(".yr-status")?.textContent');
    if(status?.includes('OCR 未能运行'))throw Error(status);
    if(status?.includes('已识别'))break;
    if(i===899)throw Error('Offline OCR timed out: '+status);
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(await evaluate('data.ideas[0].files.find(f=>f.id==="mac-scan").reader.ocr[1].some(l=>l.text.includes("心理健康"))'));
  await toolbar('关闭');await wait('!document.querySelector(".yansi-reader")');
  console.log('ARM PDF text highlight, saved state and Chinese/English offline OCR passed.');

  const pdf=path.join(profile,'smoke-test.pdf');
  await fs.writeFile(pdf,Buffer.from(await evaluate('examplePDF("macOS demo").arrayBuffer().then(buffer=>Array.from(new Uint8Array(buffer)))')));
  const fileId='f'.repeat(32);papers.staged.set(fileId,pdf);
  const draft={title:'Apple Silicon workflow test',authors:'Test',stage:'待投稿',date:'2026-01-01',files:{手稿:[{id:fileId,name:'smoke-test.pdf'}]}};
  let result=await papers.dispatch({action:'savePaper',record:draft});
  const id=result[0].id;assert.equal(result[0].stage,'待投稿');
  result=await papers.dispatch({action:'savePaper',id,advancing:true,record:{...draft,stage:'在审',date:'2026-01-02',journal:'Demo Journal'}});
  assert.equal(result[0].stage,'在审');assert.equal(result[0].history.length,1);
  // Import a Word file into the durable workspace and remove the external test source.
  const draftSource=path.join(profile,'smoke-draft.docx');
  const draftBytes=await fs.readFile(path.join(__dirname,'smoke-draft.docx'));
  await fs.writeFile(draftSource,draftBytes);
  const managed=await papers.dispatch({action:'draftImportLegacy',draftPath:draftSource});
  assert.equal(managed.managed,true);
  const managedPath=path.join(papers.root,'Drafts',managed.id,managed.name);
  assert.deepEqual(await fs.readFile(managedPath),draftBytes);
  await fs.rename(draftSource,draftSource+'.removed');
  await evaluate('updateIdea(1,idea=>{idea.drafts=[ '+JSON.stringify(managed)+' ]})');
  await evaluate('openIdea(1);document.querySelector("[data-action=tab][data-value=drafts]").click()');
  await wait('!!document.querySelector(".draft-info")');
  assert.ok(await evaluate('document.querySelector(".draft-info small").textContent.includes("Papers/Drafts/")'));
  assert.equal(await evaluate('data.ideas[0].drafts[0].id'),managed.id);
  const backup=await evaluate('(async()=>{const kit=await import("./reader/backup.mjs");const zip=await kit.createBackup({state:data,call:yansiPaperNative});const plan=await kit.inspectBackup(zip);return {papers:plan.papers.records.length,assets:plan.papers.assets.length,drafts:plan.papers.assets.filter(a=>a.kind==="draft").length,annotations:plan.workspace.ideas[0].files.find(f=>f.id==="mac-smoke-ref").reader.annotations.length}})()');
  assert.deepEqual(backup,{papers:1,assets:2,drafts:1,annotations:1});
  await evaluate('(async()=>{const kit=await import("./reader/backup.mjs");const zip=await kit.createBackup({state:data,call:yansiPaperNative});const plan=await kit.inspectBackup(zip);await kit.restoreBackup({plan,call:yansiPaperNative,token:crypto.randomUUID().replaceAll("-",""),replace:async next=>{await persist(next,true);data=next;render()}})})()');
  assert.deepEqual(await fs.readFile(managedPath),draftBytes);
  console.log('ARM managed Word draft copy, original moved, backup and restore passed.');

  await evaluate('document.querySelector("[data-go=papers]").click()');
  await wait('document.querySelector("#paper-frame").contentDocument?.querySelector("#records")?.textContent.includes("Apple Silicon workflow test")');
  await window.webContents.reload();
  await wait('!!db && data.ideas[0].notes?.some(note=>note.text==="macOS 验证便利贴") && data.ideas[0].files.some(f=>f.id==="mac-smoke-ref")');
  assert.ok(await evaluate('data.ideas[0].files.find(f=>f.id==="mac-smoke-ref").reader.annotations[0].note==="macOS 阅读备注" && data.startupNoticeDismissedVersion==="2.1-drafts"'));
  assert.equal(await evaluate('data.ideas[0].drafts[0].id'),managed.id);
  assert.deepEqual(await fs.readFile(managedPath),draftBytes);
  assert.equal(await fs.readFile(papers.filePath({id:fileId,name:'smoke-test.pdf'}),'utf8').then(s=>s.startsWith('%PDF')),true);
  console.log('ARM macOS smoke verified: launch, startup notice, sticky note, attachments, mind map, native paper workflow, and persisted data.');
}
module.exports={run};

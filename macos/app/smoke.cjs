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
  await evaluate('document.querySelector("#startup-notice .primary").click()');
  await evaluate('document.querySelector("[data-action=open-idea]").click();document.querySelector("[data-action=tab][data-value=notes]").click();document.querySelector("[data-action=add-note]").click();document.querySelector("[name=note]").value="macOS 验证便利贴";document.querySelector("#form").requestSubmit()');
  await wait('document.querySelector(".sticky-note")?.textContent.includes("macOS 验证便利贴")');
  await evaluate('document.querySelector("[data-action=tab][data-value=refs]").click()');
  await wait('document.querySelector(".reference-map") && document.querySelector(".reference-list")');
  await evaluate(`updateIdea(1,idea=>idea.files.push({id:"mac-smoke-ref",section:"refs",group:"理论框架",name:"test.pdf",blob:examplePDF("macOS demo"),note:"验证附件",added:Date.now()}))`);
  await wait('data.ideas[0].files.some(f=>f.id==="mac-smoke-ref")');
  const pdf=path.join(profile,'smoke-test.pdf');
  await fs.writeFile(pdf,Buffer.from(await evaluate('examplePDF("macOS demo").arrayBuffer().then(buffer=>Array.from(new Uint8Array(buffer)))')));
  const fileId='f'.repeat(32);papers.staged.set(fileId,pdf);
  const draft={title:'Apple Silicon workflow test',authors:'Test',stage:'待投稿',date:'2026-01-01',files:{手稿:[{id:fileId,name:'smoke-test.pdf'}]}};
  let result=await papers.dispatch({action:'savePaper',record:draft});
  const id=result[0].id;assert.equal(result[0].stage,'待投稿');
  result=await papers.dispatch({action:'savePaper',id,advancing:true,record:{...draft,stage:'在审',date:'2026-01-02',journal:'Demo Journal'}});
  assert.equal(result[0].stage,'在审');assert.equal(result[0].history.length,1);
  await evaluate('document.querySelector("[data-go=papers]").click()');
  await wait('document.querySelector("#paper-frame").contentDocument?.querySelector("#records")?.textContent.includes("Apple Silicon workflow test")');
  await window.webContents.reload();
  await wait('!!db && data.ideas[0].notes?.some(note=>note.text==="macOS 验证便利贴") && data.ideas[0].files.some(f=>f.id==="mac-smoke-ref")');
  assert.equal(await fs.readFile(papers.filePath({id:fileId,name:'smoke-test.pdf'}),'utf8').then(s=>s.startsWith('%PDF')),true);
  console.log('ARM macOS smoke verified: launch, startup notice, sticky note, attachments, mind map, native paper workflow, and persisted data.');
}
module.exports={run};

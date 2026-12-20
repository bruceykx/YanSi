const xml=s=>String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const header='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const types='http://schemas.openxmlformats.org/package/2006/content-types';
const rel='http://schemas.openxmlformats.org/package/2006/relationships';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const word='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const sheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export function annotationRows(files){return files.flatMap(f=>(f.reader?.annotations??[]).slice().sort((a,b)=>a.page-b.page||a.created-b.created).map(a=>({name:f.name,...a})))}
export function markdown(files){return '# 文献阅读批注\n\n'+annotationRows(files).map(a=>'## '+a.name+' · 第 '+a.page+' 页\n\n**摘录**\n\n'+(a.text||'（图片区域）')+'\n\n**备注**\n\n'+(a.note||'')+(a.image?'\n\n![框选区域]('+a.image+')':'')).join('\n\n---\n\n')}
export function plainText(files){
 return '文献阅读批注\r\n\r\n'+annotationRows(files).map(a=>[
  a.name+' · 第 '+a.page+' 页',
  '原文摘录：'+(a.text||'（图片区域）'),
  '个人备注：'+(a.note||''),
  ...(a.image?['图片区域：请使用 Word 导出查看原图。']:[])
 ].join('\r\n')).join('\r\n\r\n----------------------------------------\r\n\r\n');
}
const blob=(s)=>new Blob([header+s],{type:'application/xml'});
const relationship=(id,type,target)=>'<Relationship Id="'+id+'" Type="'+office+'/'+type+'" Target="'+target+'"/>';
const relationships=(r)=>'<Relationships xmlns="'+rel+'">'+r+'</Relationships>';
const contentTypes=(parts,defaults='')=>'<Types xmlns="'+types+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+defaults+parts.map(([name,type])=>'<Override PartName="/'+name+'" ContentType="'+type+'"/>').join('')+'</Types>';
const wordParagraph=s=>String(s??'').split(/\r?\n/).map(line=>'<w:p><w:r><w:t xml:space="preserve">'+xml(line)+'</w:t></w:r></w:p>').join('');
export async function exportAnnotations(files,format,makeZip,download,name='文献阅读批注'){
 const rows=annotationRows(files);
 if(!rows.length)throw new Error('暂无可导出的高亮或备注。');
 if(format==='txt'){await download(new Blob(['\uFEFF',plainText(files)],{type:'text/plain;charset=utf-8'}),name+'.txt');return}
 if(format==='md'){await download(new Blob([markdown(files)],{type:'text/markdown;charset=utf-8'}),name+'.md');return}
 let entries=[];
 if(format==='docx'){
  const imageEntries=[],imageRels=[];let body=wordParagraph(name);
  for(const [i,a] of rows.entries()){
   body+=wordParagraph(a.name+' · 第 '+a.page+' 页')+wordParagraph('原文摘录：'+(a.text||'（图片区域）'))+wordParagraph('个人备注：'+(a.note||''));
   if(a.image?.startsWith('data:image/png;base64,')){
    const data=Uint8Array.from(atob(a.image.split(',')[1]),c=>c.charCodeAt(0));const id='img'+(i+1),target='media/'+id+'.png';
    imageEntries.push(['word/'+target,new Blob([data],{type:'image/png'})]);imageRels.push(relationship(id,'image',target));
    const dv=new DataView(data.buffer),w=dv.getUint32(16),h=dv.getUint32(20),scale=Math.min(440/w,480/h),cx=Math.round(w*scale*9525),cy=Math.round(h*scale*9525);
    body+='<w:p><w:r><w:drawing><wp:inline><wp:extent cx="'+cx+'" cy="'+cy+'"/><wp:docPr id="'+(i+1)+'" name="Excerpt"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="'+(i+1)+'" name="Excerpt"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
   }
  }
  entries=[['[Content_Types].xml',blob(contentTypes([['word/document.xml','application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml']],'<Default Extension="png" ContentType="image/png"/>'))],['_rels/.rels',blob(relationships(relationship('rId1','officeDocument','word/document.xml')))],['word/document.xml',blob('<w:document xmlns:w="'+word+'" xmlns:r="'+office+'" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>'+body+'</w:body></w:document>')],['word/_rels/document.xml.rels',blob(relationships(imageRels.join('')))],...imageEntries];
 }else if(format==='xlsx'){
  const values=[['文献','页码','摘录','备注','高亮颜色','图片区域'],...rows.map(a=>[a.name,String(a.page),a.text||'',a.note||'',a.color,a.image?'已框选（图片详见 Word）':''])];
  const table=values.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>').join('')+'</row>').join('');
  entries=[['[Content_Types].xml',blob(contentTypes([['xl/workbook.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],['xl/worksheets/sheet1.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml']]))],['_rels/.rels',blob(relationships(relationship('rId1','officeDocument','xl/workbook.xml')))],['xl/workbook.xml',blob('<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="文献批注" sheetId="1" r:id="rId1"/></sheets></workbook>')],['xl/_rels/workbook.xml.rels',blob(relationships(relationship('rId1','worksheet','worksheets/sheet1.xml')))],['xl/worksheets/sheet1.xml',blob('<worksheet xmlns="'+sheet+'"><cols><col min="1" max="1" width="34" customWidth="1"/><col min="3" max="4" width="60" customWidth="1"/></cols><sheetData>'+table+'</sheetData></worksheet>')]];
 }else throw new Error('不支持的导出格式。');
 await download(await makeZip(entries),name+'.'+format);
}

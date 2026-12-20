import {cp,mkdir,readdir,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const here=path.dirname(fileURLToPath(import.meta.url));
const require=createRequire(import.meta.url);
const vendor=path.join(here,'reader','vendor');
const pdf=path.join(here,'node_modules','pdfjs-dist');
const ocr=path.join(vendor,'ocr');
await mkdir(path.join(vendor,'pdfjs'),{recursive:true});
await mkdir(ocr,{recursive:true});
for(const name of ['pdf.mjs','pdf.worker.mjs'])await cp(path.join(pdf,'build',name),path.join(vendor,'pdfjs',name));
for(const name of ['cmaps','standard_fonts','wasm','LICENSE'])await cp(path.join(pdf,name),path.join(vendor,'pdfjs',name),{recursive:true});
await build({stdin:{contents:'export {PaddleOCR} from "@paddleocr/paddleocr-js";',resolveDir:here},bundle:true,platform:'browser',format:'esm',outfile:path.join(ocr,'ocr.mjs'),target:'es2022',loader:{'.wasm':'file'},external:['fs','path'],minify:true});
const ort=path.join(here,'node_modules','onnxruntime-web','dist');
for(const name of await readdir(ort))if(/^ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs)$/.test(name))await cp(path.join(ort,name),path.join(ocr,name));
for(const [name,source] of [['det.tar',process.argv[2]],['rec.tar',process.argv[3]]]){
 const target=path.join(ocr,name);
 if(source)await cp(path.resolve(source),target);
 try{if(!(await stat(target)).size)throw Error('empty')}catch{throw Error('Missing model: '+target+'. Supply the official browser-compatible ONNX model TAR when preparing assets.')}
}
console.log('Reader assets prepared.');


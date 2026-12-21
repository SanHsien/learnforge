import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

test('local browser assets match installed packages except the documented OCR patch', () => {
  const mappings = {
    'mammoth.browser.min.js': 'mammoth/mammoth.browser.min.js',
    'mammoth-LICENSE.txt': 'mammoth/LICENSE',
    'pdf.min.mjs': 'pdfjs-dist/build/pdf.min.mjs',
    'pdf.worker.min.mjs': 'pdfjs-dist/build/pdf.worker.min.mjs',
    'pdfjs-LICENSE.txt': 'pdfjs-dist/LICENSE',
    'ocr/chi_tra.traineddata.gz': '@tesseract.js-data/chi_tra/4.0.0_best_int/chi_tra.traineddata.gz',
    'ocr/worker.min.js': 'tesseract.js/dist/worker.min.js',
    'ocr/worker.min.js.LICENSE.txt': 'tesseract.js/dist/worker.min.js.LICENSE.txt',
    'ocr/tesseract.min.js.LICENSE.txt': 'tesseract.js/dist/tesseract.min.js.LICENSE.txt'
  };
  for (const name of readdirSync('vendor/ocr/core')) mappings['ocr/core/' + name] = 'tesseract.js-core/' + name;
  for (const [asset, source] of Object.entries(mappings)) {
    const read = path => {
      const data = readFileSync(path);
      if (asset === 'mammoth-LICENSE.txt') return Buffer.from(data.toString().replace(/[ \t]+$/gm, '').replaceAll('\r\n', '\n'));
      return /[.](wasm|gz)$/.test(asset) ? data : Buffer.from(data.toString().replaceAll('\r\n', '\n'));
    };
    assert.ok(read('vendor/' + asset).equals(read('node_modules/' + source)), asset);
  }
  const patched = readFileSync('vendor/ocr/tesseract.min.js', 'utf8');
  assert.match(patched, /^\/\*! Modified by LearnForge:/);
  for (const option of ['initializationSignal', 'initializationTimeoutMs']) assert.ok(patched.includes(option), option);
});

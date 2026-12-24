import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { openBoundedDocx } from '../src/docx-zip.js';
import { normalizePdfText, parseMaterialFile, validateImageFile, validateMediaFile } from '../src/material-import.js';

const bytesFile = (name, bytes) => ({name, size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer});
const textFile = (name, value) => bytesFile(name, new TextEncoder().encode(value));

async function docxFile(name, contents = '<document/>') {
  const zip = new JSZip();
  zip.file('word/document.xml', contents);
  const buffer = await zip.generateAsync({type: 'arraybuffer', compression: 'DEFLATE'});
  return {name, size: buffer.byteLength, arrayBuffer: async () => buffer};
}

test('文字教材匯入保存格式與來源，去除 UTF-8 BOM', async () => {
  const result = await parseMaterialFile(textFile('第一章.md', '\uFEFF第一章：分數'));
  assert.equal(result.content, '第一章：分數');
  assert.deepEqual(result.source, {name: '第一章.md', type: 'text/markdown'});
});

test('SRT 與 WebVTT 逐字稿解析與來源保留', async () => {
  const srt = '1\n00:00:00,000 --> 00:00:01,000\n第一句\n\n2\n00:00:01,000 --> 00:00:02,000\n第二句';
  const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n中文 <b>測試</b>';
  assert.deepEqual(await parseMaterialFile(textFile('講座.srt', srt)), {
    content: '第一句\n第二句', source: {name: '講座.srt', type: 'application/x-subrip'}
  });
  assert.equal((await parseMaterialFile(textFile('講座.vtt', vtt))).content, '中文 測試');
  const metadata = 'WEBVTT - 講座\nKind: captions\nLanguage: zh-TW\n\n00:00:00.000 --> 00:00:01.000\n中文';
  assert.equal((await parseMaterialFile(textFile('youtube.vtt', metadata))).content, '中文');
  assert.equal((await parseMaterialFile(textFile('tight.vtt', 'WEBVTT\n00:00:00.000 --> 00:00:01.000\n中文'))).content, '中文');
  await assert.rejects(() => parseMaterialFile(textFile('bad.vtt', '00:00:00.000 --> 00:00:01.000\n不合法')), /WEBVTT/);
  await assert.rejects(() => parseMaterialFile(textFile('bad.srt', '任意文字')), /時間碼/);
  await assert.rejects(() => parseMaterialFile(textFile('empty.srt', '1\n00:00:00,000 --> 00:00:01,000')), /時間碼/);
});

test('文字檔讀取中取消後不可交付教材', async () => {
  const controller = new AbortController();
  const file = {
    name: 'slow.txt', size: 10,
    arrayBuffer: async () => { controller.abort(); return new TextEncoder().encode('已取消的教材').buffer; }
  };
  await assert.rejects(() => parseMaterialFile(file, controller.signal), {name: 'AbortError'});
});

test('DOCX 解碼中取消後不可交付教材', async () => {
  const previous = globalThis.mammoth;
  const controller = new AbortController();
  try {
    globalThis.mammoth = {extractRawText: async () => {
      controller.abort();
      return {value: '已取消的 Word 內容'};
    }};
    const file = await docxFile('slow.docx');
    await assert.rejects(() => parseMaterialFile(file, controller.signal), {name: 'AbortError'});
  } finally { globalThis.mammoth = previous; }
});

test('圖片檔案須符合副檔名、內容簽章及尺寸限制', async () => {
  const file = (name, bytes, size = bytes.length) => ({name, size, slice: () => ({arrayBuffer: async () => Uint8Array.from(bytes).buffer})});
  assert.deepEqual(await validateImageFile(file('chapter.png', [137, 80, 78, 71, 13, 10, 26, 10])), {name: 'chapter.png', type: 'image/png'});
  assert.deepEqual(await validateImageFile(file('chapter.jpg', [255, 216, 255])), {name: 'chapter.jpg', type: 'image/jpeg'});
  await assert.rejects(() => validateImageFile(file('fake.png', [60, 115, 118, 103])), /格式與檔案內容不符/);
  await assert.rejects(() => validateImageFile(file('large.png', [137, 80, 78, 71, 13, 10, 26, 10], 9 * 1024 * 1024)), /8 MB/);
  await assert.rejects(() => validateImageFile(file('image.svg', [60, 115, 118, 103])), /僅支援/);
});

test('影音只接受受限格式、大小與實際檔頭', async () => {
  const file = (name, bytes, size = bytes.length) => ({name, size, slice: () => ({arrayBuffer: async () => Uint8Array.from(bytes).buffer})});
  assert.deepEqual(await validateMediaFile(file('lecture.mp3', [73, 68, 51, 4])), {name: 'lecture.mp3', type: 'audio/mpeg'});
  assert.deepEqual(await validateMediaFile(file('lecture.wav', [82,73,70,70,0,0,0,0,87,65,86,69])), {name: 'lecture.wav', type: 'audio/wav'});
  assert.deepEqual(await validateMediaFile(file('lecture.mp4', [0,0,0,24,102,116,121,112])), {name: 'lecture.mp4', type: 'video/mp4'});
  await assert.rejects(() => validateMediaFile(file('fake.mp4', [60,115,118,103])), /內容不符/);
  await assert.rejects(() => validateMediaFile(file('huge.mp3', [73,68,51], 101 * 1024 * 1024)), /100 MB/);
  await assert.rejects(() => validateMediaFile(file('danger.html', [73,68,51])), /僅支援/);
});

test('不支援的 DOC 與空白檔案不能假裝成功', async () => {
  await assert.rejects(() => parseMaterialFile(textFile('old.doc', 'something')), /DOCX/);
  await assert.rejects(() => parseMaterialFile(textFile('empty.txt', '')), /空白/);
  await assert.rejects(() => parseMaterialFile(textFile('blank.txt', ' ')), /未擷取到文字/);
});

test('DOCX 擷取器回傳內容與格式且掃描不到文字時拒絕', async () => {
  const previous = globalThis.mammoth;
  try {
    const file = await docxFile('unit.docx');
    globalThis.mammoth = {extractRawText: async () => ({value: '合成課文'})};
    assert.deepEqual(await parseMaterialFile(file), {
      content: '合成課文',
      source: {name: 'unit.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
    });
    globalThis.mammoth = {extractRawText: async () => ({value: ''})};
    await assert.rejects(() => parseMaterialFile(file), /未擷取到文字/);
  } finally { globalThis.mammoth = previous; }
});


test('Big5 and UTF-16 study files are read correctly; undecodable text is refused', async () => {
  const big5 = [0xa4, 0xa4, 0xa4, 0xe5, 0xbd, 0xd2, 0xa5, 0xbb];
  assert.equal((await parseMaterialFile(bytesFile('a.txt', big5))).content, '中文課本');
  for (const [bom, little] of [[[0xff, 0xfe], true], [[0xfe, 0xff], false]]) {
    const units = [...'中文課本'].flatMap(char => {
      const code = char.charCodeAt(0);
      return little ? [code & 255, code >> 8] : [code >> 8, code & 255];
    });
    assert.equal((await parseMaterialFile(bytesFile('a.txt', [...bom, ...units]))).content, '中文課本');
  }
  await assert.rejects(() => parseMaterialFile(bytesFile('a.txt', [0xff, 0xff, 0x80, 0x81])), /文字編碼/);
});

test('PDF look-alike radicals become ordinary ideographs', () => {
  assert.equal(normalizePdfText('第⼀章 ⽔在⾼⼭，⻑度①'), '第一章 水在高山，長度①');
});

test('Subtitles drop caption tags and keep comparison signs', async () => {
  const result = await parseMaterialFile(textFile('nested.srt', '1\n00:00:00,000 --> 00:00:01,000\n<<b>text</b>> <unfinished'));
  assert.equal(result.content, '<text> <unfinished');
  const samples = [
    ['若 x < 3 且 y > 2 則成立', '若 x < 3 且 y > 2 則成立'],
    ['<c.yellow>黃字</c> <v 老師>說明</v>', '黃字 說明'],
    ['<font color="#fff">白字</font>', '白字'],
    ['before <b>bold</b> after', 'before bold after'],
    ['a > b < c', 'a > b < c'],
    ['A &amp; B', 'A &amp; B']
  ];
  for (const [input, expected] of samples) {
    const parsed = await parseMaterialFile(textFile('nested.srt', `1\n00:00:00,000 --> 00:00:01,000\n${input}`));
    assert.equal(parsed.content, expected);
  }
  const vtt = await parseMaterialFile(textFile('a.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\n<00:01.500>A &amp; B &lt; C &amp;lt; D'));
  assert.equal(vtt.content, 'A & B < C &lt; D');
});

test('Preview extensions cannot resolve inherited properties', async () => {
  const file = {name: 'sample.constructor', size: 16, slice: () => ({arrayBuffer: async () => Uint8Array.from([26,69,223,163]).buffer})};
  await assert.rejects(() => validateImageFile(file));
  await assert.rejects(() => validateMediaFile(file));
});


test('Material extensions cannot resolve inherited properties', async () => {
  for (const extension of ['constructor', '__proto__', 'toString']) {
    await assert.rejects(() => parseMaterialFile(textFile('sample.' + extension, 'test')), /DOCX/);
  }
});

test('DOCX bounded ZIP rejects excessive or dishonest expansion and malformed files', async () => {
  const valid = await docxFile('valid.docx');
  const rebuilt = await openBoundedDocx(await valid.arrayBuffer());
  const zip = await JSZip.loadAsync(rebuilt, {checkCRC32: true});
  assert.equal(await zip.file('word/document.xml').async('string'), '<document/>');
  const large = await docxFile('large.docx', 'a'.repeat(16 * 1024 * 1024 + 1));
  const oversized = await large.arrayBuffer();
  await assert.rejects(() => openBoundedDocx(oversized), /安全限制/);
  const dishonest = oversized.slice(0);
  const view = new DataView(dishonest);
  const central = view.getUint32(dishonest.byteLength - 6, true);
  // JSZip creates an empty word/ directory before the document.
  const entry = central + 46 + view.getUint16(central + 28, true) +
    view.getUint16(central + 30, true) + view.getUint16(central + 32, true);
  const local = view.getUint32(entry + 42, true);
  view.setUint32(entry + 24, 100, true);
  view.setUint32(local + 22, 100, true);
  await assert.rejects(() => openBoundedDocx(dishonest), /安全限制/);
  await assert.rejects(() => openBoundedDocx(new ArrayBuffer(10)), /安全限制/);
});

test('rejects invalid minute, second and non-increasing subtitle ranges', async () => {
  for (const cue of ['00:60:00,000 --> 01:01:00,000', '00:00:60,000 --> 00:02:00,000',
    '00:00:02,000 --> 00:00:01,999', '00:00:01,000 --> 00:00:01,000']) {
    await assert.rejects(parseMaterialFile(textFile('lesson.srt', cue + '\ntext')), /時間碼/);
  }
});

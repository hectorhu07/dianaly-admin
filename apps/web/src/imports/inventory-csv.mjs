import * as XLSX from 'xlsx';

export const CSV_ENCODINGS = [
  ['auto', 'Detectar automáticamente'],
  ['utf-8', 'UTF-8'],
  ['windows-1252', 'Windows / ANSI (1252)'],
  ['utf-16le', 'Unicode UTF-16 LE'],
  ['utf-16be', 'Unicode UTF-16 BE'],
  ['cp850', 'DOS (850)'],
  ['macintosh', 'Macintosh clásico'],
];

const DOS_CHARACTERS = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\xad±‗¾¶§÷¸°¨·¹³²■\xa0';
const INVALID_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/u;
const BROKEN_UTF8 = /(?:Ã[\u0080-\u00bf]|Â[\u0080-\u00bf]|â[€‚„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|ðŸ)/u;

function assertReadable(text) {
  if (INVALID_TEXT.test(text) || BROKEN_UTF8.test(text)) {
    throw new Error('El CSV contiene caracteres dañados o una codificación distinta. Cambia la codificación y revisa la vista previa. Si persiste, exporta nuevamente el archivo original como CSV UTF-8.');
  }
}

function detectEncoding(bytes) {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) ||
      (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)) {
    throw new Error('El CSV está en UTF-32. Exporta el archivo como CSV UTF-8.');
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  // Excel also produces UTF-16 text without a byte-order mark.
  const sample = bytes.subarray(0, Math.min(bytes.length, 1024));
  let evenZeros = 0;
  let oddZeros = 0;
  for (let index = 0; index < sample.length; index++) {
    if (sample[index] === 0) {
      if (index % 2) oddZeros++;
      else evenZeros++;
    }
  }
  if (oddZeros > sample.length / 5 && evenZeros < sample.length / 20) return 'utf-16le';
  if (evenZeros > sample.length / 5 && oddZeros < sample.length / 20) return 'utf-16be';
  try {
    new TextDecoder('utf-8', {fatal:true}).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

export function decodeCsv(buffer, requestedEncoding = 'auto') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!bytes.length) throw new Error('El archivo CSV está vacío.');
  const encoding = requestedEncoding === 'auto' ? detectEncoding(bytes) : requestedEncoding;
  if (!CSV_ENCODINGS.some(([value]) => value === encoding)) throw new Error('Selecciona una codificación válida.');
  let text;
  try {
    text = encoding === 'cp850'
      ? Array.from(bytes, byte => byte < 128 ? String.fromCharCode(byte) : DOS_CHARACTERS[byte - 128]).join('')
      : new TextDecoder(encoding, {fatal:true}).decode(bytes);
  } catch {
    throw new Error('El archivo no es válido en la codificación seleccionada. Prueba otra codificación o expórtalo como CSV UTF-8.');
  }
  text = text.replace(/^\ufeff/, '').normalize('NFC');
  assertReadable(text);
  return {text, encoding};
}

export function parseInventoryCsv(buffer, requestedEncoding = 'auto') {
  const {text, encoding} = decodeCsv(buffer, requestedEncoding);
  const workbook = XLSX.read(text, {type:'string', raw:true});
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, {defval:''});
  const normalizeHeader = value => String(value).trim().toLowerCase().replace(/[ _-]/g, '');
  const get = (row, key) => row[Object.keys(row).find(header => normalizeHeader(header) === normalizeHeader(key))] ?? '';
  const items = rows.map(row => ({
    name:get(row, 'Name'),
    brand:get(row, 'ProductGroup'),
    sku:get(row, 'SKU'),
    barcode:get(row, 'Barcode'),
    unit_measure:get(row, 'MeasurementUnit'),
    price:get(row, 'Price'),
  })).filter(row => String(row.name).trim());
  if (!items.length) throw new Error('No encontré productos con la columna Name. Revisa los encabezados y el separador del CSV.');
  return {items, encoding};
}

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeCsv, parseInventoryCsv} from '../apps/web/src/imports/inventory-csv.mjs';

const csv = 'Name,ProductGroup,SKU,Barcode,MeasurementUnit,Price\r\n"Muñeca, edición especial",Peña,000123,0012345678901,PZA,12.50\r\n';
const utf8 = text => new TextEncoder().encode(text);
const utf16be = text => Buffer.from(text, 'utf16le').swap16();

for (const [name, bytes] of [
  ['UTF-8 sin BOM', utf8(csv)],
  ['UTF-8 con BOM', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(csv)])],
  ['Windows-1252', Buffer.from(csv, 'latin1')],
  ['UTF-16 LE con BOM', Buffer.from('\ufeff' + csv, 'utf16le')],
  ['UTF-16 BE con BOM', utf16be('\ufeff' + csv)],
  ['UTF-16 LE sin BOM', Buffer.from(csv, 'utf16le')],
  ['UTF-16 BE sin BOM', utf16be(csv)],
]) {
  test(name + ' conserva ñ y ceros iniciales', () => {
    const {items} = parseInventoryCsv(bytes);
    assert.equal(items[0].name, 'Muñeca, edición especial');
    assert.equal(items[0].brand, 'Peña');
    assert.equal(items[0].sku, '000123');
    assert.equal(items[0].barcode, '0012345678901');
    assert.equal(items[0].price, '12.50');
  });
}

test('conserva Unicode completo y normaliza acentos descompuestos', () => {
  const result = parseInventoryCsv(utf8('Name,Price\n"Peña áéíóú ü ¿¡ € 中文 💄 n\u0303",20'));
  assert.equal(result.items[0].name, 'Peña áéíóú ü ¿¡ € 中文 💄 ñ');
});

for (const delimiter of [',', ';', '\t']) {
  test('interpreta el separador ' + JSON.stringify(delimiter) + ' y campos entrecomillados', () => {
    const text = ['Name', 'SKU', 'Price'].join(delimiter) + '\n' + ['"Diseño ""Niña""\nEspecial"', '0001', '10'].join(delimiter);
    const {items} = parseInventoryCsv(utf8(text));
    assert.equal(items[0].name, 'Diseño "Niña"\nEspecial');
    assert.equal(items[0].sku, '0001');
  });
}

test('reconoce la directiva sep de Excel', () => {
  assert.equal(parseInventoryCsv(utf8('sep=;\r\nName;Price\r\nPeña;10')).items[0].name, 'Peña');
});

test('Windows-1252 conserva comillas tipográficas, euro y acentos', () => {
  const text = decodeCsv(Buffer.from([0x93, 0xf1, 0x94, 0x20, 0x80])).text;
  assert.equal(text, '“ñ” €');
});

test('permite elegir DOS y Macintosh cuando no hay información para distinguirlos', () => {
  const make = byte => Buffer.concat([Buffer.from('Name,Price\nPe'), Buffer.from([byte]), Buffer.from('a,10')]);
  assert.equal(parseInventoryCsv(make(0xa4), 'cp850').items[0].name, 'Peña');
  assert.equal(parseInventoryCsv(make(0x96), 'macintosh').items[0].name, 'Peña');
});

test('bloquea texto previamente dañado y mezcla de codificaciones antes de importar', () => {
  for (const text of ['PeÃ±a', 'PeÃƒÂ±a', 'Pe\ufffda', 'Pe\u0000a', 'Diseño â€“ rosa']) {
    assert.throws(() => parseInventoryCsv(utf8('Name,Price\n' + text + ',10')), /caracteres dañados/);
  }
  assert.throws(() => parseInventoryCsv(Buffer.concat([utf8('Name,Price\nPeña '), Buffer.from([0xf1]), utf8(',10')])));
});

test('reporta archivos vacíos, UTF-32 y Unicode incompleto', () => {
  assert.throws(() => decodeCsv(new Uint8Array()), /vacío/);
  assert.throws(() => decodeCsv(Buffer.from([0xff, 0xfe, 0, 0, 0x41, 0, 0, 0])), /UTF-32/);
  assert.throws(() => decodeCsv(Buffer.from([0xef, 0xbb, 0xbf, 0xc3])), /no es válido/);
  assert.throws(() => decodeCsv(Buffer.from([0xff, 0xfe, 0x41])), /no es válido/);
  assert.throws(() => parseInventoryCsv(utf8('Nombre,Precio\nPeña,10')), /columna Name/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createDemoProofPng } = require('./demo-proof');

test('creates a valid PNG fixture with an explicit fictive watermark', () => {
  const png = createDemoProofPng();
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  let offset = 8;
  const chunks = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const name = png.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    chunks.push({ name, data: png.subarray(dataStart, dataEnd) });
    offset = dataEnd + 4;
  }

  assert.equal(offset, png.length);
  assert.deepEqual(chunks.map((chunk) => chunk.name), ['IHDR', 'IDAT', 'IEND']);
  const [header] = chunks;
  assert.equal(header.data.readUInt32BE(0), 900);
  assert.equal(header.data.readUInt32BE(4), 560);
  assert.equal(header.data[8], 8);
  assert.equal(header.data[9], 2);

  const decoded = zlib.inflateSync(chunks[1].data);
  const pixelOffset = 164 * (900 * 3 + 1) + 1 + 116 * 3;
  assert.deepEqual([...decoded.subarray(pixelOffset, pixelOffset + 3)], [174, 76, 59]);
});

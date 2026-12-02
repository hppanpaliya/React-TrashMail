const { Binary } = require("mongodb");

function rawBytes(raw) {
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Binary) {
    const bytes = raw.value();
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return null;
}

module.exports = { rawBytes };

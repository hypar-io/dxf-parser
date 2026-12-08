/**
 * Reader for binary DXF files (DXF Reference, "Binary DXF Files").
 *
 * `binaryDxfToLines` converts the binary groups to the array of text lines
 * (code line, value line, ...) that DxfArrayScanner reads, so the parser reads
 * binary and ASCII DXF the same way.
 */
/** The 22 bytes at the start of a binary DXF file: "AutoCAD Binary DXF", CR, LF, SUB, NUL. */
const SENTINEL = [
    0x41, 0x75, 0x74, 0x6f, 0x43, 0x41, 0x44, 0x20, 0x42, 0x69, 0x6e, 0x61, 0x72, 0x79, 0x20, 0x44, 0x58, 0x46,
    0x0d, 0x0a, 0x1a, 0x00,
];
export function toUint8Array(source) {
    return ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
        : new Uint8Array(source);
}
export function isBinaryDxf(bytes) {
    if (bytes.length < SENTINEL.length)
        return false;
    return SENTINEL.every((byte, index) => bytes[index] === byte);
}
/** Value type of a group code in a binary DXF file. */
function valueTypeForCode(code) {
    if (code >= 10 && code <= 59)
        return 'double';
    if (code >= 60 && code <= 79)
        return 'int16';
    if (code >= 90 && code <= 99)
        return 'int32';
    if (code >= 110 && code <= 149)
        return 'double';
    if (code >= 160 && code <= 169)
        return 'int64';
    if (code >= 170 && code <= 179)
        return 'int16';
    if (code >= 210 && code <= 239)
        return 'double';
    if (code >= 270 && code <= 289)
        return 'int16';
    if (code >= 290 && code <= 299)
        return 'byte';
    if (code >= 310 && code <= 319)
        return 'chunk';
    if (code >= 370 && code <= 389)
        return 'int16';
    if (code >= 400 && code <= 409)
        return 'int16';
    if (code >= 420 && code <= 429)
        return 'int32';
    if (code >= 440 && code <= 459)
        return 'int32';
    if (code >= 460 && code <= 469)
        return 'double';
    if (code === 1004)
        return 'chunk';
    if (code >= 1010 && code <= 1059)
        return 'double';
    if (code >= 1060 && code <= 1070)
        return 'int16';
    if (code === 1071)
        return 'int32';
    return 'string';
}
/**
 * Converts a binary DXF file to the lines of the equivalent ASCII DXF file.
 * Throws when the file does not start with the binary DXF sentinel or ends in the middle of a group.
 */
export function binaryDxfToLines(bytes) {
    if (!isBinaryDxf(bytes))
        throw new Error('Not a binary DXF file: missing "AutoCAD Binary DXF" sentinel');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder('utf-8');
    const lines = [];
    let offset = SENTINEL.length;
    // R12 and earlier write a 1 byte group code (255 then 2 bytes for extended codes);
    // R13 and later write 2 bytes. Files start with code 0 (SECTION): a 1 byte code is
    // followed by the first letter of "SECTION", a 2 byte code by 0x00.
    const isTwoByteCode = !(bytes[offset] === 0 && bytes[offset + 1] !== 0);
    const requireBytes = (count) => {
        if (offset + count > bytes.length) {
            throw new Error(`Unexpected end of input: binary DXF ends in the middle of a group at byte ${offset}`);
        }
    };
    while (offset < bytes.length) {
        let code;
        if (isTwoByteCode) {
            requireBytes(2);
            code = view.getUint16(offset, true);
            offset += 2;
        }
        else {
            requireBytes(1);
            code = bytes[offset++];
            if (code === 255) {
                requireBytes(2);
                code = view.getUint16(offset, true);
                offset += 2;
            }
        }
        let value;
        switch (valueTypeForCode(code)) {
            case 'double':
                requireBytes(8);
                value = String(view.getFloat64(offset, true));
                offset += 8;
                break;
            case 'int16':
                requireBytes(2);
                value = String(view.getInt16(offset, true));
                offset += 2;
                break;
            case 'int32':
                requireBytes(4);
                value = String(view.getInt32(offset, true));
                offset += 4;
                break;
            case 'int64':
                requireBytes(8);
                value = String(view.getBigInt64(offset, true));
                offset += 8;
                break;
            case 'byte':
                requireBytes(1);
                value = bytes[offset] === 0 ? '0' : '1';
                offset += 1;
                break;
            case 'chunk': {
                requireBytes(1);
                const length = bytes[offset++];
                requireBytes(length);
                // ASCII DXF writes a binary chunk as hexadecimal text.
                let hex = '';
                for (let i = 0; i < length; i++)
                    hex += bytes[offset + i].toString(16).padStart(2, '0').toUpperCase();
                value = hex;
                offset += length;
                break;
            }
            default: {
                const end = bytes.indexOf(0, offset);
                if (end === -1) {
                    throw new Error(`Unexpected end of input: binary DXF string for code ${code} has no terminating NUL`);
                }
                value = decoder.decode(bytes.subarray(offset, end));
                offset = end + 1;
            }
        }
        lines.push(String(code), value);
    }
    return lines;
}

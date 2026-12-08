/**
 * Reader for binary DXF files (DXF Reference, "Binary DXF Files").
 *
 * `binaryDxfToLines` converts the binary groups to the array of text lines
 * (code line, value line, ...) that DxfArrayScanner reads, so the parser reads
 * binary and ASCII DXF the same way.
 */
export declare function toUint8Array(source: ArrayBuffer | ArrayBufferView): Uint8Array;
export declare function isBinaryDxf(bytes: Uint8Array): boolean;
/**
 * Converts a binary DXF file to the lines of the equivalent ASCII DXF file.
 * Throws when the file does not start with the binary DXF sentinel or ends in the middle of a group.
 */
export declare function binaryDxfToLines(bytes: Uint8Array): string[];

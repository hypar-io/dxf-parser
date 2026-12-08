import * as fs from 'fs';
import * as path from 'path';
import should from 'should';
import DxfParser from '../esm/index.js';
import { binaryDxfToLines, isBinaryDxf } from '../esm/binaryDxf.js';

const __dirname = path.dirname(new URL(import.meta.url).pathname);

const SENTINEL = Buffer.from('AutoCAD Binary DXF\r\n\x1a\0', 'latin1');

// Test-side encoder. Group types are chosen per code from the DXF Reference table, independent of src.
function encodeGroup(code, value, { oneByteCodes = false } = {}) {
	let head;
	if (oneByteCodes && code < 255) {
		head = Buffer.from([code]);
	} else if (oneByteCodes) {
		head = Buffer.from([255, code & 0xff, code >> 8]);
	} else {
		head = Buffer.alloc(2);
		head.writeUInt16LE(code);
	}
	let body;
	if ((code >= 10 && code <= 59) || (code >= 110 && code <= 149) || (code >= 210 && code <= 239) || (code >= 460 && code <= 469) || (code >= 1010 && code <= 1059)) {
		body = Buffer.alloc(8);
		body.writeDoubleLE(Number(value));
	} else if ((code >= 60 && code <= 79) || (code >= 170 && code <= 179) || (code >= 270 && code <= 289) || (code >= 370 && code <= 409) || (code >= 1060 && code <= 1070)) {
		body = Buffer.alloc(2);
		body.writeInt16LE(Number(value));
	} else if ((code >= 90 && code <= 99) || (code >= 420 && code <= 429) || (code >= 440 && code <= 459) || code === 1071) {
		body = Buffer.alloc(4);
		body.writeInt32LE(Number(value));
	} else if (code >= 160 && code <= 169) {
		body = Buffer.alloc(8);
		body.writeBigInt64LE(BigInt(value));
	} else if (code >= 290 && code <= 299) {
		body = Buffer.from([Number(value)]);
	} else if ((code >= 310 && code <= 319) || code === 1004) {
		const bytes = Buffer.from(value, 'hex');
		body = Buffer.concat([Buffer.from([bytes.length]), bytes]);
	} else {
		body = Buffer.concat([Buffer.from(String(value), 'utf8'), Buffer.from([0])]);
	}
	return Buffer.concat([head, body]);
}

function encodeBinaryDxf(groups, options) {
	return Buffer.concat([SENTINEL, ...groups.map(([code, value]) => encodeGroup(code, value, options))]);
}

function asciiToGroups(text) {
	const lines = text.split(/\r?\n/);
	const groups = [];
	for (let i = 0; i + 1 < lines.length; i += 2) groups.push([parseInt(lines[i]), lines[i + 1].trim()]);
	return groups;
}

const MINIMAL_GROUPS = [
	[0, 'SECTION'], [2, 'ENTITIES'],
	[0, 'LINE'], [5, '1A'], [8, '0'], [10, 1.5], [20, -2.25], [30, 0], [11, 10], [21, 20], [31, 0],
	[0, 'ENDSEC'],
	[0, 'EOF'],
];

describe('Binary DXF', function () {
	describe('isBinaryDxf()', function () {
		it('is true for the sentinel followed by groups', function () {
			isBinaryDxf(encodeBinaryDxf(MINIMAL_GROUPS)).should.be.true();
		});
		it('is true for the sentinel alone (22 bytes)', function () {
			isBinaryDxf(new Uint8Array(SENTINEL)).should.be.true();
		});
		it('is false for a 21 byte prefix of the sentinel', function () {
			isBinaryDxf(new Uint8Array(SENTINEL.subarray(0, 21))).should.be.false();
		});
		it('is false when one sentinel byte differs', function () {
			const bytes = new Uint8Array(SENTINEL);
			bytes[21] = 1;
			isBinaryDxf(bytes).should.be.false();
		});
		it('is false for an empty array and for ASCII DXF', function () {
			isBinaryDxf(new Uint8Array(0)).should.be.false();
			isBinaryDxf(new Uint8Array(Buffer.from('  0\nSECTION\n'))).should.be.false();
		});
	});

	describe('binaryDxfToLines()', function () {
		const lines = (groups, options) => binaryDxfToLines(new Uint8Array(encodeBinaryDxf(groups, options)));

		it('returns no lines for the sentinel alone', function () {
			lines([]).should.eql([]);
		});
		it('throws without the sentinel', function () {
			(() => binaryDxfToLines(new Uint8Array(Buffer.from('0\nSECTION\n')))).should.throw(/Not a binary DXF/);
		});
		it('reads strings, doubles, int16, int32, int64 and bytes', function () {
			lines([[1, 'text'], [10, 1.5], [70, -3], [90, 100000], [160, '9007199254740993'], [290, 1]])
				.should.eql(['1', 'text', '10', '1.5', '70', '-3', '90', '100000', '160', '9007199254740993', '290', '1']);
		});
		it('reads boundary int16 values', function () {
			lines([[70, 32767], [70, -32768]]).should.eql(['70', '32767', '70', '-32768']);
		});
		it('reads boundary int32 values', function () {
			lines([[90, 2147483647], [90, -2147483648]]).should.eql(['90', '2147483647', '90', '-2147483648']);
		});
		it('reads an empty string as an empty value line', function () {
			lines([[1, ''], [0, 'EOF']]).should.eql(['1', '', '0', 'EOF']);
		});
		it('decodes UTF-8 strings', function () {
			lines([[1, 'Café 日本']]).should.eql(['1', 'Café 日本']);
		});
		it('reads group codes above 255 (2 byte code)', function () {
			lines([[1000, 'xdata'], [1071, 7]]).should.eql(['1000', 'xdata', '1071', '7']);
		});
		it('writes a non-zero boolean byte as 1', function () {
			lines([[290, 0], [290, 5]]).should.eql(['290', '0', '290', '1']);
		});
		it('writes binary chunks as uppercase hex, including a 0 byte and a 255 byte chunk', function () {
			const long = 'ab'.repeat(255);
			lines([[310, ''], [310, '00ff'], [1004, long]])
				.should.eql(['310', '', '310', '00FF', '1004', long.toUpperCase()]);
		});
		it('reads 1 byte group codes of R12 files, including extended code 255', function () {
			lines([[0, 'SECTION'], [10, 2], [1000, 'x']], { oneByteCodes: true })
				.should.eql(['0', 'SECTION', '10', '2', '1000', 'x']);
		});
		it('reads the sentinel followed by a single 2 byte group', function () {
			lines([[0, 'EOF']]).should.eql(['0', 'EOF']);
		});

		describe('truncated input', function () {
			const full = encodeBinaryDxf([[0, 'SECTION'], [10, 1.5]]);
			it('throws when the code is cut after 1 byte', function () {
				(() => binaryDxfToLines(new Uint8Array(full.subarray(0, SENTINEL.length + 2 + 8 + 1))))
					.should.throw(/Unexpected end of input/);
			});
			it('throws when a double is cut after 7 of 8 bytes', function () {
				(() => binaryDxfToLines(new Uint8Array(full.subarray(0, full.length - 1))))
					.should.throw(/Unexpected end of input/);
			});
			it('throws when a string has no terminating NUL', function () {
				(() => binaryDxfToLines(new Uint8Array(full.subarray(0, SENTINEL.length + 2 + 7))))
					.should.throw(/no terminating NUL/);
			});
			it('throws when a chunk is shorter than its length byte', function () {
				const chunk = encodeGroup(310, '0102030405');
				const bytes = Buffer.concat([SENTINEL, chunk.subarray(0, chunk.length - 1)]);
				(() => binaryDxfToLines(new Uint8Array(bytes))).should.throw(/Unexpected end of input/);
			});
		});
	});

	describe('DxfParser.parse()', function () {
		const parser = new DxfParser();

		it('parses an ArrayBuffer of binary DXF', function () {
			const bytes = encodeBinaryDxf(MINIMAL_GROUPS);
			const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
			const dxf = parser.parse(arrayBuffer);
			dxf.entities.should.have.length(1);
			dxf.entities[0].type.should.equal('LINE');
			dxf.entities[0].handle.should.equal('1A');
			dxf.entities[0].vertices.should.eql([{ x: 1.5, y: -2.25, z: 0 }, { x: 10, y: 20, z: 0 }]);
		});
		it('parses a Uint8Array view with a non-zero byteOffset', function () {
			const bytes = encodeBinaryDxf(MINIMAL_GROUPS);
			const padded = new Uint8Array(bytes.length + 10);
			padded.set(bytes, 7);
			const dxf = parser.parse(padded.subarray(7, 7 + bytes.length));
			dxf.entities.should.have.length(1);
		});
		it('parses ASCII DXF bytes as UTF-8 text', function () {
			const ascii = fs.readFileSync(path.join(__dirname, 'data', 'blocks2.dxf'));
			parser.parse(new Uint8Array(ascii)).should.eql(parser.parse(ascii.toString('utf8')));
		});
		it('returns null for a number', function () {
			const original = console.error;
			console.error = () => {};
			try {
				should(parser.parse(42)).be.null();
			} finally {
				console.error = original;
			}
		});
		it('throws "Empty file" for the sentinel alone', function () {
			(() => parser.parse(new Uint8Array(SENTINEL))).should.throw(/Empty file/);
		});
		it('throws when the file ends before the EOF group', function () {
			const bytes = encodeBinaryDxf(MINIMAL_GROUPS.slice(0, -1));
			(() => parser.parse(bytes)).should.throw(/EOF group not read/);
		});

		['blocks2', 'ellipse', 'arc1', 'header'].forEach(function (name) {
			it(`gives the same result as the ASCII original for ${name}.dxf`, function () {
				const text = fs.readFileSync(path.join(__dirname, 'data', name + '.dxf'), 'utf8');
				const fromBinary = parser.parse(encodeBinaryDxf(asciiToGroups(text)));
				const fromText = parser.parse(text);
				fromBinary.should.eql(fromText);
			});
		});
	});
});

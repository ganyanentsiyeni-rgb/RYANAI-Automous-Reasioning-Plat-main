import { describe, expect, it, vi } from 'vitest';
import { createTarArchive, readTarArchive } from './conversationArchive';

describe('conversation TAR archives', () => {
  it('round-trips a manifest, transcript, and binary attachment', async () => {
    const entries = [
      { path: 'manifest.json', data: new TextEncoder().encode('{"version":1}') },
      { path: 'conversation.md', data: new TextEncoder().encode('# RyanAI') },
      { path: 'attachments/message-1-report.pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0xff]) },
    ];
    const archive = createTarArchive(entries);
    const restored = await readTarArchive(archive);
    expect(restored.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path));
    expect(restored.map((entry) => Array.from(entry.data))).toEqual(entries.map((entry) => Array.from(entry.data)));
  });

  it('rejects traversal paths and duplicate names while creating archives', () => {
    expect(() => createTarArchive([{ path: '../secrets.txt', data: new Uint8Array([1]) }])).toThrow(/unsafe path/i);
    expect(() => createTarArchive([
      { path: 'manifest.json', data: new Uint8Array([1]) },
      { path: 'manifest.json', data: new Uint8Array([2]) },
    ])).toThrow(/duplicate/i);
  });

  it('rejects a modified TAR header checksum', async () => {
    const archive = createTarArchive([{ path: 'manifest.json', data: new Uint8Array([1]) }]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    bytes[0] ^= 1;
    await expect(readTarArchive(new Blob([bytes.buffer]))).rejects.toThrow(/checksum/i);
  });

  it('rejects archives containing symbolic links', async () => {
    const archive = createTarArchive([{ path: 'manifest.json', data: new Uint8Array([1]) }]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    bytes[156] = 0x32;
    const checksumHeader = bytes.slice(0, 512);
    checksumHeader.fill(0x20, 148, 156);
    const checksum = checksumHeader.reduce((sum, byte) => sum + byte, 0);
    const encoded = checksum.toString(8).padStart(6, '0');
    bytes.set(new TextEncoder().encode(encoded), 148);
    bytes[154] = 0;
    bytes[155] = 0x20;
    await expect(readTarArchive(new Blob([bytes.buffer]))).rejects.toThrow(/regular files only/i);
  });
});


describe('conversation TAR import security boundaries', () => {
  const block = 512;
  const maxBytes = 250 * 1024 * 1024;
  const encoder = new TextEncoder();

  function putText(target: Uint8Array, offset: number, length: number, value: string) {
    target.set(encoder.encode(value).subarray(0, length), offset);
  }

  function putOctal(target: Uint8Array, offset: number, length: number, value: number) {
    const text = value.toString(8).padStart(length - 1, '0');
    putText(target, offset, length - 1, text);
    target[offset + length - 1] = 0;
  }

  function makeHeader(
    path: string,
    size: number,
    type = '0',
    checksum: 'valid' | 'zero' | 'bad' | 'non-octal' = 'valid',
  ) {
    const header = new Uint8Array(block);
    putText(header, 0, 100, path);
    putOctal(header, 100, 8, 0o644);
    putOctal(header, 108, 8, 0);
    putOctal(header, 116, 8, 0);
    putOctal(header, 124, 12, size);
    putOctal(header, 136, 12, 1700000000);
    header.fill(0x20, 148, 156);
    header[156] = type.charCodeAt(0);
    putText(header, 257, 6, 'ustar');
    putText(header, 263, 2, '00');
    let sum = header.reduce((total, byte) => total + byte, 0);
    if (checksum === 'bad') sum += 13;
    if (checksum === 'zero') {
      header.fill(0, 148, 156);
    } else if (checksum === 'non-octal') {
      putText(header, 148, 8, '888888  ');
    } else {
      putText(header, 148, 6, sum.toString(8).padStart(6, '0'));
      header[154] = 0;
      header[155] = 0x20;
    }
    return header;
  }

  function makeArchive(
    entries: Array<{ path: string; data?: Uint8Array; size?: number; type?: string; checksum?: 'valid' | 'zero' | 'bad' | 'non-octal' }>,
    end = true,
  ) {
    const chunks: Uint8Array[] = [];
    for (const entry of entries) {
      const data = entry.data ?? new Uint8Array();
      const size = entry.size ?? data.byteLength;
      chunks.push(makeHeader(entry.path, size, entry.type ?? '0', entry.checksum ?? 'valid'));
      chunks.push(data);
      const padding = (block - (data.byteLength % block)) % block;
      if (padding) chunks.push(new Uint8Array(padding));
    }
    if (end) chunks.push(new Uint8Array(block * 2));
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new Blob([bytes.buffer as ArrayBuffer]);
  }

  it('accepts zero-byte regular files and a correctly padded payload', async () => {
    const archive = makeArchive([
      { path: 'empty.json', data: new Uint8Array() },
      { path: 'notes.txt', data: encoder.encode('hello') },
    ]);
    const result = await readTarArchive(archive);
    expect(result.map((entry) => [entry.path, entry.data.byteLength])).toEqual([
      ['empty.json', 0],
      ['notes.txt', 5],
    ]);
  });

  it.each([
    '../escape.json',
    'folder/../../escape.json',
    'folder\\\\escape.json',
    '/absolute.json',
    './relative.json',
    'folder//empty-segment.json',
  ])('rejects unsafe path %j', async (path) => {
    await expect(readTarArchive(makeArchive([{ path, data: encoder.encode('x') }]))).rejects.toThrow(/unsafe path/i);
  });

  it('rejects hidden non-zero bytes after a NUL path terminator', async () => {
    const header = makeHeader('safe.json', 0);
    header.set(encoder.encode('hidden'), 20);
    header.fill(0x20, 148, 156);
    const sum = header.reduce((total, byte) => total + byte, 0);
    putText(header, 148, 6, sum.toString(8).padStart(6, '0'));
    header[154] = 0;
    header[155] = 0x20;
    await expect(readTarArchive(new Blob([header.buffer as ArrayBuffer, new Uint8Array(block * 2).buffer as ArrayBuffer]))).rejects.toThrow(/after its terminator/i);
  });

  it.each(['zero', 'bad', 'non-octal'] as const)('rejects %s checksum fields', async (checksum) => {
    await expect(
      readTarArchive(makeArchive([{ path: 'entry.txt', data: encoder.encode('x'), checksum }])),
    ).rejects.toThrow();
  });

  it.each(['1', '2', '3', '4', '5', '6', '9'] as const)('rejects non-regular typeflag %s', async (type) => {
    await expect(readTarArchive(makeArchive([{ path: 'entry.txt', type }]))).rejects.toThrow(/regular files only/i);
  });

  it('rejects a declared payload that extends beyond the available bytes', async () => {
    await expect(
      readTarArchive(makeArchive([{ path: 'truncated.bin', size: 1024, data: new Uint8Array(64) }], false)),
    ).rejects.toThrow(/truncated content/i);
  });

  it('rejects missing payload block padding', async () => {
    const header = makeHeader('unpadded.bin', 1);
    const bytes = new Uint8Array(block + 1);
    bytes.set(header);
    bytes[block] = 0x41;
    await expect(readTarArchive(new Blob([bytes.buffer as ArrayBuffer]))).rejects.toThrow(/truncated content/i);
  });

  it('rejects a truncated header and non-zero trailing bytes after the end marker', async () => {
    await expect(readTarArchive(new Blob([new Uint8Array(100).fill(1).buffer as ArrayBuffer]))).rejects.toThrow();
    const archive = makeArchive([{ path: 'entry.txt', data: encoder.encode('x') }]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    bytes[bytes.length - 1] = 1;
    await expect(readTarArchive(new Blob([bytes]))).rejects.toThrow(/after its end marker/i);
  });

  it('rejects non-zero partial trailing data when no full header block remains', async () => {
    const archive = makeArchive([{ path: 'entry.txt', data: encoder.encode('x') }], false);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const withTrailingByte = new Uint8Array(bytes.length + 1);
    withTrailingByte.set(bytes);
    withTrailingByte[withTrailingByte.length - 1] = 0x41;
    await expect(readTarArchive(new Blob([withTrailingByte.buffer as ArrayBuffer]))).rejects.toThrow(/trailing data/i);
  });

  it('rejects archives over 250 MB before reading or allocating their contents', async () => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
    const oversized = { size: maxBytes + 1, arrayBuffer } as unknown as Blob;
    await expect(readTarArchive(oversized)).rejects.toThrow(/250 MB/i);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('does not return partially parsed entries when a later entry is invalid', async () => {
    const archive = makeArchive([
      { path: 'first.json', data: encoder.encode('first') },
      { path: 'second.json', data: encoder.encode('second'), checksum: 'bad' },
    ]);
    await expect(readTarArchive(archive)).rejects.toThrow(/checksum/i);
  });
});

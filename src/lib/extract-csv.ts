// Zero-dependency client-side CSV / ZIP extractor for eBird exports.
// Reads ZIP Central Directory so files using data descriptors (flag bit 3) work reliably,
// and inflates Deflate (method 8) entries via the browser's built-in DecompressionStream.

const maxCsvBytes = 128 * 1024 * 1024;
const SIG_EOCD = 0x06054b50;
const SIG_CD = 0x02014b50;
const SIG_LFH = 0x04034b50;

function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw Error("이 브라우저에서는 ZIP 자동 해제를 지원하지 않습니다. 압축을 풀어 CSV 파일을 올려주세요.");
  }
  const stream = new Blob([compressed.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  let size = 0;
  const limited = stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > maxCsvBytes) throw Error("압축 해제한 CSV가 128MB를 초과했습니다.");
      controller.enqueue(chunk);
    },
  }));
  const buf = await new Response(limited).arrayBuffer();
  return new Uint8Array(buf);
}

async function extractCsvFromZip(bytes: Uint8Array): Promise<{ text: string; entryName: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (search backwards from end, max 64KB comment + 22B header)
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw Error("올바른 ZIP 파일이 아닙니다.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw Error("손상된 ZIP 파일입니다. 압축을 풀어 CSV 파일을 올려주세요.");
  }

  const decoder = new TextDecoder("utf-8");
  type ZipEntry = { name: string; method: number; compressedSize: number; localHeaderOffset: number };
  const csvEntries: ZipEntry[] = [];

  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== SIG_CD) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const baseName = name.split("/").pop() || "";
    if (
      !name.endsWith("/") &&
      !name.startsWith("__MACOSX/") &&
      !baseName.startsWith("._") &&
      baseName.toLowerCase().endsWith(".csv")
    ) {
      csvEntries.push({ name, method, compressedSize, localHeaderOffset });
    }
  }

  if (!csvEntries.length) {
    throw Error("ZIP 파일 안에서 CSV 파일을 찾지 못했습니다.");
  }

  // Prefer MyEBirdData.csv when multiple CSVs exist inside the archive.
  const picked =
    csvEntries.find(e => (e.name.split("/").pop() || "").toLowerCase() === "myebirddata.csv") ??
    csvEntries.find(e => e.name.toLowerCase().includes("ebird")) ??
    csvEntries[0];

  const lfh = picked.localHeaderOffset;
  if (lfh + 30 > bytes.length || view.getUint32(lfh, true) !== SIG_LFH) {
    throw Error("ZIP 내부 CSV 헤더를 읽지 못했습니다.");
  }

  const lfhNameLen = view.getUint16(lfh + 26, true);
  const lfhExtraLen = view.getUint16(lfh + 28, true);
  const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen;
  const dataEnd = dataStart + picked.compressedSize;
  if (dataEnd > bytes.length) {
    throw Error("ZIP 내부 CSV 데이터가 손상되었습니다.");
  }

  if (picked.method === 0 && picked.compressedSize > maxCsvBytes) throw Error("ZIP 안의 CSV가 128MB를 초과했습니다.");
  const rawSlice = bytes.subarray(dataStart, dataEnd);
  let outBytes: Uint8Array;
  if (picked.method === 0) {
    outBytes = rawSlice;
  } else if (picked.method === 8) {
    outBytes = await inflateRaw(rawSlice);
  } else {
    throw Error("지원하지 않는 ZIP 압축 방식입니다. 압축을 풀어 CSV 파일을 올려주세요.");
  }

  const entryName = picked.name.split("/").pop() || picked.name;
  return { text: decoder.decode(outBytes), entryName };
}

export async function readEbirdCsvFile(file: File): Promise<{ text: string; sourceName: string }> {
  const isZipName = file.name.toLowerCase().endsWith(".zip");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (isZipName || isZipBytes(bytes)) {
    const { text, entryName } = await extractCsvFromZip(bytes);
    return { text, sourceName: entryName };
  }

  return {
    text: new TextDecoder("utf-8").decode(bytes),
    sourceName: file.name,
  };
}

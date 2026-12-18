import { unzipSync } from "fflate";
import type { PairedFrameAsset, UploadedFile } from "../types";

export interface SavedImageItem extends UploadedFile {
  id: string;
  addedAt: number;
}

export interface PairedPromptEntry {
  stem: string;
  name: string;
  prompt: string;
}

export interface PairedEndFrameEntry {
  stem: string;
  asset: PairedFrameAsset;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
  gif: "image/gif",
  avif: "image/avif",
};

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  ...IMAGE_MIME_BY_EXT,
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
};

const DB_NAME = "h3_studio_media_db";
const DB_VERSION = 1;
const STORE_NAME = "uploaded_images";
const MAX_SAVED_IMAGES = 200;

function fileExtension(name: string): string {
  const clean = name.split("?")[0].split("#")[0];
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : "";
}

export function fileStem(pathOrName: string): string {
  const clean = pathOrName.split("?")[0].split("#")[0].replace(/\\/g, "/");
  const lastSlash = clean.lastIndexOf("/");
  const lastDot = clean.lastIndexOf(".");
  const withoutExt = lastDot > lastSlash ? clean.slice(0, lastDot) : clean;
  return withoutExt.trim().toLowerCase();
}

export function baseStem(pathOrName: string): string {
  const clean = pathOrName.split("?")[0].split("#")[0].replace(/\\/g, "/");
  const base = clean.split("/").pop() || clean;
  const lastDot = base.lastIndexOf(".");
  const withoutExt = lastDot > 0 ? base.slice(0, lastDot) : base;
  return withoutExt.trim().toLowerCase();
}

export function parseFrameRoleAndStem(pathOrName: string): {
  role: "start" | "end" | "normal";
  stem: string;
} {
  const clean = pathOrName.split("?")[0].split("#")[0].replace(/\\/g, "/");
  const parts = clean.split("/").filter(Boolean);
  const dirs = parts.slice(0, -1).map((seg) => seg.trim().toLowerCase());
  const rawStem = baseStem(clean);

  const endDirRegex = /^(?:end|last|fim|final|end_frames?|quadro_final)$/;
  const startDirRegex = /^(?:start|first|inicio|início|start_frames?|quadro_inicial)$/;

  let role: "start" | "end" | "normal" = "normal";
  if (dirs.some((d) => endDirRegex.test(d))) {
    role = "end";
  } else if (dirs.some((d) => startDirRegex.test(d))) {
    role = "start";
  }

  let stem = rawStem;
  const endSuffix = rawStem.match(/^(.+?)[_\-\s.]+(?:end|last|fim|final)$/i);
  const endPrefix = rawStem.match(/^(?:end|last|fim|final)[_\-\s.]+(.+?)$/i);
  const startSuffix = rawStem.match(/^(.+?)[_\-\s.]+(?:start|first|inicio|início)$/i);
  const startPrefix = rawStem.match(/^(?:start|first|inicio|início)[_\-\s.]+(.+?)$/i);

  if (endSuffix?.[1]) {
    role = "end";
    stem = endSuffix[1].trim();
  } else if (endPrefix?.[1]) {
    role = "end";
    stem = endPrefix[1].trim();
  } else if (startSuffix?.[1]) {
    if (role === "normal") role = "start";
    stem = startSuffix[1].trim();
  } else if (startPrefix?.[1]) {
    if (role === "normal") role = "start";
    stem = startPrefix[1].trim();
  }

  return { role, stem };
}

function toPairedFrameAsset(file: UploadedFile): PairedFrameAsset {
  return {
    name: file.name,
    type: file.type,
    data: file.data,
    url: file.data || file.url,
    size: file.size,
    ...(file.width ? { width: file.width } : {}),
    ...(file.height ? { height: file.height } : {}),
  };
}

function isTextFile(name: string, mime?: string): boolean {
  const ext = fileExtension(name);
  const lowerMime = (mime || "").toLowerCase();
  return ext === "txt" || lowerMime.startsWith("text/plain");
}

export function extractPromptFromTxt(raw: string): string {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const blockMatch = normalized.match(/\[PROMPT\]\s*([\s\S]*?)\s*\[\/PROMPT\]/i);
  if (blockMatch && typeof blockMatch[1] === "string") {
    return blockMatch[1].trim();
  }
  return normalized.trim();
}

function isZipFile(file: File): boolean {
  const ext = fileExtension(file.name);
  const type = (file.type || "").toLowerCase();
  return (
    ext === "zip" ||
    type === "application/zip" ||
    type === "application/x-zip-compressed" ||
    type === "multipart/x-zip"
  );
}

export function readImageDimensions(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function readFileAsUploadedFile(file: File): Promise<UploadedFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const data = String(reader.result || "");
      const ext = fileExtension(file.name);
      const inferredType = file.type || MEDIA_MIME_BY_EXT[ext] || "";
      const isImg = inferredType.startsWith("image/") || data.startsWith("data:image/");
      const url = isImg ? data : URL.createObjectURL(file);
      const dims = isImg ? await readImageDimensions(data) : null;
      resolve({
        name: file.name,
        type: inferredType,
        data,
        url,
        size: file.size,
        ...(dims ? { width: dims.width, height: dims.height } : {}),
      });
    };
    reader.onerror = () => reject(new Error(`Não foi possível ler "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export async function extractUploadsFromFiles(
  input: FileList | File[],
  options: { allowMedia?: boolean; slot?: "first" | "last" | "refs" } = {}
): Promise<{
  files: UploadedFile[];
  fromZipCount: number;
  skippedCount: number;
  pairedCount: number;
  pairedEndCount: number;
  unmatchedPrompts: PairedPromptEntry[];
  unmatchedEndFrames: PairedEndFrameEntry[];
}> {
  const allowMedia = Boolean(options.allowMedia);
  const detectFrameRoles = !allowMedia && options.slot !== "last";
  const mimeMap = allowMedia ? MEDIA_MIME_BY_EXT : IMAGE_MIME_BY_EXT;
  const rawFiles = Array.from(input).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
  const resolvedItems: Array<{
    file: File;
    relStem: string;
    bStem: string;
    sceneStem: string;
    role: "start" | "end" | "normal";
  }> = [];
  const promptEntries: Array<{ relStem: string; bStem: string; name: string; prompt: string }> = [];
  const textDecoder = new TextDecoder("utf-8");
  let fromZipCount = 0;
  let skippedCount = 0;

  for (const file of rawFiles) {
    if (isZipFile(file)) {
      let archive: Record<string, Uint8Array>;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        archive = unzipSync(bytes);
      } catch {
        throw new Error(`O arquivo ZIP "${file.name}" está corrompido ou em formato inválido.`);
      }
      const entryNames = Object.keys(archive).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
      );
      for (const entryName of entryNames) {
        if (entryName.endsWith("/") || entryName.startsWith("__MACOSX/")) continue;
        const baseName = entryName.split("/").pop() || entryName;
        if (!baseName || baseName.startsWith("._")) continue;
        const entryBytes = archive[entryName];
        if (!entryBytes || entryBytes.byteLength === 0) continue;

        if (isTextFile(baseName)) {
          const rawText = textDecoder.decode(entryBytes);
          const prompt = extractPromptFromTxt(rawText);
          if (prompt) {
            promptEntries.push({
              relStem: fileStem(entryName),
              bStem: baseStem(baseName),
              name: baseName,
              prompt,
            });
          }
          continue;
        }

        const ext = fileExtension(baseName);
        const mime = mimeMap[ext];
        if (!mime) {
          skippedCount += 1;
          continue;
        }
        const safeBytes = new Uint8Array(entryBytes.byteLength);
        safeBytes.set(entryBytes);
        const parsed = parseFrameRoleAndStem(entryName);
        resolvedItems.push({
          file: new File([safeBytes.buffer], baseName, { type: mime }),
          relStem: fileStem(entryName),
          bStem: baseStem(baseName),
          sceneStem: parsed.stem,
          role: detectFrameRoles ? parsed.role : "normal",
        });
        fromZipCount += 1;
      }
      continue;
    }

    if (isTextFile(file.name, file.type)) {
      const rawText = await file.text();
      const prompt = extractPromptFromTxt(rawText);
      if (prompt) {
        promptEntries.push({
          relStem: fileStem(file.name),
          bStem: baseStem(file.name),
          name: file.name,
          prompt,
        });
      }
      continue;
    }

    const ext = fileExtension(file.name);
    const mime = file.type || mimeMap[ext] || "";
    const isImage = mime.startsWith("image/");
    const isSupportedMedia = allowMedia && (isImage || mime.startsWith("video/") || mime.startsWith("audio/"));
    if (isImage || isSupportedMedia) {
      const normalizedFile = file.type ? file : new File([file], file.name, { type: mime });
      const parsed = parseFrameRoleAndStem(file.name);
      resolvedItems.push({
        file: normalizedFile,
        relStem: fileStem(file.name),
        bStem: baseStem(file.name),
        sceneStem: parsed.stem,
        role: detectFrameRoles ? parsed.role : "normal",
      });
    } else {
      skippedCount += 1;
    }
  }

  const promptByRel = new Map<string, { name: string; prompt: string }>();
  const promptByBase = new Map<string, { name: string; prompt: string }>();
  for (const entry of promptEntries) {
    promptByRel.set(entry.relStem, { name: entry.name, prompt: entry.prompt });
    promptByBase.set(entry.bStem, { name: entry.name, prompt: entry.prompt });
  }

  const endAssetBySceneStem = new Map<string, PairedFrameAsset>();
  const primaryItems: Array<{
    item: (typeof resolvedItems)[number];
    read: UploadedFile;
  }> = [];

  for (const item of resolvedItems) {
    const read = await readFileAsUploadedFile(item.file);
    if (item.role === "end" && (read.type.startsWith("image/") || read.data.startsWith("data:image/"))) {
      endAssetBySceneStem.set(item.sceneStem, toPairedFrameAsset(read));
      continue;
    }
    primaryItems.push({ item, read });
  }

  const matchedPromptStems = new Set<string>();
  const matchedEndStems = new Set<string>();
  const uploaded: UploadedFile[] = [];
  let pairedCount = 0;
  let pairedEndCount = 0;

  for (const { item, read } of primaryItems) {
    const isImg = read.type.startsWith("image/") || read.data.startsWith("data:image/");
    if (isImg) {
      const promptMatch =
        promptByRel.get(item.relStem) ??
        promptByBase.get(item.bStem) ??
        promptByBase.get(item.sceneStem);
      if (promptMatch) {
        read.prompt = promptMatch.prompt;
        read.promptName = promptMatch.name;
        matchedPromptStems.add(item.bStem);
        matchedPromptStems.add(item.sceneStem);
        pairedCount += 1;
      }
      const endMatch = endAssetBySceneStem.get(item.sceneStem);
      if (endMatch) {
        read.endFrame = endMatch;
        matchedEndStems.add(item.sceneStem);
        pairedEndCount += 1;
      }
    }
    uploaded.push(read);
  }

  const unmatchedByStem = new Map<string, PairedPromptEntry>();
  for (const entry of promptEntries) {
    if (!matchedPromptStems.has(entry.bStem)) {
      unmatchedByStem.set(entry.bStem, {
        stem: entry.bStem,
        name: entry.name,
        prompt: entry.prompt,
      });
    }
  }

  const unmatchedEndFrames: PairedEndFrameEntry[] = [];
  for (const [stem, asset] of endAssetBySceneStem.entries()) {
    if (!matchedEndStems.has(stem)) {
      unmatchedEndFrames.push({ stem, asset });
    }
  }

  return {
    files: uploaded,
    fromZipCount,
    skippedCount,
    pairedCount,
    pairedEndCount,
    unmatchedPrompts: Array.from(unmatchedByStem.values()),
    unmatchedEndFrames,
  };
}

export function imageSignature(file: Pick<UploadedFile, "name" | "size" | "width" | "height" | "data">): string {
  return `${file.name}|${file.size ?? 0}|${file.width ?? 0}x${file.height ?? 0}|${file.data.length}|${file.data.slice(0, 64)}|${file.data.slice(-48)}`;
}

export function mergeIntoImageBank(
  current: SavedImageItem[],
  incoming: UploadedFile[],
  extraPrompts: PairedPromptEntry[] = [],
  extraEndFrames: PairedEndFrameEntry[] = [],
  options: { pairAsEndFrames?: boolean } = {}
): {
  next: SavedImageItem[];
  selectedFirst: SavedImageItem | null;
  addedCount: number;
  updatedPromptsCount: number;
  updatedEndsCount: number;
} {
  const imageItems = incoming.filter(
    (item) => item.type.startsWith("image/") || item.data.startsWith("data:image/")
  );
  if (imageItems.length === 0 && extraPrompts.length === 0 && extraEndFrames.length === 0) {
    return { next: current, selectedFirst: null, addedCount: 0, updatedPromptsCount: 0, updatedEndsCount: 0 };
  }

  const next = [...current];
  const indexBySig = new Map<string, number>();
  const indicesBySceneStem = new Map<string, number[]>();
  const registerStem = (idx: number, name: string) => {
    const stem = parseFrameRoleAndStem(name).stem;
    if (!stem) return;
    const list = indicesBySceneStem.get(stem) ?? [];
    list.push(idx);
    indicesBySceneStem.set(stem, list);
  };
  for (let i = 0; i < next.length; i++) {
    indexBySig.set(imageSignature(next[i]), i);
    registerStem(i, next[i].name);
  }

  let selectedFirst: SavedImageItem | null = null;
  let addedCount = 0;
  let updatedPromptsCount = 0;
  let updatedEndsCount = 0;

  for (const file of imageItems) {
    const sig = imageSignature(file);
    const existingIdx = indexBySig.get(sig);
    if (existingIdx !== undefined) {
      const existing = next[existingIdx];
      let target = existing;
      const shouldUpdatePrompt =
        typeof file.prompt === "string" &&
        file.prompt.length > 0 &&
        (existing.prompt !== file.prompt || existing.promptName !== file.promptName);
      const shouldUpdateEnd =
        Boolean(file.endFrame) &&
        (!existing.endFrame || imageSignature(existing.endFrame) !== imageSignature(file.endFrame!));

      if (shouldUpdatePrompt || shouldUpdateEnd) {
        target = {
          ...existing,
          ...(shouldUpdatePrompt ? { prompt: file.prompt, promptName: file.promptName } : {}),
          ...(shouldUpdateEnd ? { endFrame: file.endFrame } : {}),
        };
        next[existingIdx] = target;
        if (shouldUpdatePrompt) updatedPromptsCount += 1;
        if (shouldUpdateEnd) updatedEndsCount += 1;
      }
      if (!selectedFirst) selectedFirst = target;
      continue;
    }

    if (options.pairAsEndFrames) {
      const parsed = parseFrameRoleAndStem(file.name);
      const matchedIndices = indicesBySceneStem.get(parsed.stem);
      if (matchedIndices && matchedIndices.length > 0) {
        const endAsset = toPairedFrameAsset(file);
        for (const targetIdx of matchedIndices) {
          const item = next[targetIdx];
          if (!item.endFrame || imageSignature(item.endFrame) !== imageSignature(endAsset)) {
            next[targetIdx] = { ...item, endFrame: endAsset };
            updatedEndsCount += 1;
          }
          if (!selectedFirst) selectedFirst = next[targetIdx];
        }
        continue;
      }
    }

    const created: SavedImageItem = {
      ...file,
      url: file.data || file.url,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      addedAt: Date.now() + addedCount,
    };
    const newIdx = next.length;
    indexBySig.set(sig, newIdx);
    registerStem(newIdx, created.name);
    next.push(created);
    if (!selectedFirst) selectedFirst = created;
    addedCount += 1;
  }

  if (extraPrompts.length > 0) {
    const byStem = new Map<string, PairedPromptEntry>();
    for (const entry of extraPrompts) {
      byStem.set(entry.stem, entry);
    }
    for (let i = 0; i < next.length; i++) {
      const item = next[i];
      const match = byStem.get(baseStem(item.name)) ?? byStem.get(parseFrameRoleAndStem(item.name).stem);
      if (!match) continue;
      if (item.prompt !== match.prompt || item.promptName !== match.name) {
        const updated: SavedImageItem = {
          ...item,
          prompt: match.prompt,
          promptName: match.name,
        };
        next[i] = updated;
        updatedPromptsCount += 1;
        if (!selectedFirst) selectedFirst = updated;
      } else if (!selectedFirst) {
        selectedFirst = item;
      }
    }
  }

  if (extraEndFrames.length > 0) {
    const byStem = new Map<string, PairedEndFrameEntry>();
    for (const entry of extraEndFrames) {
      byStem.set(entry.stem, entry);
    }
    for (let i = 0; i < next.length; i++) {
      const item = next[i];
      const match = byStem.get(parseFrameRoleAndStem(item.name).stem);
      if (!match) continue;
      if (!item.endFrame || imageSignature(item.endFrame) !== imageSignature(match.asset)) {
        const updated: SavedImageItem = {
          ...item,
          endFrame: match.asset,
        };
        next[i] = updated;
        updatedEndsCount += 1;
        if (!selectedFirst) selectedFirst = updated;
      } else if (!selectedFirst) {
        selectedFirst = item;
      }
    }
  }

  const trimmed = next.length > MAX_SAVED_IMAGES ? next.slice(next.length - MAX_SAVED_IMAGES) : next;
  return { next: trimmed, selectedFirst, addedCount, updatedPromptsCount, updatedEndsCount };
}

function openMediaDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function safeCloseDb(db: IDBDatabase) {
  try {
    db.close();
  } catch {
    // Ignore close failures
  }
}

export async function loadImageBank(): Promise<SavedImageItem[]> {
  const db = await openMediaDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as SavedImageItem[]) : [];
        rows.sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0));
        safeCloseDb(db);
        resolve(
          rows
            .filter((item) => item && typeof item.data === "string" && item.data.length > 0)
            .map((item) => ({
              ...item,
              url: item.data,
              ...(item.endFrame && typeof item.endFrame.data === "string"
                ? { endFrame: { ...item.endFrame, url: item.endFrame.data } }
                : {}),
            }))
        );
      };
      req.onerror = () => {
        safeCloseDb(db);
        resolve([]);
      };
      tx.onabort = () => {
        safeCloseDb(db);
        resolve([]);
      };
    } catch {
      safeCloseDb(db);
      resolve([]);
    }
  });
}

export async function saveImageBank(items: SavedImageItem[]): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const item of items.slice(-MAX_SAVED_IMAGES)) {
        store.put({
          id: item.id,
          name: item.name,
          type: item.type,
          data: item.data,
          url: item.data,
          size: item.size,
          width: item.width,
          height: item.height,
          addedAt: item.addedAt,
          ...(typeof item.prompt === "string" ? { prompt: item.prompt, promptName: item.promptName } : {}),
          ...(item.endFrame ? { endFrame: { ...item.endFrame, url: item.endFrame.data } } : {}),
        });
      }
      tx.oncomplete = () => {
        safeCloseDb(db);
        resolve();
      };
      tx.onerror = () => {
        safeCloseDb(db);
        resolve();
      };
      tx.onabort = () => {
        safeCloseDb(db);
        resolve();
      };
    } catch {
      safeCloseDb(db);
      resolve();
    }
  });
}

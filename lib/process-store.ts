import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type ProcessPayload = {
  sourceTabId: number | null;
  startedAt: string;
  completedAt: string;
  note: string;
  video: {
    mimeType: string;
    base64: string;
  } | null;
};

const STORE_DIR = path.join(process.cwd(), ".process-store");
const PROCESS_FILE_SUFFIX = ".json";

function getProcessFilePath(id: string) {
  return path.join(STORE_DIR, `${id}${PROCESS_FILE_SUFFIX}`);
}

async function ensureStoreDir() {
  await mkdir(STORE_DIR, { recursive: true });
}

export async function saveProcessResult(id: string, payload: ProcessPayload) {
  await ensureStoreDir();
  const filePath = getProcessFilePath(id);
  await writeFile(filePath, JSON.stringify(payload), "utf8");
}

export async function getProcessResult(id: string) {
  const filePath = getProcessFilePath(id);
  try {
    const content = await readFile(filePath, "utf8");
    return JSON.parse(content) as ProcessPayload;
  } catch {
    return null;
  }
}

export async function saveProcessVideo(id: string, video: ProcessPayload["video"]) {
  const current = await getProcessResult(id);
  if (!current) return false;
  await saveProcessResult(id, { ...current, video });
  return true;
}

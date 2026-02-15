import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { mkdir, readFile, readdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";

export interface StorageBackend {
  putText(key: string, content: string): Promise<void>;
  getText(key: string): Promise<string | null>;
  putBinary(key: string, data: Uint8Array | Buffer): Promise<void>;
  getBinary(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

// ---------------------------------------------------------------------------
// R2 (S3-compatible) backend
// ---------------------------------------------------------------------------

class R2StorageBackend implements StorageBackend {
  private client: S3Client;
  private bucket: string;

  constructor() {
    this.bucket = process.env.R2_BUCKET_NAME!;
    this.client = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      },
    });
  }

  async putText(key: string, content: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: content,
        ContentType: "application/json",
      }),
    );
  }

  async getText(key: string): Promise<string | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return (await response.Body?.transformToString("utf-8")) ?? null;
    } catch (err: unknown) {
      if (isNoSuchKey(err)) return null;
      return null;
    }
  }

  async putBinary(key: string, data: Uint8Array | Buffer): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
      }),
    );
  }

  async getBinary(key: string): Promise<Buffer | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      const bytes = await response.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch (err: unknown) {
      if (isNoSuchKey(err)) return null;
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch {
      // best-effort
    }
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );

      if (response.Contents) {
        for (const obj of response.Contents) {
          if (obj.Key) keys.push(obj.Key);
        }
      }

      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return keys;
  }
}

function isNoSuchKey(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "NoSuchKey") return true;
  if ("Code" in err && (err as Record<string, unknown>).Code === "NoSuchKey") return true;
  return false;
}

// ---------------------------------------------------------------------------
// Local filesystem backend (development fallback)
// ---------------------------------------------------------------------------

const BASE_DIR = path.join(process.cwd(), ".process-store");

function keyToFilePath(key: string): string {
  if (key.startsWith("processes/")) {
    return path.join(BASE_DIR, key.slice("processes/".length));
  }
  if (key.startsWith("videos/")) {
    return path.join(BASE_DIR, "videos", key.slice("videos/".length));
  }
  if (key.startsWith("runs/")) {
    return path.join(BASE_DIR, "runs", key.slice("runs/".length));
  }
  return path.join(BASE_DIR, key);
}

function filePathToKey(prefix: string, fileName: string): string {
  if (prefix === "processes/") return `processes/${fileName}`;
  if (prefix === "videos/") return `videos/${fileName}`;
  if (prefix === "runs/") return `runs/${fileName}`;
  return `${prefix}${fileName}`;
}

function prefixToDir(prefix: string): string {
  if (prefix === "processes/") return BASE_DIR;
  if (prefix === "videos/") return path.join(BASE_DIR, "videos");
  if (prefix === "runs/") return path.join(BASE_DIR, "runs");
  return path.join(BASE_DIR, prefix);
}

class LocalStorageBackend implements StorageBackend {
  async putText(key: string, content: string): Promise<void> {
    const filePath = keyToFilePath(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, "utf8");
  }

  async getText(key: string): Promise<string | null> {
    try {
      return await readFile(keyToFilePath(key), "utf8");
    } catch {
      return null;
    }
  }

  async putBinary(key: string, data: Uint8Array | Buffer): Promise<void> {
    const filePath = keyToFilePath(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, Buffer.from(data));
  }

  async getBinary(key: string): Promise<Buffer | null> {
    try {
      return await readFile(keyToFilePath(key));
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(keyToFilePath(key));
    } catch {
      // best-effort
    }
  }

  async list(prefix: string): Promise<string[]> {
    const dir = prefixToDir(prefix);
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => filePathToKey(prefix, entry.name));
    } catch {
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton with lazy initialization
// ---------------------------------------------------------------------------

function isR2Configured(): boolean {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME,
  );
}

let _backend: StorageBackend | null = null;

function getStorage(): StorageBackend {
  if (!_backend) {
    _backend = isR2Configured()
      ? new R2StorageBackend()
      : new LocalStorageBackend();
  }
  return _backend;
}

export const storage: StorageBackend = new Proxy({} as StorageBackend, {
  get(_, prop: string) {
    return (getStorage() as unknown as Record<string, unknown>)[prop];
  },
});

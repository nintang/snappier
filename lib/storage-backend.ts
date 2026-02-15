import { mkdir, readFile, readdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";

import { getProcessStoreBaseDir } from "@/lib/process-store-dir";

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
  private client: {
    send(command: unknown): Promise<unknown>;
  } | null = null;
  private commands:
    | {
        PutObjectCommand: new (input: Record<string, unknown>) => unknown;
        GetObjectCommand: new (input: Record<string, unknown>) => unknown;
        DeleteObjectCommand: new (input: Record<string, unknown>) => unknown;
        ListObjectsV2Command: new (input: Record<string, unknown>) => unknown;
      }
    | null = null;
  private bucket: string;

  constructor() {
    this.bucket = process.env.R2_BUCKET_NAME!;
  }

  private async getS3() {
    if (this.client && this.commands) {
      return {
        client: this.client,
        ...this.commands,
      };
    }

    let sdk: Record<string, unknown>;
    try {
      sdk = await import("@aws-sdk/client-s3") as unknown as Record<string, unknown>;
    } catch (cause) {
      throw new Error(
        "R2 storage is configured but @aws-sdk/client-s3 is unavailable. Install it with `npm install @aws-sdk/client-s3`.",
        { cause },
      );
    }

    const S3ClientCtor = sdk.S3Client as
      | (new (config: {
          region: string;
          endpoint: string;
          credentials: {
            accessKeyId: string;
            secretAccessKey: string;
          };
        }) => {
          send(command: unknown): Promise<unknown>;
        })
      | undefined;
    const PutObjectCommand = sdk.PutObjectCommand as
      | (new (input: Record<string, unknown>) => unknown)
      | undefined;
    const GetObjectCommand = sdk.GetObjectCommand as
      | (new (input: Record<string, unknown>) => unknown)
      | undefined;
    const DeleteObjectCommand = sdk.DeleteObjectCommand as
      | (new (input: Record<string, unknown>) => unknown)
      | undefined;
    const ListObjectsV2Command = sdk.ListObjectsV2Command as
      | (new (input: Record<string, unknown>) => unknown)
      | undefined;

    if (
      !S3ClientCtor ||
      !PutObjectCommand ||
      !GetObjectCommand ||
      !DeleteObjectCommand ||
      !ListObjectsV2Command
    ) {
      throw new Error("Failed to load @aws-sdk/client-s3");
    }

    this.client = new S3ClientCtor({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      },
    });
    this.commands = {
      PutObjectCommand,
      GetObjectCommand,
      DeleteObjectCommand,
      ListObjectsV2Command,
    };

    return {
      client: this.client,
      ...this.commands,
    };
  }

  async putText(key: string, content: string): Promise<void> {
    const { client, PutObjectCommand } = await this.getS3();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: content,
        ContentType: "application/json",
      }),
    );
  }

  async getText(key: string): Promise<string | null> {
    const { client, GetObjectCommand } = await this.getS3();
    try {
      const response = (await client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      )) as {
        Body?: {
          transformToString?(encoding: string): Promise<string>;
        };
      };
      return (await response.Body?.transformToString?.("utf-8")) ?? null;
    } catch (err: unknown) {
      if (isNoSuchKey(err)) return null;
      return null;
    }
  }

  async putBinary(key: string, data: Uint8Array | Buffer): Promise<void> {
    const { client, PutObjectCommand } = await this.getS3();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
      }),
    );
  }

  async getBinary(key: string): Promise<Buffer | null> {
    const { client, GetObjectCommand } = await this.getS3();
    try {
      const response = (await client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      )) as {
        Body?: {
          transformToByteArray?(): Promise<Uint8Array>;
        };
      };
      const bytes = await response.Body?.transformToByteArray?.();
      return bytes ? Buffer.from(bytes) : null;
    } catch (err: unknown) {
      if (isNoSuchKey(err)) return null;
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      const { client, DeleteObjectCommand } = await this.getS3();
      await client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch {
      // best-effort
    }
  }

  async list(prefix: string): Promise<string[]> {
    const { client, ListObjectsV2Command } = await this.getS3();
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const response = (await client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      )) as {
        Contents?: Array<{ Key?: string }>;
        IsTruncated?: boolean;
        NextContinuationToken?: string;
      };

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

const BASE_DIR = getProcessStoreBaseDir();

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

function prefixToDir(prefix: string): string {
  if (prefix.startsWith("processes/")) {
    return path.join(BASE_DIR, prefix.slice("processes/".length));
  }
  if (prefix.startsWith("videos/")) {
    return path.join(BASE_DIR, "videos", prefix.slice("videos/".length));
  }
  if (prefix.startsWith("runs/")) {
    return path.join(BASE_DIR, "runs", prefix.slice("runs/".length));
  }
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
        .map((entry) => `${prefix}${entry.name}`);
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
    const backend = getStorage() as unknown as Record<string, unknown>;
    const value = backend[prop];
    if (typeof value === "function") {
      return value.bind(backend);
    }
    return value;
  },
});

import os from "node:os";
import path from "node:path";

function isReadonlyServerlessFs(): boolean {
  // Vercel + AWS Lambda style runtimes typically mount the app at /var/task read-only.
  return (
    process.env.VERCEL === "1" ||
    typeof process.env.AWS_LAMBDA_FUNCTION_NAME === "string" ||
    typeof process.env.LAMBDA_TASK_ROOT === "string"
  );
}

export function getProcessStoreBaseDir(): string {
  if (process.env.PROCESS_STORE_DIR) return process.env.PROCESS_STORE_DIR;
  if (isReadonlyServerlessFs()) return path.join(os.tmpdir(), ".process-store");
  return path.join(process.cwd(), ".process-store");
}


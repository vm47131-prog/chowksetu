import { createMemoryRepository } from "./memory-repo";
import { DynamoDBRepository } from "./dynamodb-repo";
import type { ChowkSetuRepository } from "./types";

export type { ChowkSetuRepository } from "./types";
export type BackendMode = "dynamodb" | "memory";

export function resolveBackendMode(forceMode?: BackendMode): BackendMode {
  if (forceMode === "memory") return "memory";
  if (forceMode === "dynamodb") return "dynamodb";

  const backend = process.env.CHOWKSETU_BACKEND;
  if (backend === "memory") return "memory";
  if (backend === "dynamodb") return "dynamodb";

  const hasKeys =
    Boolean(process.env.AWS_ACCESS_KEY_ID) &&
    Boolean(process.env.AWS_SECRET_ACCESS_KEY);
  if (hasKeys) return "dynamodb";

  throw new Error(
    "chowksetu-winter: no backend resolved. " +
      "Set CHOWKSETU_BACKEND=dynamodb (or memory), or provide AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY " +
      "for DynamoDB. For local runs use CHOWKSETU_BACKEND=memory or --memory.",
  );
}

export function createRepository(forceMode?: BackendMode): ChowkSetuRepository {
  const mode = resolveBackendMode(forceMode);
  if (mode === "memory") {
    return createMemoryRepository();
  }
  return new DynamoDBRepository();
}

export { DynamoDBRepository } from "./dynamodb-repo";
export { createMemoryRepository } from "./memory-repo";

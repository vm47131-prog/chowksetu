export function getEnv() {
  return {
    DYNAMODB_TABLE_HUBS: process.env.DYNAMODB_TABLE_HUBS ?? "chowksetu-market-hubs",
    DYNAMODB_TABLE_WORKERS: process.env.DYNAMODB_TABLE_WORKERS ?? "chowksetu-hub-workers",
    DYNAMODB_TABLE_SLOTS: process.env.DYNAMODB_TABLE_SLOTS ?? "chowksetu-slot-locks",
    AWS_REGION: process.env.AWS_REGION ?? "ap-south-1",
    STALE_THRESHOLD_HOURS: Number(process.env.STALE_THRESHOLD_HOURS ?? 24),
  };
}

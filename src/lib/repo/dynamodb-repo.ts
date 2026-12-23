import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  type ScanCommandInput,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  AuditEvent,
  ChowkSetuRepository,
  MarketHub,
  SlotLock,
  WorkerProfile,
} from "./types";
import { getEnv } from "../env";
import { normalizeIndianMobile } from "../mobile";
import { applyHubGeoDefaults } from "../schemas";

const AUDIT_PREFIX = "AUDIT#";
const LOCK_RECORD_TYPE = "lock";

function createDefaultDocClient(): DynamoDBDocumentClient {
  const env = getEnv();
  const client = new DynamoDBClient({
    region: env.AWS_REGION,
    ...(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  });
  return DynamoDBDocumentClient.from(client);
}

function stripRecordType(item: Record<string, unknown>): SlotLock {
  const { record_type, ...rest } = item;
  return rest as SlotLock;
}

export class DynamoDBRepository implements ChowkSetuRepository {
  private readonly doc: DynamoDBDocumentClient;
  private readonly tables: ReturnType<typeof getEnv>;

  constructor(docClient?: DynamoDBDocumentClient) {
    this.doc = docClient ?? createDefaultDocClient();
    this.tables = getEnv();
  }

  async listHubs(): Promise<MarketHub[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({ TableName: this.tables.DYNAMODB_TABLE_HUBS }),
    );
    return ((Items ?? []) as MarketHub[]).map(cloneHub);
  }

  async getHub(hubId: string): Promise<MarketHub | null> {
    const { Item } = await this.doc.send(
      new GetCommand({
        TableName: this.tables.DYNAMODB_TABLE_HUBS,
        Key: { hub_id: hubId },
      }),
    );
    if (!Item) return null;
    return cloneHub(Item as MarketHub);
  }

  async putHub(hub: MarketHub): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tables.DYNAMODB_TABLE_HUBS,
        Item: { ...applyHubGeoDefaults(hub) },
      }),
    );
  }

  async listWorkersByHub(hubId: string): Promise<WorkerProfile[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({
        TableName: this.tables.DYNAMODB_TABLE_WORKERS,
        FilterExpression: "hub_id = :hid",
        ExpressionAttributeValues: { ":hid": hubId },
      }),
    );
    return ((Items ?? []) as WorkerProfile[]).map(cloneWorker);
  }

  async listAllWorkers(): Promise<WorkerProfile[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({ TableName: this.tables.DYNAMODB_TABLE_WORKERS }),
    );
    return ((Items ?? []) as WorkerProfile[]).map(cloneWorker);
  }

  async getWorker(hubId: string, workerId: string): Promise<WorkerProfile | null> {
    const { Item } = await this.doc.send(
      new GetCommand({
        TableName: this.tables.DYNAMODB_TABLE_WORKERS,
        Key: { hub_id: hubId, worker_id: workerId },
      }),
    );
    if (!Item) return null;
    return cloneWorker(Item as WorkerProfile);
  }

  async putWorker(worker: WorkerProfile): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tables.DYNAMODB_TABLE_WORKERS,
        Item: { ...worker },
      }),
    );
  }

  async updateWorkerStatus(
    hubId: string,
    workerId: string,
    status: WorkerProfile["status"],
    confirmedAt?: string,
  ): Promise<void> {
    const updateExpressions: string[] = ["#st = :st"];
    const expressionAttributeNames: Record<string, string> = { "#st": "status" };
    const expressionAttributeValues: Record<string, unknown> = { ":st": status };
    if (confirmedAt) {
      updateExpressions.push("#lc = :lc");
      expressionAttributeNames["#lc"] = "last_confirmed_at";
      expressionAttributeValues[":lc"] = confirmedAt;
    }
    await this.doc.send(
      new UpdateCommand({
        TableName: this.tables.DYNAMODB_TABLE_WORKERS,
        Key: { hub_id: hubId, worker_id: workerId },
        UpdateExpression: `SET ${updateExpressions.join(", ")}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
      }),
    );
  }

  async getSlotLock(slotKey: string): Promise<SlotLock | null> {
    const { Item } = await this.doc.send(
      new GetCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        Key: { slot_key: slotKey },
        ConsistentRead: true,
      }),
    );
    if (!Item) return null;
    if ((Item as Record<string, unknown>).record_type === "audit") return null;
    return stripRecordType(Item as Record<string, unknown>);
  }

  async getSlotLockByBookingId(bookingId: string): Promise<SlotLock | null> {
    try {
      const { Items } = await this.doc.send(
        new QueryCommand({
          TableName: this.tables.DYNAMODB_TABLE_SLOTS,
          IndexName: "booking_id-index",
          KeyConditionExpression: "booking_id = :bid AND record_type = :lock",
          ExpressionAttributeValues: { ":bid": bookingId, ":lock": LOCK_RECORD_TYPE },
        }),
      );
      const items = ((Items ?? []) as Record<string, unknown>[]).filter(
        (i) => i.record_type === LOCK_RECORD_TYPE,
      );
      if (items.length === 0) return null;
      return stripRecordType(items[0] as Record<string, unknown>);
    } catch (err) {
      const error = err as { name?: string; code?: string };
      if (
        error.name === "ValidationException" ||
        error.code === "ValidationException"
      ) {
        const { Items } = await this.doc.send(
          new ScanCommand({
            TableName: this.tables.DYNAMODB_TABLE_SLOTS,
            FilterExpression: "booking_id = :bid AND record_type = :lock",
            ExpressionAttributeValues: { ":bid": bookingId, ":lock": LOCK_RECORD_TYPE },
          }),
        );
        const items = ((Items ?? []) as Record<string, unknown>[]).filter(
          (i) => i.record_type === LOCK_RECORD_TYPE,
        );
        if (items.length === 0) return null;
        return stripRecordType(items[0] as Record<string, unknown>);
      }
      throw err;
    }
  }

  async listSlotLocksByWorker(workerId: string): Promise<SlotLock[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        FilterExpression: "record_type = :lock AND worker_id = :wid",
        ExpressionAttributeValues: {
          ":lock": LOCK_RECORD_TYPE,
          ":wid": workerId,
        },
      }),
    );
    return ((Items ?? []) as Record<string, unknown>[]).map(stripRecordType);
  }

  async listSlotLocksByHub(hubId: string): Promise<SlotLock[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        FilterExpression: "record_type = :lock AND hub_id = :hid",
        ExpressionAttributeValues: {
          ":lock": LOCK_RECORD_TYPE,
          ":hid": hubId,
        },
      }),
    );
    return ((Items ?? []) as Record<string, unknown>[]).map(stripRecordType);
  }

  async listSlotLocksByMobile(mobile: string): Promise<SlotLock[]> {
    const input = normalizeIndianMobile(mobile);
    if (!input.ok) return [];
    const locks: SlotLock[] = [];
    let exclusiveStartKey: ScanCommandInput["ExclusiveStartKey"];
    do {
      const { Items, LastEvaluatedKey } = await this.doc.send(
        new ScanCommand({
          TableName: this.tables.DYNAMODB_TABLE_SLOTS,
          FilterExpression: "record_type = :lock",
          ExpressionAttributeValues: {
            ":lock": LOCK_RECORD_TYPE,
          },
          ExclusiveStartKey: exclusiveStartKey,
        }),
      );
      for (const item of (Items ?? []) as Record<string, unknown>[]) {
        const lock = stripRecordType(item as Record<string, unknown>);
        const normalized = normalizeIndianMobile(lock.mobile);
        if (normalized.ok && normalized.mobile === input.mobile) {
          locks.push(lock);
        }
      }
      exclusiveStartKey = LastEvaluatedKey;
    } while (exclusiveStartKey);
    return locks;
  }

  async putSlotLockAtomic(
    lock: SlotLock,
    nowMs?: number,
  ): Promise<{ inserted: true } | { inserted: false }> {
    void nowMs;
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.tables.DYNAMODB_TABLE_SLOTS,
          Item: { ...lock, record_type: LOCK_RECORD_TYPE },
          ConditionExpression: "attribute_not_exists(slot_key)",
        }),
      );
      return { inserted: true };
    } catch (err) {
      const error = err as { name?: string; code?: string };
      if (
        error.name === "ConditionalCheckFailedException" ||
        error.code === "ConditionalCheckFailedException"
      ) {
        return { inserted: false };
      }
      throw err;
    }
  }

  async updateSlotLockStatus(
    slotKey: string,
    holdStatus: SlotLock["hold_status"],
  ): Promise<void> {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        Key: { slot_key: slotKey },
        UpdateExpression: "SET #hs = :hs",
        ExpressionAttributeNames: { "#hs": "hold_status" },
        ExpressionAttributeValues: { ":hs": holdStatus },
        ConditionExpression: "attribute_exists(slot_key)",
      }),
    );
  }

  async updateSlotLock(
    slotKey: string,
    patch: Partial<Pick<SlotLock, "hold_status" | "cancelled_at" | "cancelled_reason">>,
  ): Promise<void> {
    const updateExpressions: string[] = [];
    const expressionAttributeNames: Record<string, string> = {};
    const expressionAttributeValues: Record<string, unknown> = {};
    if (patch.hold_status !== undefined) {
      updateExpressions.push("#hs = :hs");
      expressionAttributeNames["#hs"] = "hold_status";
      expressionAttributeValues[":hs"] = patch.hold_status;
    }
    if (patch.cancelled_at !== undefined) {
      updateExpressions.push("#ca = :ca");
      expressionAttributeNames["#ca"] = "cancelled_at";
      expressionAttributeValues[":ca"] = patch.cancelled_at;
    }
    if (patch.cancelled_reason !== undefined) {
      updateExpressions.push("#cr = :cr");
      expressionAttributeNames["#cr"] = "cancelled_reason";
      expressionAttributeValues[":cr"] = patch.cancelled_reason;
    }
    if (updateExpressions.length === 0) return;
    await this.doc.send(
      new UpdateCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        Key: { slot_key: slotKey },
        UpdateExpression: `SET ${updateExpressions.join(", ")}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        ConditionExpression: "attribute_exists(slot_key)",
      }),
    );
  }

  async appendAuditEvent(event: AuditEvent): Promise<void> {
    const slotKey = `${AUDIT_PREFIX}${event.created_at}#${event.audit_id}`;
    await this.doc.send(
      new PutCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        Item: {
          slot_key: slotKey,
          record_type: "audit",
          ...event,
        },
      }),
    );
  }

  async listAuditEvents(limit = 50): Promise<AuditEvent[]> {
    const { Items } = await this.doc.send(
      new ScanCommand({
        TableName: this.tables.DYNAMODB_TABLE_SLOTS,
        FilterExpression: "record_type = :audit",
        ExpressionAttributeValues: { ":audit": "audit" },
      }),
    );
    const events = ((Items ?? []) as AuditEvent[]).sort(
      (a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    );
    return events.slice(0, limit);
  }
}

function cloneHub(hub: MarketHub): MarketHub {
  return JSON.parse(JSON.stringify(hub));
}

function cloneWorker(worker: WorkerProfile): WorkerProfile {
  return JSON.parse(JSON.stringify(worker));
}

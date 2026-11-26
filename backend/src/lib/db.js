// Single-table data store.
//  - AWS:   Amazon DynamoDB (pk/sk + GSI1 on gsi1pk/gsi1sk, TTL attribute "ttl")
//  - Local: a JSON file with the same semantics (used inside the evaluator Docker image)
//
// Item layout
//   USER#<sub>        PROFILE              email, ethAddress, keyRef            gsi1pk=USER
//   USER#<sub>        PASSKEY#<credId>     WebAuthn credential
//   USER#<sub>        CHALLENGE            current WebAuthn challenge (ttl)
//   USER#<sub>        STEPUP#<token>       short-lived biometric approval (ttl)
//   ELECTION#<uuid>   META                 name, description, chain election id, txHash    gsi1pk=ELECTION
//   ELECTION#<uuid>   VOTER#<sub>          approval request (txHash)
//   ELECTION#<uuid>   RECEIPT#<sub>        vote receipt: txHash only, never the choice
//   LOCALUSER#<email> CRED                 local mode only: password hash + groups

import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { ConditionFailed } from "./errors.js";

const nowSec = () => Math.floor(Date.now() / 1000);
const alive = (item) => item && !(item.ttl && item.ttl < nowSec());

class DynamoStore {
  constructor(tableName) {
    this.tableName = tableName;
    this.ready = (async () => {
      const { DynamoDBClient } = await import("@aws-sdk/client-dynamodb");
      const lib = await import("@aws-sdk/lib-dynamodb");
      this.lib = lib;
      this.doc = lib.DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.region }), {
        marshallOptions: { removeUndefinedValues: true },
      });
    })();
  }

  async get(pk, sk) {
    await this.ready;
    const r = await this.doc.send(new this.lib.GetCommand({ TableName: this.tableName, Key: { pk, sk } }));
    return alive(r.Item) ? r.Item : null;
  }

  async put(item, { ifNotExists = false } = {}) {
    await this.ready;
    try {
      await this.doc.send(
        new this.lib.PutCommand({
          TableName: this.tableName,
          Item: item,
          ...(ifNotExists ? { ConditionExpression: "attribute_not_exists(pk)" } : {}),
        }),
      );
    } catch (e) {
      if (e.name === "ConditionalCheckFailedException") throw new ConditionFailed();
      throw e;
    }
    return item;
  }

  async delete(pk, sk) {
    await this.ready;
    await this.doc.send(new this.lib.DeleteCommand({ TableName: this.tableName, Key: { pk, sk } }));
  }

  async query(pk, skPrefix = "") {
    await this.ready;
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.doc.send(
        new this.lib.QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: skPrefix ? "pk = :pk AND begins_with(sk, :sk)" : "pk = :pk",
          ExpressionAttributeValues: skPrefix ? { ":pk": pk, ":sk": skPrefix } : { ":pk": pk },
          ExclusiveStartKey,
        }),
      );
      items.push(...r.Items);
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items.filter(alive);
  }

  async queryIndex(gsi1pk) {
    await this.ready;
    const items = [];
    let ExclusiveStartKey;
    do {
      const r = await this.doc.send(
        new this.lib.QueryCommand({
          TableName: this.tableName,
          IndexName: "GSI1",
          KeyConditionExpression: "gsi1pk = :g",
          ExpressionAttributeValues: { ":g": gsi1pk },
          ScanIndexForward: false,
          ExclusiveStartKey,
        }),
      );
      items.push(...r.Items);
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items.filter(alive);
  }
}

class FileStore {
  constructor(file) {
    this.file = path.resolve(file);
    this.items = new Map();
    if (fs.existsSync(this.file)) {
      for (const it of JSON.parse(fs.readFileSync(this.file, "utf8"))) this.items.set(`${it.pk}|${it.sk}`, it);
    }
  }
  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify([...this.items.values()], null, 1));
  }
  async get(pk, sk) {
    const it = this.items.get(`${pk}|${sk}`);
    return alive(it) ? structuredClone(it) : null;
  }
  async put(item, { ifNotExists = false } = {}) {
    const key = `${item.pk}|${item.sk}`;
    if (ifNotExists && alive(this.items.get(key))) throw new ConditionFailed();
    this.items.set(key, structuredClone(item));
    this._save();
    return item;
  }
  async delete(pk, sk) {
    this.items.delete(`${pk}|${sk}`);
    this._save();
  }
  async query(pk, skPrefix = "") {
    return [...this.items.values()]
      .filter((i) => i.pk === pk && i.sk.startsWith(skPrefix) && alive(i))
      .sort((a, b) => a.sk.localeCompare(b.sk))
      .map((i) => structuredClone(i));
  }
  async queryIndex(gsi1pk) {
    return [...this.items.values()]
      .filter((i) => i.gsi1pk === gsi1pk && alive(i))
      .sort((a, b) => String(b.gsi1sk).localeCompare(String(a.gsi1sk)))
      .map((i) => structuredClone(i));
  }
}

let store;
export function getStore() {
  if (!store) store = config.mode === "local" ? new FileStore(config.dataFile) : new DynamoStore(config.tableName);
  return store;
}

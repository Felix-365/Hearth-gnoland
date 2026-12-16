import { addressPattern, config } from "./config";

interface RpcResponse {
  result?: {
    response?: {
      code?: number;
      log?: string;
      value?: string | null;
      ResponseBase?: {
        Error?: unknown;
        Data?: string | null;
        Log?: string;
      };
    };
  };
  error?: {
    message?: string;
    data?: string;
  };
}

interface TypedValue {
  T?: Record<string, unknown>;
  V?: Record<string, unknown> | null;
  N?: string | null;
}

const supportedNumericTypes = new Set([
  "4",
  "32",
  "64",
  "128",
  "512",
  "1024",
  "2048",
  "4096",
  "8192",
  "32768",
  "65536",
]);
const unsignedNumericTypes = new Set(["2048", "4096", "8192", "32768", "65536"]);

export interface RecoveryData {
  pending: boolean;
  requestId: number;
  approvalCount: number;
  newOwner: string;
  canComplete: boolean;
  withdrawalsLocked: boolean;
  expired: boolean;
  cooldown: boolean;
}

export interface VaultData {
  owner: string;
  exists: boolean;
  balance: number;
  threshold: number;
  guardians: string[];
  recovery: RecoveryData | null;
}

export type TransactionVerification =
  | { status: "confirmed"; height?: string }
  | { status: "failed-on-chain"; height?: string; message: string }
  | { status: "pending"; message: string }
  | { status: "unavailable"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function abciQuery(path: string, data: string): Promise<unknown> {
  const response = await fetch(config.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "hearth",
      method: "abci_query",
      params: {
        path: `vm/${path}`,
        data: btoa(data),
        prove: false,
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`Gno RPC returned HTTP ${response.status}.`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body)) {
    throw new Error("Gno RPC returned an invalid response.");
  }
  const rpc = body as RpcResponse;
  if (rpc.error) {
    throw new Error(rpc.error.message ?? rpc.error.data ?? "Gno RPC query failed.");
  }
  const result = rpc.result?.response;
  if (!result) {
    throw new Error("Gno RPC response did not contain an ABCI query result.");
  }
  const responseBase = result.ResponseBase;
  const queryError = responseBase?.Error;
  if (queryError) {
    const errorType =
      isRecord(queryError) && typeof queryError["@type"] === "string"
        ? queryError["@type"]
        : "Gno query error";
    if (errorType === "/vm.InvalidPkgPathError") {
      throw new Error("The configured Hearth realm package is not deployed on this chain.");
    }
    throw new Error(`Gno query failed (${errorType}).`);
  }
  if (result.code && result.code !== 0) {
    throw new Error(
      responseBase?.Log?.split("\n")[0] ||
        result.log?.split("\n")[0] ||
        `Gno query failed with code ${result.code}.`,
    );
  }
  const log = responseBase?.Log ?? result.log;
  if (log) {
    throw new Error(log.split("\n")[0]);
  }
  const encodedValue = responseBase?.Data ?? result.value;
  if (!encodedValue) {
    throw new Error("Gno query returned no data.");
  }
  const decoded = atob(encodedValue);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(decoded, (char) => char.charCodeAt(0))));
}

async function evalRealm(expression: string): Promise<TypedValue[]> {
  const value = await abciQuery("qeval_json", `${config.realmPath}.${expression}`);
  if (!isRecord(value) || !Array.isArray(value.results)) {
    throw new Error("Realm query returned an unexpected value.");
  }
  return value.results as TypedValue[];
}

export function readNumber(value: TypedValue | undefined): number {
  if (!value) {
    throw new Error("Realm query did not return a numeric value.");
  }

  const numericType = value.T?.value;
  if (typeof numericType !== "string" || !supportedNumericTypes.has(numericType)) {
    throw new Error("Realm query returned an unsupported numeric type.");
  }

  if (value.N !== undefined) {
    if (typeof value.N !== "string" || value.N.length === 0) {
      throw new Error("Realm query returned a malformed numeric encoding.");
    }
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(value.N), (char) => char.charCodeAt(0));
    } catch {
      throw new Error("Realm query returned a malformed numeric encoding.");
    }
    if (bytes.length !== 8) {
      throw new Error("Realm query returned an unsupported numeric encoding.");
    }
    const dataView = new DataView(bytes.buffer);
    const integer = unsignedNumericTypes.has(numericType)
      ? dataView.getBigUint64(0, true)
      : dataView.getBigInt64(0, true);
    const number = Number(integer);
    if (!Number.isSafeInteger(number)) {
      throw new Error("Realm query returned a number outside the supported safe range.");
    }
    return number;
  }

  if (value.V === undefined) {
    return 0;
  }

  if (
    (numericType === "32" || unsignedNumericTypes.has(numericType)) &&
    isRecord(value.V) &&
    value.V["@type"] === "/gno.StringValue"
  ) {
    const text = value.V.value;
    const integerPattern = unsignedNumericTypes.has(numericType) ? /^\d+$/ : /^-?\d+$/;
    if (typeof text !== "string" || !integerPattern.test(text)) {
      throw new Error("Realm query returned a malformed integer string.");
    }
    const integer = BigInt(text);
    const number = Number(integer);
    if (!Number.isSafeInteger(number)) {
      throw new Error("Realm query returned an integer outside the supported safe range.");
    }
    return number;
  }

  throw new Error("Realm query did not return a supported numeric value.");
}

function readBool(value: TypedValue | undefined): boolean {
  if (value?.T?.value !== "4") {
    throw new Error("Realm query did not return a boolean value.");
  }
  const number = readNumber(value);
  if (number !== 0 && number !== 1) {
    throw new Error("Realm query returned an invalid boolean value.");
  }
  return number === 1;
}

function readAddress(value: TypedValue | undefined): string {
  const nested = value?.V?.value;
  if (typeof nested !== "string") {
    throw new Error("Realm query did not return an address.");
  }
  return nested;
}

async function readGuardianAddresses(value: TypedValue | undefined): Promise<string[]> {
  if (
    !value ||
    !isRecord(value) ||
    !isRecord(value.T) ||
    !("@type" in value.T) ||
    !("V" in value)
  ) {
    throw new Error("Realm query did not return guardian data.");
  }
  if (value.V === null) return [];
  if (value.V !== undefined && !isRecord(value.V)) {
    throw new Error("Realm query returned malformed guardian data.");
  }
  const found = new Set<string>();
  const visited = new Set<string>();

  async function walk(node: unknown, depth: number): Promise<void> {
    if (depth > 8 || node === null || node === undefined) {
      return;
    }
    if (typeof node === "string") {
      if (addressPattern.test(node)) found.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) await walk(item, depth + 1);
      return;
    }
    if (!isRecord(node)) return;

    const objectId = node.ObjectID;
    if (typeof objectId === "string" && !visited.has(objectId)) {
      visited.add(objectId);
      await walk(await abciQuery("qobject_json", objectId), depth + 1);
    }
    for (const item of Object.values(node)) {
      await walk(item, depth + 1);
    }
  }

  await walk(value, 0);
  return [...found];
}

export async function readVault(owner: string): Promise<VaultData> {
  if (!addressPattern.test(owner)) {
    throw new Error("Enter a valid Gno address to query this vault.");
  }
  const ownerExpr = `address("${owner}")`;
  const exists = readBool((await evalRealm(`VaultExists(${ownerExpr})`))[0]);
  if (!exists) {
    return {
      owner,
      exists: false,
      balance: 0,
      threshold: 0,
      guardians: [],
      recovery: null,
    };
  }

  const [balanceValues, thresholdValues, ownerValues, guardianValues, recoveryValues] =
    await Promise.all([
      evalRealm(`VaultBalance(${ownerExpr})`),
      evalRealm(`RecoveryThreshold(${ownerExpr})`),
      evalRealm(`VaultOwner(${ownerExpr})`),
      evalRealm(`Guardians(${ownerExpr})`),
      evalRealm(`RecoveryStatus(${ownerExpr})`),
    ]);

  if (recoveryValues.length !== 8) {
    throw new Error("Realm recovery query returned an unexpected result.");
  }
  const recovery: RecoveryData = {
    pending: readBool(recoveryValues[0]),
    requestId: readNumber(recoveryValues[1]),
    approvalCount: readNumber(recoveryValues[2]),
    newOwner: readAddress(recoveryValues[3]),
    canComplete: readBool(recoveryValues[4]),
    withdrawalsLocked: readBool(recoveryValues[5]),
    expired: readBool(recoveryValues[6]),
    cooldown: readBool(recoveryValues[7]),
  };

  return {
    owner: readAddress(ownerValues[0]),
    exists: true,
    balance: readNumber(balanceValues[0]),
    threshold: readNumber(thresholdValues[0]),
    guardians: await readGuardianAddresses(guardianValues[0]),
    recovery,
  };
}

export async function checkRpc(): Promise<void> {
  const response = await fetch(config.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "hearth-status",
      method: "status",
      params: {},
    }),
  });
  if (!response.ok) {
    throw new Error(`${config.networkName} RPC returned HTTP ${response.status}.`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || body.error || !isRecord(body.result)) {
    throw new Error(`${config.networkName} RPC did not return a healthy status.`);
  }
  const nodeInfo = body.result.node_info;
  if (!isRecord(nodeInfo) || nodeInfo.network !== config.chainId) {
    const actual = isRecord(nodeInfo) ? nodeInfo.network : undefined;
    throw new Error(
      `Configured RPC is on ${String(actual ?? "an unknown chain")}, not ${config.chainId}.`,
    );
  }
}

export async function checkRealm(): Promise<void> {
  await abciQuery("qpkg_json", config.realmPath);
}

function rpcErrorText(value: unknown): string {
  if (isRecord(value)) {
    if (typeof value.message === "string") return value.message;
    if (typeof value.data === "string") return value.data;
  }
  return `${config.networkName} RPC returned an invalid transaction-query response.`;
}

async function jsonRpcResult(
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  try {
    const response = await fetch(config.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: `hearth-${method}`, method, params }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${config.networkName} RPC returned HTTP ${response.status}.`);
    }
    const body: unknown = await response.json();
    if (!isRecord(body)) {
      throw new Error(`${config.networkName} RPC returned an invalid transaction-query response.`);
    }
    if (body.error) {
      throw new Error(rpcErrorText(body.error));
    }
    if (!isRecord(body.result)) {
      throw new Error(`${config.networkName} RPC did not return a transaction-query result.`);
    }
    return body.result;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

function decodeTransactionHash(hash: string): { hex: string; base64: string } | null {
  const hex = hash.replace(/^0x/i, "").toUpperCase();
  let bytes: Uint8Array;
  if (/^[0-9A-F]{64}$/.test(hex)) {
    bytes = Uint8Array.from(
      { length: hex.length / 2 },
      (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
    );
  } else {
    try {
      bytes = Uint8Array.from(atob(hash), (character) => character.charCodeAt(0));
    } catch {
      return null;
    }
    if (bytes.length !== 32) return null;
  }
  const normalizedHex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return {
    hex: normalizedHex,
    base64: btoa(String.fromCharCode(...bytes)),
  };
}

function transactionExecution(value: unknown): TransactionVerification | null {
  if (!isRecord(value)) return null;
  const responseBase = isRecord(value.ResponseBase) ? value.ResponseBase : value;
  const heightValue = value.height ?? value.Height;
  const height =
    typeof heightValue === "string" && /^\d+$/.test(heightValue)
      ? heightValue
      : typeof heightValue === "number" &&
          Number.isSafeInteger(heightValue) &&
          heightValue >= 0
        ? String(heightValue)
        : undefined;
  const executionError = responseBase.Error;
  const code = responseBase.code ?? responseBase.Code;
  if (executionError !== undefined && executionError !== null) {
    const message = isRecord(executionError)
      ? String(executionError.value ?? executionError.message ?? executionError["@type"] ?? "ABCI execution error")
      : String(executionError);
    return { status: "failed-on-chain", height, message };
  }
  if (typeof code === "number" || (typeof code === "string" && /^\d+$/.test(code))) {
    if (Number(code) === 0) return { status: "confirmed", height };
    const detail = responseBase.log ?? responseBase.Log;
    return {
      status: "failed-on-chain",
      height,
      message: typeof detail === "string" && detail ? detail : `execution code ${String(code)}`,
    };
  }
  if (executionError === null) return { status: "confirmed", height };
  return null;
}

async function verifyTransactionAtBlock(
  expectedHash: string,
  height: string,
  signal?: AbortSignal,
): Promise<TransactionVerification> {
  const blockResult = await jsonRpcResult("block", { height }, signal);
  const block = isRecord(blockResult.block) ? blockResult.block : null;
  const blockData = block && isRecord(block.data) ? block.data : null;
  const transactions = blockData?.txs;
  if (!Array.isArray(transactions)) {
    return {
      status: "unavailable",
      message: `${config.networkName} did not return transactions for the block containing this submission.`,
    };
  }

  let transactionIndex = -1;
  for (let index = 0; index < transactions.length; index++) {
    const encoded = transactions[index];
    if (typeof encoded !== "string") continue;
    try {
      const decoded = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", decoded));
      const candidate = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
      if (candidate === expectedHash) {
        transactionIndex = index;
        break;
      }
    } catch {
      return {
        status: "unavailable",
        message: `The browser could not verify the transaction in the ${config.networkName} block.`,
      };
    }
  }
  if (transactionIndex < 0) {
    return {
      status: "pending",
      message: `The transaction is not present in the reported ${config.networkName} block yet.`,
    };
  }

  const blockResults = await jsonRpcResult("block_results", { height }, signal);
  const results = isRecord(blockResults.results) ? blockResults.results : blockResults;
  const deliveries =
    results.deliver_tx ?? results.deliverTx ?? results.txs_results ?? results.txsResults;
  const delivery = Array.isArray(deliveries) ? deliveries[transactionIndex] : undefined;
  const outcome = transactionExecution(delivery);
  return outcome ?? {
    status: "unavailable",
    message: `${config.networkName} included the transaction but did not return its execution result.`,
  };
}

export async function verifyTransaction(
  hash: string,
  height?: string,
  signal?: AbortSignal,
): Promise<TransactionVerification> {
  const normalized = decodeTransactionHash(hash);
  if (!normalized) {
    return {
      status: "unavailable",
      message: "Adena returned a transaction hash in an unsupported format.",
    };
  }

  try {
    const result = await jsonRpcResult("tx", {
      hash: normalized.base64,
      prove: false,
    }, signal);
    const outcome = transactionExecution(result.tx_result ?? result.txResult);
    if (outcome) {
      const outcomeHeight =
        outcome.status === "confirmed" || outcome.status === "failed-on-chain"
          ? outcome.height
          : undefined;
      const heightValue = result.height;
      const height =
        typeof heightValue === "string" && /^\d+$/.test(heightValue)
          ? heightValue
          : typeof heightValue === "number" &&
              Number.isSafeInteger(heightValue) &&
              heightValue >= 0
            ? String(heightValue)
            : outcomeHeight;
      if (outcome.status === "confirmed" || outcome.status === "failed-on-chain") {
        return { ...outcome, height };
      }
      return outcome;
    }
    if (height && /^\d+$/.test(height)) {
      try {
        return await verifyTransactionAtBlock(normalized.hex, height, signal);
      } catch {
        return {
          status: "unavailable",
          message: `${config.networkName} could not verify the transaction in its reported block.`,
        };
      }
    }
    return {
      status: "unavailable",
      message: `${config.networkName} returned a transaction without an execution result.`,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw new DOMException("Transaction verification was cancelled.", "AbortError");
    }
    if (height && /^\d+$/.test(height)) {
      try {
        return await verifyTransactionAtBlock(normalized.hex, height, signal);
      } catch {
        return {
          status: "unavailable",
          message: `${config.networkName} could not verify the transaction hash in its reported block.`,
        };
      }
    }

    try {
      const status = await jsonRpcResult("status", {}, signal);
      const nodeInfo = isRecord(status.node_info) ? status.node_info : null;
      const other = nodeInfo && isRecord(nodeInfo.other) ? nodeInfo.other : null;
      if (other?.tx_index === "off") {
        return {
          status: "unavailable",
          message: `${config.networkName} transaction indexing is disabled and Adena supplied no block height.`,
        };
      }
    } catch {
      return {
        status: "unavailable",
        message: rpcErrorText(error),
      };
    }
    return {
      status: "pending",
      message: `${config.networkName} has not returned a committed transaction result yet.`,
    };
  }
}

export async function waitForTransaction(
  hash: string,
  height?: string,
  options: {
    initialIntervalMs?: number;
    maxIntervalMs?: number;
    maxDurationMs?: number;
    verify?: (
      hash: string,
      height?: string,
      signal?: AbortSignal,
    ) => Promise<TransactionVerification>;
    sleep?: (milliseconds: number) => Promise<void>;
    signal?: AbortSignal;
    now?: () => number;
  } = {},
): Promise<TransactionVerification> {
  const initialIntervalMs =
    options.initialIntervalMs ?? config.transactionVerificationInitialIntervalMs;
  const maxIntervalMs =
    options.maxIntervalMs ?? config.transactionVerificationMaxIntervalMs;
  const maxDurationMs =
    options.maxDurationMs ?? config.transactionVerificationMaxDurationMs;
  const verify = options.verify ?? verifyTransaction;
  const sleep = options.sleep ?? abortableSleep;
  const now = options.now ?? Date.now;
  const startedAt = now();
  let intervalMs = initialIntervalMs;

  let outcome: TransactionVerification = {
    status: "pending",
    message: `Waiting for ${config.networkName} to confirm the transaction.`,
  };
  while (now() - startedAt < maxDurationMs) {
    if (options.signal?.aborted) {
      throw new DOMException("Transaction verification was cancelled.", "AbortError");
    }
    outcome = await verify(hash, height, options.signal);
    if (outcome.status === "confirmed" || outcome.status === "failed-on-chain") {
      return outcome;
    }
    const remaining = maxDurationMs - (now() - startedAt);
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining), options.signal);
    intervalMs = Math.min(intervalMs * 2, maxIntervalMs);
  }
  return outcome.status === "pending"
    ? {
        status: "pending",
        message:
          "Transaction status could not yet be verified after automatic checks. Its safety hold remains active.",
      }
    : {
        status: "unavailable",
        message:
          `Transaction status could not yet be verified because ${config.networkName} RPC is unavailable. Automatic checks ended; its safety hold remains active.`,
      };
}

function abortableSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Transaction verification was cancelled.", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, milliseconds);
    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      reject(new DOMException("Transaction verification was cancelled.", "AbortError"));
    };
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

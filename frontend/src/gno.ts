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
  if (!Array.isArray(value)) {
    throw new Error("Realm query returned an unexpected value.");
  }
  return value as TypedValue[];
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
    throw new Error(`Onyx RPC returned HTTP ${response.status}.`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || body.error || !isRecord(body.result)) {
    throw new Error("Onyx RPC did not return a healthy status.");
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

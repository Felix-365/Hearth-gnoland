import { addressPattern, config } from "./config";

export interface AdenaAccount {
  address: string;
  chainId: string;
}

export interface AdenaNetwork {
  chainId: string;
  networkName: string;
  rpcUrl: string;
  addressPrefix?: string;
  indexerUrl?: string | null;
}

export interface AdenaMessage {
  type: "/vm.m_call";
  value: {
    caller: string;
    send: string;
    pkg_path: string;
    func: string;
    args: string[];
  };
}

interface AdenaResponse<T = unknown> {
  status: "success" | "failure";
  code: number;
  type?: string;
  message?: string;
  data?: T;
}

type AdenaChange = {
  type: "changedAccount" | "changedNetwork";
  value: string;
};

type AdenaState = {
  account: AdenaAccount;
  network: AdenaNetwork;
};

export interface AdenaProvider {
  AddEstablish(
    name: string,
    chainIds?: string | string[],
  ): Promise<AdenaResponse<Record<string, unknown>>>;
  GetAccount(): Promise<AdenaResponse<{
    address: string;
    chainId: string;
    status: "ACTIVE" | "IN_ACTIVE";
  }>>;
  GetNetwork(): Promise<AdenaResponse<{
    chainId: string;
    networkName: string;
    rpcUrl: string;
    addressPrefix?: string;
    indexerUrl?: string | null;
  }>>;
  DoContract(request: {
    messages: AdenaMessage[];
    memo?: string;
    networkInfo?: Pick<AdenaNetwork, "chainId" | "rpcUrl">;
  }): Promise<AdenaResponse<unknown>>;
  On?(
    event: "changedAccount" | "changedNetwork",
    callback: (value: string) => void,
  ): boolean;
}

declare global {
  interface Window {
    adena?: AdenaProvider;
  }
}

export type AdenaTransactionResult =
  | { status: "confirmed"; hash?: string; height?: string }
  | { status: "submitted"; hash: string; height?: string }
  | { status: "failed-on-chain"; hash?: string; height?: string; message: string }
  | { status: "rejected"; hash?: string; height?: string; message: string }
  | { status: "submission-failed"; message: string }
  | { status: "unverified"; hash?: string; height?: string; message: string };

type AdenaChangeListener = (change: AdenaChange) => void;
const changeListeners = new Set<AdenaChangeListener>();
const subscribedProviders = new WeakSet<AdenaProvider>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSuccessfulResponse(value: unknown): boolean {
  try {
    return isRecord(value) && value.status === "success" && value.code === 0;
  } catch {
    return false;
  }
}

const diagnosticErrorFields = [
  "name",
  "message",
  "code",
  "reason",
  "details",
  "error",
  "cause",
] as const;

const ADENA_CONNECTION_TIMEOUT_MS = 30_000;
let activeConnectionAttempt: Promise<AdenaState> | null = null;
let nextConnectionAttemptId = 0;
const ADENA_DIAGNOSTIC_PREFIX = "[Hearth Adena diagnostic]";

function safeDiagnosticText(value: string): string {
  return value
    .replace(/\bg1[a-z0-9]{38}\b/gi, "[redacted address]")
    .replace(/\b(?:0x)?[a-f\d]{64,}\b/gi, "[redacted key-like value]")
    .replace(/\b(?:[a-z]+\s+){11,23}[a-z]+\b/gi, "[redacted phrase]");
}

function diagnosticEntries(value: object): [string, unknown][] | null {
  try {
    return Object.entries(Object.getOwnPropertyDescriptors(value))
      .filter(([key]) => key !== "stack")
      .map(([key, descriptor]) => [
        key,
        "value" in descriptor ? descriptor.value : "[accessor omitted]",
      ]);
  } catch {
    return null;
  }
}

function isSensitiveDiagnosticKey(key: string): boolean {
  return /address|account|balance|coin|amount|private|seed|mnemonic|secret|credential|password|token|signature|public.?key|wallet.?key/i.test(
    key,
  );
}

function safeDiagnosticData(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === "string") return safeDiagnosticText(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return typeof value === "number" && !Number.isFinite(value)
      ? "[non-finite number omitted]"
      : value;
  }
  if (value === undefined) return "[undefined]";
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (typeof value !== "object") return `[${typeof value} omitted]`;
  if (depth >= 32) return "[nested data omitted]";
  if (seen.has(value)) return "[circular data omitted]";
  seen.add(value);

  try {
    if (value instanceof Error) {
      const entries = diagnosticEntries(value);
      if (!entries) return "[unreadable error omitted]";
      const result: Record<string, unknown> = {
        name: safeDiagnosticData(value.name, seen, depth + 1),
        message: safeDiagnosticData(value.message, seen, depth + 1),
      };
      for (const [key, item] of entries) {
        if (key === "name" || key === "message") continue;
        result[safeDiagnosticText(key)] = isSensitiveDiagnosticKey(key)
          ? "[redacted sensitive field]"
          : safeDiagnosticData(item, seen, depth + 1);
      }
      return result;
    }
    if (Array.isArray(value)) {
      return value.map((item) => safeDiagnosticData(item, seen, depth + 1));
    }

    const entries = diagnosticEntries(value);
    if (!entries) return "[unreadable object omitted]";
    const prototype = Object.getPrototypeOf(value);
    if (entries.length === 0 && prototype !== Object.prototype && prototype !== null) {
      return "[non-plain object omitted]";
    }
    return Object.fromEntries(
      entries.map(([key, item]) => [
        safeDiagnosticText(key),
        isSensitiveDiagnosticKey(key)
          ? "[redacted sensitive field]"
          : safeDiagnosticData(item, seen, depth + 1),
      ]),
    );
  } catch {
    return "[unreadable diagnostic value omitted]";
  } finally {
    seen.delete(value);
  }
}

function safeConnectionEnvelope(value: unknown): unknown {
  const sanitized = safeDiagnosticData(value);
  return isRecord(sanitized) ? sanitized : { response: sanitized };
}

function logConnectionDiagnostic(
  attemptId: number,
  event: string,
  details: Record<string, unknown> = {},
): void {
  if (import.meta.env.DEV) {
    console.info(ADENA_DIAGNOSTIC_PREFIX, { attemptId, event, ...details });
  }
}

function formatDiagnosticValue(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): string | undefined {
  if (typeof value === "string") {
    return safeDiagnosticText(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value !== "object") {
    return undefined;
  }
  if (depth >= 4) {
    return "[nested error omitted]";
  }
  if (seen.has(value)) {
    return "[circular error omitted]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value
      .slice(0, 5)
      .map((item) => formatDiagnosticValue(item, seen, depth + 1))
      .filter((item): item is string => item !== undefined)
      .join("; ");
  }

  const record = value as Record<string, unknown>;
  const fields = diagnosticErrorFields.flatMap((field) => {
    if (!(field in record)) return [];
    const formatted = formatDiagnosticValue(record[field], seen, depth + 1);
    return formatted === undefined ? [] : [`${field}: ${formatted}`];
  });
  return fields.length > 0 ? fields.join("; ") : "structured error (no safe fields)";
}

function connectionFailureMessage(response: Record<string, unknown>): string {
  const metadata = ["status", "code", "type"].flatMap((field) => {
    const value = response[field];
    if (typeof value !== "string" && typeof value !== "number") return [];
    return [`${field}: ${safeDiagnosticText(String(value))}`];
  });
  const providerMessage = typeof response.message === "string"
    ? safeDiagnosticText(response.message.trim())
    : "";
  const message =
    response.code === 4000 && response.type === "CONNECTION_REJECTED"
      ? "Connection approval was rejected in Adena."
      : providerMessage;
  const data = isRecord(response.data) ? response.data : undefined;
  const error = data ? formatDiagnosticValue(data.error) : undefined;
  const summary = `Adena connection failed${metadata.length > 0 ? ` (${metadata.join(", ")})` : ""}`;
  const providerDetail = providerMessage && providerMessage !== message
    ? `; provider message: ${providerMessage}`
    : "";
  return `${summary}${message ? `; message: ${message}` : ""}${providerDetail}${error ? `; data.error: ${error}` : ""}`;
}

function responseRecord(
  value: unknown,
  operation: string,
  includeConnectionDiagnostics = false,
): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`Adena returned an invalid ${operation} response.`);
  }
  if (value.status !== "success" || value.code !== 0) {
    if (includeConnectionDiagnostics) {
      throw new Error(connectionFailureMessage(value));
    }
    const message = typeof value.message === "string" && value.message.trim()
      ? `: ${value.message.trim()}`
      : "";
    throw new Error(`Adena ${operation} failed (code ${String(value.code)})${message}`);
  }
  return value;
}

function responseData<T>(value: unknown, operation: string): T {
  const response = responseRecord(value, operation);
  if (!isRecord(response.data)) {
    throw new Error(`Adena returned invalid ${operation} data.`);
  }
  return response.data as T;
}

export async function getAdenaState(): Promise<AdenaState> {
  const provider = window.adena;
  if (!provider) {
    throw new Error("Adena is not available in this browser.");
  }
  const [accountResponse, networkResponse] = await Promise.all([
    provider.GetAccount(),
    provider.GetNetwork(),
  ]);
  const accountData = responseData<{
    address: string;
    chainId: string;
    status: "ACTIVE" | "IN_ACTIVE";
  }>(accountResponse, "account lookup");
  const networkData = responseData<AdenaNetwork>(networkResponse, "network lookup");

  if (!addressPattern.test(accountData.address) || typeof accountData.chainId !== "string") {
    throw new Error("Adena returned incomplete account information.");
  }
  if (accountData.status !== "ACTIVE") {
    throw new Error("The selected Adena account is not active.");
  }
  if (
    typeof networkData.chainId !== "string" ||
    typeof networkData.rpcUrl !== "string" ||
    typeof networkData.networkName !== "string"
  ) {
    throw new Error("Adena returned incomplete network information.");
  }

  return {
    account: { address: accountData.address, chainId: accountData.chainId },
    network: networkData,
  };
}

async function connectAdenaOnce(
  attemptId: number,
  setPhase: (phase: string) => void,
  isTimedOut: () => boolean,
): Promise<AdenaState> {
  const provider = window.adena;
  if (!provider) {
    throw new Error("Adena was not detected. Install or enable the Adena extension.");
  }

  logConnectionDiagnostic(attemptId, "AddEstablish requested", { providerCallCount: 1 });
  let connectionResponse: unknown;
  try {
    connectionResponse = await provider.AddEstablish("Hearth", [config.chainId]);
  } catch (error) {
    logConnectionDiagnostic(attemptId, "provider threw", {
      phase: "AddEstablish",
      error: safeDiagnosticData(error),
    });
    throw error;
  }
  if (!isSuccessfulResponse(connectionResponse)) {
    logConnectionDiagnostic(attemptId, "provider returned", {
      phase: "AddEstablish",
      envelope: safeConnectionEnvelope(connectionResponse),
    });
  }
  if (isTimedOut()) {
    throw new Error("Ignoring the late response from a timed-out Adena connection request.");
  }
  if (
    !(
      isRecord(connectionResponse) &&
      connectionResponse.status === "failure" &&
      connectionResponse.code === 4001 &&
      connectionResponse.type === "ALREADY_CONNECTED"
    )
  ) {
    responseRecord(connectionResponse, "connection", true);
  }
  setPhase("GetAccount and GetNetwork");
  const state = await getAdenaState();
  if (isTimedOut()) {
    throw new Error("Ignoring the late response from a timed-out Adena connection request.");
  }
  if (
    state.network.chainId !== config.chainId ||
    state.account.chainId !== config.chainId
  ) {
    throw new Error(
      `Select ${config.networkName} (${config.chainId}) in Adena before continuing.`,
    );
  }
  return state;
}

export function connectAdena(): Promise<AdenaState> {
  if (activeConnectionAttempt) {
    return activeConnectionAttempt;
  }

  const attemptId = ++nextConnectionAttemptId;
  let phase = "AddEstablish";
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout>;
  const operation = connectAdenaOnce(attemptId, (nextPhase) => {
    phase = nextPhase;
  }, () => timedOut);
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      logConnectionDiagnostic(attemptId, "timed out", {
        phase,
        timeoutMs: ADENA_CONNECTION_TIMEOUT_MS,
      });
      reject(
        new Error(
          "Adena did not respond within 30 seconds. Check whether an approval popup is open, then try again.",
        ),
      );
    }, ADENA_CONNECTION_TIMEOUT_MS);
  });
  const attempt = Promise.race([operation, timeout]).finally(() => {
    clearTimeout(timeoutId);
    if (activeConnectionAttempt === attempt) {
      activeConnectionAttempt = null;
    }
  });
  activeConnectionAttempt = attempt;
  return attempt;
}

export function subscribeAdenaChanges(listener: AdenaChangeListener): () => void {
  const provider = window.adena;
  if (!provider?.On) return () => undefined;

  if (!subscribedProviders.has(provider)) {
    subscribedProviders.add(provider);
    provider.On("changedAccount", (value) => {
      if (window.adena === provider) {
        for (const currentListener of [...changeListeners]) {
          currentListener({ type: "changedAccount", value });
        }
      }
    });
    provider.On("changedNetwork", (value) => {
      if (window.adena === provider) {
        for (const currentListener of [...changeListeners]) {
          currentListener({ type: "changedNetwork", value });
        }
      }
    });
  }

  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function transactionPayload(value: Record<string, unknown>): Record<string, unknown> | null {
  const queue: { record: Record<string, unknown>; depth: number }[] = [
    { record: value, depth: 0 },
  ];
  const visited = new Set<object>();
  while (queue.length) {
    const next = queue.shift();
    if (!next) continue;
    const { record, depth } = next;
    if (visited.has(record)) continue;
    visited.add(record);
    if (
      transactionHash(record) ||
      "check_tx" in record ||
      "checkTx" in record ||
      "deliver_tx" in record ||
      "deliverTx" in record
    ) {
      return record;
    }
    if (depth >= 5) continue;
    for (const key of [
      "data",
      "result",
      "transaction",
      "txResponse",
      "tx_response",
      "tx",
      "response",
      "error",
      "cause",
      "details",
    ]) {
      const nested = record[key];
      if (isRecord(nested)) queue.push({ record: nested, depth: depth + 1 });
    }
  }
  return null;
}

function transactionHash(payload: Record<string, unknown> | null): string | undefined {
  if (!payload) return undefined;
  for (const key of ["hash", "txHash", "txhash", "tx_hash", "transactionHash", "transaction_hash"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function transactionHeight(payload: Record<string, unknown> | null): string | undefined {
  if (!payload) return undefined;
  const value = payload.height;
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  return undefined;
}

type ExecutionResult =
  | { status: "success" }
  | { status: "failure"; message: string }
  | { status: "unknown" };

function executionResult(value: unknown): ExecutionResult {
  if (!isRecord(value)) return { status: "unknown" };
  const responseBase = isRecord(value.ResponseBase) ? value.ResponseBase : value;
  if ("Error" in responseBase) {
    if (responseBase.Error === null || responseBase.Error === undefined) {
      return { status: "success" };
    }
    const error = responseBase.Error;
    const detail = isRecord(error)
      ? String(error.value ?? error.message ?? error["@type"] ?? "ABCI execution error")
      : String(error);
    return { status: "failure", message: detail };
  }
  const code = responseBase.code ?? responseBase.Code;
  if (code === 0 || code === "0") return { status: "success" };
  if (typeof code === "number" || (typeof code === "string" && /^\d+$/.test(code))) {
    const detail = responseBase.log ?? responseBase.Log;
    return {
      status: "failure",
      message: typeof detail === "string" && detail ? detail : `execution code ${String(code)}`,
    };
  }
  return { status: "unknown" };
}

function responseMessage(value: Record<string, unknown>, fallback: string): string {
  return typeof value.message === "string" && value.message.trim()
    ? value.message.trim()
    : fallback;
}

export function parseAdenaTransactionResponse(value: unknown): AdenaTransactionResult {
  if (!isRecord(value)) {
    return {
      status: "unverified",
      message: "Adena returned no transaction details. The transaction may have been submitted.",
    };
  }

  const payload = transactionPayload(value);
  const hash = transactionHash(payload);
  const height = transactionHeight(payload);
  const checkValue = payload?.check_tx ?? payload?.checkTx ?? payload?.CheckTx;
  const deliverValue = payload?.deliver_tx ?? payload?.deliverTx ?? payload?.DeliverTx;
  const check = executionResult(checkValue);
  const deliver = executionResult(deliverValue);

  if (check.status === "failure") {
    return {
      status: "submission-failed",
      message: `The ${config.networkName} node rejected the transaction before execution: ${check.message}`,
    };
  }
  if (deliver.status === "failure") {
    return {
      status: "failed-on-chain",
      hash,
      height,
      message: `The transaction was included but failed on-chain: ${deliver.message}`,
    };
  }
  if (deliver.status === "success") {
    return { status: "confirmed", hash, height };
  }

  const responseType = typeof value.type === "string" ? value.type : "";
  const responseStatus = value.status;
  const message = responseMessage(
    value,
    "Adena did not provide a definitive transaction result.",
  );
  if (responseType === "TRANSACTION_REJECTED") {
    if (hash) return { status: "submitted", hash, height };
    return {
      status: "rejected",
      message:
        "Adena reported that approval was rejected, but its response cannot rule out a broadcast. Verify the transaction before retrying.",
    };
  }
  if (hash) return { status: "submitted", hash, height };
  return {
    status: "unverified",
    message:
      responseStatus === "success"
        ? "Adena accepted the request but returned no transaction hash or delivery result. Do not retry until its status is checked."
        : `${message} The transaction may have been submitted; do not retry until its status is checked.`,
  };
}

export async function sendRealmCall(
  account: AdenaAccount,
  network: AdenaNetwork,
  func: string,
  args: string[] = [],
  send = "",
): Promise<AdenaTransactionResult> {
  const provider = window.adena;
  if (!provider) {
    return { status: "submission-failed", message: "Adena is no longer available." };
  }
  if (
    !addressPattern.test(account.address) ||
    account.chainId !== config.chainId ||
    network.chainId !== config.chainId
  ) {
    return {
      status: "submission-failed",
      message: "The current Adena account or network is not valid for this transaction.",
    };
  }

  const message: AdenaMessage = {
    type: "/vm.m_call",
    value: {
      caller: account.address,
      send,
      pkg_path: config.realmPath,
      func,
      args,
    },
  };
  try {
    return parseAdenaTransactionResponse(
      await provider.DoContract({
        messages: [message],
        memo: `Hearth: ${func}`,
        networkInfo: { chainId: config.chainId, rpcUrl: config.rpcUrl },
      }),
    );
  } catch (error) {
    const outcome = parseAdenaTransactionResponse(error);
    if (outcome.status !== "unverified") return outcome;
    return {
      status: "unverified",
      message:
        "Adena did not return a definitive transaction result. The transaction may have been submitted; do not retry until its status is checked.",
    };
  }
}

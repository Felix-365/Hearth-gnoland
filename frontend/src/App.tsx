import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  connectAdena,
  getAdenaState,
  sendRealmCall,
  subscribeAdenaChanges,
  type AdenaAccount,
  type AdenaNetwork,
  type AdenaTransactionResult,
} from "./adena";
import { addressPattern, config } from "./config";
import {
  checkRealm,
  checkRpc,
  readVault,
  waitForTransaction,
  type TransactionVerification,
  type VaultData,
} from "./gno";
import {
  parseThreshold,
  synchronizeThreshold,
  type ThresholdFormState,
} from "./threshold";
import { runWithInFlightGuard } from "./inFlight";
import {
  canApproveRecovery,
  canInitiateRecovery,
  clearAfterSuccess,
  LatestRequestTracker,
} from "./reliability";
import {
  clearPendingTransaction,
  clearWalletSession,
  clearPendingTransactionForOutcome,
  readPendingTransaction,
  readWalletSession,
  savePendingTransaction,
  saveWalletSession,
  type PendingTransaction,
} from "./walletSession";

type Page = "Dashboard" | "Vault" | "Guardians" | "Recovery" | "Settings";
type Wallet = { account: AdenaAccount; network: AdenaNetwork };
type RpcStatus = "checking" | "online" | "offline";
type VaultReadSlot = "primary" | "lookup";
type PendingVaultRead = { version: number; promise: Promise<VaultData> };

const navigation: { name: Page; icon: string }[] = [
  { name: "Dashboard", icon: "⌂" },
  { name: "Vault", icon: "◈" },
  { name: "Guardians", icon: "♧" },
  { name: "Recovery", icon: "⟳" },
  { name: "Settings", icon: "⚙" },
];

function formatGnot(microGnot: number): string {
  return (microGnot / Number(config.microUnitsPerGnot)).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

function toMicroGnot(value: string): string {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) {
    throw new Error("Enter a positive amount with up to 6 decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const amount =
    BigInt(whole) * config.microUnitsPerGnot +
    BigInt(fraction.padEnd(6, "0") || "0");
  if (amount <= 0n || amount > 9_223_372_036_854_775_807n) {
    throw new Error("Amount is outside the supported range.");
  }
  return amount.toString();
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "The request failed unexpectedly.";
}

function shortened(address: string): string {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function BrandMark() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

function StatCard({
  label,
  value,
  detail,
  icon,
  accent = false,
}: {
  label: string;
  value: string;
  detail: string;
  icon: string;
  accent?: boolean;
}) {
  return (
    <article className={`stat-card${accent ? " stat-card-accent" : ""}`}>
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <p>{detail}</p>
    </article>
  );
}

function EmptyVault({ onCreate, disabled }: { onCreate: () => void; disabled: boolean }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">◈</div>
      <h3>No Hearth vault yet</h3>
      <p>Create a vault from this wallet to start depositing GNOT and configure guardians.</p>
      <button className="button button-primary" onClick={onCreate} disabled={disabled}>
        Create my vault
      </button>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>("Dashboard");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletMessage, setWalletMessage] = useState("");
  const [walletMessageIsError, setWalletMessageIsError] = useState(false);
  const [rpcStatus, setRpcStatus] = useState<RpcStatus>("checking");
  const [rpcMessage, setRpcMessage] = useState("");
  const [realmAvailable, setRealmAvailable] = useState<boolean | null>(null);
  const [vault, setVault] = useState<VaultData | null>(null);
  const [lookupVault, setLookupVault] = useState<VaultData | null>(null);
  const [loadingVault, setLoadingVault] = useState(false);
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [realmMessage, setRealmMessage] = useState("");
  const [lookupMessage, setLookupMessage] = useState("");
  const [txBusy, setTxBusy] = useState(false);
  const txInFlight = useRef(false);
  const [txMessage, setTxMessage] = useState("");
  const [txError, setTxError] = useState("");
  const [txPendingMessage, setTxPendingMessage] = useState("");
  const [txVerificationBusy, setTxVerificationBusy] = useState(false);
  const [pendingTransaction, setPendingTransaction] = useState<PendingTransaction | null>(() => {
    const stored = readPendingTransaction();
    return stored.kind === "pending" ? stored.transaction : null;
  });
  const [pendingStorageBlocked, setPendingStorageBlocked] = useState(() => {
    const stored = readPendingTransaction();
    return stored.kind === "invalid" || stored.kind === "unavailable";
  });
  const [guardianAddress, setGuardianAddress] = useState("");
  const [thresholdForm, setThresholdForm] = useState<ThresholdFormState>({
    owner: null,
    value: "",
    dirty: false,
  });
  const threshold = thresholdForm.value;
  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawTo, setWithdrawTo] = useState("");
  const [recoveryOwner, setRecoveryOwner] = useState("");
  const [newOwner, setNewOwner] = useState("");
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const pendingTransactionRef = useRef(pendingTransaction);
  pendingTransactionRef.current = pendingTransaction;
  const mountedRef = useRef(false);
  const vaultReadTracker = useRef(new LatestRequestTracker());
  const pendingVaultReads = useRef(new Map<string, PendingVaultRead>());
  const transactionVerificationRequests = useRef(
    new Map<
      string,
      { promise: Promise<TransactionVerification>; controller: AbortController }
    >(),
  );

  const connected = wallet !== null;
  const networkMatches =
    wallet?.account.chainId === config.chainId &&
    wallet.network.chainId === config.chainId;
  const canSubmit =
    connected &&
    networkMatches &&
    rpcStatus === "online" &&
    realmAvailable === true &&
    !txBusy &&
    !pendingTransaction &&
    !pendingStorageBlocked;
  const currentVault =
    wallet && vault?.owner === wallet.account.address ? vault : null;
  const isOwnerVault = Boolean(
    currentVault?.exists &&
      wallet &&
      currentVault.owner === wallet.account.address,
  );
  const recoveryData = lookupVault?.recovery ?? null;

  const updateThreshold = (value: string) => {
    setThresholdForm((current) => ({ ...current, value, dirty: true }));
  };

  const refreshVault = useCallback(
    async (owner: string, recoveryLookup = false, force = false) => {
      if (
        !mountedRef.current ||
        (!recoveryLookup && walletRef.current?.account.address !== owner)
      ) {
        return;
      }
      const slot: VaultReadSlot = recoveryLookup ? "lookup" : "primary";
      if (!addressPattern.test(owner)) {
        vaultReadTracker.current.invalidate(slot);
        const message = "Enter a valid Gno address to query this vault.";
        if (recoveryLookup) {
          setLookupVault(null);
          setLookupMessage(message);
          setLoadingLookup(false);
        } else {
          setVault(null);
          setRealmMessage(message);
          setLoadingVault(false);
        }
        return;
      }

      const key = `${slot}:${owner}`;
      let request = pendingVaultReads.current.get(key);
      if (
        force ||
        !request ||
        !vaultReadTracker.current.isCurrent(slot, request.version)
      ) {
        request = {
          version: vaultReadTracker.current.begin(slot),
          promise: readVault(owner),
        };
        pendingVaultReads.current.set(key, request);
      }
      recoveryLookup ? setLoadingLookup(true) : setLoadingVault(true);
      recoveryLookup ? setLookupMessage("") : setRealmMessage("");
      try {
        const data = await request.promise;
        const isCurrent =
          mountedRef.current &&
          vaultReadTracker.current.isCurrent(slot, request.version) &&
          (recoveryLookup || walletRef.current?.account.address === owner);
        if (!isCurrent) return;
        recoveryLookup ? setLookupVault(data) : setVault(data);
        if (recoveryLookup) setLookupMessage("");
        else setRealmMessage("");
      } catch (error) {
        const isCurrent =
          mountedRef.current &&
          vaultReadTracker.current.isCurrent(slot, request.version) &&
          (recoveryLookup || walletRef.current?.account.address === owner);
        if (!isCurrent) return;
        const message = errorText(error);
        recoveryLookup ? setLookupVault(null) : setVault(null);
        recoveryLookup ? setLookupMessage(message) : setRealmMessage(message);
      } finally {
        if (pendingVaultReads.current.get(key)?.version === request.version) {
          pendingVaultReads.current.delete(key);
        }
        if (
          mountedRef.current &&
          vaultReadTracker.current.isCurrent(slot, request.version)
        ) {
          recoveryLookup ? setLoadingLookup(false) : setLoadingVault(false);
        }
      }
    },
    [],
  );

  const savePendingAttempt = (transaction: PendingTransaction): boolean => {
    if (!savePendingTransaction(transaction)) return false;
    pendingTransactionRef.current = transaction;
    setPendingTransaction(transaction);
    setPendingStorageBlocked(false);
    return true;
  };

  const releasePendingAttempt = (
    id: string,
    outcome: "confirmed" | "failed-on-chain" | "submission-failed" | "manual-review",
  ): boolean => {
    if (!clearPendingTransactionForOutcome(id, outcome)) return false;
    pendingTransactionRef.current = null;
    setPendingTransaction(null);
    setPendingStorageBlocked(false);
    return true;
  };

  const verifyPendingAttempt = useCallback(
    (transaction: PendingTransaction): Promise<TransactionVerification> => {
      const hash = transaction.hash;
      if (!hash) {
        return Promise.resolve({
          status: "unavailable",
          message: "Adena did not return a transaction hash; its status cannot be queried yet.",
        });
      }
      const currentRequest = transactionVerificationRequests.current.get(transaction.id);
      if (currentRequest) return currentRequest.promise;
      const controller = new AbortController();
      const request = (async () => {
        setTxVerificationBusy(true);
        try {
          const outcome = await waitForTransaction(hash, transaction.height, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return outcome;
          if (outcome.status === "confirmed" || outcome.status === "failed-on-chain") {
            if (!releasePendingAttempt(transaction.id, outcome.status)) {
              setTxPendingMessage(
                `${config.networkName} returned a final result, but Hearth could not clear the local transaction hold. Do not retry until it is resolved.`,
              );
              return outcome;
            }
            setTxPendingMessage("");
            if (outcome.status === "confirmed") {
              setTxError("");
              setTxMessage(
                `Transaction ${hash} confirmed on ${config.networkName} at block ${outcome.height ?? transaction.height ?? "unknown"}.`,
              );
              void refreshVault(transaction.owner, transaction.recoveryLookup, true);
            } else {
              setTxMessage("");
              setTxError(`Transaction failed on-chain: ${outcome.message}`);
              void refreshVault(transaction.owner, transaction.recoveryLookup, true);
            }
          } else {
            setTxPendingMessage(
              "Transaction status could not yet be verified after automatic checks. Your transaction is protected against duplicate submission. Check again if it remains unresolved.",
            );
          }
          return outcome;
        } finally {
          if (
            transactionVerificationRequests.current.get(transaction.id)?.controller ===
            controller
          ) {
            transactionVerificationRequests.current.delete(transaction.id);
            if (mountedRef.current) setTxVerificationBusy(false);
          } else if (transactionVerificationRequests.current.size === 0) {
            if (mountedRef.current) setTxVerificationBusy(false);
          }
        }
      })();
      transactionVerificationRequests.current.set(transaction.id, {
        promise: request,
        controller,
      });
      return request;
    },
    [refreshVault],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      vaultReadTracker.current.invalidate("primary");
      vaultReadTracker.current.invalidate("lookup");
    };
  }, []);

  useEffect(() => {
    const session = readWalletSession();
    if (session.kind === "expired") {
      setWalletMessage("Wallet session expired. Reconnect Adena to continue.");
      return;
    }
    if (session.kind !== "active") return;
    let active = true;
    setWalletBusy(true);
    getAdenaState()
      .then((state) => {
        if (!active) return;
        saveWalletSession();
        setWallet(state);
        setWalletMessage("Adena wallet session restored and verified.");
        setWalletMessageIsError(false);
      })
      .catch(() => {
        if (!active) return;
        clearWalletSession();
        setWalletMessage("The saved wallet session could not be verified. Reconnect Adena.");
        setWalletMessageIsError(true);
      })
      .finally(() => {
        if (active) setWalletBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    checkRpc()
      .then(async () => {
        if (active) {
          setRpcStatus("online");
          setRpcMessage("");
        }
        try {
          await checkRealm();
          if (active) {
            setRealmAvailable(true);
            setRealmMessage("");
          }
        } catch (error) {
          if (active) {
            setRealmAvailable(false);
            setRealmMessage(errorText(error));
          }
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setRpcStatus("offline");
          setRpcMessage(errorText(error));
          setRealmAvailable(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!wallet) {
      vaultReadTracker.current.invalidate("primary");
      setVault(null);
      setWithdrawTo("");
      return;
    }
    setWithdrawTo(wallet.account.address);
    setRecoveryOwner(wallet.account.address);
    void refreshVault(wallet.account.address);
  }, [wallet, refreshVault]);

  useEffect(() => {
    if (!wallet) return;
    const saved = readWalletSession();
    let expiresAt =
      saved.kind === "active"
        ? saved.expiresAt
        : Date.now() + config.walletSessionDurationMs;
    let lastTouch = Date.now();
    let timer: number;
    let active = true;
    const expire = () => {
      if (!active) return;
      clearWalletSession();
      vaultReadTracker.current.invalidate("primary");
      setWallet(null);
      setVault(null);
      setWalletMessage("Wallet session expired. Reconnect Adena to continue.");
      setWalletMessageIsError(true);
    };
    const scheduleExpiry = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    };
    const recordActivity = () => {
      const now = Date.now();
      if (now >= expiresAt) {
        expire();
        return;
      }
      if (now - lastTouch < 60_000) return;
      lastTouch = now;
      expiresAt = now + config.walletSessionDurationMs;
      saveWalletSession(now);
      scheduleExpiry();
    };
    scheduleExpiry();
    window.addEventListener("pointerdown", recordActivity);
    window.addEventListener("keydown", recordActivity);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", recordActivity);
      window.removeEventListener("keydown", recordActivity);
    };
  }, [wallet]);

  useEffect(() => {
    setThresholdForm((current) =>
      synchronizeThreshold(
        current,
        wallet?.account.address ?? null,
        currentVault,
      ),
    );
  }, [
    wallet?.account.address,
    currentVault?.owner,
    currentVault?.exists,
    currentVault?.threshold,
  ]);

  useEffect(() => {
    if (!wallet) return;
    let active = true;
    const syncAccount = async (changeType?: "changedAccount" | "changedNetwork") => {
      try {
        const provider = window.adena;
        if (!provider) {
          if (active) {
            clearWalletSession();
            setWallet(null);
            setWalletMessage("Adena is no longer available in this browser.");
            setWalletMessageIsError(true);
          }
          return;
        }
        const { account, network } = await getAdenaState();
        if (!active) return;
        if (
          account.address !== wallet.account.address ||
          account.chainId !== wallet.account.chainId ||
          network.chainId !== wallet.network.chainId ||
          network.rpcUrl !== wallet.network.rpcUrl
        ) {
          vaultReadTracker.current.invalidate("primary");
          setVault(null);
          setWallet({ account, network });
          saveWalletSession();
          const networkMismatch =
            account.chainId !== config.chainId || network.chainId !== config.chainId;
          if (networkMismatch) {
            setWalletMessage(
              `Adena is connected to ${network.networkName} (${network.chainId}), not ` +
                `${config.chainId}. Switch networks in Adena before using Hearth.`,
            );
            setWalletMessageIsError(true);
          } else {
            setWalletMessageIsError(false);
            const change = changeType === "changedAccount"
              ? "account"
              : changeType === "changedNetwork"
                ? "network"
                : "account or network";
            setWalletMessage(`Wallet ${change} changed; vault data is refreshing.`);
          }
        }
      } catch (error) {
        if (active) {
          vaultReadTracker.current.invalidate("primary");
          clearWalletSession();
          setWallet(null);
          setVault(null);
          setWalletMessage(`Wallet connection needs attention: ${errorText(error)}`);
          setWalletMessageIsError(true);
        }
      }
    };
    const unsubscribe = subscribeAdenaChanges((change) => {
      void syncAccount(change.type);
    });
    const handleFocus = () => void syncAccount();
    const handleVisibility = () => void syncAccount();
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [wallet]);

  const connect = async () => {
    setWalletBusy(true);
    setWalletMessage("");
    setWalletMessageIsError(false);
    try {
      const result = await connectAdena();
      vaultReadTracker.current.invalidate("primary");
      setVault(null);
      setWallet(result);
      saveWalletSession();
      setWalletMessage(`Adena connected to ${config.networkName}.`);
    } catch (error) {
      setWalletMessage(errorText(error));
      setWalletMessageIsError(true);
    } finally {
      setWalletBusy(false);
    }
  };

  const disconnect = () => {
    vaultReadTracker.current.invalidate("primary");
    clearWalletSession();
    setWallet(null);
    setVault(null);
    setLookupVault(null);
    setLookupMessage("");
    setWalletMessage("Wallet disconnected from this page. Adena itself remains connected.");
    setWalletMessageIsError(false);
  };

  const submitCall = async (
    func: string,
    args: string[] = [],
    send = "",
    refreshOwner = wallet?.account.address ?? "",
    recoveryLookup = false,
  ): Promise<boolean> => {
    if (!wallet) {
      setTxError(`Connect Adena to ${config.networkName} before submitting a transaction.`);
      return false;
    }
    if (pendingStorageBlocked || pendingTransactionRef.current) {
      setTxError(
        "A previous transaction is unresolved. Check its status before submitting another transaction.",
      );
      return false;
    }
    if (rpcStatus !== "online") {
      setTxError(`The ${config.networkName} RPC is unavailable. Transactions are disabled until it responds.`);
      return false;
    }
    const succeeded = await runWithInFlightGuard(txInFlight, async () => {
      setTxBusy(true);
      setTxError("");
      setTxMessage("");
      setTxPendingMessage("");
      let attempt: PendingTransaction | null = null;
      try {
        const current = await getAdenaState();
        const accountChanged = current.account.address !== wallet.account.address;
        const networkChanged =
          current.account.chainId !== wallet.account.chainId ||
          current.network.chainId !== wallet.network.chainId ||
          current.network.rpcUrl !== wallet.network.rpcUrl;
        if (accountChanged || networkChanged) {
          setWallet(current);
          throw new Error(
            "Adena account or network changed. Review the updated wallet and submit again.",
          );
        }
        if (
          current.account.chainId !== config.chainId ||
          current.network.chainId !== config.chainId
        ) {
          setWallet(current);
          throw new Error(`Select ${config.networkName} (${config.chainId}) in Adena before continuing.`);
        }
        attempt = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          owner: current.account.address,
          func,
          recoveryLookup,
          startedAt: Date.now(),
        };
        if (!savePendingAttempt(attempt)) {
          attempt = null;
          throw new Error(
            "Hearth could not save a transaction safety lock in this browser. No transaction was submitted.",
          );
        }

        const result: AdenaTransactionResult = await sendRealmCall(
          current.account,
          current.network,
          func,
          args,
          send,
        );
        if ("hash" in result && result.hash) {
          attempt = { ...attempt, hash: result.hash, height: result.height };
          if (!savePendingAttempt(attempt)) {
            setPendingStorageBlocked(true);
            setTxPendingMessage(
              "Adena returned a transaction hash, but Hearth could not update its safety lock. Do not retry; check the transaction status.",
            );
            return false;
          }
          setTxPendingMessage(`Transaction submitted. Confirming on ${config.networkName}...`);
        }

        if (result.status === "submission-failed") {
          if (releasePendingAttempt(attempt.id, "submission-failed")) {
            setTxError(`Transaction submission failed: ${result.message}`);
          } else {
            setPendingStorageBlocked(true);
            setTxPendingMessage(
              "Adena reported a submission failure, but Hearth could not clear its local safety lock.",
            );
          }
          return false;
        }
        if (result.status === "rejected" || result.status === "unverified") {
          setTxPendingMessage(
            result.hash
              ? `Transaction submitted. Confirming on ${config.networkName}...`
              : `${result.message} Hearth cannot query ${config.networkName} without a transaction hash. The hold remains active to prevent an accidental duplicate.`,
          );
          return false;
        }

        if (result.hash) {
          const verification = await verifyPendingAttempt(attempt);
          if (verification.status === "confirmed") return true;
          if (verification.status === "failed-on-chain") return false;
          if (result.status !== "confirmed" && result.status !== "failed-on-chain") {
            setTxPendingMessage(
              `${verification.message} Hearth has not reported success or failure. Do not resubmit.`,
            );
            return false;
          }
        }

        if (result.status === "confirmed") {
          if (!releasePendingAttempt(attempt.id, "confirmed")) {
            setPendingStorageBlocked(true);
            setTxPendingMessage(
              "Adena confirmed the transaction, but Hearth could not clear its local safety lock.",
            );
            return false;
          }
          setTxPendingMessage("");
          setTxError("");
          setTxMessage(
            result.hash
              ? `Transaction ${result.hash} confirmed by Adena's ${config.networkName} commit response.`
              : `Transaction confirmed by Adena's ${config.networkName} commit response.`,
          );
          void refreshVault(refreshOwner, recoveryLookup, true);
          return true;
        }

        if (result.status === "failed-on-chain") {
          releasePendingAttempt(attempt.id, "failed-on-chain");
          setTxMessage("");
          setTxError(`Transaction failed on-chain: ${result.message}`);
          void refreshVault(refreshOwner, recoveryLookup, true);
          return false;
        }
        return false;
      } catch (error) {
        if (attempt) {
          setTxPendingMessage(
            `Transaction status could not be verified: ${errorText(error)} Do not resubmit until it is checked.`,
          );
        } else {
          setTxError(errorText(error));
        }
        return false;
      } finally {
        setTxBusy(false);
      }
    });
    return succeeded ?? false;
  };

  useEffect(() => {
    if (!pendingTransaction?.hash) return;
    if (wallet && wallet.account.address !== pendingTransaction.owner) return;
    if (
      wallet &&
      (wallet.account.chainId !== config.chainId ||
        wallet.network.chainId !== config.chainId)
    ) {
      return;
    }
    void verifyPendingAttempt(pendingTransaction);
    return () => {
      const active = transactionVerificationRequests.current.get(pendingTransaction.id);
      if (active) {
        active.controller.abort();
        transactionVerificationRequests.current.delete(pendingTransaction.id);
      }
    };
  }, [
    pendingTransaction?.id,
    pendingTransaction?.hash,
    pendingTransaction?.height,
    pendingTransaction?.owner,
    wallet?.account.address,
    wallet?.account.chainId,
    wallet?.network.chainId,
    wallet?.network.rpcUrl,
    verifyPendingAttempt,
  ]);

  const checkPendingTransaction = () => {
    const pending = pendingTransactionRef.current;
    if (!pending) {
      setTxPendingMessage("Hearth could not read the previous transaction hold.");
      return;
    }
    if (!pending.hash) {
      setTxPendingMessage(
        `Adena returned no transaction hash, so Hearth cannot query ${config.networkName} yet. Check Adena or gno.land before clearing this hold.`,
      );
      return;
    }
    void verifyPendingAttempt(pending);
  };

  const clearPendingTransactionAfterReview = () => {
    const confirmed = window.confirm(
      "Only continue if you have independently verified that this transaction cannot still execute or has already been resolved. Clearing the hold may allow a duplicate transaction. Clear it?",
    );
    if (!confirmed) return;
    const pending = pendingTransactionRef.current;
    const cleared = pending
      ? releasePendingAttempt(pending.id, "manual-review")
      : clearPendingTransaction();
    if (!cleared) {
      setTxError("Hearth could not clear the transaction hold in browser storage.");
      return;
    }
    pendingTransactionRef.current = null;
    setPendingTransaction(null);
    setPendingStorageBlocked(false);
    setTxPendingMessage("The transaction hold was cleared after your manual review.");
    setTxMessage("");
  };

  const createVault = () => submitCall("CreateVault");

  const deposit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const amount = toMicroGnot(depositAmount);
      void clearAfterSuccess(
        submitCall("Deposit", [], `${amount}${config.denom}`),
        () => setDepositAmount(""),
      );
    } catch (error) {
      setTxError(errorText(error));
    }
  };

  const withdraw = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      if (!addressPattern.test(withdrawTo)) {
        throw new Error("Enter a valid Gno destination address.");
      }
      const amount = toMicroGnot(withdrawAmount);
      void clearAfterSuccess(
        submitCall("Withdraw", [withdrawTo, amount]),
        () => setWithdrawAmount(""),
      );
    } catch (error) {
      setTxError(errorText(error));
    }
  };

  const addGuardian = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!addressPattern.test(guardianAddress)) {
      setTxError("Enter a valid Gno guardian address.");
      return;
    }
    void clearAfterSuccess(
      submitCall("AddGuardian", [guardianAddress]),
      () => setGuardianAddress(""),
    );
  };

  const setGuardianThreshold = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !currentVault?.exists ||
      !wallet ||
      currentVault.owner !== wallet.account.address
    ) {
      setTxError("Load the connected owner's vault before changing its threshold.");
      return;
    }
    let nextThreshold: number;
    try {
      nextThreshold = parseThreshold(threshold, currentVault.guardians.length);
    } catch (error) {
      setTxError(errorText(error));
      return;
    }
    void submitCall("SetThreshold", [String(nextThreshold)]).then((succeeded) => {
      if (succeeded) {
        setThresholdForm({
          owner: wallet.account.address,
          value: String(nextThreshold),
          dirty: false,
        });
      }
    });
  };

  const loadRecovery = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    void refreshVault(recoveryOwner, true);
  };

  const initiateRecovery = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!addressPattern.test(recoveryOwner) || !addressPattern.test(newOwner)) {
      setTxError("Enter valid Gno addresses for the vault owner and new owner.");
      return;
    }
    void submitCall("InitiateRecovery", [recoveryOwner, newOwner], "", recoveryOwner, true);
  };

  const approveRecovery = () => {
    if (!recoveryData || !addressPattern.test(recoveryOwner)) return;
    void submitCall(
      "ApproveRecovery",
      [recoveryOwner, String(recoveryData.requestId), recoveryData.newOwner],
      "",
      recoveryOwner,
      true,
    );
  };

  const cancelRecovery = () =>
    void submitCall("CancelRecovery", [], "", recoveryOwner, true);

  const completeRecovery = () =>
    void submitCall("CompleteRecovery", [recoveryOwner], "", recoveryOwner, true);

  const pageTitle = useMemo(() => {
    const descriptions: Record<Page, string> = {
      Dashboard: "Your security at a glance.",
      Vault: "Manage your native GNOT vault.",
      Guardians: "Choose who can help you recover access.",
      Recovery: "Review and manage recovery requests.",
      Settings: "Network and wallet connection details.",
    };
    return descriptions[page];
  }, [page]);

  const removeGuardian = (address: string) => {
    void submitCall("RemoveGuardian", [address]);
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => setPage("Dashboard")}>
          <BrandMark />
          <span>HEARTH</span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button
              className={`nav-item${page === item.name ? " active" : ""}`}
              key={item.name}
              onClick={() => setPage(item.name)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.name}</span>
              {item.name === "Recovery" && lookupVault?.recovery?.withdrawalsLocked && (
                <i className="nav-alert" />
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="network-chip">
            <span className={`status-dot ${rpcStatus}`} />
            <div>
              <strong>{config.networkName}</strong>
              <small>{config.chainId}</small>
            </div>
          </div>
          <p>Hearth protects your vault. Your wallet keys stay with you.</p>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <BrandMark />
            <span>HEARTH</span>
          </div>
          <div className="topbar-title">
            <h1>{page}</h1>
            <p>{pageTitle}</p>
          </div>
          <div className="topbar-actions">
            <div className="network-pill">
              <span className={`status-dot ${rpcStatus}`} />
              {rpcStatus === "checking"
                ? "RPC: checking"
                : rpcStatus === "online"
                  ? `RPC: ${config.networkName}`
                  : "RPC: unavailable"}
            </div>
            {wallet && !networkMatches && (
              <div className="network-pill">
                <span className="status-dot offline" />
                Wrong wallet network ({wallet.network.chainId})
              </div>
            )}
            {wallet ? (
              <button className="wallet-button connected" onClick={disconnect}>
                <span className="wallet-avatar">●</span>
                <span className="wallet-address">{shortened(wallet.account.address)}</span>
                <span className="disconnect-label">Disconnect</span>
              </button>
            ) : (
              <button
                className="button button-primary connect-button"
                onClick={() => void connect()}
                disabled={walletBusy}
              >
                {walletBusy ? "Connecting…" : "Connect Adena"}
              </button>
            )}
          </div>
        </header>

        <main className="content">
          {(walletMessage ||
            rpcMessage ||
            txError ||
            txMessage ||
            txPendingMessage ||
            pendingTransaction ||
            pendingStorageBlocked ||
            (realmAvailable === false && realmMessage)) && (
            <div className="notice-stack" aria-live="polite">
              {walletMessage && (
                <div className={`notice ${walletMessageIsError ? "notice-error" : "notice-info"}`}>
                  {walletMessage}
                </div>
              )}
              {rpcMessage && <div className="notice notice-error">{config.networkName} RPC: {rpcMessage}</div>}
              {realmAvailable === false && realmMessage && (
                <div className="notice notice-error">
                  Hearth realm unavailable: {realmMessage}
                </div>
              )}
              {txError && (
                <div className="notice notice-error">
                  {txError}
                  <button className="notice-close" onClick={() => setTxError("")} aria-label="Dismiss error">
                    ×
                  </button>
                </div>
              )}
              {txMessage && <div className="notice notice-success">{txMessage}</div>}
              {(txPendingMessage || pendingTransaction || pendingStorageBlocked) && (
                <div className="notice notice-info">
                  {txPendingMessage ||
                    (pendingTransaction
                      ? "A previous transaction is unresolved. Check its status before submitting another."
                      : "Hearth cannot verify browser transaction storage. Transactions are disabled for safety.")}
                  {pendingTransaction?.hash && (
                    <button
                      className="button button-secondary"
                      onClick={checkPendingTransaction}
                      disabled={txVerificationBusy}
                    >
                      {txVerificationBusy ? "Checking…" : "Check transaction status"}
                    </button>
                  )}
                  <button
                    className="button button-secondary"
                    onClick={clearPendingTransactionAfterReview}
                  >
                    I verified it; clear hold
                  </button>
                </div>
              )}
            </div>
          )}

          {page === "Dashboard" && (
            <DashboardPage
              wallet={wallet}
              vault={currentVault}
              loading={loadingVault}
              realmMessage={realmMessage}
              onCreate={() => void createVault()}
              canSubmit={canSubmit && !loadingVault}
              onNavigate={setPage}
            />
          )}

          {page === "Vault" && (
            <VaultPage
              wallet={wallet}
              vault={currentVault}
              loading={loadingVault}
              realmMessage={realmMessage}
              canSubmit={canSubmit && isOwnerVault}
              txBusy={txBusy}
              depositAmount={depositAmount}
              setDepositAmount={setDepositAmount}
              withdrawAmount={withdrawAmount}
              setWithdrawAmount={setWithdrawAmount}
              withdrawTo={withdrawTo}
              setWithdrawTo={setWithdrawTo}
              onCreate={() => void createVault()}
              onDeposit={deposit}
              onWithdraw={withdraw}
            />
          )}

          {page === "Guardians" && (
            <GuardiansPage
              vault={currentVault}
              loading={loadingVault}
              realmMessage={realmMessage}
              canSubmit={canSubmit && isOwnerVault}
              txBusy={txBusy}
              guardianAddress={guardianAddress}
              setGuardianAddress={setGuardianAddress}
              threshold={threshold}
              setThreshold={updateThreshold}
              onAdd={addGuardian}
              onSetThreshold={setGuardianThreshold}
              onRemove={removeGuardian}
            />
          )}

          {page === "Recovery" && (
            <RecoveryPage
              wallet={wallet}
              data={lookupVault}
              recovery={recoveryData}
              loading={loadingLookup}
              message={lookupMessage || (realmAvailable === false ? realmMessage : "")}
              canSubmit={canSubmit}
              txBusy={txBusy}
              owner={recoveryOwner}
              setOwner={setRecoveryOwner}
              newOwner={newOwner}
              setNewOwner={setNewOwner}
              onLookup={loadRecovery}
              onInitiate={initiateRecovery}
              onApprove={approveRecovery}
              onCancel={cancelRecovery}
              onComplete={completeRecovery}
            />
          )}

          {page === "Settings" && (
            <SettingsPage wallet={wallet} rpcStatus={rpcStatus} />
          )}

          <footer className="page-footer">
            <span>Hearth · native GNOT vault</span>
            <span>Never share your seed phrase or private key.</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

function DashboardPage({
  wallet,
  vault,
  loading,
  realmMessage,
  onCreate,
  canSubmit,
  onNavigate,
}: {
  wallet: Wallet | null;
  vault: VaultData | null;
  loading: boolean;
  realmMessage: string;
  onCreate: () => void;
  canSubmit: boolean;
  onNavigate: (page: Page) => void;
}) {
  const vaultStatus = !vault
    ? "—"
    : !vault.exists
      ? "Not created"
      : vault.recovery?.withdrawalsLocked
        ? "Recovery lock"
        : "Protected";
  const vaultStatusDetail = !vault
    ? "Connect and query your vault"
    : vault.exists
      ? "On-chain state"
      : "No vault at this address";

  return (
    <>
      <section className="welcome-row">
        <div>
          <div className="eyebrow">YOUR HEARTH</div>
          <h2>{wallet ? "Welcome to your safe place." : "Security you can share."}</h2>
          <p>
            {wallet
              ? `Connected wallet ${shortened(wallet.account.address)}`
              : "Connect Adena to view your vault and guardian recovery setup."}
          </p>
        </div>
        <div className="welcome-mark"><BrandMark /></div>
      </section>

      {realmMessage && (
        <div className="inline-warning">
          <strong>Realm data unavailable</strong>
          <span>{realmMessage}</span>
          <small>
            The live realm read failed. No sample balance or vault data is shown.
          </small>
        </div>
      )}

      <section className="stat-grid">
        <StatCard
          label="Vault balance"
          value={vault?.exists ? `${formatGnot(vault.balance)} GNOT` : "—"}
          detail={
            vault
              ? vault.exists
                ? "Live realm balance"
                : "Create a vault to begin"
              : "Connect and query your vault"
          }
          icon="◈"
          accent
        />
        <StatCard
          label="Guardians"
          value={vault?.exists ? String(vault.guardians.length) : "—"}
          detail={
            vault
              ? vault.exists
                ? `${vault.threshold} approvals required`
                : "Not configured"
              : "Connect and query your vault"
          }
          icon="♧"
        />
        <StatCard
          label="Vault status"
          value={vaultStatus}
          detail={vaultStatusDetail}
          icon="✓"
        />
      </section>

      {loading && <div className="loading-line"><span />Reading vault state from {config.networkName}…</div>}
      {wallet && vault?.exists === false && !loading && (
        <EmptyVault onCreate={onCreate} disabled={!canSubmit} />
      )}

      <section className="section-grid">
        <article className="panel quick-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">QUICK ACTIONS</div>
              <h3>Manage your protection</h3>
            </div>
          </div>
          <div className="quick-actions">
            <button className="quick-action" onClick={() => onNavigate("Vault")}>
              <span className="quick-icon blue">◈</span>
              <span><strong>Vault</strong><small>Deposit or withdraw</small></span>
              <span className="arrow">→</span>
            </button>
            <button className="quick-action" onClick={() => onNavigate("Guardians")}>
              <span className="quick-icon violet">♧</span>
              <span><strong>Guardians</strong><small>Manage trusted people</small></span>
              <span className="arrow">→</span>
            </button>
            <button className="quick-action" onClick={() => onNavigate("Recovery")}>
              <span className="quick-icon teal">⟳</span>
              <span><strong>Recovery</strong><small>Review recovery status</small></span>
              <span className="arrow">→</span>
            </button>
          </div>
        </article>
        <article className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">RECENT ACTIVITY</div>
              <h3>On-chain updates</h3>
            </div>
          </div>
          <div className="empty-activity">
            <span className="activity-mark">◷</span>
            <strong>Activity history is not exposed yet</strong>
            <p>The current realm interface does not provide an event feed.</p>
          </div>
        </article>
      </section>
    </>
  );
}

function VaultPage({
  wallet,
  vault,
  loading,
  realmMessage,
  canSubmit,
  txBusy,
  depositAmount,
  setDepositAmount,
  withdrawAmount,
  setWithdrawAmount,
  withdrawTo,
  setWithdrawTo,
  onCreate,
  onDeposit,
  onWithdraw,
}: {
  wallet: Wallet | null;
  vault: VaultData | null;
  loading: boolean;
  realmMessage: string;
  canSubmit: boolean;
  txBusy: boolean;
  depositAmount: string;
  setDepositAmount: (value: string) => void;
  withdrawAmount: string;
  setWithdrawAmount: (value: string) => void;
  withdrawTo: string;
  setWithdrawTo: (value: string) => void;
  onCreate: () => void;
  onDeposit: (event: FormEvent<HTMLFormElement>) => void;
  onWithdraw: (event: FormEvent<HTMLFormElement>) => void;
}) {
  if (!wallet) return <ConnectPrompt />;
  if (realmMessage) return <RealmUnavailable message={realmMessage} />;
  if (loading) return <div className="loading-panel"><span />Loading vault data…</div>;
  if (vault?.exists === false) {
    return <EmptyVault onCreate={onCreate} disabled={!canSubmit || txBusy} />;
  }
  if (!vault?.exists) return <div className="empty-state muted">Vault data has not been loaded.</div>;

  const outgoingLocked = vault.recovery?.withdrawalsLocked ?? false;
  return (
    <>
      <section className="balance-banner">
        <div>
          <div className="eyebrow">AVAILABLE VAULT BALANCE</div>
          <strong>{formatGnot(vault.balance)} <small>GNOT</small></strong>
          <p>Native GNOT held by the Hearth realm. 1 GNOT = 1,000,000 ugnot.</p>
        </div>
        <span className="balance-mark">◈</span>
      </section>
      {outgoingLocked && (
        <div className="inline-warning">
          <strong>Withdrawals are temporarily locked</strong>
          <span>A guardian recovery request has reached its approval threshold.</span>
          <small>Deposits remain available. The realm enforces recovery cancellation and expiry.</small>
        </div>
      )}
      <section className="form-grid">
        <article className="panel form-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">ADD FUNDS</div><h3>Deposit GNOT</h3></div>
            <span className="panel-symbol">↓</span>
          </div>
          <p className="panel-copy">The deposit attaches native UGNOT to a signed realm call.</p>
          <form onSubmit={onDeposit}>
            <label htmlFor="deposit-amount">Amount</label>
            <div className="input-with-unit">
              <input id="deposit-amount" inputMode="decimal" placeholder="0.00" value={depositAmount} onChange={(event) => setDepositAmount(event.target.value)} disabled={txBusy} />
              <span>GNOT</span>
            </div>
            <button className="button button-primary full-width" type="submit" disabled={!canSubmit || txBusy}>
              {txBusy ? "Waiting for Adena…" : "Deposit GNOT"}
            </button>
          </form>
        </article>
        <article className="panel form-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">SEND FUNDS</div><h3>Withdraw GNOT</h3></div>
            <span className="panel-symbol">↑</span>
          </div>
          <p className="panel-copy">Only the current vault owner can withdraw. No guardian approval is needed.</p>
          <form onSubmit={onWithdraw}>
            <label htmlFor="withdraw-to">Destination address</label>
            <input id="withdraw-to" placeholder="g1…" value={withdrawTo} onChange={(event) => setWithdrawTo(event.target.value)} disabled={txBusy} />
            <label htmlFor="withdraw-amount">Amount</label>
            <div className="input-with-unit">
              <input id="withdraw-amount" inputMode="decimal" placeholder="0.00" value={withdrawAmount} onChange={(event) => setWithdrawAmount(event.target.value)} disabled={txBusy} />
              <span>GNOT</span>
            </div>
            <button className="button button-secondary full-width" type="submit" disabled={!canSubmit || txBusy || outgoingLocked}>
              {outgoingLocked ? "Locked during recovery" : "Withdraw GNOT"}
            </button>
          </form>
        </article>
      </section>
      <p className="footnote">All displayed balances come from a live realm query. Transaction submission requires Adena and an available {config.networkName} realm.</p>
    </>
  );
}

function GuardiansPage({
  vault,
  loading,
  realmMessage,
  canSubmit,
  txBusy,
  guardianAddress,
  setGuardianAddress,
  threshold,
  setThreshold,
  onAdd,
  onSetThreshold,
  onRemove,
}: {
  vault: VaultData | null;
  loading: boolean;
  realmMessage: string;
  canSubmit: boolean;
  txBusy: boolean;
  guardianAddress: string;
  setGuardianAddress: (value: string) => void;
  threshold: string;
  setThreshold: (value: string) => void;
  onAdd: (event: FormEvent<HTMLFormElement>) => void;
  onSetThreshold: (event: FormEvent<HTMLFormElement>) => void;
  onRemove: (address: string) => void;
}) {
  if (realmMessage) return <RealmUnavailable message={realmMessage} />;
  if (loading) return <div className="loading-panel"><span />Loading guardian configuration…</div>;
  if (!vault?.exists) return <ConnectOrCreatePrompt message="Connect the vault owner wallet and create a vault before configuring guardians." />;

  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">SOCIAL RECOVERY</div>
        <h2>Your trusted circle</h2>
        <p>Guardians can collectively approve a new vault owner. They cannot withdraw funds.</p>
      </section>
      <section className="section-grid guardian-grid">
        <article className="panel">
          <div className="panel-heading">
            <div><div className="eyebrow">YOUR GUARDIANS</div><h3>{vault.guardians.length} registered</h3></div>
            <span className="threshold-badge">{vault.threshold} of {vault.guardians.length} threshold</span>
          </div>
          {vault.guardians.length ? (
            <div className="guardian-list">
              {vault.guardians.map((guardian, index) => (
                <div className="guardian-row" key={guardian}>
                  <span className="guardian-avatar">{String(index + 1).padStart(2, "0")}</span>
                  <span className="guardian-address">{guardian}</span>
                  <button className="text-button danger-text" onClick={() => onRemove(guardian)} disabled={!canSubmit || txBusy}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-list">No guardians configured. Add trusted people who can help recover your vault.</div>
          )}
        </article>
        <div className="guardian-actions">
          <article className="panel form-panel">
            <div className="eyebrow">ADD GUARDIAN</div>
            <h3>Invite a trusted address</h3>
            <form onSubmit={onAdd}>
              <label htmlFor="guardian-address">Gno address</label>
              <input id="guardian-address" placeholder="g1…" value={guardianAddress} onChange={(event) => setGuardianAddress(event.target.value)} disabled={txBusy} />
              <button className="button button-primary full-width" type="submit" disabled={!canSubmit || txBusy}>Add guardian</button>
            </form>
          </article>
          <article className="panel form-panel">
            <div className="eyebrow">APPROVAL RULE</div>
            <h3>Set recovery threshold</h3>
            <p className="panel-copy">Choose how many guardians must approve. Threshold cannot exceed the guardian count.</p>
            <form onSubmit={onSetThreshold}>
              <label htmlFor="threshold">Approvals required</label>
              <input id="threshold" type="number" min="0" max={vault.guardians.length} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
              <button className="button button-secondary full-width" type="submit" disabled={!canSubmit || txBusy}>Update threshold</button>
            </form>
          </article>
        </div>
      </section>
    </>
  );
}

function RecoveryPage({
  wallet,
  data,
  recovery,
  loading,
  message,
  canSubmit,
  txBusy,
  owner,
  setOwner,
  newOwner,
  setNewOwner,
  onLookup,
  onInitiate,
  onApprove,
  onCancel,
  onComplete,
}: {
  wallet: Wallet | null;
  data: VaultData | null;
  recovery: VaultData["recovery"];
  loading: boolean;
  message: string;
  canSubmit: boolean;
  txBusy: boolean;
  owner: string;
  setOwner: (value: string) => void;
  newOwner: string;
  setNewOwner: (value: string) => void;
  onLookup: (event?: FormEvent<HTMLFormElement>) => void;
  onInitiate: (event: FormEvent<HTMLFormElement>) => void;
  onApprove: () => void;
  onCancel: () => void;
  onComplete: () => void;
}) {
  const accountAddress = wallet?.account.address ?? null;
  const isGuardian = Boolean(
    data && accountAddress && data.guardians.includes(accountAddress),
  );
  const initiationEligible = Boolean(
    data && canInitiateRecovery(data, accountAddress),
  );
  const approvalEligible = Boolean(
    data &&
      canApproveRecovery(recovery, data.guardians, accountAddress),
  );

  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">GUARDIAN-LED RECOVERY</div>
        <h2>Vault recovery</h2>
        <p>A guardian threshold can propose a new owner; the current owner does not need to sign completion.</p>
      </section>
      <article className="panel recovery-lookup">
        <form className="lookup-form" onSubmit={onLookup}>
          <div className="lookup-copy">
            <label htmlFor="recovery-owner">Vault owner address</label>
            <p>Enter the original vault owner to inspect or participate in recovery.</p>
          </div>
          <input id="recovery-owner" placeholder="g1…" value={owner} onChange={(event) => setOwner(event.target.value)} />
          <button className="button button-secondary" type="submit" disabled={loading}>
            {loading ? "Loading…" : "Load vault"}
          </button>
        </form>
      </article>
      {message && <div className="inline-warning"><strong>Recovery data unavailable</strong><span>{message}</span></div>}
      {data?.exists && recovery && (
        <section className="section-grid recovery-grid">
          <article className="panel recovery-status-panel">
            <div className="panel-heading">
              <div><div className="eyebrow">CURRENT STATUS</div><h3>{recovery.pending ? "Recovery proposal" : "No active proposal"}</h3></div>
              <span className={`status-badge ${recovery.withdrawalsLocked ? "warning" : "calm"}`}>
                {recovery.withdrawalsLocked ? "Withdrawals locked" : "Vault active"}
              </span>
            </div>
            <div className="recovery-facts">
              <div><span>Live vault balance</span><strong>{formatGnot(data.balance)} GNOT</strong></div>
              <div><span>Registered guardians</span><strong>{data.guardians.length}</strong></div>
              <div><span>Approval threshold</span><strong>{data.threshold}</strong></div>
            </div>
            {recovery.pending ? (
              <>
                <div className="recovery-destination">
                  <span>Proposed new owner</span>
                  <strong>{recovery.newOwner}</strong>
                </div>
                <div className="approval-meter">
                  <div className="meter-label"><span>Guardian approvals</span><strong>{recovery.approvalCount} / {data.threshold}</strong></div>
                  <div className="meter-track"><span style={{ width: `${Math.min(100, data.threshold ? (recovery.approvalCount / data.threshold) * 100 : 0)}%` }} /></div>
                </div>
                <div className="recovery-facts">
                  <div><span>Request ID</span><strong>#{recovery.requestId}</strong></div>
                  <div><span>Security delay</span><strong>{recovery.canComplete ? "Elapsed" : recovery.expired ? "Expired" : "In progress"}</strong></div>
                  <div><span>Request expiry</span><strong>{recovery.expired ? "Expired" : "Not expired"}</strong></div>
                </div>
                <p className="footnote">The realm exposes eligibility and expiry flags, but not exact remaining block counts.</p>
              </>
            ) : (
              <div className="empty-list">No active recovery request for this vault.</div>
            )}
          </article>
          <article className="panel recovery-actions">
            <div className="eyebrow">RECOVERY ACTIONS</div>
            <h3>Participate in recovery</h3>
            {!recovery.pending && (
              isGuardian ? (
                <form onSubmit={onInitiate} className="stack-form">
                  <label htmlFor="new-owner">Proposed new owner</label>
                  <input id="new-owner" placeholder="g1…" value={newOwner} onChange={(event) => setNewOwner(event.target.value)} />
                  <button
                    className="button button-primary full-width"
                    type="submit"
                    disabled={!canSubmit || txBusy || !initiationEligible}
                  >
                    Initiate recovery
                  </button>
                  {!data || data.threshold < 1 || data.threshold > data.guardians.length ? (
                    <small>Recovery initiation is unavailable until the owner configures a valid guardian threshold.</small>
                  ) : recovery.cooldown ? (
                    <small>A recovery cooldown is active. Wait for it to end before initiating another request.</small>
                  ) : (
                    <small>The initiating guardian counts as the first approval. A new request resets unapproved approvals.</small>
                  )}
                </form>
              ) : (
                <div className="recovery-note">
                  {wallet
                    ? "Only a registered guardian can initiate recovery for this vault."
                    : "Connect a registered guardian wallet to initiate recovery."}
                </div>
              )
            )}
            {recovery.pending && (
              <div className="stack-form">
                {approvalEligible ? (
                  <button className="button button-primary full-width" onClick={onApprove} disabled={!canSubmit || txBusy || recovery.expired}>
                    Approve this request
                  </button>
                ) : (
                  <div className="recovery-note">
                    {recovery.expired
                      ? "This recovery request has expired and cannot be approved."
                      : wallet
                        ? "Only a registered guardian can approve this recovery request."
                        : "Connect a registered guardian wallet to approve this recovery request."}
                  </div>
                )}
                {wallet?.account.address === owner && (
                  <button className="button button-secondary full-width" onClick={onCancel} disabled={!canSubmit || txBusy || recovery.expired}>
                    Cancel as current owner
                  </button>
                )}
                {recovery.canComplete && (
                  <button className="button button-success full-width" onClick={onComplete} disabled={!canSubmit || txBusy}>
                    Complete recovery
                  </button>
                )}
                <small>Only registered guardians can approve. The realm rejects duplicate or stale approvals.</small>
              </div>
            )}
            {recovery.expired && <div className="recovery-note">This request expired. The realm unlocks outgoing transfers after timeout.</div>}
            {recovery.cooldown && <div className="recovery-note">A recovery cooldown is active. New requests are temporarily unavailable.</div>}
          </article>
        </section>
      )}
      {data?.exists === false && !loading && (
        <div className="inline-warning"><strong>No vault found</strong><span>This address does not currently own a Hearth vault on the configured realm.</span></div>
      )}
      {!wallet && (
        <div className="callout-note">Read-only status queries are public. Connect Adena on {config.networkName} to submit guardian approvals or other actions.</div>
      )}
    </>
  );
}

function SettingsPage({ wallet, rpcStatus }: { wallet: Wallet | null; rpcStatus: RpcStatus }) {
  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">PREFERENCES</div>
        <h2>Application settings</h2>
        <p>Hearth does not ask for or store your seed phrase or private keys.</p>
      </section>
      <section className="settings-grid">
        <article className="panel settings-card">
          <div className="setting-icon">◉</div>
          <div><div className="eyebrow">WALLET</div><h3>{wallet ? "Adena connected" : "No wallet connected"}</h3></div>
          <div className="setting-value">{wallet ? wallet.account.address : "Connect Adena to use vault transactions."}</div>
        </article>
        <article className="panel settings-card">
          <div className="setting-icon blue">⌁</div>
          <div><div className="eyebrow">NETWORK</div><h3>{config.networkName}</h3></div>
          <div className="setting-value"><span className={`status-dot ${rpcStatus}`} /> {config.chainId}</div>
        </article>
        <article className="panel settings-card wide">
          <div className="setting-icon violet">◈</div>
          <div><div className="eyebrow">HEARTH REALM</div><h3>Configured package</h3></div>
          <a
            className="setting-value mono"
            href={config.realmUrl}
            target="_blank"
            rel="noreferrer"
          >
            {config.realmPath}
          </a>
          <p className="panel-copy">The application reads live data from the configured realm. If it is not deployed, the UI reports that state rather than showing demo values.</p>
        </article>
        <article className="panel settings-card wide security-card">
          <div className="setting-icon green">✓</div>
          <div><div className="eyebrow">SECURITY</div><h3>Keys remain in your wallet</h3></div>
          <p className="panel-copy">Adena signs realm transactions locally. Hearth only uses the public account address and never requests wallet secrets.</p>
        </article>
      </section>
    </>
  );
}

function ConnectPrompt() {
  return (
    <div className="empty-state">
      <div className="empty-icon">◉</div>
      <h3>Connect your wallet</h3>
      <p>Connect Adena on {config.networkName} to view your vault and manage native GNOT.</p>
    </div>
  );
}

function ConnectOrCreatePrompt({ message }: { message: string }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">♧</div>
      <h3>Guardian setup is not available</h3>
      <p>{message}</p>
    </div>
  );
}

function RealmUnavailable({ message }: { message: string }) {
  return (
    <div className="inline-warning">
      <strong>Realm unavailable</strong>
      <span>{message}</span>
      <small>Check the deployment and RPC status. Hearth does not substitute sample data.</small>
    </div>
  );
}

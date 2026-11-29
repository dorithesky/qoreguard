// The owner's own console — Keplr (or Leap, Cosmostation) + the ML-DSA-87 key.
//
//     /web/owner.html   (built to web/vendor/owner-wallet.js by `npm run build:owner`)
//
// QoreGuard's owner signs two kinds of thing: a payment approval (QoreSign, over
// a message) and a change to the on-chain rules the agent lives under. The rules
// live behind the chain's own spending-rule and EVM-window messages, which are
// PQC-required Cosmos transactions — a stock Cosmos wallet cannot produce the
// ML-DSA-87 half of the signature. `@qorechain/wallet-adapter` supplies exactly
// that half: the page composes the message, the adapter bakes the ML-DSA-87
// extension into the body, and the wallet signs the result with an ordinary
// SIGN_MODE_DIRECT `signDirect`. No wallet-side change, no key in a server.
//
// What this page holds and what it refuses to hold:
//   * the owner's classical key stays in Keplr/Leap — the page never sees it;
//   * the owner's ML-DSA-87 key is derived in the page from a recovery code the
//     owner types, used for one signature, and never stored, logged or sent
//     anywhere but inside the transaction the owner signs;
//   * the bounds of the window are shown on screen before anything is signed:
//     400 blocks (the duration limit), 1 transaction, 100,000 uqor.
//
// The window is deliberately the same shape the demo opened on chain
// (`demo/guard.json` → caps.window): one target, 400 blocks, one transaction,
// 0.1 QOR. A window that never expires would be a permanent downgrade from
// post-quantum to classical security, so the block count is a required field,
// not a default the page chooses silently.
import {
  QoreChainSigner,
  openEvmWindowMsg,
  decodeEvmWindowMsg,
  qoreChainInfo,
  pqcKeyFromRecoveryCode,
  resolveSignBytesVersion,
  hybridSignBytesV2,
  HYBRID_SIG_TYPE_URL,
} from "@qorechain/wallet-adapter";

/** The window this console opens, in the shape demo/guard.json recorded. */
export const WINDOW = Object.freeze({ blocks: 400n, maxTxs: 1n, maxValue: 100000n });

/** Keplr descriptor for the testnet, from the network's own addresses record. */
export function chainInfo(addresses) {
  return qoreChainInfo({ chainId: addresses.chain_id, rpc: addresses.rpc || "https://rpc-testnet.qore.host", rest: addresses.rest });
}

/** connect a Cosmos wallet and return what a SignDoc needs. */
export async function connect({ wallet, chainId, rest, address }) {
  const offline = wallet.getOfflineSigner(chainId);
  const [account] = await offline.getAccounts();
  const who = address || account.address;
  const [acc] = await Promise.all([readAccount(rest, who)]);
  return { address: who, pubkeySecp256k1: account.pubkey, accountNumber: acc.account_number, sequence: acc.sequence, wallet };
}

async function readAccount(rest, address) {
  const res = await fetch(`${rest}/cosmos/auth/v1beta1/accounts/${address}`);
  const body = await res.json();
  const a = body.account || {};
  const base = a.base_account || a;
  return {
    account_number: base.account_number,
    sequence: base.sequence,
  };
}

/** The ML-DSA-87 keypair for an account, from the recovery code the owner typed. */
export async function ownerKey(recoveryCode, address) {
  return pqcKeyFromRecoveryCode(recoveryCode, address);
}

/**
 * Build and hybrid-sign the window message. Returns TxRaw bytes (with
 * `.signBytesVersion`) and the message as decoded by the kit, so a caller can
 * show the owner exactly what they are about to authorise.
 */
export async function signWindow({ wallet, chainId, rest, address, pubkeySecp256k1, accountNumber, sequence, pqc, bounds = WINDOW, fee, signBytesVersion }) {
  const message = openEvmWindowMsg({ sender: address, ...bounds });
  const signer = new QoreChainSigner({
    wallet, chainId, address,
    pubkeySecp256k1,
    accountNumber, pqc, rest,
    ...(signBytesVersion ? { signBytesVersion } : {}),
  });
  const txBytes = await signer.signHybrid({
    messages: [message],
    fee: fee || { amount: [{ denom: "uqor", amount: "20000" }], gasLimit: 300000n },
    sequence,
  });
  return { txBytes, message: decodeEvmWindowMsg(message), signBytesVersion: txBytes.signBytesVersion };
}

/** Broadcast a signed TxRaw and return the chain's answer. */
export async function broadcast({ rest, txBytes }) {
  const tx_bytes = Buffer.from(txBytes).toString("base64");
  const res = await fetch(`${rest}/cosmos/tx/v1beta1/txs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes, mode: "BROADCAST_MODE_SYNC" }),
  });
  return res.json();
}

/** Which hybrid sign-bytes form this network verifies right now ('v1' | 'v2'). */
export function formFor({ chainId, rest }) {
  return resolveSignBytesVersion({ chainId, rest });
}

// ---------------------------------------------------------------------------
// page wiring — only runs in a browser
// ---------------------------------------------------------------------------
if (typeof document !== "undefined" && document.getElementById("owner-console")) {
  const $ = (id) => document.getElementById(id);
  const addresses = JSON.parse($("qg-addresses").textContent);
  const chainId = addresses.chain_id;
  const rest = addresses.rest;
  let session = null;

  const show = (id, text) => { $(id).textContent = text; };

  $("bounds").textContent =
    `${WINDOW.blocks} blocks · ${WINDOW.maxTxs} transaction${WINDOW.maxTxs === 1n ? "" : "s"} · ` +
    `${WINDOW.maxValue} uqor (${Number(WINDOW.maxValue) / 1e6} QOR) — all three are in the message, not a local setting`;

  $("connect").addEventListener("click", async () => {
    try {
      const wallet = window.keplr || window.leap;
      if (!wallet) throw new Error("no Keplr/Leap found in this browser");
      await wallet.experimentalSuggestChain(chainInfo(addresses));
      await wallet.enable(chainId);
      session = await connect({ wallet, chainId, rest });
      show("account", `${session.address} · account ${session.accountNumber} · sequence ${session.sequence}`);
      show("status", "wallet connected — the page never sees the classical key");
    } catch (err) {
      show("status", `connect failed: ${err.message}`);

    }
  });

  $("sign").addEventListener("click", async () => {
    try {
      if (!session) throw new Error("connect a wallet first");
      const code = $("code").value.trim();
      const pqc = await ownerKey(code, session.address);
      show("status", "ML-DSA-87 key derived in this tab; the recovery code is not stored");
      const { txBytes, message, signBytesVersion } = await signWindow({ ...session, chainId, rest, pqc });
      show("message", JSON.stringify(message, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
      show("status", `signed as ${signBytesVersion} — ${txBytes.length} bytes, ready to broadcast`);
      $("broadcast").disabled = false;
      $("broadcast").onclick = async () => show("hash", JSON.stringify(await broadcast({ rest, txBytes }), null, 2));
    } catch (err) {
      show("status", `signing failed: ${err.message}`);
    }
  });
}

export { hybridSignBytesV2, HYBRID_SIG_TYPE_URL };

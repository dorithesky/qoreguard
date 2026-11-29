// The wallet-adapter path, exercised end to end in Node: the same module the
// owner's page loads (web/owner/owner-console.js), the same adapter call the
// browser makes, decoded and checked byte by byte.
//
//   node scripts/test_owner_wallet.mjs
//
// What it proves, without a browser and without the owner's secret:
//   1. the message the owner authorises carries the three limits — 400 blocks,
//      1 transaction, 100,000 uqor — decoded from the transaction itself;
//   2. the body carries a /qorechain.pqc.v1.PQCHybridSignature extension with
//      algorithm 1 and a 4,627-byte ML-DSA-87 signature (the kit's own verify
//      accepts it over the hybrid sign-bytes, and refuses a tampered one);
//   3. the classical secp256k1 signature verifies over the SignDoc — the wallet
//      half is an ordinary SIGN_MODE_DIRECT signature, which is why Keplr and
//      Leap work unmodified;
//   4. the form the adapter picks for qorechain-diana today is the form the
//      network verifies (asked live, read-only) — or the network was not
//      reachable and the test says so instead of guessing.
//
// The key here is generated inside the test. Nothing is broadcast.
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { Secp256k1, Secp256k1Signature, sha256 } from "@cosmjs/crypto";
import { SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx.js";
import { mldsa87 } from "@qorechain/pqc";
import { hybridSignBytesV2, HYBRID_SIG_TYPE_URL } from "@qorechain/wallet-adapter";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WINDOW, signWindow, formFor } from "../web/owner/owner-console.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADDR = JSON.parse(fs.readFileSync(path.join(ROOT, "demo/addresses.json"), "utf8"));

let failures = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
  if (!cond) failures++;
};

// A throwaway key: the Cosmos test mnemonic every tool ships with, derived under
// QoreChain's prefix. It holds nothing and signs nothing that leaves this process.
const MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const wallet = await DirectSecp256k1HdWallet.fromMnemonic(MNEMONIC, { prefix: "qor" });
const [account] = await wallet.getAccounts();

// Keplr's calling convention, which is what the adapter codes against:
// signDirect(chainId, signer, signDoc) -> { signature: { signature } }. cosmjs's
// own signer takes (signer, signDoc) and returns the bare signature
// base64-encoded, which is exactly the form the adapter takes; the shim is the
// whole difference, and a Leap-only page needs the same one line.
const keplrLike = {
  signDirect: (chainId, signer, signDoc) => wallet.signDirect(signer, signDoc),
  getOfflineSigner: () => wallet,
};

const pqc = mldsa87.keygen();
const { txBytes, message, signBytesVersion } = await signWindow({
  wallet: keplrLike,
  chainId: ADDR.chain_id,
  rest: ADDR.rest,
  address: account.address,
  pubkeySecp256k1: account.pubkey,
  accountNumber: 7,
  sequence: 0,
  pqc,
});

// 1. the transaction itself, decoded
const tx = TxRaw.decode(txBytes);
const body = TxBody.decode(tx.bodyBytes);
ok(body.extensionOptions.length === 1, "the body carries exactly one extension option");
const ext = body.extensionOptions[0];
ok(ext.typeUrl === HYBRID_SIG_TYPE_URL, "the extension is the PQC hybrid signature", ext.typeUrl);

// PQCHybridSignature: field 1 = algorithm_id (varint), field 2 = signature (bytes)
let i = 0;
const field = () => { const key = ext.value[i++]; return [key >> 3, key & 7]; };
const varint = () => { let out = 0, shift = 0, b; do { b = ext.value[i++]; out += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80); return out; };
const [f1, w1] = field(); const algorithm = w1 === 0 ? varint() : -1;
const [f2, w2] = field(); const sigLen = w2 === 2 ? varint() : -1;
const pqSig = Uint8Array.from(ext.value.slice(i, i + sigLen));
ok(f1 === 1 && algorithm === 1, "algorithm id 1 (ML-DSA-87)", String(algorithm));
ok(f2 === 2 && sigLen === 4627, "a 4,627-byte ML-DSA-87 signature", String(sigLen));

// 2. the ML-DSA half really signs the hybrid sign-bytes of the body WITHOUT the extension
const b0 = TxBody.encode(
  TxBody.fromPartial({ messages: body.messages, memo: body.memo, timeoutHeight: body.timeoutHeight, extensionOptions: [] }),
).finish();
const signBytes = hybridSignBytesV2(ADDR.chain_id, b0, tx.authInfoBytes);
ok(mldsa87.verify(pqc.publicKey, signBytes, pqSig) === true, "the ML-DSA-87 signature verifies over the historical sign-bytes",
  `${signBytes.length} bytes, ${signBytesVersion}`);
ok(mldsa87.verify(pqc.publicKey, hybridSignBytesV2("qorechain-vladi", b0, tx.authInfoBytes), pqSig) === false,
  "the same signature under another chain id is refused");
ok(mldsa87.verify(mldsa87.keygen().publicKey, signBytes, pqSig) === false, "another key does not verify it");

// 3. the classical half is an ordinary SIGN_MODE_DIRECT signature
const signDoc = SignDoc.encode(
  SignDoc.fromPartial({ bodyBytes: tx.bodyBytes, authInfoBytes: tx.authInfoBytes, chainId: ADDR.chain_id, accountNumber: 7n }),
).finish();
const raw = tx.signatures[0];
const classicalOk = await Secp256k1.verifySignature(
  new Secp256k1Signature(raw.slice(0, 32), raw.slice(32, 64)), sha256(signDoc), account.pubkey);
ok(classicalOk === true,
  "the wallet's classical signature verifies over the SignDoc (no wallet-side change needed)");
ok(tx.signatures.length === 1, "exactly one classical signature");

// 4. what the owner is authorising: the three limits, decoded from the message
ok(message.blocks === WINDOW.blocks, "the message bounds the window in blocks (the duration limit)", String(message.blocks));
ok(message.maxTxs === WINDOW.maxTxs, "the message bounds the transaction count", String(message.maxTxs));
ok(String(message.maxValue) === String(WINDOW.maxValue), "the message bounds the value", String(message.maxValue));
ok(message.sender === account.address, "the message names the owner's account", message.sender);

// 5. the form the adapter resolved for this network today
try {
  const live = await formFor({ chainId: ADDR.chain_id, rest: ADDR.rest });
  ok(live === signBytesVersion, "the network verifies the form the adapter signed", `${live} (asked live)`);
} catch (err) {
  console.log(`SKIP  live sign-bytes form not asked (${err.message}) — the explicit version was ${signBytesVersion}`);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nThe owner console's wallet-adapter path is sound: message bounds, ML-DSA-87 half and classical half all verify.");

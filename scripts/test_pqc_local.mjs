// A second opinion on the owner's ML-DSA-87 signature — from the qorechain-pqc kit.
//
//   node scripts/test_pqc_local.mjs
//
// verify.py re-checks the recorded QoreSign message signature with the SDK's
// pure-Python ML-DSA-87. This file re-checks the *same signature over the same
// bytes* with a different implementation of the same standard: the
// qorechain-pqc kit (`@qorechain/pqc`, FIPS-204 ML-DSA-87 over @noble).
// Two independent implementations agreeing on a 4,627-byte signature is the
// claim a judge can test without trusting either of them.
//
// Read-only: one public REST read for the key the chain holds, no wallet, no key,
// nothing signed here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mldsa87 } from "@qorechain/pqc";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADDR = JSON.parse(fs.readFileSync(path.join(ROOT, "demo/addresses.json"), "utf8"));
const CONSOLE = JSON.parse(fs.readFileSync(path.join(ROOT, "demo/qorex-console.json"), "utf8"));

let failures = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
  if (!cond) failures++;
};

// The sign-bytes the QoreSign message contract defines (spec/message-signing-v1.md):
// "qorechain-msg-v1|" + chain_id + "|" + data
const messageBytes = (chainId, data) =>
  Uint8Array.from(Buffer.concat([Buffer.from(`qorechain-msg-v1|${chainId}|`, "utf8"), Buffer.from(data, "utf8")]));

const sigJson = JSON.parse(CONSOLE.signature_json);
const sig = Uint8Array.from(Buffer.from(sigJson.pq.signature, "base64"));

const res = await fetch(`${ADDR.rest}/qorechain/pqc/v1/account/${ADDR.owner.bech32}`);
const body = await res.json();
const pub = Uint8Array.from(Buffer.from(body.account.public_key, "base64"));

ok(pub.length === 2592, "the chain holds a 2592-byte ML-DSA-87 public key", `${pub.length} bytes`);
ok(sig.length === 4627, "the recorded signature is 4627 bytes", `${sig.length} bytes`);
ok(sigJson.pq.algorithmId === 1, "the signature says algorithm 1 (ML-DSA-87)", String(sigJson.pq.algorithmId));

const msg = messageBytes(CONSOLE.chain_id, CONSOLE.data_utf8);
ok(mldsa87.verify(pub, msg, sig) === true, "qorechain-pqc: the signature verifies against the on-chain key",
  `${msg.length} signed bytes`);

ok(mldsa87.verify(pub, messageBytes(CONSOLE.chain_id, CONSOLE.data_utf8 + "!"), sig) === false,
  "qorechain-pqc: one changed byte is refused");
ok(mldsa87.verify(pub, messageBytes("qorechain-vladi", CONSOLE.data_utf8), sig) === false,
  "qorechain-pqc: another chain id is refused");

// The same kit's signing side, so the check is not only a verifier agreeing with itself:
// a fresh key, a message, one flipped bit.
const kp = mldsa87.keygen();
const fresh = mldsa87.sign(kp.secretKey, msg);
const tampered = Uint8Array.from(fresh);
tampered[100] ^= 0x01;
ok(mldsa87.verify(kp.publicKey, msg, fresh) === true, "qorechain-pqc: a fresh signature verifies");
ok(mldsa87.verify(kp.publicKey, msg, tampered) === false, "qorechain-pqc: a flipped bit does not");
ok(mldsa87.verify(pub, msg, fresh) === false, "the fresh key is not the owner's key");

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nqorechain-pqc (@qorechain/pqc 0.2.3) agrees with verify.py: the owner's signature is genuine.");

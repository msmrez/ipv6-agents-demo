// Two agents talk directly over IPv6. Each one signs every message it sends with its own key
// and records the message's SHA-256 at timestamped.io. See README.md.
import net from "node:net";
import https from "node:https";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { PrivateKey, ECDSA, BigNumber } from "@bsv/sdk";

const API = "https://timestamped.io/api/v1";
const API_KEY = process.env.TIMESTAMPED_API_KEY; // without it nothing is sent: the request is only printed
const PORT = Number(process.env.PORT || 7046);
const PEER = process.env.PEER; // seller only: the one address allowed to connect; anyone else is dropped
const STREAM = process.env.STREAM || "ipv6-demo"; // each agent's records go to the stream <STREAM>-<role>
const OUT = "out";
const SCRIPT = ["A quote for 100 units, please", "100 units for 120 EUR", "Accepted", "Confirmed"]; // buyer, seller, buyer, seller

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
// What an agent signs for a record (proof format, section 10.16): not the file hash itself, so the signature
// stands on its own and cannot be had from a key that signs file hashes.
const signedDigest = (fileHash) => createHash("sha512").update("timestamped.io/v1/direct-record-signature\n").update(Buffer.from(fileHash, "hex")).digest().subarray(0, 32);

function ownKey(role) {
  const file = `${OUT}/${role}.key`; // the agent's own key: made on the first run, never sent anywhere
  if (!fs.existsSync(file)) fs.writeFileSync(file, PrivateKey.fromRandom().toHex(), { mode: 0o600 });
  return PrivateKey.fromHex(fs.readFileSync(file, "utf8").trim());
}

// The service, reached over IPv6 only.
function api(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(API + path, {
      method, family: 6,
      headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json", ...headers },
    }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => (res.statusCode < 300 ? resolve(JSON.parse(text)) : reject(new Error(`${res.statusCode} ${text}`))));
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function talk(role, socket) {
  const key = ownKey(role);
  const identity = key.toPublicKey().toString();
  const sent = [];
  let prev = null; // the hash of the message before, so the talk is one chain
  let last = 0; // the number of the latest message in the talk
  let buffer = "";
  socket.setEncoding("utf8");
  socket.setTimeout(30_000, () => socket.destroy(new Error("the other side went silent")));
  const local = socket.localAddress; // read now: they are gone once the socket closes
  const remote = socket.remoteAddress;

  const send = (n) => {
    // The message names both addresses, the sender's key and the time, so the signature below covers them.
    // The time also makes every talk a new one: a later run records new messages.
    const line = JSON.stringify({ n, at: new Date().toISOString(), from: local, to: remote, identity_key: identity, prev, text: SCRIPT[n - 1] });
    fs.writeFileSync(`${OUT}/${role}-${sent.length + 1}.json`, line);
    sent.push(sha256(line));
    prev = sha256(line);
    last = n;
    socket.write(line + "\n");
    console.log(`${role} sent ${n}: ${SCRIPT[n - 1]}`);
  };

  if (role === "buyer") send(1);
  for await (const chunk of socket) {
    buffer += chunk;
    if (buffer.length > 4096) throw new Error("the other side sent too much");
    for (let end; (end = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(end + 1)) {
      const line = buffer.slice(0, end);
      const message = JSON.parse(line);
      // Only the next message of the talk is accepted: the other side cannot make this agent sign anything else.
      if (last === SCRIPT.length || message.n !== last + 1 || message.prev !== prev) throw new Error("the other side's message does not follow the last one");
      prev = sha256(line);
      last = message.n;
      if (last < SCRIPT.length) send(last + 1);
    }
    if (last === SCRIPT.length) socket.end();
  }
  if (last !== SCRIPT.length) throw new Error("the talk ended early, so nothing was recorded");

  const items = [];
  for (const fileHash of sent) {
    // Signed with the agent's key itself, low S, DER.
    const signature = ECDSA.sign(new BigNumber(Array.from(signedDigest(fileHash))), key, true).toDER("hex");
    items.push({
      file_hash: fileHash,
      signer: { identity_key: identity, signature, scheme: "direct" },
      metadata: { agent_id: role, ipv6_address: local, action_type: "message_sent" },
      stream_id: `${STREAM}-${role}`,
    });
  }
  // observe_source: the service also states, under its own signature, the address this request came from.
  const body = JSON.stringify({ items, method: "merkle", observe_source: true });
  if (!API_KEY) {
    console.log(`${role}: no TIMESTAMPED_API_KEY, so nothing was recorded. The request would be:\n${body}`);
    return;
  }
  // The key follows the request, so sending the same request again (a retry) never records twice.
  const batch = await api("POST", "/timestamp/batch", body, { "Idempotency-Key": sha256(body) });
  fs.writeFileSync(`${OUT}/${role}.batch`, batch.batch_id);
  console.log(`${role}: recorded ${batch.size} messages in batch ${batch.batch_id} (${batch.state})`);
}

async function receipts() {
  if (!API_KEY) throw new Error("set TIMESTAMPED_API_KEY to fetch receipts");
  for (const file of fs.readdirSync(OUT).filter((name) => name.endsWith(".batch"))) {
    const role = file.replace(".batch", "");
    const batch = await api("GET", `/timestamp/batch/${fs.readFileSync(`${OUT}/${file}`, "utf8").trim()}`);
    batch.records.forEach((record, i) => fs.writeFileSync(`${OUT}/${role}-${i + 1}.receipt.json`, JSON.stringify(record.receipt, null, 2)));
    const seen = batch.records[0]?.receipt?.observed?.source_address;
    if (seen) console.log(`${role}: the service saw the recording request come from ${seen}`);
    console.log(`${role}: ${batch.records.length} receipts saved, batch is ${batch.state}` + (batch.state === "confirmed" ? "" : " (not in a block yet: run this again later)"));
  }
}

const fail = (error) => { console.error(`stopped: ${error.message}`); process.exit(1); };
const [role, address] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
if (role === "seller") {
  const server = net.createServer((socket) => {
    // Checked before anything is signed: a stranger who connects first must not get the seller to sign and record.
    if (PEER && socket.remoteAddress !== PEER) return socket.destroy();
    server.close();
    talk("seller", socket).catch(fail);
  });
  server.listen({ port: PORT, host: "::", ipv6Only: true }, () => console.log(`seller listens on [::]:${PORT}, IPv6 only`));
} else if (role === "buyer" && address) {
  const socket = net.connect({ port: PORT, host: address, family: 6 });
  socket.once("connect", () => talk("buyer", socket).catch(fail));
  socket.once("error", (error) => { console.error(`cannot reach the seller over IPv6: ${error.message}`); process.exit(1); });
} else if (role === "receipts") {
  await receipts().catch(fail);
} else {
  console.log("usage: node demo.mjs seller | buyer <seller's IPv6 address> | receipts");
}

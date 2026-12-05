# Two agents over IPv6, with a record anyone can check

Two agents talk directly over IPv6: no NAT, no broker in between. Each one signs every message it sends
with its own key and records the message's fingerprint (SHA-256) at [timestamped.io](https://timestamped.io).
Afterwards anyone can check, without trusting either agent or the service:

- what was said, in which order, and that nothing was changed since,
- which key signed each message, and which IPv6 addresses that message names,
- that the record existed by the time of a block on the BSV blockchain.

The messages themselves stay with the agents. The service gets each fingerprint, its signature and three
labels (the agent's name, its address and the kind of step), which it stores encrypted.

![The story of a real run: the talk, the signed records, and the check](story.gif)

The story in one minute, in plain words, built from a real run with both agents on one server. The same in full size: [story.mp4](story.mp4).

The same run as it looks in the terminal:

![The same run in the terminal, from the talk to the checked receipts](demo.gif)

In full size: [demo.mp4](demo.mp4).

## Run it

Needs Node 20 or newer.

```
npm install
node demo.mjs seller                 # on one machine
node demo.mjs buyer <seller's IPv6>  # on another, or `::1` on the same one
```

The buyer asks for a quote, the seller answers, the buyer accepts, the seller confirms. Each message holds
both addresses, the sender's public key and the hash of the message before it. The messages are saved in
`out/`, next to each agent's key (made on the first run, never sent anywhere).

Without an API key nothing is recorded: each agent prints the request it would send. To record for real,
create an API key in your timestamped.io account and set it on both sides:

```
export TIMESTAMPED_API_KEY=ts_...
```

A record is permanent, and it counts toward your plan's monthly records. Running the same talk again, with the same keys and addresses, does
not record it twice.

## Check it

The anchor needs a block, which takes from a few minutes to an hour. Then fetch the receipts and check them
with the open checking tool (Python 3.8+, nothing to install):

```
node demo.mjs receipts
curl -O https://timestamped.io/verifier/timestamped_verify.py

python3 timestamped_verify.py receipt --receipt out/buyer-1.receipt.json --receipt out/buyer-2.receipt.json
python3 timestamped_verify.py receipt --receipt out/seller-1.receipt.json --file out/seller-1.json
```

The first command checks the buyer's two records as one chain. The second checks that the seller's first
message is the file that was recorded. The tool reads the block proof from a public explorer and does every
check itself; it never asks timestamped.io. Until the block is there, it answers `UNCONFIRMED`.

The tool notes that the service's own signature on a receipt was not checked. To check that too, save the
public key from https://timestamped.io/api/v1/receipt-key and pass it with `--issuer-key`.

To hand a receipt to someone without showing a field:

```
python3 timestamped_verify.py redact --receipt out/buyer-1.receipt.json --hide agent_id --out shared.json
```

That hides the field in the receipt only. The message file still says whatever it says.

## What this shows, and what it does not

It shows that the holder of a key signed a message that names two IPv6 addresses, and that this was recorded
by a certain time. It does not show that the message really travelled between those addresses, or who owns
the key: an address written into a message is a statement by the sender. Tying a key to an owner takes a
certificate, or your own knowledge of the key.

Each agent records what it sent. For a stronger trail, an agent can also record what it received. Records
cut from the end of a stream show up only against a checkpoint of that stream (section 10.9).

This is a demo: the seller takes one connection and stops. Do not leave it running on an open port.

The formats are open: [proof-format.md](https://timestamped.io/verifier/proof-format.md), sections 10.11 to 10.13.

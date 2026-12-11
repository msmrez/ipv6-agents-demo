# Two agents over IPv6, with a record anyone can check

Two agents talk directly over IPv6: no NAT, no broker in between. Each one signs every message it sends
with its own key and records the message's fingerprint (SHA-256) at [timestamped.io](https://timestamped.io).
Afterwards anyone can check, without trusting either agent or the service:

- what was said, in which order, and that nothing was changed since,
- which key signed each message's fingerprint, and, with the message file, which IPv6 addresses that
  message names,
- that the record existed by the time of a block on the BSV blockchain.

One more thing is the service's own statement, so it is as good as your trust in the service: the address
each agent's recording request came from. The service signs it into the receipt.

The messages themselves stay with the agents. The service gets each fingerprint, its signature and three
labels (the agent's name, its address and the kind of step), which it stores encrypted. It also stores, not
encrypted, the address each recording request came from.

![The story of a real run: the talk, the signed records, and the check](story.gif)

The story in one minute, in plain words, built from a real run with both agents on one server. The same in full size: [story.mp4](story.mp4).

Both recordings show an earlier run. Since then the demo also asks the service for the observed address,
signs in a different form, and the checking tool words some lines differently.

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
the time, both addresses, the sender's public key and the hash of the message before it. The messages are saved in
`out/`, next to each agent's key (made on the first run, never sent anywhere).

If you ran an earlier version of this script, delete `out/*.key` first: a key that signs in this form
should sign nothing else, and the earlier version signed in another form.

Without an API key nothing is recorded: each agent prints the request it would send. To record for real,
create an API key in your timestamped.io account and set it on both sides:

```
export TIMESTAMPED_API_KEY=ts_...
```

A record is permanent, and it counts toward your plan's monthly records. Every run is a new talk with new
times in its messages, so every run records four new messages.

Each agent asks the service to state the address its recording request came from (`observe_source`). The
demo reaches the service over IPv6 only, so this is the IPv6 address the agent's request came from, as the service saw it. The request must
arrive from a public address, or the service refuses it.

## Check it

The anchor needs a block, which takes from a few minutes to an hour. Then fetch the receipts and check them
with the open checking tool (Python 3.8+, nothing to install):

```
node demo.mjs receipts
curl -O https://timestamped.io/verifier/timestamped_verify.py

python3 timestamped_verify.py receipt --receipt out/buyer-1.receipt.json --receipt out/buyer-2.receipt.json
python3 timestamped_verify.py receipt --receipt out/seller-1.receipt.json --file out/seller-1.json
```

The first command checks the buyer's two records as one chain: they follow each other with nothing between
them. The second checks that the seller's first message is the file that was recorded. The tool reads the
block proof from a public explorer and does every check itself; it never asks timestamped.io. Until the
block is there, it answers `UNCONFIRMED`.

Each agent signs the fingerprint of its message with its own key (the direct form, section 10.16). The tool
checks that signature from the receipt alone, in both commands. The second command also shows that the
message file is the one whose fingerprint was signed and recorded.

The tool also notes that the service's own signature on a receipt was not checked. To check it, and with it
the address the service saw, save the service's public key and pass it:

```
curl -s https://timestamped.io/api/v1/receipt-key | python3 -c "import json,sys; print(json.load(sys.stdin)['public_key_pem'], end='')" > timestamped-key.pem
python3 timestamped_verify.py receipt --receipt out/seller-1.receipt.json --file out/seller-1.json --issuer-key timestamped-key.pem
```

The message file names the address the agent used (`from`). The tool prints the address the service saw. When
we ran it, the two were the same. They can differ: a host with several IPv6 addresses may reach the
service from another one, and a proxy, gateway or VPN shows as itself.

To hand a receipt to someone without showing a field:

```
python3 timestamped_verify.py redact --receipt out/buyer-1.receipt.json --hide agent_id --out shared.json
```

That hides the field in the receipt only. The message file still says whatever it says.

## What this shows, and what it does not

It shows that the holder of a key signed a message that names two IPv6 addresses, and that this was recorded
by a certain time. An address written into a message is a statement by the sender.

The observed address shows where the recording request to the service came from, on the service's word. It
does not show that the message travelled between the two agents. A proxy, gateway or VPN shows as itself,
and two agents on one server show the same address.

The demo does not show who owns a key. A domain that lists the key ties it to a web address (section 10.14);
who stands behind it takes your own knowledge of the key. This demo does not set up a domain list.

Each agent records what it sent. For a stronger trail, an agent can also record what it received. Records
cut from the end of a stream show up only against a checkpoint of that stream (section 10.9).

This is a demo: the seller takes one connection and stops. Do not leave it running on an open port. If its
port is open to more than the buyer, start the seller with `PEER=<the buyer's IPv6 address>`: a connection from
any other address is dropped before anything is signed.

`PORT` changes the port (7046 if not set). `STREAM` changes the name the two logs start with (`ipv6-demo` if
not set), so a new pair of machines can keep its own logs.

This script runs once an hour on two machines of ours. The latest run, its files and a check in the browser
are at [timestamped.io/ipv6-demo](https://timestamped.io/ipv6-demo).

The formats are open: [proof-format.md](https://timestamped.io/verifier/proof-format.md), sections 10.11 to 10.16.

# Cloudflare Cost And Abuse Protections

The Worker checks plugin authentication headers before reading a body, then
verifies the HMAC and stores the nonce to prevent replay. It caps actual request
bytes at **4 MiB** for `/api/plugin/*` and **16 KiB** for `/api/vote`.
These caps leave public checkout and payment callbacks unchanged.

Verify every backend's egress address before activating an edge IP allowlist.
Collect HTTP and scheduled-job CPU measurements before changing CPU limits.
Keep billing information, usage metrics and the egress inventory private.

## 1. Find each backend's outbound addresses

Run these in an SSH shell or operating-system terminal **inside the same host or
container that runs each Minecraft backend**:

```sh
curl -4 --fail --silent --show-error --max-time 10 https://realfiction.live/cdn-cgi/trace | sed -n 's/^ip=//p'
curl -6 --fail --silent --show-error --max-time 10 https://realfiction.live/cdn-cgi/trace | sed -n 's/^ip=//p'
```

Record the backend name and every successful IPv4/IPv6 result. Cloudflare's
[`/cdn-cgi/trace` endpoint](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/)
reports information about the connection. The `ip=` value is the source address
seen on that request. A failed IPv6 command may mean IPv6 is unavailable; confirm
with the host instead of inventing an address or enabling the rule with missing
information.

Do not run these in Minecraft's game console or on your laptop. Do not substitute
the server's DNS lookup result, player connection address, or Cloudflare proxy
address: NAT, containers, proxies, and IPv6 can make the actual egress different.
Repeat this for every backend, even if several return the same address.

If the hosting panel offers only a Minecraft console, ask the provider:

> What fixed public IPv4 and IPv6 source addresses does this server/container use
> for outbound HTTPS requests to realfiction.live? Can those addresses change
> after a restart, migration, failover, or NAT-pool rotation?

Collect the complete egress pool if the provider uses more than one address. If
addresses can change without notice, arrange stable egress before activating a
strict IP allowlist. Keep this inventory updated before moving a backend.

## 2. Restrict only the plugin paths at the edge

In the `realfiction.live` zone, create a WAF custom rule with action **Block**.
Use this expression as a template, replacing the documentation addresses with
**all verified backend IPv4 and IPv6 addresses** before enabling it:

```text
(
  http.request.uri.path eq "/api/plugin"
  or starts_with(http.request.uri.path, "/api/plugin/")
)
and not ip.src in {198.51.100.10 2001:db8::10}
```

Replace both example addresses with verified production addresses. Do not
activate the template unchanged. Use the actual source-IP field `ip.src`, not a
client-supplied header. Keep HMAC enabled for allowlisted callers; sharing an IP
does not make another process an authorized plugin.

This rule deliberately excludes `/api/store/*`, `/api/account/*`,
`/api/webhooks/stripe`, `/api/webhooks/paypal`, and `/api/vote`. RealVoteBridge
currently sends `/api/vote` from the Velocity proxy, so any future restriction on
that endpoint needs the proxy's egress addresses rather than vote-site addresses.

Use **Block**, not Managed Challenge, for machine APIs. The plugin and payment
providers cannot complete a browser challenge. Do not enable blanket Bot Fight
Mode, broad `/api/*` blocks, or checkout challenges as part of this change.
Cloudflare documents [custom rules](https://developers.cloudflare.com/waf/custom-rules/)
and confirms that requests blocked by WAF do not enter the
[Worker request counts](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/).

Review existing rule order and URL normalization, and check every hostname that
serves this Worker. An alternate hostname must not bypass the intended policy.

## 3. Close alternate Worker entry points

First verify in Workers & Pages that the production custom domain/route serves
the current website, plugin API, and payment callback URLs. The repository's
`keep_vars = true` preserves variables; it is not proof of domain routing.

Confirm all production domains, payment callbacks and plugin routes. Preserve
the following settings in `wrangler.toml` once custom routes are verified.

```toml
workers_dev = false
preview_urls = false
```

Do not remove a hostname still used by a backend, staging system, or payment
provider without updating and testing that caller first. If previews are needed,
protect them with access controls instead of leaving an unrestricted copy of the
plugin API. See Cloudflare's
[`workers.dev` configuration](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

## 4. Verify the budget alert

Check the billing dashboard for an account-wide usage alert and a monitored
recipient. Use a threshold appropriate to the operating budget. Alerts can
arrive after usage is incurred and do not pause requests or cap spending.
See [budget alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/)
and the [billing changelog](https://developers.cloudflare.com/changelog/product/billing/).

## 5. Choose a CPU limit from measurements

The same Worker serves Next.js pages, checkout, webhooks, plugin batches, and a
five-minute scheduled invocation containing email delivery, payment recovery,
refund recovery, retention, and announcement jobs. A low global CPU ceiling can
interrupt those legitimate operations. The monthly average CPU per request and
the time a request waits on a database are not suitable ceilings.

Keep the current limit unchanged. Before tuning it, confirm its effective value
and collect CPU percentiles and maxima for
successful requests, cold starts, maximum supported plugin batches, and a busy
scheduled invocation. Include purchase/webhook tests and recovery jobs, then
select a limit above the measured legitimate maximum with headroom and observe
it in staging before production. Persist the verified value with
`[limits] cpu_ms` in `wrangler.toml`. Avoid increasing an existing lower limit by
assuming the default. A local Wrangler dry-run validates the bundle, not the
production CPU consumption of these flows.

Until those measurements exist, leave the current live CPU limit unchanged and
use the edge/body safeguards. A CPU limit applies per invocation and is not a
monthly spending cap. See [Workers CPU limits](https://developers.cloudflare.com/workers/platform/limits/).

## 6. Rate limiting and verification

A verified source-IP block can reduce unauthenticated plugin traffic. If an additional edge
rate limit is needed, size it from the combined peak requests of all backends
sharing an egress IP, including startup leaderboard bursts, uploads, and retries.
An IP counter includes every server sharing that address. Do not trust a freely supplied
`serverId` header as an authenticated rate-limit identity. Confirm the account's
available rate-limit windows before choosing a threshold and keep normal bursts
below it.

Do not introduce new blanket payment-provider IP allowlists or aggressive
webhook rate limits. Provider ranges, callback routes, and retry behavior need
separate verification. Existing in-application payment signatures and checkout
controls remain required.

Verify each release before declaring the protection active.

- Confirm all backend egress addresses and every Worker entry hostname.
- From a non-allowlisted address, make a single unsigned plugin request and
  confirm Cloudflare blocks it before the Worker.
- From every backend, confirm normal signed heartbeats, reward polls and
  acknowledgments, playtime uploads, and economy batches succeed.
- Check that an empty reward queue still backs off and that pending writes and
  acknowledgment retries drain normally.
- In the payment test environment, verify checkout, provider callback/webhook
  processing, and delivery/recovery without a browser challenge.
- Confirm the budget alerts exist and note that CPU tuning remains pending if
  no representative runtime measurements were collected.

If a legitimate backend receives a WAF block after activation, disable the new
plugin rule, verify the missing egress address, then re-enable the corrected
rule. Do not disable HMAC or payment signature verification to restore access.

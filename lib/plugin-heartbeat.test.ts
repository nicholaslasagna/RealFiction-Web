import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { register } from "node:module"
import { beforeEach, mock, test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })

const { createPgSupabaseClient, rows, sql } = await import("../tests/support/pg-supabase.mjs")
const DB = process.env.RF_HEARTBEAT_DB ?? "rf_heartbeat"
const REPO = new URL("..", import.meta.url).pathname
const PSQL = process.env.RF_PSQL ?? "/opt/homebrew/opt/postgresql@16/bin/psql"
const SOCKET = process.env.RF_PGSOCKET ?? "/tmp/rfpg"
execFileSync("bash", [`${REPO}tests/support/build-db.sh`, DB], {
  encoding: "utf8", env: { ...process.env, LC_ALL: "C" }
})

let authorized = true
let rpcOverride: { data: unknown; error: unknown } | undefined
const rpcCalls: Array<{ fn: string; args: unknown }> = []
mock.module("@/lib/plugin-auth", {
  namedExports: {
    requirePluginAuth: async (request: Request) => authorized
      ? { ok: true, mode: "hmac", serverId: "lobby-1", rawBody: await request.text() }
      : { ok: false, response: Response.json({ error: "Unauthorized." }, { status: 401 }) },
    parsePluginJson: (body: string) => {
      try { return JSON.parse(body) } catch { return null }
    }
  }
})
mock.module("@/lib/supabase/service-role-rest", {
  namedExports: {
    callServiceRoleRpc: async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args })
      return rpcOverride ?? createPgSupabaseClient(DB).rpc(fn, args)
    }
  }
})
const { POST } = await import("../app/api/plugin/server/heartbeat/route.ts")
const BODY = { serverId: "lobby-1", instanceId: "instance-one", serverGroup: "lobby", displayName: "Lobby 1" }
const post = (changes: Record<string, unknown> = {}) => POST(new Request("https://realfiction.live/api/plugin/server/heartbeat", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...BODY, ...changes })
}))
const owner = () => sql(DB, "select instance_id from public.plugin_servers where server_id='lobby-1'")

beforeEach(() => {
  sql(DB, "delete from public.plugin_servers")
  authorized = true
  rpcOverride = undefined
  rpcCalls.length = 0
})

test("unauthorized, mismatched identity and invalid payload never reach the registry", async () => {
  authorized = false
  assert.equal((await post()).status, 401)
  authorized = true
  assert.equal((await post({ serverId: "smp-1" })).status, 401)
  assert.equal((await post({ instanceId: "short" })).status, 400)
  assert.deepEqual(rpcCalls, [])
})

test("the migrated database grants ownership and advertises the two-minute heartbeat", async () => {
  const response = await post()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.conflict, false)
  assert.equal(body.heartbeatIntervalSeconds, 120)
  assert.equal(owner(), BODY.instanceId)
  assert.equal(rpcCalls[0].fn, "heartbeat_plugin_server")
})

test("legacy or unsupported database intervals retain the 30-second heartbeat", async () => {
  for (const interval of [undefined, null, 0, 30, 60, 360, "120"]) {
    rpcOverride = { data: [{ conflict: false, heartbeat_interval_seconds: interval }], error: null }
    const response = await post()
    assert.equal(response.status, 200)
    assert.equal((await response.json()).heartbeatIntervalSeconds, 30)
  }
})

test("conflicts cannot authorize a slower heartbeat or replace the owner", async () => {
  await post()
  const response = await post({ instanceId: "instance-two" })
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.conflict, true)
  assert.equal(body.activeInstance, BODY.instanceId)
  assert.equal(body.heartbeatIntervalSeconds, 30)
  assert.equal(owner(), BODY.instanceId)

  rpcOverride = { data: [{ conflict: true, heartbeat_interval_seconds: 120 }], error: null }
  assert.equal((await (await post()).json()).heartbeatIntervalSeconds, 30)
})

test("missing or malformed RPC rows fail closed instead of confirming ownership", async () => {
  for (const data of [null, [], [{}], [{ conflict: "false", heartbeat_interval_seconds: 120 }]]) {
    rpcOverride = { data, error: null }
    const response = await post()
    assert.equal(response.status, 503)
    assert.equal((await response.json()).heartbeatIntervalSeconds, undefined)
  }
})

test("database failures remain retriable and never advertise a slower cadence", async () => {
  for (const [code, status] of [["42883", 503], ["42P01", 503], ["XX000", 500]] as const) {
    rpcOverride = { data: null, error: { code, message: "test failure" } }
    const response = await post()
    assert.equal(response.status, status)
    assert.equal((await response.json()).heartbeatIntervalSeconds, undefined)
  }
})

test("a live owner stays protected beyond the former 60-second timeout and can renew", async () => {
  await post()
  sql(DB, "update public.plugin_servers set last_seen_at=now()-interval '3 minutes'")
  assert.equal((await (await post({ instanceId: "instance-two" })).json()).conflict, true)
  assert.equal((await (await post()).json()).ok, true)
  assert.equal(sql(DB, "select last_seen_at > now()-interval '5 seconds' from public.plugin_servers"), "t")
  assert.equal(owner(), BODY.instanceId)
})

test("operator diagnostics separate the legacy sample, expected cadence and ownership window", async () => {
  const diagnostic = readFileSync(new URL("../supabase/diagnostics/realfiction_server_health.sql", import.meta.url), "utf8")
    .split("-- Only if")[0].trim().replace(/;$/, "")
  await post()
  for (const [age, lastMinute, expected, leased] of [[10, 1, 1, 1], [110, 0, 1, 1], [200, 0, 0, 1], [361, 0, 0, 0]]) {
    sql(DB, `update public.plugin_servers set last_seen_at=now()-interval '${age} seconds'`)
    const [health] = rows(DB, diagnostic)
    assert.deepEqual([health.ids_seen_last_60s, health.ids_seen_last_150s, health.ids_seen_last_360s],
      [lastMinute, expected, leased])
  }
})

test("a crashed owner expires after six minutes", async () => {
  await post()
  sql(DB, "update public.plugin_servers set last_seen_at=now()-interval '361 seconds'")
  const body = await (await post({ instanceId: "instance-two" })).json()
  assert.equal(body.ok, true)
  assert.equal(body.heartbeatIntervalSeconds, 120)
  assert.equal(owner(), "instance-two")
})

test("only the current owner can release; a clean restart can claim immediately", async () => {
  await post()
  await post({ instanceId: "instance-two", release: true })
  assert.equal(owner(), BODY.instanceId)
  const released = await (await post({ release: true })).json()
  assert.equal(released.ok, true)
  assert.equal(released.heartbeatIntervalSeconds, 30)
  assert.equal(owner(), "")
  assert.equal((await (await post({ instanceId: "instance-two" })).json()).ok, true)
  assert.equal(owner(), "instance-two")
})

test("only service_role can call the replaced heartbeat RPC", () => {
  const signature = "public.heartbeat_plugin_server(text,text,text,text,boolean)"
  for (const role of ["anon", "authenticated"]) {
    assert.equal(sql(DB, `select has_function_privilege('${role}','${signature}','EXECUTE')`), "f")
  }
  assert.equal(sql(DB, `select has_function_privilege('service_role','${signature}','EXECUTE')`), "t")
  assert.equal(sql(DB, "select conflict from public.heartbeat_plugin_server('lobby-1','instance-one')", { role: "service_role" }), "f")
})

const psqlArgs = ["-h", SOCKET, "-U", "postgres", "-d", DB, "-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1"]
function runPsql(statement: string, applicationName: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(PSQL, [...psqlArgs, "-c", statement], {
      env: { ...process.env, LC_ALL: "C", PGAPPNAME: applicationName }
    })
    let out = ""
    let err = ""
    child.stdout.on("data", chunk => { out += chunk })
    child.stderr.on("data", chunk => { err += chunk })
    child.on("error", reject)
    child.on("close", code => code === 0 ? resolve(out.trim()) : reject(new Error(err)))
  })
}

test("concurrent first heartbeats cannot both claim the same previously unused ID", async () => {
  // Hold inserts until both callers arrive; the former SELECT-then-upsert let both succeed here.
  const lock = spawn(PSQL, psqlArgs, { env: { ...process.env, LC_ALL: "C" } })
  try {
    const ready = new Promise<void>((resolve, reject) => {
      lock.on("error", reject)
      lock.stdout.on("data", chunk => { if (String(chunk).includes("locked")) resolve() })
      lock.on("close", code => reject(new Error(`Lock session closed early: ${code}`)))
    })
    lock.stdin.write("begin; lock table public.plugin_servers in share mode; select 'locked';\n")
    await ready
    const first = runPsql("select conflict from public.heartbeat_plugin_server('lobby-1','instance-one')", "rf_heartbeat_first")
    const second = runPsql("select conflict from public.heartbeat_plugin_server('lobby-1','instance-two')", "rf_heartbeat_second")
    const waiting = () => Number(sql(DB, "select count(*) from pg_stat_activity where application_name in ('rf_heartbeat_first','rf_heartbeat_second') and wait_event_type='Lock'"))
    for (let attempt = 0; attempt < 100 && waiting() !== 2; attempt++) await delay(10)
    assert.equal(waiting(), 2, "both claims must reach the same insert barrier")
    lock.stdin.end("commit;\n")
    assert.deepEqual((await Promise.all([first, second])).sort(), ["f", "t"])
    assert.equal(rows(DB, "select * from public.plugin_servers").length, 1)
  } finally {
    lock.kill()
  }
})

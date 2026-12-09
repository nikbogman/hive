import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { LEASE_MS, MAX_ATTEMPTS } from "../src/limits";

const call = (path: string, token: string, body?: unknown) =>
  exports.default.fetch(`https://jobs${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

it("runs a Job through queued, running, lease expiry, retry and done", async () => {
  expect((await call("/jobs", "wrong", { stack: "unreel", type: "scrape" })).status).toBe(401);
  const res = await call("/jobs", "app", { stack: "unreel", type: "scrape", payload: { reelId: "r1" } });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };

  expect(await (await call("/pending", "gw")).json()).toEqual({ pending: { unreel: 1 } });
  expect((await call("/claim", "app", {})).status).toBe(401); // app tokens can't claim

  const job = (await (await call("/claim", "stk", {})).json()) as any;
  expect(job).toMatchObject({ id, status: "running", attempts: 1, payload: { reelId: "r1" }, lease_ms: LEASE_MS });
  expect((await call("/claim", "stk", {})).status).toBe(204);
  expect((await call(`/jobs/${id}/heartbeat`, "stk", {})).status).toBe(204);

  // compute vanishes: the lease runs out and the alarm puts it back.
  const stub = env.JOBS.get(env.JOBS.idFromName("jobs"));
  await runInDurableObject(stub, (_, state) => {
    state.storage.sql.exec(`UPDATE jobs SET lease_until = 0`);
  });
  await runDurableObjectAlarm(stub);
  expect(await (await call(`/jobs/${id}`, "app")).json()).toMatchObject({ status: "queued", error: "lease expired" });
  expect(await (await call("/pending", "gw")).json()).toEqual({ pending: { unreel: 1 } });

  await call("/claim", "stk", {});
  expect((await call(`/jobs/${id}/done`, "stk", { result: { title: "t" } })).status).toBe(204);
  expect((await call(`/jobs/${id}/done`, "stk", { result: {} })).status).toBe(409);
  expect(await (await call(`/jobs/${id}`, "app")).json()).toMatchObject({ status: "done", attempts: 2, result: { title: "t" } });
  expect(await (await call("/pending", "gw")).json()).toEqual({ pending: {} });
});

it("parks a Job as dead after MAX_ATTEMPTS failures", async () => {
  const { id } = (await (await call("/jobs", "app", { stack: "unreel", type: "scrape" })).json()) as { id: string };
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    expect((await call("/claim", "stk", {})).status).toBe(200);
    await call(`/jobs/${id}/fail`, "stk", { error: "boom" });
  }
  expect(await (await call(`/jobs/${id}`, "app")).json()).toMatchObject({ status: "dead", attempts: MAX_ATTEMPTS, error: "boom" });
  expect((await call("/claim", "stk", {})).status).toBe(204);
});

it("pushes pending counts to gateway's WebSocket", async () => {
  const res = await exports.default.fetch("https://jobs/gateway", { headers: { Authorization: "Bearer gw", Upgrade: "websocket" } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const msgs: unknown[] = [];
  ws.addEventListener("message", (e: MessageEvent) => {
    msgs.push(JSON.parse(e.data as string));
  });
  ws.accept();
  await call("/jobs", "app", { stack: "unreel", type: "scrape" });
  await new Promise((r) => setTimeout(r, 50));
  expect(msgs.at(-1)).toEqual({ pending: { unreel: 1 } });
  ws.close();
});

it("serves enqueue and get over a service binding", async () => {
  const { id } = await exports.default.enqueue("unreel", "scrape", { reelId: "r2" });
  expect(await exports.default.get(id)).toMatchObject({ status: "queued", payload: { reelId: "r2" } });
  expect((await call("/jobs", "app", { stack: "Bad Name", type: "x" })).status).toBe(400);
});

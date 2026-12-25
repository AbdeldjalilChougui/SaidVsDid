import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { assertHomepage, browserConfig, normalizeUrl } from "../src/evidence.js";
import { ScanLimiter, proxyHops } from "../src/limits.js";
import { assertPublicHost, fetchPublic, isPrivateAddress } from "../src/net.js";

test("knows private addresses, including the less obvious ones", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["1.1.1.1", "172.15.0.1", "172.32.0.1", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"])
    assert.equal(isPrivateAddress(ip), false, ip);
});

test("refuses private addresses however they are written", () => {
  for (const url of ["http://172.16.0.1", "http://0.0.0.0", "http://[::1]:3000", "http://[fd00::1]", "http://2130706433", "http://0x7f.1", "http://app.localhost"])
    assert.throws(() => normalizeUrl(url), /private/, url);
  // Public names that only look like private addresses stay allowed.
  assert.equal(normalizeUrl("10.example.com"), "https://10.example.com/");
});

test("refuses a public name that resolves to a private address", async () => {
  await assert.rejects(assertPublicHost("intranet.example", async () => ["10.0.0.5"]), /private/);
  await assert.rejects(assertPublicHost("mixed.example", async () => ["1.1.1.1", "127.0.0.1"]), /private/);
  await assertPublicHost("ok.example", async () => ["1.1.1.1"]);
});

test("does not follow a redirect to a private address", async () => {
  let secretRead = false;
  const secret = createServer((_q, r) => { secretRead = true; r.end("internal"); }).listen(0, "127.0.0.1");
  const front = createServer((_q, r) => { r.writeHead(302, { location: `http://127.0.0.1:${(secret.address() as AddressInfo).port}/` }); r.end(); }).listen(0, "127.0.0.1");
  await Promise.all([secret, front].map((s) => s.listening || new Promise((ok) => s.once("listening", ok))));
  try {
    // "localhost" plays the public site: the injected resolver says its address is public.
    const url = `http://localhost:${(front.address() as AddressInfo).port}/`;
    await assert.rejects(fetchPublic(url, {}, async () => ["1.1.1.1"]), /private/);
    assert.equal(secretRead, false);
  } finally { secret.close(); front.close(); }
});

test("an error page or a file is not graded as a homepage", () => {
  const res = (status: number, type = "text/html; charset=utf-8") => new Response("x", { status, headers: { "content-type": type } });
  assert.doesNotThrow(() => assertHomepage(res(200)));
  assert.throws(() => assertHomepage(res(403)), /HTTP 403/);
  assert.throws(() => assertHomepage(res(503)), /HTTP 503/);
  assert.throws(() => assertHomepage(res(200, "application/pdf")), /application\/pdf, not a web page/);
});

test("limits scans per visitor per hour and per day", () => {
  const l = new ScanLimiter(2, 3), t = Date.parse("2026-01-01T10:00:00Z"), hour = 3_600_000;
  assert.equal(l.take("a", t), "");
  assert.equal(l.take("a", t), "");
  assert.match(l.take("a", t), /2 scans for this hour/);
  assert.equal(l.take("a", t + hour), "", "allowed again an hour later");
  assert.match(l.take("b", t + hour), /daily scan limit/);
  assert.equal(l.take("b", t + 24 * hour), "", "the daily count starts again");
  assert.equal(l.visitors, 1, "old visitors are forgotten");
});

test("X-Forwarded-For is ignored unless the number of proxies is set", () => {
  assert.equal(proxyHops(undefined), 0);
  assert.equal(proxyHops("1"), 1);
  assert.equal(proxyHops("true"), 0);
  assert.equal(proxyHops("-1"), 0);
});

test("the browser comes from the installed package unless configured", () => {
  assert.deepEqual(browserConfig({}), { module: "playwright", launch: { headless: true } });
  assert.deepEqual(browserConfig({ PLAYWRIGHT_MODULE: "/x/index.mjs", CHROMIUM_PATH: "/x/chrome" }), { module: "/x/index.mjs", launch: { headless: true, executablePath: "/x/chrome" } });
});

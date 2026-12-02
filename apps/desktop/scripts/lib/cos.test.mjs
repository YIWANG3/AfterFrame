import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { authorization, cosEncode, installers, mirrorBase } from "./cos.mjs";

test("installers: each release file has a versioned key and a stable latest/ key", () => {
  const files = installers("0.5.30");
  assert.deepEqual(
    files.map((file) => [file.name, file.versionedKey, file.latestKey]),
    [
      ["AfterFrame-0.5.30-arm64.dmg", "v0.5.30/AfterFrame-0.5.30-arm64.dmg", "latest/AfterFrame-arm64.dmg"],
      ["AfterFrame-0.5.30-macOS12-arm64.dmg", "v0.5.30/AfterFrame-0.5.30-macOS12-arm64.dmg", "latest/AfterFrame-macOS12-arm64.dmg"],
      ["AfterFrame-0.5.30-macOS12-Intel.dmg", "v0.5.30/AfterFrame-0.5.30-macOS12-Intel.dmg", "latest/AfterFrame-macOS12-Intel.dmg"],
      ["AfterFrame-0.5.30-x64-setup.exe", "v0.5.30/AfterFrame-0.5.30-x64-setup.exe", "latest/AfterFrame-x64-setup.exe"],
    ],
  );
});

test("the site links the latest/ keys the script writes", async () => {
  const fs = await import("node:fs");
  const page = fs.readFileSync(new URL("../../../../site/download-zh.html", import.meta.url), "utf8");
  for (const file of installers("0.0.0")) {
    assert.ok(page.includes(`${mirrorBase()}/${file.latestKey}`), `download-zh.html links ${file.latestKey}`);
  }
});

test("cosEncode follows RFC 3986", () => {
  assert.equal(cosEncode("attachment; filename=\"a (1)*.dmg\"!'"), "attachment%3B%20filename%3D%22a%20%281%29%2A.dmg%22%21%27");
});

test("authorization signs lower-cased, sorted headers and parameters", () => {
  const value = authorization({
    secretId: "AKIDexample",
    secretKey: "secret",
    method: "PUT",
    pathname: "/v1/a.dmg",
    params: { "Part-Number": 2, acl: "" },
    headers: { Host: "b.cos.ap-hongkong.myqcloud.com", "Content-Type": "x/y" },
    now: 1000,
    ttl: 100,
  });
  const fields = Object.fromEntries(value.split("&").map((pair) => pair.split("=")));
  assert.equal(fields["q-sign-algorithm"], "sha1");
  assert.equal(fields["q-ak"], "AKIDexample");
  assert.equal(fields["q-sign-time"], "940;1100");
  assert.equal(fields["q-key-time"], "940;1100");
  assert.equal(fields["q-header-list"], "content-type;host");
  assert.equal(fields["q-url-param-list"], "acl;part-number");

  // The signature, worked out step by step as COS documents it.
  const hmac = (key, text) => crypto.createHmac("sha1", key).update(text).digest("hex");
  const httpString = "put\n/v1/a.dmg\nacl=&part-number=2\ncontent-type=x%2Fy&host=b.cos.ap-hongkong.myqcloud.com\n";
  const sha1 = crypto.createHash("sha1").update(httpString).digest("hex");
  assert.equal(fields["q-signature"], hmac(hmac("secret", "940;1100"), `sha1\n940;1100\n${sha1}\n`));
});

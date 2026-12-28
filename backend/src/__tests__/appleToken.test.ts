import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyAppleToken } from "../services/appleToken.js";

const CLIENT_ID = "com.example.mentat";
const apple = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });

const loadKeys = async () => [
  { ...apple.publicKey.export({ format: "jwk" }), kid: "key-1" },
];

const goodClaims = {
  iss: "https://appleid.apple.com",
  aud: CLIENT_ID,
  exp: Math.floor(Date.now() / 1000) + 600,
  sub: "001.abc",
  email: "user@example.com",
  email_verified: "true",
};

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function makeToken(
  claims: object = goodClaims,
  privateKey = apple.privateKey,
  header: object = { alg: "RS256", kid: "key-1" },
): string {
  const body = `${encode(header)}.${encode(claims)}`;
  const signature = sign("RSA-SHA256", Buffer.from(body), privateKey);
  return `${body}.${signature.toString("base64url")}`;
}

const check = (token: string) => verifyAppleToken(token, CLIENT_ID, loadKeys);

describe("verifyAppleToken", () => {
  it("accepts a token signed by Apple for this app", async () => {
    expect(await check(makeToken())).toEqual({
      sub: "001.abc",
      email: "user@example.com",
    });
  });

  it("rejects a token signed by someone else", async () => {
    expect(await check(makeToken(goodClaims, stranger.privateKey))).toBeNull();
  });

  it("rejects claims changed after signing", async () => {
    const [header, , signature] = makeToken().split(".");
    const forged = encode({ ...goodClaims, email: "victim@example.com" });
    expect(await check(`${header}.${forged}.${signature}`)).toBeNull();
  });

  it("rejects an unsigned token", async () => {
    const token = `${encode({ alg: "none", kid: "key-1" })}.${encode(goodClaims)}.`;
    expect(await check(token)).toBeNull();
  });

  it.each([
    ["another issuer", { iss: "https://example.com" }],
    ["another app", { aud: "com.example.other" }],
    ["an expired token", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["an unverified email", { email_verified: "false" }],
    ["a missing email", { email: undefined }],
  ])("rejects %s", async (_name, change) => {
    expect(await check(makeToken({ ...goodClaims, ...change }))).toBeNull();
  });

  it("rejects an unknown key and garbage", async () => {
    const header = { alg: "RS256", kid: "key-2" };
    expect(
      await check(makeToken(goodClaims, apple.privateKey, header)),
    ).toBeNull();
    expect(await check("not-a-token")).toBeNull();
    expect(await check("a.b.c")).toBeNull();
  });
});

import assert from "node:assert/strict";
import test from "node:test";

test("JWT verification uses distinct access and refresh secrets and expected token type", async () => {
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

  const { signAccessToken, signRefreshToken, verifyToken } = await import("./jwt");
  const { default: jwt } = await import("jsonwebtoken");

  const payload = {
    sub: "user-1",
    username: "fieldworker",
    role: "field_worker" as const,
    site_id: 1,
  };

  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  assert.equal(verifyToken(accessToken, "access").type, "access");
  assert.equal(verifyToken(refreshToken, "refresh").type, "refresh");
  assert.throws(() => verifyToken(refreshToken, "access"), /invalid signature/);
  assert.throws(() => verifyToken(accessToken, "refresh"), /invalid signature/);

  const wrongTypeWithAccessSecret = jwt.sign(
    { ...payload, type: "refresh" },
    "test-access-secret",
    { algorithm: "HS256" },
  );
  assert.throws(() => verifyToken(wrongTypeWithAccessSecret, "access"), /Expected access token/);
});

test("web access lasts seven days while mobile, legacy and refresh lifetimes stay unchanged", async () => {
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const { signAccessToken, signRefreshToken, verifyToken } = await import("./jwt");
  const { default: jwt } = await import("jsonwebtoken");
  const subject = { sub: "user-2", username: "admin", role: "central_admin" as const, site_id: null };
  const web = { ...subject, client: "web" as const };
  const mobile = { ...subject, client: "mobile" as const };
  function lifetime(token: string) {
    const claims = jwt.decode(token, { json: true });
    assert.ok(claims?.exp && claims.iat);
    return claims.exp - claims.iat;
  }

  const access = signAccessToken(web, "session");
  assert.equal(lifetime(access), 604800);
  const { iat } = jwt.decode(access, { json: true })!;
  assert.ok(iat);
  jwt.verify(access, process.env.JWT_SECRET, { clockTimestamp: iat + 604799 });
  assert.throws(() => jwt.verify(access, process.env.JWT_SECRET!, { clockTimestamp: iat + 604800 }), /jwt expired/);
  assert.equal(lifetime(signAccessToken(mobile, "session")), 48 * 3600);
  assert.equal(lifetime(signAccessToken(subject, "session")), 48 * 3600);
  const refresh = signRefreshToken(web, "session");
  assert.equal(verifyToken(refresh, "refresh").client, "web");
  assert.equal(lifetime(refresh), 30 * 24 * 3600);
});

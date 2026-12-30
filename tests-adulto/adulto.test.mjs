import { test } from "node:test";
import assert from "node:assert";
// Fonte real (auditoria _shared 30/12/2026: sem espelho copiado).
import { validPin, pinLocked, nextFailure, sessionExpired }
  from "../supabase/functions/_shared/adult.ts";
test("PIN só 4 dígitos", () => {
  assert.equal(validPin("1234"), true); assert.equal(validPin("123"), false);
  assert.equal(validPin("12345"), false); assert.equal(validPin("abcd"), false);
  assert.equal(validPin(""), false);
});
test("5 tentativas bloqueiam 15 min", () => {
  const now = new Date("2026-12-30T03:00:00Z");
  assert.equal(nextFailure(3, now).locked_until, null);
  const f = nextFailure(4, now);
  assert.equal(f.failed_attempts, 5);
  assert.equal(pinLocked(f.locked_until, now), true);
  assert.equal(pinLocked(f.locked_until, new Date(now.getTime()+16*60000)), false);
});
test("sessão expira por inatividade", () => {
  const now = new Date("2026-12-30T03:00:00Z");
  const exp = new Date(now.getTime()+5*60000).toISOString();
  assert.equal(sessionExpired(exp, now), false);
  assert.equal(sessionExpired(exp, new Date(now.getTime()+6*60000)), true);
});

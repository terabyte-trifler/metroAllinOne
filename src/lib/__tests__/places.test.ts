import test from "node:test";
import assert from "node:assert/strict";
import { norm, resolveDestination, searchPlaces } from "../places";

test("norm folds road words, strips accents, and normalises Pune spellings", () => {
  assert.equal(norm("Jangli Maharaj Marg"), "jangli maharaj road");
  assert.equal(norm("J.M. Rd."), "j m road");
  assert.equal(norm("Hinjewadi Chauk"), "hinjawadi chowk");
  assert.equal(norm("Datta Mandir, Kotharud"), "datta temple kothrud");
});

test("searchPlaces finds JM Road and Kothrud locally", () => {
  const jmHits = searchPlaces("JM Road");
  assert.ok(jmHits.length > 0);
  assert.ok(
    jmHits.some((h) => /jangli maharaj|jm road/i.test(h.name)),
    "Expected Jangli Maharaj Path / JM Road in results"
  );

  const kothrudHits = searchPlaces("Kothrud");
  assert.ok(kothrudHits.length > 0);
  assert.ok(kothrudHits.some((h) => /kothrud/i.test(h.name)));
});

test("metro stations come from our curated list with former-name aliases", () => {
  const civil = searchPlaces("Civil Court");
  assert.ok(civil.some((h) => h.kind === "metro" && /District Court/i.test(h.name)));

  const wipro = searchPlaces("Wipro Circle");
  assert.ok(
    wipro.some((h) => h.kind === "metro" && /Shivaji Chowk Hinjawadi/i.test(h.name))
  );

  // resolveDestination excludes metro stations unless query mentions "metro"
  const resolved = resolveDestination(
    ["Datta Mandir, Wakad"],
    { lat: 18.596, lng: 73.764 },
    { lat: 18.59239, lng: 73.73736 }
  );
  assert.ok(resolved !== null);
  assert.notEqual(resolved.kind, "metro");
});

test("Datta Mandir spellings (Dutt, Dutta, Dattatray) pin to Wakad, not a same-named temple", () => {
  const station = { lat: 18.59239, lng: 73.73736 }; // Shivaji Chowk Hinjawadi
  const wakad = { lat: 18.5962, lng: 73.7637 };
  for (const name of ["Dutt Mandir, Wakad", "Dutta Mandir Wakad", "Dattatray Mandir, Wakad"]) {
    const hit = resolveDestination([name], wakad, station);
    assert.ok(hit, `no hit for ${name}`);
    assert.ok(Math.abs(hit.lat - wakad.lat) < 0.01 && Math.abs(hit.lng - wakad.lng) < 0.01, `${name} → ${hit.name} ${hit.lat},${hit.lng}`);
  }
});

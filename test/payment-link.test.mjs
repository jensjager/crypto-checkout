import assert from "node:assert/strict";
import test from "node:test";
import { linkedOrder, paymentLink } from "../web/src/chain.js";

const page = "http://127.0.0.1:5173/checkout/";
const deployment = "demo.checkout/processor/instance-A:deployment-tx";

test("Payment links preserve the order reference and carry only the order and deployment", () => {
  const label = "Õhtu #1 / A+B & 50%?";
  const url = new URL(paymentLink(page + "?amount=0&recipient=other#old", "  " + label + "  ", deployment));
  assert.equal(url.origin + url.pathname, page);
  assert.equal(url.hash, "");
  assert.deepEqual([...url.searchParams.keys()], ["order", "deployment"]);
  assert.equal(linkedOrder(url, deployment), label);
  url.searchParams.set("amount", "9999");
  url.searchParams.set("recipient", "other");
  assert.equal(linkedOrder(url, deployment), label);
  assert.equal(linkedOrder(page + "?unrelated=1", deployment), null);
});

test("Payment links reject a different deployment, missing fields and duplicate parameters", () => {
  const url = new URL(paymentLink(page, "ORDER-1", deployment));
  const restarted = "demo.checkout/processor/instance-B:deployment-tx";
  assert.throws(() => linkedOrder(url, restarted), /different deployment/);
  const token = url.searchParams.get("deployment");
  for (const query of ["order=ORDER-1", "deployment=" + token, "order=+&deployment=" + token,
    "order=ORDER-1&deployment=", url.search + "&order=OTHER", url.search + "&deployment=" + token]) {
    const broken = new URL(page);
    broken.search = query;
    assert.throws(() => linkedOrder(broken, deployment), /incomplete or ambiguous/);
  }
});

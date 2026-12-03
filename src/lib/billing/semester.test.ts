import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import {
  OFFER_CODE_MAX,
  OFFER_LOOKUP_KEYS,
  OFFER_PLANS,
  parseOfferCodeInput,
  semesterCheckoutParams,
  semesterGrantOf,
} from "./semester";

const ORG = "0b9f3c1e-7a52-4d0c-9a51-2f6c1d8e4b10";
const CODE_ID = "6f1c1b34-2d0e-4c8a-9d55-0b6c2b0f8e11";

function form(value: unknown): FormData {
  const data = new FormData();
  if (typeof value === "string") data.set("code", value);
  return data;
}

describe("the offers", () => {
  it("are the two semester prices, Individual and Team", () => {
    expect(OFFER_LOOKUP_KEYS).toEqual({
      individual_semester: "learn_individual_semester_v1",
      team_semester: "learn_team_semester_v1",
    });
    expect(OFFER_PLANS).toEqual({ individual_semester: "individual", team_semester: "team" });
  });
});

describe("parseOfferCodeInput", () => {
  it("takes the trimmed code as typed; the database reads it", () => {
    expect(parseOfferCodeInput(form("  sem 7k3m 9qrt 2vwx "))).toBe("sem 7k3m 9qrt 2vwx");
  });

  it("refuses nothing, blank, and anything too long to be a code", () => {
    expect(parseOfferCodeInput(form(undefined))).toBeNull();
    expect(parseOfferCodeInput(form("   "))).toBeNull();
    expect(parseOfferCodeInput(form("x".repeat(OFFER_CODE_MAX + 1)))).toBeNull();
  });
});

describe("semesterCheckoutParams", () => {
  it("is a one-time card payment for the price, naming the workspace and the code", () => {
    expect(
      semesterCheckoutParams({
        customerId: "cus_1",
        orgId: ORG,
        codeId: CODE_ID,
        priceId: "price_1",
        origin: "https://learnursing.app",
      }),
    ).toEqual({
      mode: "payment",
      customer: "cus_1",
      client_reference_id: ORG,
      line_items: [{ price: "price_1", quantity: 1 }],
      allowed_payment_method_types: ["card"],
      consent_collection: { terms_of_service: "required" },
      metadata: { org_id: ORG, offer_code_id: CODE_ID },
      payment_intent_data: { metadata: { org_id: ORG, offer_code_id: CODE_ID } },
      success_url:
        "https://learnursing.app/author/workspace/billing/return?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://learnursing.app/author/workspace",
    });
  });
});

describe("semesterGrantOf", () => {
  const paid = {
    id: "cs_test_abc",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    client_reference_id: ORG,
    metadata: { org_id: ORG, offer_code_id: CODE_ID },
  } as unknown as Stripe.Checkout.Session;

  it("reads the grant from a paid payment-mode session made for a code", () => {
    expect(semesterGrantOf(paid)).toEqual({
      orgId: ORG,
      codeId: CODE_ID,
      sessionId: "cs_test_abc",
    });
  });

  it("is null for a subscription, an unpaid session, or one without a code", () => {
    const variants: Partial<Stripe.Checkout.Session>[] = [
      { mode: "subscription" },
      { payment_status: "unpaid" },
      { payment_status: "no_payment_required" },
      { metadata: { org_id: ORG } },
      { metadata: null },
      { metadata: { org_id: "nope", offer_code_id: CODE_ID } },
      { metadata: { org_id: ORG, offer_code_id: "SEM-7K3M-9QRT-2VWX" } },
      { client_reference_id: "5d7e2a90-1c3b-4f8e-b6a2-9e0d4c7f1a23" },
      { id: "pi_123" },
    ];
    for (const change of variants) {
      expect(semesterGrantOf({ ...paid, ...change } as Stripe.Checkout.Session)).toBeNull();
    }
  });
});

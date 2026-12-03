import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BILLING_FIXTURES, type BillingFixtureName } from "@/lib/billing/billingFixtures";
import { BillingSection, type BillingActionState } from "./BillingSection";

function setup(
  name: BillingFixtureName,
  overrides: { canManage?: boolean; configured?: boolean; confirmed?: boolean } = {},
  answer: BillingActionState = { status: "idle" },
) {
  const fixture = BILLING_FIXTURES[name];
  const checkoutAction = vi.fn(async () => answer);
  const portalAction = vi.fn(async () => answer);
  const codeAction = vi.fn<
    (state: BillingActionState, form: FormData) => Promise<BillingActionState>
  >(async () => answer);
  render(
    <BillingSection
      access={{ ...fixture.access, canManage: overrides.canManage ?? fixture.access.canManage }}
      configured={overrides.configured ?? fixture.configured}
      trialAvailable={fixture.trialAvailable}
      confirmed={overrides.confirmed}
      checkoutAction={checkoutAction}
      portalAction={portalAction}
      codeAction={codeAction}
    />,
  );
  return { checkoutAction, portalAction, codeAction, user: userEvent.setup() };
}

const section = () => screen.getByRole("region", { name: "Billing" });

describe("BillingSection", () => {
  it("free access: one sentence, no price and no button", () => {
    setup("free");
    expect(section()).toHaveTextContent("This workspace has free access. There is nothing to pay.");
    expect(section()).not.toHaveTextContent(/\$|beta|grandfather|pass/i);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a Program contract: its last day and teachers, and no Stripe button", () => {
    setup("program");
    expect(section()).toHaveTextContent("Program, through 31 August 2027, up to 40 teachers.");
    expect(section()).not.toHaveTextContent(/\$|subscri|founder|started this workspace/i);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a Program trial: when it ends, and no Stripe button", () => {
    setup("program-trial");
    expect(section()).toHaveTextContent("Program trial, ends 2 January 2027, up to 15 teachers.");
    expect(section()).not.toHaveTextContent(/\$|card|subscri/i);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("every teacher in a Program workspace reads the same line", () => {
    setup("program", { canManage: false });
    expect(section()).toHaveTextContent(
      /^BillingProgram, through 31 August 2027, up to 40 teachers\.$/,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a trial: when it ends, and Manage billing", () => {
    setup("trial");
    expect(section()).toHaveTextContent("Your free trial ends on 3 November 2026.");
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeEnabled();
  });

  it("a subscription renews, or ends once cancelled", () => {
    setup("active");
    expect(section()).toHaveTextContent("Your subscription renews on 3 December 2026.");
  });

  it("a subscription cancelled at the period's end says when it ends", () => {
    setup("ending");
    expect(section()).toHaveTextContent("Your subscription ends on 3 December 2026.");
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeInTheDocument();
  });

  it("a failed payment asks for the card", () => {
    setup("payment-failed");
    expect(section()).toHaveTextContent("A payment did not go through.");
    expect(section()).toHaveTextContent("Update the card to keep your subscription.");
  });

  it("no subscription: the free trial, or Subscribe once a trial was had", () => {
    setup("start-trial");
    expect(section()).toHaveTextContent("Both start with a 7-day free trial");
    expect(screen.getByRole("button", { name: "Start your free trial" })).toBeInTheDocument();
  });

  it("offers Subscribe when a trial is no longer available", () => {
    setup("subscribe");
    expect(section()).toHaveTextContent("Your subscription has ended.");
    expect(section()).toHaveTextContent("Choose a plan to subscribe.");
    expect(section()).not.toHaveTextContent("free trial");
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeInTheDocument();
  });

  it("names the plan of a trial or a subscription", () => {
    setup("trial");
    expect(section()).toHaveTextContent("Your plan: Team plan, for up to 5 teachers.");
  });

  describe("the plan picker (#661)", () => {
    const plans = () => screen.getByRole("group", { name: "Plan" });
    const cadences = () => screen.getByRole("group", { name: "How often to pay" });

    it("offers Individual and Team, yearly or monthly, as two labelled radio groups", () => {
      setup("start-trial");
      expect(
        within(plans())
          .getAllByRole("radio")
          .map((radio) => radio.getAttribute("value")),
      ).toEqual(["individual", "team"]);
      expect(
        within(plans()).getByRole("radio", { name: "Individual plan" }),
      ).toHaveAccessibleDescription("1 teacher. $129 a year.");
      expect(within(plans()).getByRole("radio", { name: "Team plan" })).toHaveAccessibleDescription(
        "Up to 5 teachers. $399 a year.",
      );
      expect(within(cadences()).getByRole("radio", { name: "Yearly" })).toBeInTheDocument();
      expect(within(cadences()).getByRole("radio", { name: "Monthly" })).toBeInTheDocument();
    });

    it("chooses yearly first, and the Individual plan unless told otherwise", () => {
      setup("start-trial");
      expect(screen.getByRole("radio", { name: "Yearly" })).toBeChecked();
      expect(screen.getByRole("radio", { name: "Monthly" })).not.toBeChecked();
      expect(screen.getByRole("radio", { name: "Individual plan" })).toBeChecked();
    });

    it("starts on the plan the page suggests", () => {
      const fixture = BILLING_FIXTURES["start-trial"];
      render(
        <BillingSection
          access={fixture.access}
          configured
          trialAvailable
          defaultPlan="team"
          checkoutAction={vi.fn()}
          portalAction={vi.fn()}
        />,
      );
      expect(screen.getByRole("radio", { name: "Team plan" })).toBeChecked();
      expect(screen.getByRole("radio", { name: "Yearly" })).toHaveAccessibleDescription(
        "$399 a year. You save $80.88 a year.",
      );
    });

    it("shows what yearly saves on the chosen plan, and the prices follow the cadence", async () => {
      const { user } = setup("start-trial");
      expect(screen.getByRole("radio", { name: "Yearly" })).toHaveAccessibleDescription(
        "$129 a year. You save $50.88 a year.",
      );
      expect(section()).toHaveTextContent("You save $50.88 a year.");
      await user.click(screen.getByRole("radio", { name: "Team plan" }));
      expect(screen.getByRole("radio", { name: "Yearly" })).toHaveAccessibleDescription(
        "$399 a year. You save $80.88 a year.",
      );
      expect(screen.getByRole("radio", { name: "Monthly" })).toHaveAccessibleDescription(
        "$39.99 a month.",
      );
      await user.click(screen.getByRole("radio", { name: "Monthly" }));
      expect(screen.getByRole("radio", { name: "Team plan" })).toHaveAccessibleDescription(
        "Up to 5 teachers. $39.99 a month.",
      );
    });

    it("moves between choices with the arrow keys, as native radios do", async () => {
      const { user } = setup("start-trial");
      screen.getByRole("radio", { name: "Individual plan" }).focus();
      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("radio", { name: "Team plan" })).toBeChecked();
      expect(screen.getByRole("radio", { name: "Team plan" })).toHaveFocus();
    });

    it("sends the chosen plan and cadence with the press", async () => {
      const { checkoutAction, user } = setup("start-trial");
      await user.click(screen.getByRole("radio", { name: "Team plan" }));
      await user.click(screen.getByRole("radio", { name: "Monthly" }));
      await user.click(screen.getByRole("button", { name: "Start your free trial" }));
      expect(checkoutAction).toHaveBeenCalledTimes(1);
      const form = (checkoutAction.mock.calls[0] as unknown as [unknown, FormData])[1];
      expect(form.get("plan")).toBe("team");
      expect(form.get("cadence")).toBe("month");
    });

    it("is for the person who started the workspace only, with Stripe set up", () => {
      setup("start-trial", { canManage: false });
      expect(screen.queryByRole("radio")).toBeNull();
      expect(screen.queryByRole("group", { name: "Plan" })).toBeNull();
    });

    it("is not offered without Stripe, or once there is a subscription or free access", () => {
      for (const name of ["not-configured", "trial", "active", "free", "payment-failed"] as const) {
        const { unmount } = render(
          <BillingSection
            access={BILLING_FIXTURES[name].access}
            configured={BILLING_FIXTURES[name].configured}
            trialAvailable={BILLING_FIXTURES[name].trialAvailable}
            checkoutAction={vi.fn()}
            portalAction={vi.fn()}
          />,
        );
        expect(screen.queryByRole("radio")).toBeNull();
        unmount();
      }
    });

    it("never offers a semester or a price for a Program", () => {
      setup("start-trial");
      expect(section()).not.toHaveTextContent(/semester|program/i);
    });

    it("words a refused press over the cap with a way to contact us", async () => {
      const { user } = setup(
        "start-trial",
        {},
        {
          status: "error",
          error:
            "This workspace has 2 teachers, counting pending invitations, and the Individual plan is for 1 teacher. Choose the Team plan, or for a school, ask us about a Program.",
          contact: true,
        },
      );
      await user.click(screen.getByRole("button", { name: "Start your free trial" }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("This workspace has 2 teachers");
      expect(within(alert).getByRole("link", { name: "Contact us" })).toHaveAttribute(
        "href",
        "mailto:support@learnursing.app",
      );
    });
  });

  describe("a semester pass (#663)", () => {
    it("says when it ends and the plan, with no Stripe button", () => {
      setup("semester");
      expect(section()).toHaveTextContent("Semester pass, ends 30 April.");
      expect(section()).toHaveTextContent("Your plan: Team plan, for up to 5 teachers.");
      for (const name of ["Manage billing", "Subscribe", "Start your free trial"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
    });

    it("a colleague reads the same and who manages billing, and is offered no code", () => {
      setup("semester-individual");
      expect(section()).toHaveTextContent("Your plan: Individual plan, for 1 teacher.");
      expect(section()).toHaveTextContent("The person who started this workspace manages billing.");
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByText("Have a code?")).toBeNull();
    });

    it("thanks the founder after a confirmed Checkout", () => {
      setup("semester", { confirmed: true });
      expect(section()).toHaveTextContent("Thank you. Your semester pass has started.");
    });
  });

  describe("Have a code? (#663)", () => {
    it("is a quiet disclosure, closed, for the founder with no subscription or on a pass", () => {
      for (const name of ["start-trial", "subscribe", "semester"] as const) {
        setup(name);
        const summary = screen.getByText("Have a code?");
        expect(summary.tagName).toBe("SUMMARY");
        expect(summary.closest("details")).not.toHaveAttribute("open");
        expect(section()).not.toHaveTextContent(/\$69|\$199/);
        cleanup();
      }
    });

    it("is not offered during a trial or subscription, for free access, or without Stripe", () => {
      for (const [name, overrides] of [
        ["trial", {}],
        ["active", {}],
        ["payment-failed", {}],
        ["free", {}],
        ["colleague", {}],
        ["start-trial", { configured: false }],
        ["start-trial", { canManage: false }],
      ] as const) {
        setup(name, overrides);
        expect(screen.queryByText("Have a code?")).toBeNull();
        cleanup();
      }
    });

    it("sends the typed code through its own action, and shows the one refusal", async () => {
      const refusal =
        "This code cannot be used. Check it and try again, or ask whoever gave it to you.";
      const { user, codeAction, checkoutAction } = setup(
        "start-trial",
        {},
        { status: "error", error: refusal },
      );
      await user.click(screen.getByText("Have a code?"));
      const field = screen.getByLabelText("Code");
      expect(field).toHaveAccessibleDescription(
        "Type it as you were given it. It starts with SEM.",
      );
      expect(field).toHaveAttribute("autocomplete", "off");
      await user.type(field, "sem-7k3m-9qrt-2vwx");
      await user.click(screen.getByRole("button", { name: "Use code" }));
      expect(codeAction).toHaveBeenCalledTimes(1);
      expect(codeAction.mock.calls[0]![1].get("code")).toBe("sem-7k3m-9qrt-2vwx");
      expect(checkoutAction).not.toHaveBeenCalled();
      expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
      // The plan picker's form shows no refusal of its own.
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });
  });

  it("another teacher sees the status and who to ask, and no button", () => {
    setup("start-trial", { canManage: false });
    expect(section()).toHaveTextContent("The person who started this workspace manages billing.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("without Stripe set up, shows where things stand and no button", () => {
    setup("not-configured");
    expect(section()).toHaveTextContent("This workspace does not have a subscription.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("presses Start your free trial through the checkout action, and shows a refusal", async () => {
    const { checkoutAction, portalAction, user } = setup(
      "start-trial",
      {},
      { status: "error", error: "Too many tries. Wait a few minutes, then try again." },
    );
    await user.click(screen.getByRole("button", { name: "Start your free trial" }));
    // The refusal is the only live alert: the state above it is not a live region.
    expect(await screen.findByText(/^Too many tries\./)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Too many tries.");
    expect(screen.getByRole("button", { name: "Start your free trial" })).toBeEnabled();
    expect(checkoutAction).toHaveBeenCalledTimes(1);
    expect(portalAction).not.toHaveBeenCalled();
  });

  it("presses Manage billing through the portal action", async () => {
    const { checkoutAction, portalAction, user } = setup("active");
    await user.click(screen.getByRole("button", { name: "Manage billing" }));
    expect(portalAction).toHaveBeenCalledTimes(1);
    expect(checkoutAction).not.toHaveBeenCalled();
  });

  it("thanks the teacher after a confirmed Checkout, once the trial shows", () => {
    setup("trial", { confirmed: true });
    expect(section().querySelector("[data-notice]")).toHaveTextContent(
      "Thank you. Your free trial has started.",
    );
  });

  it("does not thank anyone when the page shows no subscription", () => {
    setup("start-trial", { confirmed: true });
    expect(section()).not.toHaveTextContent("Thank you");
  });

  describe("one notice per state, and one main action (#563)", () => {
    const notice = () => section().querySelector("[data-notice]");
    const fill = (name: string) =>
      screen.getByRole("button", { name }).className.split(/\s+/).includes("bg-accent");

    it("a failed payment is an alert, with Manage billing as the main action", () => {
      setup("payment-failed");
      expect(notice()).toHaveAttribute("data-notice", "alert");
      expect(notice()).toHaveTextContent("A payment did not go through.");
      expect(fill("Manage billing")).toBe(true);
    });

    it("a workspace with no subscription is an alert, with the trial as the main action", () => {
      setup("start-trial");
      expect(notice()).toHaveAttribute("data-notice", "alert");
      expect(fill("Start your free trial")).toBe(true);
    });

    it("Subscribe is the main action once a trial was had", () => {
      setup("subscribe");
      expect(fill("Subscribe")).toBe(true);
    });

    it.each(["trial", "trial-cancelled", "active", "ending"] as const)(
      "%s is a calm status, with Manage billing as a secondary button",
      (name) => {
        setup(name);
        expect(notice()).toHaveAttribute("data-notice", "status");
        expect(screen.queryByRole("alert")).toBeNull();
        expect(fill("Manage billing")).toBe(false);
      },
    );

    it("free access is a status with no button", () => {
      setup("free");
      expect(notice()).toHaveAttribute("data-notice", "status");
      expect(screen.queryByRole("button")).toBeNull();
    });

    it.each(["payment-failed", "start-trial", "trial", "free"] as const)(
      "%s is on the page when it loads, so it is not a live region",
      (name) => {
        setup(name);
        expect(notice()).not.toHaveAttribute("role");
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("status")).toBeNull();
      },
    );

    it("the first sentence is the notice's title", () => {
      setup("payment-failed");
      expect(screen.getByText("A payment did not go through.")).toHaveClass("font-semibold");
    });

    it("dates read as the rest of billing does, in Mountain time", () => {
      setup("trial");
      expect(section()).toHaveTextContent(/ends on \d{1,2} [A-Z][a-z]+ \d{4}\./);
    });

    it("stays busy, not disabled, with its label, while Stripe opens", async () => {
      const fixture = BILLING_FIXTURES.active;
      let finish: (state: BillingActionState) => void = () => {};
      const portalAction = vi.fn(
        () => new Promise<BillingActionState>((resolve) => (finish = resolve)),
      );
      render(
        <BillingSection
          access={fixture.access}
          configured
          trialAvailable={false}
          checkoutAction={vi.fn()}
          portalAction={portalAction}
        />,
      );
      await userEvent.setup().click(screen.getByRole("button", { name: "Manage billing" }));
      const button = screen.getByRole("button", { name: "Manage billing" });
      expect(button).toHaveAttribute("aria-busy", "true");
      expect(button).not.toBeDisabled();
      finish({ status: "idle" });
    });
  });
});

describe("BillingSection: switching plans (#662)", () => {
  const IM = { plan: "individual", cadence: "month" } as const;
  const IY = { plan: "individual", cadence: "year" } as const;
  const TM = { plan: "team", cadence: "month" } as const;
  const TY = { plan: "team", cadence: "year" } as const;
  type Choice = typeof IM | typeof IY | typeof TM | typeof TY;

  function renderSwitch(
    name: BillingFixtureName,
    current: Choice | null,
    options: { canManage?: boolean; configured?: boolean; answer?: BillingActionState } = {},
  ) {
    const fixture = BILLING_FIXTURES[name];
    const planChangeAction = vi.fn<
      (state: BillingActionState, form: FormData) => Promise<BillingActionState>
    >(async () => options.answer ?? { status: "idle" });
    render(
      <BillingSection
        access={{ ...fixture.access, canManage: options.canManage ?? fixture.access.canManage }}
        configured={options.configured ?? fixture.configured}
        trialAvailable={fixture.trialAvailable}
        checkoutAction={vi.fn()}
        portalAction={vi.fn()}
        current={current}
        planChangeAction={planChangeAction}
      />,
    );
    return { planChangeAction, user: userEvent.setup() };
  }
  const switchButtons = () =>
    screen.queryAllByRole("button", { name: /^Switch to/ }).map((button) => button.textContent);
  const NOTE = "To move to a smaller plan or to monthly, email support@learnursing.app.";

  it("Individual monthly: the plan and cadence, three upgrades, and the line about the rest", () => {
    renderSwitch("active-individual", IM);
    expect(section()).toHaveTextContent("Your plan: Individual plan, for 1 teacher, paid monthly.");
    expect(switchButtons()).toEqual([
      "Switch to Team",
      "Switch to annual, save $50.88 a year",
      "Switch to Team annual, save $80.88 a year",
    ]);
    expect(section()).toHaveTextContent(NOTE);
    expect(screen.getByRole("link", { name: "support@learnursing.app" })).toHaveAttribute(
      "href",
      "mailto:support@learnursing.app",
    );
  });

  it("Team monthly offers annual; Individual annual offers Team", () => {
    renderSwitch("active", TM);
    expect(switchButtons()).toEqual(["Switch to annual, save $80.88 a year"]);
    cleanup();
    renderSwitch("active-individual", IY);
    expect(switchButtons()).toEqual(["Switch to Team"]);
    expect(section()).toHaveTextContent("paid yearly.");
  });

  it("Team annual: no switch, only the line about smaller plans and monthly", () => {
    renderSwitch("active", TY);
    expect(switchButtons()).toEqual([]);
    expect(section()).toHaveTextContent(NOTE);
  });

  it("offers the switch during a free trial", () => {
    renderSwitch("trial", TM);
    expect(switchButtons()).toEqual(["Switch to annual, save $80.88 a year"]);
  });

  it("offers nothing to a colleague, without Stripe, once cancelled, or after a failed payment", () => {
    const cases: [BillingFixtureName, { canManage?: boolean; configured?: boolean }][] = [
      ["active", { canManage: false }],
      ["active", { configured: false }],
      ["ending", {}],
      ["trial-cancelled", {}],
      ["payment-failed", {}],
    ];
    for (const [name, options] of cases) {
      renderSwitch(name, TM, options);
      expect(switchButtons()).toEqual([]);
      expect(section()).not.toHaveTextContent(NOTE);
      cleanup();
    }
  });

  it("offers nothing for a price it does not sell", () => {
    renderSwitch("active", null);
    expect(switchButtons()).toEqual([]);
    expect(section()).toHaveTextContent("Your plan: Team plan, for up to 5 teachers.");
  });

  it("sends the target plan and cadence, and says what changed", async () => {
    const { planChangeAction, user } = renderSwitch("active-individual", IM, {
      answer: { status: "done", message: "Your plan is now the Team plan, paid yearly." },
    });
    await user.click(screen.getByRole("button", { name: /Switch to Team annual/ }));
    const form = planChangeAction.mock.calls[0][1];
    expect(form.get("plan")).toBe("team");
    expect(form.get("cadence")).toBe("year");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your plan is now the Team plan, paid yearly.",
    );
  });

  it("words a refusal", async () => {
    const { user } = renderSwitch("active-individual", IM, {
      answer: { status: "error", error: "Too many tries. Wait a few minutes, then try again." },
    });
    await user.click(screen.getByRole("button", { name: "Switch to Team" }));
    expect(await screen.findByText(/Too many tries/)).toBeInTheDocument();
  });
});

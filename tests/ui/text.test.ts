import { afterEach, describe, expect, jest, test } from "bun:test";
import {
  mountTextVerification,
  OtpApiError,
  type TextFlowState,
  type TextSource,
  type TextVerification,
  type TextVerificationOptions,
} from "@k-otp/sdk/text";
import { part } from "./dom";

const body = "ABCD-EFGH";
const destination = "0212345678";
type Check = Awaited<ReturnType<TextSource["verify"]>>;

let mounted: TextVerification | undefined;
const realMatchMedia = globalThis.matchMedia;
afterEach(() => {
  mounted?.destroy();
  mounted = undefined;
  document.body.innerHTML = "";
  document.documentElement.lang = "";
  globalThis.matchMedia = realMatchMedia;
});

const setup = (
  options: Partial<TextVerificationOptions> & {
    checks?: (Check | Error)[];
    left?: number;
  } = {},
) => {
  const { checks = [], left = 120_000, ...rest } = options;
  const issued: string[] = [];
  let verified = 0;
  const states: TextFlowState[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  mounted = mountTextVerification(container, {
    serviceName: "Acme",
    purpose: "contact",
    locale: "en",
    source: {
      issue: async ({ phoneNumber }) => {
        issued.push(phoneNumber);
        return {
          receiveExpiresAt: new Date(Date.now() + left).toISOString(),
          action: { type: "compose_text", destination, body },
        };
      },
      verify: async () => {
        verified++;
        const next = checks.shift() ?? { verified: true };
        if (next instanceof Error) throw next;
        return next;
      },
    },
    onChange: (state) => states.push(state),
    ...rest,
  });
  return { container, issued, states, checked: () => verified };
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await Bun.sleep(0);
};
const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const field = (): HTMLInputElement => part("phone-input") as HTMLInputElement;
const visible = (name: string): boolean => !part(name).closest("[hidden]");
const press = async (name: string): Promise<void> => {
  part(name).click();
  await settle();
};
const onPhone = (): void => {
  globalThis.matchMedia = ((query: string) => ({
    matches: query.includes("coarse"),
  })) as unknown as typeof matchMedia;
};

describe("mountTextVerification", () => {
  test("names the service and the purpose before and next to the code", async () => {
    setup();
    expect(part("text-context").textContent).toBe(
      "Acme: number check for your inquiry",
    );
    expect(visible("text-intro")).toBe(true);
    expect(visible("text-draft")).toBe(false);
    type(field(), "01012345678");
    expect(field().value).toBe("010-1234-5678");
    await press("send-button");
    expect(visible("text-draft")).toBe(true);
    expect(visible("text-context")).toBe(true);
    expect(part("text-caution").textContent).toContain("Never text a code");
    expect(part("countdown").textContent).toBe("Time left 2:00");
  });

  test("a computer gets a QR code, a phone the messaging app", async () => {
    setup();
    type(field(), "01012345678");
    await press("send-button");
    const first = part("text-ways").firstElementChild;
    expect(first?.getAttribute("data-k-otp")).toBe("text-qr");
    expect(first?.querySelector("svg")?.getAttribute("aria-label")).toContain(
      "QR",
    );
    expect(part("text-guide").textContent).toContain("010-1234-5678");
    mounted?.destroy();

    onPhone();
    setup();
    type(field(), "01012345678");
    await press("send-button");
    const link = part("text-ways").firstElementChild as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(`sms:${destination}?body=${body}`);
    expect(
      Array.from(document.querySelectorAll('[data-k-otp="text-value"]')).map(
        (node) => node.textContent,
      ),
    ).toEqual([body, destination]);
  });

  test("checks only when the visitor presses, then pauses", async () => {
    const { checked, states } = setup({ checks: [{ verified: false }] });
    type(field(), "01012345678");
    await press("send-button");
    await Bun.sleep(1100);
    expect(checked()).toBe(0);
    await press("verify-button");
    expect(checked()).toBe(1);
    expect(part("message").textContent).toContain("No text yet");
    await press("verify-button");
    expect(checked()).toBe(1);
    expect(part("verify-button").getAttribute("aria-disabled")).toBe("true");
    expect(states.at(-1)?.phase).toBe("waiting");
  });

  test("asks for the right phone when the code came from another number", async () => {
    const late = { verified: false, senderMismatch: true, expired: true };
    setup({ checks: [{ verified: false, senderMismatch: true }] });
    type(field(), "01012345678");
    await press("send-button");
    await press("verify-button");
    expect(part("message").textContent).toBe(
      "The text came from another number. Send it again from the phone with 010-1234-5678, then press again.",
    );
    expect(part("message").getAttribute("data-state")).toBe("error");
    expect(visible("text-draft")).toBe(true);
    mounted?.destroy();

    setup({ checks: [late], locale: "ko" });
    type(field(), "01012345678");
    await press("send-button");
    await press("verify-button");
    expect(part("message").textContent).toContain("다른 번호에서 문자가 왔고");
    expect(part("send-button").textContent).toBe("새 코드 받기");
  });

  test("reports the verified number and starts over when it changes", async () => {
    const phoneInput = document.createElement("input");
    document.body.append(phoneInput);
    const { states, issued } = setup({ phoneInput });
    expect(document.querySelectorAll("input")).toHaveLength(1);
    type(phoneInput, "+82 10-1234-5678");
    await press("send-button");
    expect(issued).toEqual(["01012345678"]);
    await press("verify-button");
    expect(states.at(-1)).toMatchObject({
      phase: "verified",
      phoneNumber: "01012345678",
    });
    expect(part("message").getAttribute("data-state")).toBe("success");
    // The same number written another way is still the same number.
    type(phoneInput, "010 1234 5678");
    expect(mounted?.getState().phase).toBe("verified");
    type(phoneInput, "010 1234 5679");
    expect(states.at(-1)?.phase).toBe("idle");
    expect(visible("send-button")).toBe(true);
  });

  test("asks for a 010 number without a request", async () => {
    const { issued } = setup();
    for (const value of ["", "02-123-4567", "011-123-4567"]) {
      type(field(), value);
      await press("send-button");
      expect(part("message").textContent).toContain("starts with 010");
    }
    expect(issued).toHaveLength(0);
    expect(document.activeElement).toBe(field());
    type(field(), "0101");
    expect(part("message").textContent).toBe("");
  });

  test("offers a new code once the time is up and still checks", async () => {
    const { issued, checked } = setup({
      left: 900,
      checks: [{ verified: false }],
    });
    type(field(), "01012345678");
    await press("send-button");
    await press("verify-button");
    expect(part("message").textContent).toContain("No text yet");
    await Bun.sleep(1100);
    expect(visible("text-draft")).toBe(false);
    expect(part("message").textContent).toContain("has passed");
    expect(visible("verify-button")).toBe(true);
    expect(part("send-button").textContent).toBe("Get a new code");
    await press("send-button");
    expect(issued).toHaveLength(2);
    expect(checked()).toBe(1);
  });

  test("explains a failure and names its code for the developer", async () => {
    setup({
      source: {
        issue: () =>
          Promise.reject(
            new OtpApiError({ code: "FORBIDDEN", status: 403, message: "x" }),
          ),
        verify: async () => ({ verified: false }),
      },
    });
    type(field(), "01012345678");
    await press("send-button");
    expect(part("message").textContent).toContain("not available on this site");
    expect(part("message").getAttribute("data-error")).toBe("FORBIDDEN");
    expect(part("send-button").textContent).toBe("Check my number by text");
  });

  test("keeps the keyboard on the screen when a button goes away", async () => {
    setup();
    type(field(), "01012345678");
    part("send-button").focus();
    await press("send-button");
    expect(document.activeElement).toBe(part("text-guide"));
    part("verify-button").focus();
    await press("verify-button");
    expect(document.activeElement).toBe(part("message"));
  });

  test("copies a value and says so", async () => {
    const written: string[] = [];
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          if (written.length) throw new Error("denied");
          written.push(value);
        },
      },
    });
    try {
      setup();
      type(field(), "01012345678");
      await press("send-button");
      await press("text-copy");
      expect(written).toEqual([body]);
      expect(part("message").textContent).toBe("Copied.");
      await press("text-copy");
      expect(part("message").textContent).toContain("Could not copy");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  test("follows the page language and takes your own wording", async () => {
    document.documentElement.lang = "ko";
    setup({ locale: "auto", messages: { start: "번호 확인하기" } });
    expect(part("text-context").textContent).toBe("Acme 문의 번호 확인");
    expect(part("send-button").textContent).toBe("번호 확인하기");
    type(field(), "01012345678");
    await press("send-button");
    document.documentElement.lang = "en";
    await settle();
    expect(part("text-guide").textContent).toContain("Scan the QR code");
  });

  test("removes everything it added", async () => {
    const phoneInput = document.createElement("input");
    phoneInput.value = "01012345678";
    const { container, states, issued } = setup({ phoneInput });
    const start = part("send-button");
    mounted?.destroy();
    const count = states.length;
    expect(container.childElementCount).toBe(0);
    type(phoneInput, "01012345679");
    // A press that was on its way when the screen went away asks for nothing.
    start.click();
    await settle();
    expect(issued).toHaveLength(0);
    expect(states).toHaveLength(count);
  });

  test("starts over when the form is reset to another number", async () => {
    const form = document.createElement("form");
    const phoneInput = document.createElement("input");
    phoneInput.setAttribute("value", "01011112222");
    form.append(phoneInput);
    document.body.append(form);
    const { states } = setup({ phoneInput });
    type(phoneInput, "01033334444");
    await press("send-button");
    await press("verify-button");
    expect(states.at(-1)?.phase).toBe("verified");
    form.reset();
    await Bun.sleep(5);
    expect(phoneInput.value).toBe("01011112222");
    expect(states.at(-1)).toMatchObject({
      phase: "idle",
      phoneNumber: undefined,
    });
  });

  test("leaves no number or code in the page once they are of no use", async () => {
    const { container } = setup();
    type(field(), "01011112222");
    await press("send-button");
    expect(container.innerHTML).toContain(body);
    await press("verify-button");
    expect(mounted?.getState().phase).toBe("verified");
    expect(container.innerHTML).not.toContain(body);
    expect(container.innerHTML).not.toContain("010-1111-2222");
    expect(container.querySelector("svg")).toBeNull();
    mounted?.reset();
    await press("send-button");
    expect(container.innerHTML).toContain(body);
    type(field(), "01011112223");
    expect(container.innerHTML).not.toContain(body);
  });

  test("waits as long as the API asks for", async () => {
    jest.useFakeTimers();
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    const busy = () =>
      new OtpApiError({
        code: "TOO_MANY_REQUESTS",
        status: 429,
        message: "x",
        retryAfterMs: 60_000,
      });
    try {
      let issues = 0;
      let checks = 0;
      setup({
        source: {
          issue: async () => {
            if (++issues === 1) throw busy();
            return {
              receiveExpiresAt: new Date(Date.now() + 120_000).toISOString(),
              action: { type: "compose_text", destination, body },
            };
          },
          verify: async () => {
            checks++;
            throw busy();
          },
        },
      });
      type(field(), "01012345678");
      const click = async (name: string): Promise<void> => {
        part(name).click();
        await flush();
      };
      await click("send-button");
      expect(part("send-button").getAttribute("aria-disabled")).toBe("true");
      jest.advanceTimersByTime(59_000);
      await click("send-button");
      expect(issues).toBe(1);
      jest.advanceTimersByTime(1_000);
      await click("send-button");
      expect(issues).toBe(2);
      await click("verify-button");
      jest.advanceTimersByTime(59_000);
      await click("verify-button");
      expect(checks).toBe(1);
      jest.advanceTimersByTime(1_000);
      await click("verify-button");
      expect(checks).toBe(2);
    } finally {
      mounted?.destroy();
      jest.useRealTimers();
    }
  });

  test("an answer for the number before says nothing about the new one", async () => {
    const answers: ((value: Check) => void)[] = [];
    setup({
      source: {
        issue: async () => ({
          receiveExpiresAt: new Date(Date.now() + 120_000).toISOString(),
          action: { type: "compose_text", destination, body },
        }),
        verify: () => new Promise((resolve) => answers.push(resolve)),
      },
    });
    type(field(), "01011112222");
    await press("send-button");
    await press("verify-button");
    type(field(), "01033334444");
    await press("send-button");
    answers[0]?.({ verified: false });
    await settle();
    expect(part("verify-button").getAttribute("aria-disabled")).toBe("false");
    expect(part("message").textContent).toBe("");
  });

  test("a late copy does not replace the result", async () => {
    let copied = (): void => {};
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            copied = resolve;
          }),
      },
    });
    try {
      setup();
      type(field(), "01012345678");
      await press("send-button");
      await press("text-copy");
      await press("verify-button");
      copied();
      await settle();
      expect(part("message").textContent).toBe("Your number is confirmed.");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  test("needs a service name", () => {
    expect(() => setup({ serviceName: " " })).toThrow(TypeError);
  });
});

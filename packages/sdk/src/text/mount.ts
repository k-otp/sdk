/**
 * The number check on a page, without a framework: the visitor's number, the
 * text to send (a QR code on a computer, a link to the messaging app on a
 * phone) and a button that checks it. It never sends or checks on its own.
 */
import type { OtpApiError } from "../core/errors";
import { TEXT_PHONE_NUMBER } from "../core/text";
import { formatOtpCountdown } from "../ui/countdown";
import {
  formatOtpMessage,
  type OtpLocale,
  type OtpLocaleOption,
  resolveOtpLocale,
  watchOtpDocumentLocale,
} from "../ui/messages";
import { formatOtpPhoneInput, parseOtpPhoneNumber } from "../ui/phone";
import {
  createTextFlow,
  type TextFlowState,
  type TextMessage,
  type TextPurpose,
  type TextSource,
} from "./flow";
import {
  TEXT_MESSAGES,
  type TextMessageKey,
  type TextMessageOverrides,
} from "./messages";
import { createQrCode } from "./qr";

export type TextVerificationOptions = {
  /** `createTextClient({ apiKey: "pk_..." })`, or functions that call your server. */
  source: TextSource;
  /** The name visitors know your service by. Shown with the purpose above the code. */
  serviceName: string;
  purpose: TextPurpose;
  /** The phone field of your form. Without it the screen has its own. */
  phoneInput?: HTMLInputElement | undefined;
  /** `ko` (default), `en`, or `"auto"` to follow `<html lang>`. */
  locale?: OtpLocaleOption | undefined;
  messages?: TextMessageOverrides | undefined;
  /**
   * Called after every change. `state.phase === "verified"` belongs to
   * `state.phoneNumber`; another number in the field starts over.
   */
  onChange?: ((state: TextFlowState) => void) | undefined;
};

export type TextVerification = {
  getState: () => TextFlowState;
  /** Starts over, for example after your form was sent. */
  reset: () => void;
  /** Removes the screen and its listeners. */
  destroy: () => void;
};

/** Pause after a check without a result, so nobody presses in a row. */
const PAUSE_MS = 3_000;
const MAX_PAUSE_MS = 30_000;
/** Modules of white space a QR reader needs around the code. */
const QUIET = 4;

const errorKey = (error: OtpApiError): TextMessageKey => {
  switch (error.code) {
    case "TOO_MANY_REQUESTS":
      return "error.busy";
    case "NETWORK_ERROR":
    case "TIMEOUT":
    case "ABORTED":
      return "error.network";
    case "UNAUTHORIZED":
    case "FORBIDDEN":
    case "PAYMENT_REQUIRED":
      return "error.refused";
    default:
      return "error.other";
  }
};

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  part: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.setAttribute("data-k-otp", part);
  node.append(...children);
  return node;
};

const button = (part: string): HTMLButtonElement => {
  const node = element("button", part);
  node.type = "button";
  return node;
};

/**
 * Leaves unchanged text alone, so a live region is read out only once, and
 * keeps a phone number on one line.
 */
const write = (node: Element, value: string): void => {
  if (node.textContent === value) return;
  node.replaceChildren(
    ...value.split(/(010-\d{4}-\d{4})/).map((text, index) => {
      if (index % 2 === 0) return text;
      const number = document.createElement("span");
      number.style.whiteSpace = "nowrap";
      number.textContent = text;
      return number;
    }),
  );
};

/** `hidden` alone loses to a `display` of the page's own style sheet. */
const show = (node: HTMLElement, visible: boolean): void => {
  node.hidden = !visible;
  node.style.display = visible ? "" : "none";
};

const smsLink = ({ destination, body }: TextMessage): string =>
  `sms:${destination}?body=${encodeURIComponent(body)}`;

const drawQr = (link: string): SVGSVGElement | undefined => {
  let rows: boolean[][];
  try {
    rows = createQrCode(link);
  } catch {
    return undefined; // Too long: the text can still be written by hand.
  }
  const make = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attributes: Record<string, string>,
  ): SVGElementTagNameMap[K] => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) {
      node.setAttribute(name, value);
    }
    return node;
  };
  const size = String(rows.length + 2 * QUIET);
  const svg = make("svg", {
    viewBox: `0 0 ${size} ${size}`,
    width: "200",
    height: "200",
    role: "img",
    "shape-rendering": "crispEdges",
  });
  // Black on white in every theme: readers expect it.
  svg.append(
    make("rect", { width: size, height: size, fill: "#fff" }),
    make("path", {
      fill: "#000",
      d: rows
        .flatMap((row, y) =>
          row.map((dark, x) =>
            dark ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : "",
          ),
        )
        .join(""),
    }),
  );
  return svg;
};

const isPhone = (): boolean =>
  typeof matchMedia === "function" &&
  matchMedia("(hover: none) and (pointer: coarse)").matches;

/**
 * Shows the number check in `container` and returns its handle. Browser only:
 * call it after the page (or the component) is on the screen, and `destroy()`
 * it when the container goes away.
 */
export const mountTextVerification = (
  container: Element,
  options: TextVerificationOptions,
): TextVerification => {
  const { purpose, phoneInput, onChange } = options;
  const serviceName = options.serviceName?.trim();
  if (!container)
    throw new TypeError("mountTextVerification needs an element.");
  if (!serviceName) throw new TypeError("`serviceName` is required.");

  const flow = createTextFlow(options.source);
  let locale: OtpLocale = resolveOtpLocale(options.locale);
  const t = (key: TextMessageKey, values?: Record<string, string>): string =>
    formatOtpMessage(
      options.messages?.[key] ?? TEXT_MESSAGES[locale][key],
      values,
    );

  const context = element("p", "text-context");
  const ownInput = phoneInput ? undefined : element("input", "phone-input");
  const input = phoneInput ?? (ownInput as HTMLInputElement);
  const label = element("span", "phone-label");
  // The label holds the field, so neither needs an id of its own.
  const field = element("label", "phone-field", label);
  if (ownInput) {
    ownInput.type = "tel";
    ownInput.autocomplete = "tel";
    ownInput.placeholder = "010-1234-5678";
    field.append(" ", ownInput);
  }
  const intro = element("p", "text-intro");
  const guide = element("p", "text-guide");
  guide.tabIndex = -1;
  const caution = element("p", "text-caution");
  const countdown = element("p", "countdown");
  const slot = element("div", "text-ways");
  const draft = element("div", "text-draft", guide, slot, caution, countdown);
  const checkButton = button("verify-button");
  const startButton = button("send-button");
  const status = element("p", "message");
  status.setAttribute("role", "status");
  status.tabIndex = -1;
  const root = element("div", "root", context);
  root.setAttribute("role", "group");
  if (ownInput) root.append(field);
  root.append(intro, draft, checkButton, startButton, status);

  /** An answer to the visitor's last press, until something else happens. */
  let notice: { key: TextMessageKey; error: boolean } | undefined;
  let shown: { message: TextMessage; locale: OtpLocale } | undefined;
  let phase = flow.getState().phase;
  let paused: ReturnType<typeof setTimeout> | undefined;

  const readNumber = (): string | undefined => {
    const { value } = parseOtpPhoneNumber(input.value);
    return value && TEXT_PHONE_NUMBER.test(value) ? value : undefined;
  };
  const display = (): string =>
    formatOtpPhoneInput(flow.getState().phoneNumber ?? "");

  /** The ways to send the text, the one that fits this device first. */
  const drawWays = (message: TextMessage): void => {
    const link = smsLink(message);
    const open = element("a", "text-open");
    open.href = link;
    open.textContent = t("open");
    const row = (key: "destination" | "body"): HTMLElement => {
      const name = element("span", "text-name");
      name.textContent = t(key);
      const value = element("code", "text-value");
      value.textContent = message[key];
      const copy = button("text-copy");
      copy.textContent = t("copy");
      copy.setAttribute("aria-label", `${t("copy")}: ${t(key)}`);
      copy.addEventListener("click", () => {
        const done = (copied: boolean) => (): void => {
          notice = { key: copied ? "copied" : "copyFailed", error: !copied };
          render();
        };
        // Refused without a permission or a secure page: the text can still
        // be selected.
        if (!navigator.clipboard) done(false)();
        else
          navigator.clipboard
            .writeText(message[key])
            .then(done(true), done(false));
      });
      return element("div", "text-row", name, " ", value, " ", copy);
    };
    const details = (key: TextMessageKey, ...children: Node[]): HTMLElement => {
      const summary = element("summary", "text-summary");
      summary.textContent = t(key);
      return element("details", "text-details", summary, ...children);
    };
    const svg = drawQr(link);
    svg?.setAttribute("aria-label", t("qr"));
    const qr = svg ? [element("div", "text-qr", svg)] : [];
    const rows = [row("body"), row("destination")];
    const phone = isPhone();
    write(
      guide,
      t(phone || !svg ? "guide.phone" : "guide.computer", { phone: display() }),
    );
    slot.replaceChildren(
      ...(phone || !svg
        ? [
            open,
            ...(svg ? [details("otherDevice", ...qr)] : []),
            details("manual", ...rows),
          ]
        : [...qr, details("manual", ...rows, open)]),
    );
  };

  const readStatus = (
    state: TextFlowState,
  ): [text: string, kind: "error" | "success" | "info"] => {
    if (notice) return [t(notice.key), notice.error ? "error" : "info"];
    if (state.phase === "verified") return [t("verified"), "success"];
    if (state.phase === "expired") return [t("expired"), "error"];
    if (state.error) return [t(errorKey(state.error)), "error"];
    if (state.phase !== "waiting") return ["", "info"];
    if (state.pending) return [t("pending", { phone: display() }), "info"];
    if (state.received) return [t("received"), "info"];
    return [state.remainingMs > 0 ? "" : t("timeUp"), "info"];
  };

  const render = (): void => {
    const state = flow.getState();
    const waiting = state.phase === "waiting" || state.phase === "checking";
    const sendable = waiting && state.message && state.remainingMs > 0;
    root.setAttribute("data-state", state.phase);
    root.toggleAttribute("data-issued", waiting);
    const title = t("context", {
      service: serviceName,
      purpose: t(`purpose.${purpose}`),
    });
    root.setAttribute("aria-label", title);
    write(context, title);
    write(label, t("phone"));
    write(intro, t("intro"));
    write(caution, t("caution"));
    write(
      countdown,
      t("remaining", { time: formatOtpCountdown(state.remainingMs) }),
    );
    if (
      sendable &&
      state.message &&
      (shown?.message !== state.message || shown.locale !== locale)
    ) {
      shown = { message: state.message, locale };
      drawWays(state.message);
    }

    const starting = state.phase === "starting";
    write(
      startButton,
      t(starting ? "starting" : state.phase === "idle" ? "start" : "restart"),
    );
    startButton.setAttribute("aria-disabled", String(starting));
    startButton.setAttribute("data-state", starting ? "loading" : "idle");
    const checking = state.phase === "checking";
    write(checkButton, t(checking ? "checking" : "check"));
    checkButton.setAttribute(
      "aria-disabled",
      String(checking || paused !== undefined),
    );
    checkButton.setAttribute("data-state", checking ? "loading" : "idle");

    show(intro, state.phase === "idle" || starting);
    show(draft, Boolean(sendable));
    show(checkButton, waiting);
    show(
      startButton,
      state.phase !== "verified" &&
        !checking &&
        !(waiting && (sendable || state.received)),
    );

    const [text, kind] = readStatus(state);
    write(status, text);
    status.setAttribute("data-state", kind);
    status.toggleAttribute("data-empty", !text);
    // Lets a developer see the API's answer behind the visitor's wording.
    if (state.error) status.setAttribute("data-error", state.error.code);
    else status.removeAttribute("data-error");

    // The pressed button is gone: keep the keyboard where the visitor is.
    const active = document.activeElement;
    if (active && root.contains(active) && active.closest("[hidden]")) {
      (sendable ? guide : status).focus();
    }
  };

  const onStart = (): void => {
    if (startButton.getAttribute("aria-disabled") === "true") return;
    const phoneNumber = readNumber();
    notice = phoneNumber ? undefined : { key: "phoneInvalid", error: true };
    if (phoneNumber) void flow.start({ phoneNumber, purpose });
    else {
      render();
      input.focus();
    }
  };
  const onCheck = async (): Promise<void> => {
    if (checkButton.getAttribute("aria-disabled") === "true") return;
    notice = undefined;
    const { phase: after, error } = await flow.check();
    if (after !== "waiting") return;
    clearTimeout(paused);
    paused = setTimeout(
      () => {
        paused = undefined;
        render();
      },
      Math.min(MAX_PAUSE_MS, Math.max(PAUSE_MS, error?.retryAfterMs ?? 0)),
    );
    render();
  };
  const reset = (): void => {
    notice = undefined;
    clearTimeout(paused);
    paused = undefined;
    flow.reset();
  };
  const onInput = (): void => {
    const { phoneNumber } = flow.getState();
    if (ownInput) ownInput.value = formatOtpPhoneInput(ownInput.value);
    if (phoneNumber ? readNumber() !== phoneNumber : notice) reset();
  };
  startButton.addEventListener("click", onStart);
  checkButton.addEventListener("click", () => void onCheck());
  input.addEventListener("input", onInput);

  const stop = flow.subscribe(() => {
    const state = flow.getState();
    if (state.phase !== phase) notice = undefined;
    phase = state.phase;
    render();
    onChange?.(state);
  });
  const stopLocale =
    options.locale === "auto"
      ? watchOtpDocumentLocale((next) => {
          locale = next;
          render();
        })
      : () => {};
  render();
  container.append(root);

  return {
    getState: flow.getState,
    reset,
    destroy() {
      stop();
      stopLocale();
      clearTimeout(paused);
      input.removeEventListener("input", onInput);
      flow.reset();
      root.remove();
    },
  };
};

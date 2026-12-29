/** Texts of the number check screen, Korean and English. */
import type { OtpLocale } from "../ui/messages";

const en = {
  "purpose.signup": "sign-up",
  "purpose.contact": "inquiry",
  context: "{service}: number check for your {purpose}",
  start: "Check my number by text",
  starting: "Getting a code...",
  intro:
    "You text a short code from your phone. Your carrier may charge for the text.",
  "guide.phone":
    "The button opens your messaging app. Send the text as it is, from {phone}.",
  "guide.computer":
    "Scan the QR code with your phone and send the text as it is, from {phone}.",
  open: "Open the messaging app",
  otherDevice: "Send it from another phone",
  manual: "Write the text yourself",
  qr: "QR code that opens a text message",
  body: "Message",
  destination: "Send to",
  copy: "Copy",
  copied: "Copied.",
  copyFailed: "Could not copy. Select the text and copy it yourself.",
  caution: "Never text a code that you received anywhere else.",
  remaining: "Time left {time}",
  timeUp:
    "The time to send the text has passed. If you sent it, press check. If not, get a new code.",
  check: "I sent the text, check it",
  checking: "Checking...",
  pending:
    "No text yet. Check that you sent it from {phone}, wait a moment and press again.",
  mismatch:
    "The text came from another number. Send it again from the phone with {phone}, then press again.",
  verified: "Your number is confirmed.",
  expired: "This code can no longer be used. Get a new one.",
  expiredMismatch:
    "The text came from another number, and the time has passed. Get a new code and send it from the phone whose number you entered.",
  restart: "Get a new code",
  phone: "Mobile number",
  phoneInvalid: "Enter a mobile number that starts with 010.",
  "error.busy": "There are many requests right now. Try again in a moment.",
  "error.network": "Check your connection and try again.",
  "error.refused": "Number checks are not available on this site right now.",
  "error.other": "The number cannot be checked right now. Try again shortly.",
} as const;

export type TextMessageKey = keyof typeof en;
export type TextMessageCatalog = Readonly<Record<TextMessageKey, string>>;
/** Your own wording for any of the texts, with the same `{name}` placeholders. */
export type TextMessageOverrides = Partial<TextMessageCatalog>;

const ko: TextMessageCatalog = {
  "purpose.signup": "회원가입",
  "purpose.contact": "문의",
  context: "{service} {purpose} 번호 확인",
  start: "문자로 번호 확인",
  starting: "코드를 준비하는 중...",
  intro:
    "휴대폰에서 짧은 코드를 문자로 보내면 번호를 확인합니다. 통신사 문자 요금이 나올 수 있습니다.",
  "guide.phone":
    "버튼을 누르면 문자 앱이 열립니다. {phone} 번호에서 내용을 바꾸지 말고 그대로 보내세요.",
  "guide.computer":
    "휴대폰으로 QR 코드를 스캔하고, {phone} 번호에서 내용을 바꾸지 말고 그대로 보내세요.",
  open: "문자 앱 열기",
  otherDevice: "다른 휴대폰으로 보내기",
  manual: "문자를 직접 작성하기",
  qr: "문자 작성 화면을 여는 QR 코드",
  body: "보낼 내용",
  destination: "받는 번호",
  copy: "복사",
  copied: "복사했습니다.",
  copyFailed: "복사하지 못했습니다. 직접 선택해서 복사하세요.",
  caution: "다른 곳에서 받은 코드는 절대 보내지 마세요.",
  remaining: "남은 시간 {time}",
  timeUp:
    "문자를 보낼 수 있는 시간이 지났습니다. 이미 보냈다면 확인을 누르고, 아니면 새 코드를 받으세요.",
  check: "문자를 보냈어요, 확인하기",
  checking: "확인하는 중...",
  pending:
    "아직 문자를 받지 못했습니다. {phone} 번호에서 보냈는지 확인하고 잠시 후 다시 누르세요.",
  mismatch:
    "다른 번호에서 문자가 왔습니다. {phone} 번호의 휴대폰에서 다시 보낸 뒤 누르세요.",
  verified: "번호를 확인했습니다.",
  expired: "더 이상 쓸 수 없는 코드입니다. 새 코드를 받으세요.",
  expiredMismatch:
    "다른 번호에서 문자가 왔고, 보낼 수 있는 시간이 지났습니다. 새 코드를 받아 입력한 번호의 휴대폰에서 보내세요.",
  restart: "새 코드 받기",
  phone: "휴대폰 번호",
  phoneInvalid: "010으로 시작하는 휴대폰 번호를 입력하세요.",
  "error.busy": "요청이 많습니다. 잠시 후 다시 시도하세요.",
  "error.network": "네트워크 연결을 확인하고 다시 시도하세요.",
  "error.refused": "지금은 이 사이트에서 번호를 확인할 수 없습니다.",
  "error.other": "지금은 번호를 확인할 수 없습니다. 잠시 후 다시 시도하세요.",
};

export const TEXT_MESSAGES: Readonly<Record<OtpLocale, TextMessageCatalog>> = {
  ko,
  en,
};

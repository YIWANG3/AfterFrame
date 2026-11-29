// A ChatGPT-plan failure, wherever it surfaced: a batch's error text from the
// sidecar ("chatgpt_usage_limit: …"), a rejected IPC call, a sign-in result's
// code. Each code has the user's sentence in annotation.json chatgpt.errors.

const CODES = new Set([
  "chatgpt_usage_limit",
  "chatgpt_signed_out",
  "chatgpt_not_eligible",
  "chatgpt_no_plan_permission",
  "chatgpt_declined",
  "chatgpt_sign_in_timeout",
  "chatgpt_sign_in_failed",
  "chatgpt_refresh_failed",
  "chatgpt_models_failed",
]);

export function chatgptErrorCode(text) {
  const match = /\b(chatgpt_[a-z_]+)\b/.exec(String(text || ""));
  return match && CODES.has(match[1]) ? match[1] : null;
}

// The sentence for `text` when it is a ChatGPT failure; `text` otherwise.
export function chatgptErrorMessage(t, text) {
  const code = chatgptErrorCode(text);
  return code ? t(`chatgpt.errors.${code}`, { ns: "annotation" }) : text;
}

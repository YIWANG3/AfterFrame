import { describe, expect, it } from "vitest";
import { annotationErrorMessage, chatgptErrorCode, chatgptErrorMessage } from "./chatgptError";
import en from "../i18n/locales/en/annotation.json";
import zh from "../i18n/locales/zh-CN/annotation.json";

const t = (key) => `t:${key}`;

describe("ChatGPT failures", () => {
  it("finds the code in a sidecar job's error, an IPC rejection and a bare code", () => {
    expect(chatgptErrorCode("chatgpt_usage_limit: Plan usage limit reached")).toBe("chatgpt_usage_limit");
    expect(chatgptErrorCode("Error invoking remote method 'workspace:annotation-start': Error: chatgpt_signed_out: Sign in")).toBe("chatgpt_signed_out");
    expect(chatgptErrorCode("chatgpt_declined")).toBe("chatgpt_declined");
  });

  it("leaves everything else alone", () => {
    expect(chatgptErrorCode("Anthropic API HTTP 401: bad key")).toBeNull();
    expect(chatgptErrorCode("chatgpt_sign_in_cancelled")).toBeNull();
    expect(chatgptErrorCode(undefined)).toBeNull();
    expect(chatgptErrorMessage(t, "HTTP 500")).toBe("HTTP 500");
  });

  it("words a known code from annotation.json", () => {
    expect(chatgptErrorMessage(t, "chatgpt_usage_limit: x")).toBe("t:chatgpt.errors.chatgpt_usage_limit");
  });

  it("every code it recognises has a sentence in both languages", () => {
    const codes = Object.keys(en.chatgpt.errors);
    expect(Object.keys(zh.chatgpt.errors).sort()).toEqual([...codes].sort());
    for (const code of codes) expect(chatgptErrorCode(code), code).toBe(code);
    for (const code of ["chatgpt_usage_limit", "chatgpt_signed_out", "chatgpt_not_eligible", "chatgpt_no_plan_permission"]) {
      expect(codes).toContain(code);
    }
  });
});

describe("why a photo got no annotation", () => {
  // Takes the first key that there is, as i18next does with a list of them.
  const said = (key) => [].concat(key).map((one) => one.split(".").reduce((at, name) => at?.[name], en)).find(Boolean);

  it("finds the code in a job's error and in an IPC rejection", () => {
    expect(annotationErrorMessage(said, "annotation_key: HTTP 401")).toBe(en.errors.annotation_key);
    expect(annotationErrorMessage(said, "Error invoking remote method 'workspace:annotate-asset': Error: annotation_slow")).toBe(en.errors.annotation_slow);
    expect(annotationErrorMessage(said, "chatgpt_signed_out: x")).toBe(en.chatgpt.errors.chatgpt_signed_out);
  });

  it("never shows any other text", () => {
    for (const text of ["Traceback (most recent call last): run_annotation_job sk-made-up", "annotation_unheard_of: x", "", undefined]) {
      expect(annotationErrorMessage(said, text)).toBe(en.errors.annotation_failed);
    }
    expect(Object.keys(zh.errors)).toEqual(Object.keys(en.errors));
  });
});

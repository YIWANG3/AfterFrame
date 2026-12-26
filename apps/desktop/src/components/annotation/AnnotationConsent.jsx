import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { annotationRecipient, recipientLabel } from "../../../shared/annotationRecipient.mjs";
import api from "../../api";
import { Button, Modal } from "../../ui";
import { chatgptErrorCode, chatgptErrorMessage } from "../../utils/chatgptError";
import { TOP_LAYER_ATTR } from "../../utils/topLayer";

export default function AnnotationConsent({ request, suspended, onClose, onConnect, pokeJobs }) {
  const { t } = useTranslation("annotation");
  const { catalogPath, payload, single } = request;
  const [review, setReview] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [trial, setTrial] = useState(null);
  const [sample, setSample] = useState(null);
  const mounted = useRef(false);
  const started = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (suspended) return undefined;
    let live = true;
    async function load() {
      setError("");
      setReview(null);
      const settings = await api.getAnnotationSettings();
      if (!live) return;
      const provider = annotationRecipient(settings);
      if (!provider && (settings?.provider || settings?.providers?.length)) {
        setReview({ provider: null, saved: true });
        return;
      }
      if (provider?.type === "chatgpt" && api.has("getChatgptStatus")) {
        const account = await api.getChatgptStatus();
        if (!live) return;
        if (!account?.signedIn || !account.planUsage) {
          setReview({ provider: null });
          setError(t(account?.signedIn ? "chatgpt.errors.chatgpt_no_plan_permission" : "chatgpt.errors.chatgpt_signed_out"));
          return;
        }
        provider.account = account.email || null;
      }
      const targets = sample ? { ...payload, assetIds: payload.assetIds.filter((id) => id !== sample.id) } : payload;
      const result = !provider || single ? { count: 1 } : await api.countAnnotationTargets({ ...targets, catalogPath, review: true });
      if (live) setReview({ provider, recipient: provider && recipientLabel(provider), targets, ...result });
    }
    void load().catch(() => { if (live) setError(t("consent.failed")); });
    return () => { live = false; };
  }, [attempt, catalogPath, payload, sample, single, suspended, t]);

  useEffect(() => {
    if (!trial) return undefined;
    let live = true;
    let timer;
    async function poll() {
      try {
        const job = await api.getAnnotationJobStatus();
        if (!live) return;
        if (job?.jobId !== trial.jobId) throw new Error();
        if (job.active) {
          timer = setTimeout(poll, 900);
          return;
        }
        if (job.status !== "succeeded" || job.result?.succeeded !== 1) throw new Error();
        const annotation = await api.getAnnotation(trial.id);
        if (!live) return;
        if (!annotation) throw new Error();
        setReview(null);
        setSample({ id: trial.id, text: annotation.caption || "", tags: annotation.ai_tags || [] });
      } catch {
        if (live) setError(t("consent.sampleFailed"));
      }
      if (live) setTrial(null);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [trial, t]);

  async function send(one = false) {
    if (started.current || trial || !review?.provider || !review.count) return;
    started.current = true;
    setSending(true);
    setError("");
    try {
      const approval = { catalogPath, provider: review.provider, scope: one ? review.firstScope : review.scope };
      if (single) {
        onClose();
        await single(approval);
        return;
      }
      const status = await api.startAnnotationJob({
        ...review.targets, approval, ...(one ? { assetIds: [review.firstId] } : {}),
      });
      if (!mounted.current) return;
      if (!status?.jobId) throw new Error();
      pokeJobs({ jobId: status.jobId, jobType: "annotation" });
      if (one) setTrial({ jobId: status.jobId, id: review.firstId });
      else onClose();
    } catch (reason) {
      if (mounted.current) {
        const message = reason?.message;
        setError(chatgptErrorCode(message) ? chatgptErrorMessage(t, message)
          : t(/Annotation in progress/.test(message) ? "consent.busy" : "consent.failed"));
      }
    } finally {
      started.current = false;
      if (mounted.current) setSending(false);
    }
  }

  if (suspended) return null;
  const provider = review?.provider;
  const canSend = provider && review.count > 0 && !error && !trial;
  const title = t("consent.title");
  return (
    <Modal portal z="confirm" onClose={sending ? undefined : onClose} size="w-full max-w-[420px]"
      cardProps={{ role: "dialog", "aria-label": title, "data-testid": "annotation-consent", [TOP_LAYER_ATTR]: "true" }}>
      <div className="max-h-[88vh] space-y-3 overflow-auto p-4 text-xs leading-relaxed text-muted">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-text"><Sparkles size={16} />{title}</h2>
        {error ? <p role="alert">{error}</p> : trial ? <p role="status">{t("consent.working")}</p>
          : !review ? <p role="status">{t("consent.checking")}</p>
            : !provider ? <p>{t(review.saved ? "consent.inactive" : "consent.connectHint")}</p>
              : !review.count ? <p>{t(payload.onlyMissing ? "job.allAnnotated" : "job.noEligible")}</p> : (
                <>
                  {sample && <div className="rounded-lg bg-[var(--fill-2)] p-3" data-testid="annotation-sample">
                    <p className="font-medium text-text">{t("consent.sample")}</p>
                    <p>{sample.text}</p>
                    <p>{sample.tags.join(" · ")}</p>
                  </div>}
                  <p className="break-words font-medium text-text">{t("consent.recipient", { name: review.recipient, count: review.count })}</p>
                  <p>{t("consent." + (single ? "single" : Array.isArray(payload.collectionId) ? "collections" : payload.scope))} {t(payload.onlyMissing ? "consent.missing" : "consent.replace")}</p>
                  <p>{t(api.capabilities.web ? "consent.webPrivacy" : "consent.privacy")}</p>
                  <p>{t(provider.type === "chatgpt" ? "consent.plan" : "consent.fees")} {t("consent.once")}</p>
                </>
              )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" autoFocus disabled={sending} onClick={onClose}>{t(trial ? "consent.hide" : "consent.cancel")}</Button>
          {error && <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>{t("consent.retry")}</Button>}
          {!trial && (provider || error || review?.saved) && <Button size="sm" disabled={sending} variant="ghost"
            onClick={() => onConnect(null)}>{t("consent.change")}</Button>}
          {review && !provider && !review.saved && !error && !trial && <>
            <Button size="sm" onClick={() => onConnect("anthropic")}>{t("consent.connect")}</Button>
            {api.has("signInChatgpt") && <Button size="sm" variant="primary"
              onClick={() => onConnect("chatgpt")}>{t("consent.chatgpt")}</Button>}
          </>}
          {canSend && payload.scope === "selection" && !sample && review.count > 1 && review.firstScope && (
            <Button size="sm" disabled={sending} onClick={() => send(true)}>{t("consent.try")}</Button>
          )}
          {canSend && <Button size="sm" variant="primary" disabled={sending} onClick={() => send()}>
            {t("consent.send", { count: review.count })}
          </Button>}
        </div>
      </div>
    </Modal>
  );
}

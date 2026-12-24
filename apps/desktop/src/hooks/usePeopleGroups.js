import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";

// Shared people state for the wall (PeopleView) and the right-hand
// PeopleInspector. Corrections patch the list in place — resorting only
// happens on load(), so naming a person never makes their tile jump away
// under the cursor.
export default function usePeopleGroups({ pushToast, enabled, catalogKey, settingsOpen = false, peopleJobActive = false }) {
  const { t } = useTranslation("nav");
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [scan, setScan] = useState({ active: false, progress: 0, result: null });
  const scanWasActive = useRef(false);
  const generationRef = useRef(0);
  // Face-model state (app-level, not per-catalog). null = unknown.
  const [modelState, setModelState] = useState(null);

  useEffect(() => () => { generationRef.current += 1; }, []);

  // People are per-catalog state. Switching catalogs must drop everything —
  // group ids, names and cover paths from the old library are meaningless
  // (and their previews unreadable) in the new one.
  useEffect(() => {
    generationRef.current += 1;
    setGroups([]);
    setLoading(false);
    setLoaded(false);
    setFailed(false);
    setSelectedId(null);
    setScan({ active: false, progress: 0, result: null });
    scanWasActive.current = false;
  }, [catalogKey]);

  const load = useCallback(async () => {
    const generation = generationRef.current;
    setLoading(true);
    setFailed(false);
    try {
      const rows = await api.listPeopleGroups();
      if (generation !== generationRef.current) return;
      setGroups(Array.isArray(rows) ? rows : []);
    } catch (error) {
      if (generation !== generationRef.current) return;
      console.warn("[usePeopleGroups] list failed", error);
      setGroups([]);
      setFailed(true);
    } finally {
      if (generation === generationRef.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, []);

  useEffect(() => {
    if (enabled && !loaded && !loading) void load();
  }, [enabled, loaded, loading, load]);

  const pollStatus = useCallback(async ({ reloadWall = false } = {}) => {
    const generation = generationRef.current;
    try {
      const status = await api.getPeopleIndexStatus();
      if (generation !== generationRef.current || !status) return;
      const active = !!status.active;
      setScan({ active, progress: Number(status.progress) || 0, result: status.result || null });
      // The job re-clusters periodically mid-scan; refresh the wall every
      // few ticks so newly found people appear while it runs.
      if (active && reloadWall) void load();
      if (scanWasActive.current && !active) {
        // A silent failure looks identical to "scan changed nothing" — say why.
        if (status.status === "failed") {
          pushToast?.({
            title: t("people.scanFailed"),
            message: status.error || "",
            ttl: 8000,
            tone: "error",
          });
        }
        void load();
      }
      scanWasActive.current = active;
    } catch { /* job status is advisory */ }
  }, [load, pushToast, t]);

  // Check scan status once on entering the view, switching catalogs, closing
  // Settings (a scan may have started there), or when the job poller sees a
  // people job start or end. No timer runs while idle (review C3).
  useEffect(() => {
    if (!enabled || settingsOpen) return undefined;
    if (peopleJobActive) scanWasActive.current = true;
    void pollStatus();
    return undefined;
  }, [enabled, catalogKey, settingsOpen, peopleJobActive, pollStatus]);

  // Poll every 2 s only while a scan is actually active.
  useEffect(() => {
    if (!enabled || (!scan.active && !peopleJobActive)) return undefined;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      void pollStatus({ reloadWall: ticks % 5 === 0 });
    }, 2000);
    return () => clearInterval(timer);
  }, [enabled, scan.active, peopleJobActive, pollStatus]);

  const patch = useCallback((groupId, changes) => {
    setGroups((current) => current.map((group) => (
      group.group_id === groupId ? { ...group, ...changes } : group
    )));
  }, []);

  const remove = useCallback((groupId) => {
    setGroups((current) => current.filter((group) => group.group_id !== groupId));
    setSelectedId((current) => (current === groupId ? null : current));
  }, []);

  const removeMany = useCallback((groupIds) => {
    const removed = new Set(groupIds);
    setGroups((current) => current.filter((group) => !removed.has(group.group_id)));
    setSelectedId((current) => (removed.has(current) ? null : current));
  }, []);

  const run = useCallback(async (action, failTitle) => {
    try {
      return await action();
    } catch (error) {
      pushToast?.({ title: failTitle, message: error?.message || String(error), ttl: 6000, tone: "error" });
      throw error;
    }
  }, [pushToast]);

  const rename = useCallback((groupId, name) => run(async () => {
    const updated = await api.renamePeopleGroup({ groupId, name });
    patch(groupId, { name: updated?.name ?? name, state: updated?.state ?? "confirmed" });
  }, t("people.renameFailed")), [patch, run, t]);

  const merge = useCallback((sourceGroupId, targetGroupId) => run(async () => {
    const target = await api.mergePeopleGroups({ sourceGroupId, targetGroupId });
    remove(sourceGroupId);
    if (target?.group_id) patch(target.group_id, { face_count: target.face_count, name: target.name, state: target.state });
  }, t("people.mergeFailed")), [patch, remove, run, t]);

  const mergeMany = useCallback((sourceGroupIds, targetGroupId, toastTitle) => run(async () => {
    const ids = [...new Set(sourceGroupIds)].filter((id) => id && id !== targetGroupId);
    if (!ids.length) return null;
    let target = null;
    for (const sourceGroupId of ids) {
      target = await api.mergePeopleGroups({ sourceGroupId, targetGroupId });
      remove(sourceGroupId);
      if (target?.group_id) patch(target.group_id, { face_count: target.face_count, name: target.name, state: target.state });
    }
    if (toastTitle) pushToast?.({ title: toastTitle, ttl: 3500 });
    return target;
  }, t("people.mergeFailed")), [patch, pushToast, remove, run, t]);

  // "Delete" is intentionally a persistent ignore, not a destructive erase.
  // The sidecar keeps the group's memberships as a user decision, so future
  // clustering passes skip these faces instead of recreating the same group.
  const deleteGroup = useCallback((groupId) => run(async () => {
    await api.setPeopleGroupState({ groupId, state: "ignored" });
    remove(groupId);
    pushToast?.({ title: t("people.deleted"), ttl: 3500 });
  }, t("people.deleteFailed")), [pushToast, remove, run, t]);

  const deleteGroups = useCallback((groupIds) => run(async () => {
    const ids = [...new Set(groupIds)].filter(Boolean);
    await api.setPeopleGroupsState({ groupIds: ids, state: "ignored" });
    removeMany(ids);
    pushToast?.({ title: t("people.deletedCount", { count: ids.length }), ttl: 3500 });
  }, t("people.deleteFailed")), [pushToast, removeMany, run, t]);

  const launchScan = useCallback(async (includePetsOnce) => {
    const generation = generationRef.current;
    const status = await api.startPeopleIndex({ catalogPath: catalogKey, includePetsOnce });
    if (generation !== generationRef.current || status?.busy) return status;
    if (status) {
      const active = !!status.active;
      if (status.jobId) window.dispatchEvent(new CustomEvent("people-index:started", { detail: status }));
      scanWasActive.current = active;
      setScan({ active, progress: Number(status.progress) || 0, result: status.result || null });
      if (!active && status.status === "succeeded") void load();
    }
    return status;
  }, [catalogKey, load]);

  const startScan = useCallback(() => run(() => launchScan(false), t("people.scanFailed")), [launchScan, run, t]);
  const startPetScan = useCallback(() => launchScan(true), [launchScan]);
  const latestSettings = useRef(0);
  const refreshModelState = useCallback(async () => {
    const request = ++latestSettings.current;
    try {
      const next = await api.getPeopleSettings();
      if (request === latestSettings.current) setModelState(next || null);
      return next || null;
    } catch {
      return null;
    }
  }, []);

  // Settings may have chosen a model or turned pets on: look again each time
  // it closes, or the wall keeps showing the state from before.
  useEffect(() => {
    if (enabled && !settingsOpen) void refreshModelState();
  }, [enabled, catalogKey, settingsOpen, refreshModelState]);

  // Single scan entry: re-checks the live model state (a model may have been
  // chosen in Settings since we last looked). The scan buttons are disabled
  // while no model is available, so this only guards a stale click. Falls
  // through to startScan when the state can't be read — its own error toast
  // explains the failure.
  const requestScan = useCallback(async () => {
    const generation = generationRef.current;
    const state = await refreshModelState();
    if (generation !== generationRef.current || (state && !state.activeModelKey)) return;
    await startScan().catch(() => {});
  }, [refreshModelState, startScan]);

  const selectedGroup = groups.find((group) => group.group_id === selectedId) || null;

  return {
    groups,
    loading,
    failed,
    load,
    selectedGroup,
    selectedId,
    select: setSelectedId,
    rename,
    merge,
    mergeMany,
    deleteGroup,
    deleteGroups,
    scan,
    modelState,
    refreshModelState,
    startScan,
    startPetScan,
    requestScan,
    modelMissing: !!modelState && !modelState.activeModelKey,
    // The macOS the built-in model needs, when this Mac is older; else null.
    modelNeedsMacOS: modelState?.builtInNeedsMacOS || null,
    // Pets will be found by the next scan: on, with a model to run.
    petModelMissing: !!modelState?.pets?.enabled && !modelState.pets.activeModelKey,
    petsReady: !!modelState?.pets?.enabled && !!modelState?.pets?.activeModelKey,
  };
}

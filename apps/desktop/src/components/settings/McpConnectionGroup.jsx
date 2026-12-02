import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, Copy, ExternalLink } from "lucide-react";
import api from "../../api";
import { Group, FieldRow, Callout, SecondaryButton } from "./SettingsPrimitives";

const DOCS_URL = "https://github.com/YIWANG3/AfterFrame/blob/main/docs/agent-native-mcp.md";

const STATUS_DOT = {
  running: "bg-success",
  starting: "bg-muted2",
  port_in_use: "bg-warn",
  error: "bg-warn",
};

// Claude Code and Cursor speak streamable HTTP natively. Claude Desktop's
// config is stdio-only, so it needs the mcp-remote bridge (and Node).
function snippetsFor(url, name) {
  const json = (server) => JSON.stringify({ mcpServers: { [name]: server } }, null, 2);
  return [
    { id: "claudeCode", code: `claude mcp add --transport http ${name} ${url}` },
    { id: "json", code: json({ type: "http", url }) },
    { id: "claudeDesktop", code: json({ command: "npx", args: ["-y", "mcp-remote", url] }) },
  ];
}

function Snippet({ id, code, label, hint }) {
  const { t } = useTranslation("settings");
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    await api.copyText(code);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <FieldRow stack label={label} hint={hint}>
      <div className="relative">
        <pre
          data-mcp-snippet={id}
          className="overflow-x-auto rounded-md bg-app px-3 py-2.5 pr-20 font-mono text-[11px] leading-relaxed text-text"
        >{code}</pre>
        <button
          type="button"
          onClick={copy}
          className="absolute right-1.5 top-1.5 inline-flex h-6 items-center gap-1 rounded bg-[var(--fill-2)] px-2 text-[11px] text-text transition-colors hover:bg-[var(--fill-3)]"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? t("integrations.mcpCopied") : t("integrations.mcpCopy")}
        </button>
      </div>
    </FieldRow>
  );
}

// What the hint under a client says; electron/ipc/agentClients.js has the
// states. note: what this panel just did ("added", or "copied" a command).
function clientHint(t, client, note) {
  const paths = { config: client.configPath, skill: client.skillPath, entry: client.entry };
  const key = (k) => t(`integrations.agentClients.${k}`, paths);
  if (client.failed) return t("integrations.agentClients.failed", { ...paths, error: client.failed });
  if (note === "copied") return key("copied");
  switch (client.state) {
    case "missing": return key("missing");
    case "error": return key(client.error === "unsupported" ? "unsupported" : client.error === "invalid" ? "invalid" : "unreadable");
    case "absent": return key(client.cli === false ? "noCli" : "absent");
    case "added": return note === "added" ? key("addedNew") : `${client.configPath} · ${client.skillPath}`;
    default:
      if (client.cli === false && client.mcp !== "added") return key("noCli");
      if (client.mcp === "outdated") return key("outdated");
      if (client.mcp === "absent") return key("skillOnly");
      if (client.skill === "modified") return key("skillModified");
      return key(client.skill === "outdated" ? "skillOutdated" : "connectedNoSkill");
  }
}

function AgentClientRow({ client, busy, note, onSet }) {
  const { t } = useTranslation("settings");
  // Claude Code without its command: the button copies the command for a
  // terminal (and still installs or removes the skill).
  const addCopy = client.cli === false ? client.command : null;
  const removeCopy = client.cli === false ? client.removeCommand : null;
  const action = (enabled, label, copy) => (
    <SecondaryButton disabled={busy} onClick={() => onSet(client.id, enabled, copy || null)}>{label}</SecondaryButton>
  );
  const addLabel = addCopy ? t("integrations.agentClients.copyCommand")
    : t(`integrations.agentClients.${client.state === "absent" ? "add" : "update"}`);
  return (
    <FieldRow data-agent-client={client.id} data-agent-state={client.state} label={client.label} hint={clientHint(t, client, note)}>
      {(client.state === "absent" || client.state === "partial") && action(true, addLabel, addCopy)}
      {client.state === "added" && (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
          <Check className="h-3.5 w-3.5 text-success" />
          {t("integrations.agentClients.added")}
        </span>
      )}
      {(client.state === "added" || client.state === "partial") && action(false, t("integrations.agentClients.remove"), removeCopy)}
    </FieldRow>
  );
}

// One click puts AfterFrame's server and skill into an agent client's own
// config; the snippets below stay for every other client.
function AgentClients() {
  const [clients, setClients] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notes, setNotes] = useState({});
  const [failed, setFailed] = useState({});
  const busyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (busyRef.current) return;
      Promise.resolve(api.getAgentClients?.()).then((list) => { if (alive && Array.isArray(list)) setClients(list); }).catch(() => {});
    };
    load();
    // Back from a terminal (or from the client itself): show what the files say now.
    const onFocus = () => {
      setNotes((prev) => Object.fromEntries(Object.entries(prev).filter(([, note]) => note !== "copied")));
      load();
    };
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, []);

  async function set(id, enabled, copy) {
    setBusy(id);
    busyRef.current = true;
    setFailed((prev) => ({ ...prev, [id]: null }));
    try {
      if (copy) await api.copyText(copy);
      const list = await api.setAgentClient(id, enabled);
      if (Array.isArray(list)) setClients(list);
      setNotes((prev) => ({ ...prev, [id]: copy ? "copied" : enabled ? "added" : null }));
    } catch (err) {
      setFailed((prev) => ({ ...prev, [id]: String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") }));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  if (!clients?.length) return null;
  return clients.map((client) => (
    <AgentClientRow
      key={client.id}
      client={failed[client.id] ? { ...client, failed: failed[client.id] } : client}
      busy={busy !== null}
      note={notes[client.id]}
      onSet={set}
    />
  ));
}

export default function McpConnectionGroup() {
  const { t } = useTranslation("settings");
  const [info, setInfo] = useState(null);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.resolve(api.getMcpStatus?.()).then((next) => { if (alive && next) setInfo(next); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!info) return null;
  const running = info.status === "running";

  return (
    <Group title={t("integrations.mcpTitle")} subtitle={t("integrations.mcpSubtitle")}>
      <FieldRow
        label={
          <span className="inline-flex items-center gap-2" data-mcp-status={info.status}>
            <span className={`h-2 w-2 rounded-full ${STATUS_DOT[info.status] || STATUS_DOT.error}`} />
            {t(`integrations.mcpStatus.${info.status}`, { defaultValue: t("integrations.mcpStatus.error") })}
          </span>
        }
        hint={running ? t("integrations.mcpRunningHint", { url: info.url, count: info.toolCount }) : null}
      >
        <button
          type="button"
          onClick={() => api.openExternal(DOCS_URL)}
          className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
        >
          {t("integrations.mcpDocs")}
          <ExternalLink className="h-3 w-3" />
        </button>
      </FieldRow>

      {!running && info.status !== "starting" && (
        <div className="py-3">
          <Callout tone="warn">
            {info.status === "port_in_use"
              ? t("integrations.mcpPortInUseHint", { port: info.port })
              : t("integrations.mcpErrorHint", { error: info.error || "" })}
          </Callout>
        </div>
      )}

      {running && <AgentClients />}

      {running && (
        <div className="border-b border-border/50 py-3 last:border-b-0">
          <button
            type="button"
            aria-expanded={manual}
            onClick={() => setManual((open) => !open)}
            className="inline-flex items-center gap-1 text-[12px] text-text"
          >
            <ChevronRight className={`h-3.5 w-3.5 text-muted transition-transform ${manual ? "rotate-90" : ""}`} />
            {t("integrations.mcpManual")}
          </button>
        </div>
      )}

      {running && manual && snippetsFor(info.url, info.name || "afterframe").map((s) => (
        <Snippet
          key={s.id}
          id={s.id}
          code={s.code}
          label={t(`integrations.mcpSnippets.${s.id}.label`)}
          hint={t(`integrations.mcpSnippets.${s.id}.hint`)}
        />
      ))}
    </Group>
  );
}

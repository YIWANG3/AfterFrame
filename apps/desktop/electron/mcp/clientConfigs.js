// The text edits behind Settings → Integrations' one-click agent setup: put
// AfterFrame's MCP server into an agent client's config file, or take it out,
// and touch nothing else in the file. Pure functions over the file's text; the
// reading, writing and the list of clients are in ../ipc/agentClients.js.
//
// An entry counts as AfterFrame's when it has our name or points at our URL:
// someone who registered the server by hand under another name (afterframe-prod,
// say) is already set up, and Remove takes that one out too.
//
// Two formats:
//   JSON  Claude Code's ~/.claude.json and Cursor's ~/.cursor/mcp.json, both
//         { mcpServers: { name: entry } }. Re-serialised with two-space
//         indentation, which is how both clients write them.
//   TOML  Codex's ~/.codex/config.toml, [mcp_servers.name] tables. Edited by
//         line, never re-serialised, so the user's comments, order and spacing
//         stay as they were. A layout this cannot edit safely (the server
//         defined inline or by dotted keys) is reported, not guessed at.

class ConfigError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

// ── JSON ──

function parseJsonConfig(text) {
  if (text == null || !text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ConfigError("invalid", err.message);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new ConfigError("invalid", "not a JSON object");
  const servers = data.mcpServers;
  if (servers !== undefined && (!servers || typeof servers !== "object" || Array.isArray(servers))) {
    throw new ConfigError("invalid", "mcpServers is not an object");
  }
  return data;
}

function jsonServers(data) {
  return Object.entries(data.mcpServers || {}).map(([name, entry]) => ({
    name,
    url: entry && typeof entry === "object" && typeof entry.url === "string" ? entry.url : null,
  }));
}

function serialiseJson(data, previous) {
  // Keep a trailing newline if the file had one (or is new).
  const newline = !previous?.trim() || previous.endsWith("\n") ? "\n" : "";
  return JSON.stringify(data, null, 2) + newline;
}

// ── TOML (Codex) ──

// Splits a table header's key path: `mcp_servers."my server".env` →
// ["mcp_servers", "my server", "env"].
function parseKeyPath(source) {
  const parts = [];
  let i = 0;
  while (i < source.length) {
    while (source[i] === " " || source[i] === "\t") i += 1;
    let key = "";
    if (source[i] === '"' || source[i] === "'") {
      const quote = source[i];
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (quote === '"' && source[i] === "\\" && i + 1 < source.length) {
          key += source[i + 1];
          i += 2;
        } else {
          key += source[i];
          i += 1;
        }
      }
      i += 1;
    } else {
      while (i < source.length && /[A-Za-z0-9_-]/.test(source[i])) {
        key += source[i];
        i += 1;
      }
    }
    parts.push(key);
    while (source[i] === " " || source[i] === "\t") i += 1;
    if (source[i] !== ".") break;
    i += 1;
  }
  return parts;
}

// One pass over the lines that knows which of them are table headers. A line
// starting with "[" is a header only outside multi-line strings and arrays
// (an array of arrays can put "[1, 2]" at the start of a line).
function scanToml(text) {
  const lines = text.split("\n");
  const headers = []; // { line, path }
  const keyLines = []; // { line, table (path of the table it is in), key }
  let multiline = null; // '"""' or "'''" while inside one
  let depth = 0; // open [ of a value spanning lines
  let table = [];
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    let i = 0;
    if (!multiline && depth === 0) {
      const header = /^\s*\[\[?\s*([^\]]*?)\s*\]\]?\s*(#.*)?$/.exec(line);
      if (header && /^\s*\[/.test(line)) {
        table = parseKeyPath(header[1]);
        headers.push({ line: n, path: table });
        continue;
      }
      const key = /^\s*((?:"[^"]*"|'[^']*'|[A-Za-z0-9_-]+)(?:\s*\.\s*(?:"[^"]*"|'[^']*'|[A-Za-z0-9_-]+))*)\s*=/.exec(line);
      if (key) {
        keyLines.push({ line: n, table, key: parseKeyPath(key[1]) });
        i = key[0].length;
      }
    }
    // Walk the rest of the line for strings, comments and brackets.
    while (i < line.length) {
      if (multiline) {
        const end = line.indexOf(multiline, i);
        if (end === -1) break;
        i = end + 3;
        multiline = null;
        continue;
      }
      const ch = line[i];
      if (ch === "#") break;
      if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
        multiline = line.slice(i, i + 3);
        i += 3;
        continue;
      }
      if (ch === '"' || ch === "'") {
        i += 1;
        while (i < line.length && line[i] !== ch) i += ch === '"' && line[i] === "\\" ? 2 : 1;
        i += 1;
        continue;
      }
      if (ch === "[") depth += 1;
      else if (ch === "]") depth = Math.max(0, depth - 1);
      i += 1;
    }
  }
  return { lines, headers, keyLines };
}

const isBlank = (line) => !line.trim();
const isComment = (line) => /^\s*#/.test(line);

// The [mcp_servers.<name>] tables, each with its sub-tables' line ranges and
// the url it sets. A table's range ends at its last key line, so the comment
// that introduces the next table stays with that table.
function tomlServers(text) {
  const scan = scanToml(text);
  const servers = new Map();
  scan.headers.forEach((header, index) => {
    const [root, name] = header.path;
    if (root !== "mcp_servers" || name === undefined) return;
    const next = index + 1 < scan.headers.length ? scan.headers[index + 1].line : scan.lines.length;
    let last = header.line;
    for (let n = header.line + 1; n < next; n += 1) {
      if (!isBlank(scan.lines[n]) && !isComment(scan.lines[n])) last = n;
    }
    if (!servers.has(name)) servers.set(name, { name, url: null, ranges: [] });
    const server = servers.get(name);
    server.ranges.push([header.line, last]);
    if (header.path.length === 2) {
      for (let n = header.line + 1; n <= last; n += 1) {
        const url = /^\s*url\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(scan.lines[n]);
        if (url) server.url = url[1] ?? url[2];
      }
    }
  });
  return { scan, servers: [...servers.values()] };
}

// The server defined some other way than its own table: inline under
// [mcp_servers], by dotted keys at the root, or mcp_servers as one inline
// table. Editing around those by line could leave invalid TOML.
function tomlInlineDefinition(scan, name) {
  return scan.keyLines.some(({ table, key }) => {
    if (table.length === 0) return key[0] === "mcp_servers" && (key.length === 1 || key[1] === name);
    return table.length === 1 && table[0] === "mcp_servers" && key[0] === name;
  });
}

function removeRanges(lines, ranges) {
  const out = [...lines];
  // Back to front, so earlier indices stay valid.
  for (const [start, end] of [...ranges].sort((a, b) => b[0] - a[0])) {
    let s = start;
    let e = end;
    while (e + 1 < out.length && isBlank(out[e + 1])) e += 1;
    // Removing the last table: also drop the blank lines that led up to it.
    if (e + 1 >= out.length) while (s > 0 && isBlank(out[s - 1])) s -= 1;
    out.splice(s, e - s + 1);
  }
  return out;
}

const tomlKey = (name) => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name));

function joinLines(lines) {
  const text = lines.join("\n");
  if (!text.trim()) return "";
  return text.endsWith("\n") ? text : `${text}\n`;
}

// ── Both formats ──

const FORMATS = {
  json: {
    servers(text) {
      return jsonServers(parseJsonConfig(text));
    },
    add(text, { name, entry }) {
      const data = parseJsonConfig(text);
      data.mcpServers = { ...(data.mcpServers || {}), [name]: entry };
      return serialiseJson(data, text);
    },
    remove(text, names) {
      const data = parseJsonConfig(text);
      if (!data.mcpServers) return text;
      const servers = { ...data.mcpServers };
      for (const name of names) delete servers[name];
      data.mcpServers = servers;
      return serialiseJson(data, text);
    },
  },
  toml: {
    servers(text, name) {
      const { scan, servers } = tomlServers(text || "");
      if (tomlInlineDefinition(scan, name)) throw new ConfigError("unsupported", `${name} is defined inline`);
      return servers.map(({ name: n, url }) => ({ name: n, url }));
    },
    add(text, { name, url }) {
      const { scan, servers } = tomlServers(text || "");
      const ours = servers.find((s) => s.name === name);
      const lines = ours ? removeRanges(scan.lines, ours.ranges) : scan.lines;
      const body = joinLines(lines);
      const eol = (text || "").includes("\r\n") ? "\r\n" : "\n";
      return `${body}${body ? eol : ""}[mcp_servers.${tomlKey(name)}]${eol}url = ${JSON.stringify(url)}${eol}`;
    },
    remove(text, names) {
      const { scan, servers } = tomlServers(text || "");
      const ranges = servers.filter((s) => names.includes(s.name)).flatMap((s) => s.ranges);
      if (!ranges.length) return text;
      return joinLines(removeRanges(scan.lines, ranges));
    },
  },
};

// What the file says about AfterFrame: "added" (an entry points at our URL),
// "outdated" (our name points somewhere else, e.g. an old port) or "absent".
// Throws ConfigError when the file can't be read safely.
function mcpState(format, text, { name, url }) {
  const servers = FORMATS[format].servers(text, name);
  const match = servers.find((s) => s.url === url);
  if (match) return { state: "added", entry: match.name };
  if (servers.some((s) => s.name === name)) return { state: "outdated", entry: name };
  return { state: "absent", entry: null };
}

// The file's new text with AfterFrame's entry in it, or null when an entry
// already points at our URL and nothing needs to change.
function addServer(format, text, { name, url, entry }) {
  if (mcpState(format, text, { name, url }).state === "added") return null;
  return FORMATS[format].add(text, { name, url, entry });
}

// The file's new text without AfterFrame's entries, or null when it has none.
function removeServer(format, text, { name, url }) {
  if (text == null) return null;
  const servers = FORMATS[format].servers(text, name);
  const names = servers.filter((s) => s.name === name || s.url === url).map((s) => s.name);
  if (!names.length) return null;
  return FORMATS[format].remove(text, names);
}

module.exports = { ConfigError, mcpState, addServer, removeServer, scanToml, parseKeyPath };

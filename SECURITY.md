# Security Policy

## Scope

pulsebar is a terminal-only UI plugin. By design it:

- spawns **no processes** (all data comes from the OpenCode host APIs over the host's own
  client);
- makes **no network requests** of its own;
- reads only host-provided session/location/VCS data; the only state it keeps is the usage ledger,
  persisted through the host's plugin storage under `usage` in the plugin namespace. The plugin
  writes no files of its own.
- renders no remote markup — everything is plain text segments.

## Reporting a vulnerability

Please report suspected vulnerabilities privately via
[GitHub security advisories](https://github.com/pavelmiskevich/opencode-pulsebar/security/advisories/new).
Avoid public issues for anything exploitable. We aim to acknowledge within 72 hours and ship a fix
or guidance within 14 days for confirmed reports.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | ✅ |
| < 0.1 | ❌ |

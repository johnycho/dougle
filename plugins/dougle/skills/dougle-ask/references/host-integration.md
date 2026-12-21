# Host integration contract

This contract adapts a Dougle workflow to a host. It does not change the business rules, evidence requirements, or authorization boundaries in the calling skill. Read and follow that skill first. A host adapter maps capabilities; it never substitutes for the workflow's successful-result checks.

## Load a skill

- Install and register the complete skill directory, including `SKILL.md`, every referenced Markdown file, and any required script or asset. Keep the directory name and frontmatter `name` consistent with the catalog entry. For this plugin, the existing registration points are `.claude-plugin/marketplace.json`, `plugins/dougle/.claude-plugin/plugin.json`, and `plugins/dougle/.codex-plugin/plugin.json`; these register the current Claude and Codex distributions.
- Discover the exact name and loading method exposed by the current host. Load the actual `SKILL.md` and all references required by its workflow into the current agent context. Do not assume that another host implements Claude's `Skill` tool or slash-command syntax.
- When a workflow requires invocation of a companion skill, follow the distinction in `dougle-ask/SKILL.md`: Claude's Skill tool requires a successful invocation result; Codex and hosts without that tool use their actual catalog/file-based skill-loading procedure and must not claim Claude-style tool execution. A file being present is not proof of catalog registration or of an invocation result.
- If loading, a required reference, or a required companion is missing, disabled, denied, or failed, report that exact limitation. Continue only where the calling skill explicitly allows a safe fallback; never claim the missing activation or research step succeeded.

## Map host tools by capability

Use only tools and schemas the host actually exposes. Names below are capability classes, not assumed APIs:

| Capability | Map only when available | Boundary |
| --- | --- | --- |
| Local knowledge | List, search, read and narrowly write files in the authorized `~/.dougle/` store | Do not write business originals, credentials, unrelated directories, or use unrestricted shell/SQL to bypass a missing reader. |
| Source evidence | Authenticated read tools for the requested service, or bounded local/remote file readers | Verify exact source, scope, revision and successful result; connection/setup alone is not a read. |
| Registered GitHub source | Read-only remote ref/commit and file-content access | Pin the remote commit; a local checkout alone is not remote evidence. |
| Sharing | Checked-base repository read/write operations and the calling skill's scanner/manifest tools | `dougle-publish` requires its concrete comparison, user selection/confirmation, semantic review and successful sensitive-data and structural gates. No force push or policy bypass. |
| Slack reply | Read thread/identity and a writer only if the host provides them | A writer's presence is not consent. Show the exact destination and text; use only the approval boundary in the calling skill. For `dougle-schedule`, a timer callback prepares drafts only and never posts. |
| Recurrence/session | A documented local scheduler/session capability with verified ownership and state access | Do not invent a scheduler, run a blocking loop, silently open another agent, or move company context to cloud execution. If absent, report recurrence unavailable; manual operations may remain available. |

A permission to read does not grant write permission. The host's permission prompts and the skill's own approval gates both apply. Use the companion protocol for offline repair of bundled Dougle files. Never broaden connector scopes, install external tools, launch another agent/runtime, or obtain credentials unless the user requested that setup and the host documents the action. Never ask for tokens in chat. Missing capability means blocked or explicitly limited, not emulated success.

## Add a host

A new host needs only: (1) a catalog or documented filesystem skill loader that preserves the complete directory and frontmatter name; (2) mappings for the capability classes the requested workflow actually needs; (3) the host's existing permission and explicit user-approval path for any write; and (4) a way to surface tool success/failure truthfully. Register the distribution in that host's documented catalog/configuration and verify discovery plus loading of a real skill and its referenced files. Add no integration or claim support for capabilities the host does not provide. Existing Claude and Codex registration and behavior remain unchanged.

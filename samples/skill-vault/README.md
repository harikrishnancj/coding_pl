# Example Forge skill vault

These non-sensitive examples demonstrate an instruction-only Markdown library. They are illustrative, not implicitly trusted or active.

Copy the two skill folders into a dedicated directory outside your project, then configure `IDE_SKILL_VAULT=/absolute/path/to/your/skill-vault` on the Forge server and restart it. Keep personal notes separate. Open **Skills** to inspect the exact document and approve it for the current conversation, or send a matching task to review suggestions first.

Each folder contains `SKILL.md` with `name`, `description`, and descriptive `metadata` fields. `metadata.tags` and `metadata.tech` are comma-separated matching terms. The React example includes a `[[testing-changes]]` link; links do not approve or load other skills. Markdown rendering and YAML support are intentionally limited; this is not an Obsidian plugin or a general YAML processor.

Approval permits supplying the document as model instructions. It does not grant tools, scripts, commands, network access, or permission to accept code changes. Changes to a document require review again.

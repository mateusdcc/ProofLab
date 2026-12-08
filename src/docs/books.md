# Book documentation

A book can ship a Markdown walkthrough alongside its proposition deck. Readers see it under **Installed books** in the Documentation workspace.

## Add a walkthrough

Set the optional `docs` field in `book.json` to the repository-relative path of a Markdown file.

```json
{
  "schemaVersion": 1,
  "id": "example",
  "title": "An example book",
  "description": "A short description of the material.",
  "deck": "book.toml",
  "docs": "docs/walkthrough.md",
  "requires": []
}
```

Use headings for sections, fenced blocks for proof examples, `$…$` for inline math, and `$$…$$` on separate lines for display math. The headings appear in the documentation outline. Include what the book covers, the expected prerequisites, and one short worked proof.

## Publish a book edition

Commit the manifest, deck, and walkthrough together. Reference that commit in the marketplace catalog. ProofLab downloads the walkthrough from the same pinned edition as the deck and keeps it for offline reading. Books without a custom file get an overview from their description, prerequisites, and sections.

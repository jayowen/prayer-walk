# Optional read-aloud recordings

The app ships with no recordings. Read-aloud is optional: when a recording
exists for a prompt or passage, a listen button appears; when it doesn't, the
button is hidden.

To add recordings, put `.m4a` files in this folder and rebuild:

- `prompt-<id>.m4a` for a prayer prompt, where `<id>` is the prompt's `id` in
  `content/prompts.json` (for example `prompt-salvation.m4a`).
- `passage-<id>.m4a` for a Bible passage, where `<id>` is the passage's `id` in
  `content/passages.json` (for example `passage-ps23.m4a`).

XcodeGen picks up every file in this folder (this README is excluded), so run
`xcodegen generate` again after adding files. Only use recordings you have the
rights to distribute, and make sure a recording of Scripture uses the same
translation the app shows (`scripture` in `lib/church-config/church.json`).

A prompt recording should read the prompt's title, then its body, then its
Scripture if it has one. A passage recording should read the passage text
exactly as bundled.

# AllEditor's 한글 studio overlay

The 한글 editor (rhwp-studio) is built from the 이음오피스 checkout (`.upstream-ieum`, pinned in
`scripts/build-web.mjs`). Before that build, `prepareHwpStudio` copies these files over the checkout's own:

| file | goes to | AllEditor change |
|---|---|---|
| `rhwp-patches.mjs` | `apps/hwp/scripts/` | office:// scheme; iOS typing runs; Word-style ribbon; bundled/iPad fonts; no pan space beside pages |
| `build-studio.mjs` | `apps/hwp/scripts/` | aliases the ribbon module |
| `agent-plugin.mjs` | `apps/hwp/studio-plugin/` | memo author falls back to "AllEditor" |
| `ribbon.mjs` | `apps/hwp/studio-plugin/` | the Word-style ribbon (new file) |

They are the upstream files with AllEditor's edits on top. When the pin moves, take the new upstream files and
re-apply the edits (each is marked `[AllEditor]` / `AllEditor` in the source).

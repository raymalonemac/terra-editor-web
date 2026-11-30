# TERRA Sound Editor — web server version

Designed by Ray Malone. Unofficial editor for the SOMA Laboratory TERRA (firmware 1.7).

## Run it

Upload the contents of this folder to any static web host, e.g. Apache, Nginx, GitHub Pages, Netlify or a shared host. No PHP, database or build step is needed.

```
terra-editor-web/
├── index.html   ← the whole app (same file as Index.html in the Apps Script project)
└── README.md
```

To try it locally:

```
cd terra-editor-web
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` straight from disk also works, but some browsers block storage on `file://`. Serving it over http(s) is more reliable.

## Differences from the Apps Script version

| | Apps Script | Web server |
|---|---|---|
| Saved .smp files & library | Your Drive, folder "TERRA Presets" (owner only) | This browser (localStorage), per device |
| Header buttons | Drive · Save to Drive | Saved files · Save in browser |
| Usage tracker | Logs to the "app usage" Sheet, tab TERRA | Off (the tracker needs Apps Script) |
| ⇄ Link · MIDI SysEx | Blocked (Google's embedded page doesn't allow MIDI) | Works in Chrome / Edge over **https** or **localhost** |

The ⇄ Link tab's **Compare with a file** works in both.

Everything else is identical: editor, Create, Play, presets, export/import of .smp and .json.
To move sounds between devices, use **Export .json** / **Import .json** or the `.smp` exports.

## Keeping both versions in sync

There is **one source file**. It detects where it runs:

- Inside Apps Script, `google.script.run` exists → Drive storage, owner check, tracker.
- Anywhere else → browser storage, no tracker.

After any change, copy the same file to both places:

- Apps Script project → `Index.html`
- Web server → `index.html`

`Code.gs` is used only by the Apps Script version.

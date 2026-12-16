# Virtual Stamp Museum: The World in Stamps

An interactive 3D museum that displays 50 stamps (c. 1930s to 1980s) from a family collection preserved across four generations. It runs in the browser using JavaScript and WebGL2, with no external libraries.

**Author:** Hayah Jamima, Jyothi Engineering College

**Live Demo:**
https://hayahh022.github.io/virtual-stamp-museum/

![Inside the Virtual Stamp Museum: wall-mounted and hanging stamp frames in an oval gallery](screenshots/gallery-view.jpg)

## Features
- Walkable oval gallery with wall-mounted and hanging frames
- Close-up stamp viewer with details for each stamp
- Guided tour, collection directory and visit heatmap
- Original procedural background music
- Heritage page telling the story of the collection
- Keyboard, mouse and touch controls

## Run locally
Either open `index.html` directly in a modern browser, or serve the folder:
```
python3 -m http.server 8000
```
Then open http://localhost:8000.

## Project files
| File | Purpose |
| --- | --- |
| `index.html` | Page layout and styles |
| `gallery.js` | 3D rendering, navigation and interface |
| `artworks.js` | Stamp details |
| `music.js` | Background music |
| `images/` | Stamp images |
| `images-lite.js` | Embedded copies used only when `index.html` is opened directly from disk |
| `screenshots/` | README screenshot |

## Privacy
There is no server, sign-in or analytics. Visit heatmap data stays in the visitor's browser. Fonts load from Google Fonts.

## Notes
Stamp dates and descriptions are based on the visible features of each stamp and have not been verified against a philatelic catalogue.

Developed with AI assistance (Claude).
